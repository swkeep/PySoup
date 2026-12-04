//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Board file operations. The tree structure is plain reactive data
// (store.treeRoot / treeChildren); FileTreeNode.vue renders it.
import { api, post, saveFile } from "../lib/api.js";
import { downloadBlob } from "../lib/download.js";
import { formatSize, normalizePath } from "../lib/files.js";
import { useUiStore } from "../stores/ui.js";

export function useFileTree(ctx) {
  const { store } = ctx;
  const ui = useUiStore();

  function markNewFolders(nodes) {
    for (const node of nodes || []) {
      if (!node.directory) continue;
      if (!store.treeChildren.has(node.path)) {
        store.collapsedFolders.add(node.path);
        continue;
      }
      markNewFolders(store.treeChildren.get(node.path));
    }
  }

  async function loadFolder(entry) {
    store.treeLoading.add(entry.path);
    try {
      const data = await api("/api/files?path=" + encodeURIComponent(entry.path));
      store.treeChildren.set(entry.path, data.entries || []);
      markNewFolders(store.treeChildren.get(entry.path));
    } catch (error) {
      store.collapsedFolders.add(entry.path);
      ctx.shell.shellWrite("err", `Could not load ${entry.path}: ${error.message}`);
    } finally {
      store.treeLoading.delete(entry.path);
    }
  }

  function toggleFolder(entry) {
    store.currentDir = entry.path;
    if (store.collapsedFolders.has(entry.path)) {
      store.collapsedFolders.delete(entry.path);
      if (!store.treeChildren.has(entry.path)) loadFolder(entry);
    } else {
      store.collapsedFolders.add(entry.path);
    }
  }

  async function refreshTree({ reload = false, refreshOpenDocs = false, announce = false } = {}) {
    if (store.running || store.shellSessionId) {
      ctx.shell.shellWrite("note", "Stop the running program before refreshing board files.");
      return { ok: false, error: "program_running" };
    }
    store.treeRefreshCount += 1;
    let expandedPaths = [];
    const folderErrors = [];
    try {
      if (store.treeCacheMode !== store.devicePort) {
        store.treeChildren.clear();
        store.collapsedFolders.clear();
        store.treeCacheMode = store.devicePort;
      }
      if (reload) expandedPaths = [...store.treeChildren.keys()];
      // Refresh expanded folders alongside the root. Keep their old contents if
      // one folder fails so a temporary read error does not collapse the tree.
      const [data] = await Promise.all([
        api("/api/files?path=%2F"),
        Promise.all(expandedPaths.map(async (dir) => {
          try {
            const result = await api("/api/files?path=" + encodeURIComponent(dir));
            store.treeChildren.set(dir, result.entries || []);
          } catch (error) {
            folderErrors.push(`${dir}: ${error.message}`);
          }
        })),
      ]);
      const reachableFolders = new Set();
      const collectReachableFolders = (nodes) => {
        for (const node of nodes || []) {
          if (!node.directory || reachableFolders.has(node.path)) continue;
          reachableFolders.add(node.path);
          if (store.treeChildren.has(node.path)) collectReachableFolders(store.treeChildren.get(node.path));
        }
      };
      collectReachableFolders(data.entries || []);
      for (const path of store.treeChildren.keys()) {
        if (!reachableFolders.has(path)) store.treeChildren.delete(path);
      }
      for (const path of store.collapsedFolders) {
        if (!reachableFolders.has(path)) store.collapsedFolders.delete(path);
      }

      store.treeRoot = data.entries || [];
      markNewFolders(store.treeRoot);

      const docResult = refreshOpenDocs ? await refreshOpenDocuments() : null;
      if (!store.booted) {
        store.booted = true;
        const rootMain = store.treeRoot.find((entry) => !entry.directory && entry.path === "/main.py");
        if (rootMain) ctx.editor.openWorkspaceFile(rootMain.path);
      }
      if (announce) {
        const updated = docResult?.updated || 0;
        ctx.shell.shellWrite("note", `Board files refreshed. ${expandedPaths.length} expanded folder(s) checked; ${updated} open tab(s) updated.`);
        if (docResult?.kept) {
          ctx.shell.shellWrite("note", `${docResult.kept} tab(s) with unsaved edits were kept in the editor.`);
        }
        if (docResult?.conflicts?.length) {
          ctx.shell.shellWrite("err", `The board changed these unsaved files: ${docResult.conflicts.join(", ")}. Your editor copies were kept.`);
        }
        if (docResult?.failed?.length) {
          ctx.shell.shellWrite("err", `Could not refresh these open tabs: ${docResult.failed.join(", ")}.`);
        }
      }
      if (folderErrors.length) {
        ctx.shell.shellWrite("err", `Some expanded folders could not be refreshed; their last visible contents were kept (${folderErrors.join("; ")}).`);
      }
      return { ok: true, folders: expandedPaths.length, documents: docResult };
    } catch (error) {
      if (!store.deviceConnected) store.treeRoot = [];
      if (announce || store.deviceConnected) ctx.shell.shellWrite("err", `Could not refresh board files: ${error.message}`);
      return { ok: false, error: error.message };
    } finally {
      store.treeRefreshCount = Math.max(0, store.treeRefreshCount - 1);
    }
  }

  async function refreshOpenDocuments() {
    const openDocs = [...store.docs.values()].filter((doc) => doc.path);
    const results = await Promise.all(openDocs.map(async (doc) => {
      try {
        const raw = !!doc.binary;
        const suffix = raw ? "&raw=1&fresh=1" : "&fresh=1";
        const data = await api(`/api/file?path=${encodeURIComponent(doc.path)}${suffix}`);
        return { doc, data, error: null };
      } catch (error) {
        return { doc, data: null, error };
      }
    }));
    const summary = { updated: 0, kept: 0, conflicts: [], failed: [] };
    for (const { doc, data, error } of results) {
      if (error) {
        summary.failed.push(doc.path);
        continue;
      }
      if (doc.binary) {
        const remote = Uint8Array.from(atob(data.base64), (character) => character.charCodeAt(0));
        const changed = remote.length !== doc.binary.length || remote.some((byte, index) => byte !== doc.binary[index]);
        if (changed) {
          doc.binary = remote;
          summary.updated += 1;
        }
        continue;
      }
      if (ctx.editor.isDirty(doc)) {
        summary.kept += 1;
        if (data.content !== doc.saved) summary.conflicts.push(doc.path);
        continue;
      }
      if (data.content !== doc.content) {
        ctx.editor.replaceSavedDocument(doc, data.content);
        summary.updated += 1;
      }
    }
    return summary;
  }

  function newFile() {
    const folder = store.currentDir || "/";
    const suggested = folder === "/" ? "/main.py" : `${folder}/main.py`;
    ctx.dialogs.ask(
      "New file on the ESP32",
      "The file is created on save. MicroPython runs /main.py (or boot.py) after a reset.",
      suggested
    ).then((value) => {
      if (!value) return;
      let path = normalizePath(value);
      if (!path) return ctx.shell.shellWrite("err", "Enter a file name, for example main.py");
      if (!/\.[A-Za-z0-9]+$/.test(path)) path += ".py";
      if (store.docs.has(path)) return ctx.editor.activate(path);
      store.docs.set(path, { key: path, label: path.split("/").pop() || path, path, content: "", saved: null });
      ctx.editor.activate(path);
    });
  }

  function newFolder() {
    ctx.dialogs.ask("New folder", "Name of the folder to create here.", "").then(async (value) => {
      if (!value) return;
      const base = store.currentDir || "/";
      const path = normalizePath(base + "/" + value.replace(/^\/+|\/+$/g, ""));
      if (!path) return ctx.shell.shellWrite("err", "Enter a folder name.");
      try {
        await post("/api/mkdir", { path });
        await refreshTree();
      } catch (error) {
        ctx.shell.shellWrite("err", error.message);
      }
    });
  }

  function rekey(doc, path) {
    store.docs.delete(doc.key);
    doc.key = path;
    doc.path = path;
    doc.label = path.split("/").pop() || path;
    store.docs.set(path, doc);
    store.activeKey = path;
    ui.status.file = doc.path;
  }

  function docsUnder(path) {
    return [...store.docs.values()].filter(
      (doc) => doc.path && (doc.path === path || doc.path.startsWith(path + "/"))
    );
  }

  function remapDocs(from, to) {
    for (const doc of [...store.docs.values()]) {
      if (!doc.path || (doc.path !== from && !doc.path.startsWith(from + "/"))) continue;
      const oldKey = doc.key;
      const next = to + doc.path.slice(from.length);
      store.docs.delete(oldKey);
      doc.key = next;
      doc.path = next;
      doc.label = next.split("/").pop() || next;
      store.docs.set(next, doc);
      if (store.activeKey === oldKey) {
        store.activeKey = next;
        ui.status.file = doc.path;
      }
    }
  }

  function discardDocsUnder(path) {
    for (const doc of docsUnder(path)) {
      const wasActive = doc.key === store.activeKey;
      store.docs.delete(doc.key);
      if (wasActive) {
        store.activeKey = null;
        ctx.editor.clearEditor();
        ctx.board.setRunning(false);
      }
    }
    if (!store.activeKey) {
      const next = [...store.docs.keys()].pop();
      if (next) ctx.editor.activate(next);
    }
  }

  async function renameEntry(entry) {
    const value = await ctx.dialogs.ask(
      entry.directory ? "Rename or move folder" : "Rename or move file",
      "New full path on the board. Use /sd/… to move between flash and the SD card.",
      entry.path,
      "Move"
    );
    if (!value) return;
    const target = normalizePath(value);
    if (!target) return ctx.shell.shellWrite("err", "Enter a valid board path, for example /sd/data.txt");
    if (target === entry.path) return;
    ctx.board.showTransfer("Moving on the ESP32");
    try {
      const result = await post("/api/move", { from: entry.path, to: target });
      remapDocs(entry.path, target);
      await refreshTree({ reload: true });
      ctx.shell.shellWrite("note", `Moved ${entry.path} → ${target} (${result.method === "copied"
        ? "copied across storage" : "renamed"}).`);
    } catch (error) {
      ctx.shell.shellWrite("err", `Could not move ${entry.path}: ${error.message}`);
    } finally {
      ctx.board.hideTransfer(300);
    }
  }

  async function deleteEntry(entry) {
    const dirty = docsUnder(entry.path).some(ctx.editor.isDirty);
    const what = entry.directory ? "folder and everything inside it" : "file";
    if (!confirm(`Delete the ${what} ${entry.path}?${dirty
      ? "\n\nOpen files inside it have unsaved changes and will be closed." : ""}`)) return;
    ctx.board.showTransfer("Deleting on the ESP32");
    try {
      await post("/api/delete", { path: entry.path });
      discardDocsUnder(entry.path);
      await refreshTree({ reload: true });
      ctx.shell.shellWrite("note", `Deleted ${entry.path}.`);
    } catch (error) {
      ctx.shell.shellWrite("err", `Could not delete ${entry.path}: ${error.message}`);
    } finally {
      ctx.board.hideTransfer(300);
    }
  }

  async function save() {
    const doc = ctx.editor.activeDoc();
    if (!doc) return ctx.shell.shellWrite("note", "Nothing to save.");
    if (doc.path && doc.content === doc.saved) {
      ctx.shell.shellWrite("note", "No changes to save.");
      return;
    }
    const wasNew = !doc.path;
    if (!doc.path) {
      const target = await ctx.dialogs.ask(
        "Save to ESP32",
        "Where should this file live on the board?",
        "/" + (doc.label || "main.py")
      );
      const path = target ? normalizePath(target) : null;
      if (!path) return;
      rekey(doc, path);
    }
    ctx.board.showTransfer("Saving changes to ESP32");
    try {
      const result = await saveFile(doc.path, doc.content);
      doc.saved = doc.content;
      const written = Number(result?.written ?? 0);
      const writeMode = result?.mode || "";
      const reason = result?.reason || "";
      let detail;
      if (writeMode === "full") {
        detail = `${formatSize(written)} written, full${reason ? `: ${reason}` : ""}`;
      } else if (writeMode === "none") {
        detail = "no bytes changed";
      } else if (writeMode === "patch") {
        detail = `${formatSize(written)} changed, rebuilt on the board`;
      } else {
        detail = `${formatSize(written)} changed`;
      }
      ctx.shell.shellWrite("note", `Saved ${doc.path} to the ESP32 (${detail})`);
      // A new file needs a tree refresh to show up; an existing row is already there.
      if (wasNew) await refreshTree();
    } catch (error) {
      ctx.shell.shellWrite("err", "Save failed: " + error.message);
    } finally {
      ctx.board.hideTransfer(350);
    }
  }

  async function downloadBoardBackup() {
    if (!store.deviceConnected || store.boardBackupRunning) return;
    store.boardBackupRunning = true;
    ctx.board.showTransfer("Backing up board files");
    try {
      const response = await fetch("/api/backup.zip");
      if (!response.ok) {
        let message = `HTTP ${response.status}`;
        try {
          const result = await response.json();
          if (result.error) message = result.error;
        } catch {
          // Keep the HTTP status when the server did not return JSON.
        }
        throw new Error(message);
      }
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") || "";
      const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] || "board-backup.zip";
      downloadBlob(blob, filename);
      ctx.shell.shellWrite("note", `Downloaded ${filename} (${formatSize(blob.size)}).`);
    } catch (error) {
      ctx.shell.shellWrite("err", `Could not back up the board: ${error.message}`);
    } finally {
      store.boardBackupRunning = false;
      ctx.board.hideTransfer(350);
    }
  }

  function webreplStartPresent(source) {
    const activeCode = source.split(/\r?\n/).filter((line) => !line.trim().startsWith("#")).join("\n");
    return /webrepl\s*\.\s*start\s*\(/.test(activeCode) ||
      /^# >>> (?:Python Workbench|PySoup) WebREPL startup >>>$/m.test(source);
  }

  async function addWebReplStartup() {
    if (!store.deviceConnected) return ctx.shell.shellWrite("note", "Connect an ESP32 before changing /boot.py.");

    const bootPath = "/boot.py";
    const doc = store.docs.get(bootPath);
    const hasUnsavedBoot = !!doc && ctx.editor.isDirty(doc);

    let source;
    try {
      if (hasUnsavedBoot) {
        source = doc.content;
      } else {
        ctx.board.showTransfer("Reading /boot.py from ESP32");
        source = (await api(`/api/file?path=${encodeURIComponent(bootPath)}&fresh=1`)).content;
        ctx.board.hideTransfer(0);
      }

      if (webreplStartPresent(source)) {
        if (doc && !hasUnsavedBoot && doc.content !== source) {
          ctx.editor.replaceSavedDocument(doc, source);
        }
        ctx.shell.shellWrite("note", "WebREPL startup is already present in /boot.py; no changes were made.");
        return;
      }

      const detail = hasUnsavedBoot
        ? "Add WebREPL startup at the top of /boot.py, including its unsaved editor contents, and save the result to the ESP32?"
        : "Add WebREPL startup at the top of the ESP32's /boot.py and save it now? This requires WebREPL to be enabled with a password, and the board to connect to Wi-Fi at boot.";
      if (!confirm(detail)) return;

      const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
      const existing = source.slice(bom.length);
      const newline = existing.includes("\r\n") ? "\r\n" : "\n";
      const block = [
        "# >>> PySoup WebREPL startup >>>",
        "import webrepl",
        "webrepl.start()",
        "# <<< PySoup WebREPL startup <<<",
        "",
      ].join(newline);
      const updated = bom + block + existing;

      ctx.board.showTransfer("Saving /boot.py to ESP32");
      const result = await saveFile(bootPath, updated);
      if (doc) ctx.editor.replaceSavedDocument(doc, updated);
      await refreshTree({ reload: true });
      ctx.shell.shellWrite("note", `Added WebREPL startup to /boot.py and saved it (${formatSize(result.written || 0)} written).`);
    } catch (error) {
      ctx.shell.shellWrite("err", `Could not add WebREPL startup to /boot.py: ${error.message}`);
    } finally {
      ctx.board.hideTransfer(300);
    }
  }

  return {
    refreshTree,
    toggleFolder,
    newFile,
    newFolder,
    renameEntry,
    deleteEntry,
    save,
    downloadBoardBackup,
    addWebReplStartup,
  };
}
