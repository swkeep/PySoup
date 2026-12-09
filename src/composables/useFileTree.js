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
import { api, deviceHeaders, post, saveFile } from "../lib/api.js";
import { downloadBlob } from "../lib/download.js";
import { formatSize, normalizePath } from "../lib/files.js";
import { useUiStore } from "../stores/ui.js";

export function useFileTree(ctx) {
  const { store } = ctx;
  const ui = useUiStore();

  function scopedKey(deviceId, path) {
    return `${deviceId}::${path}`;
  }

  function deviceLabel(deviceId) {
    const device = store.devices.find((item) => item.id === deviceId);
    if (!device) return "the ESP32";
    return device.transport === "webrepl"
      ? `Wi-Fi · ${device.host || device.port}`
      : `USB · ${device.port}`;
  }

  function withDevice(nodes, deviceId, sdRoot = "") {
    return (nodes || []).map((node) => ({ ...node, deviceId, sdRoot, treeKey: scopedKey(deviceId, node.path) }));
  }

  function markNewFolders(nodes) {
    for (const node of nodes || []) {
      if (!node.directory && !node.deviceGroup) continue;
      const key = node.treeKey || node.path;
      if (!store.treeChildren.has(key)) {
        if (!node.deviceGroup) store.collapsedFolders.add(key);
        continue;
      }
      markNewFolders(store.treeChildren.get(key));
    }
  }

  async function loadFolder(entry) {
    const key = entry.treeKey || scopedKey(entry.deviceId || store.activeDeviceId, entry.path);
    store.treeLoading.add(key);
    try {
      const data = await api("/api/files?path=" + encodeURIComponent(entry.path), {
        headers: deviceHeaders(entry.deviceId),
      });
      store.treeChildren.set(key, withDevice(data.entries, entry.deviceId));
      markNewFolders(store.treeChildren.get(key));
    } catch (error) {
      store.collapsedFolders.add(key);
      ctx.shell.shellWrite("err", `Could not load ${entry.path}: ${error.message}`);
    } finally {
      store.treeLoading.delete(key);
    }
  }

  function toggleFolder(entry) {
    if (entry.deviceId && entry.deviceId !== store.activeDeviceId) ctx.board.selectDevice(entry.deviceId);
    store.currentDir = entry.path;
    if (entry.deviceId) store.deviceCurrentDirs.set(entry.deviceId, entry.path);
    const key = entry.treeKey || entry.path;
    if (store.collapsedFolders.has(key)) {
      store.collapsedFolders.delete(key);
      if (!store.treeChildren.has(key) && !entry.deviceGroup) loadFolder(entry);
    } else {
      store.collapsedFolders.add(key);
    }
  }

  async function refreshTree({ reload = false, refreshOpenDocs = false, announce = false, deviceId = "" } = {}) {
    store.treeRefreshCount += 1;
    const scoped = !!deviceId;
    const expandedFolders = reload
      ? [...store.treeChildren.keys()].filter((key) => !key.startsWith("@device:")
        && (!scoped || key.startsWith(deviceId + "::")))
      : [];
    const folderErrors = [];
    try {
      const data = await api(scoped ? `/api/tree?device_id=${encodeURIComponent(deviceId)}` : "/api/tree");
      const incoming = data.devices || [];
      if (scoped) {
        // Refresh one board without disturbing the other groups in the tree.
        const updated = incoming.find((device) => device.id === deviceId);
        if (updated) {
          store.devices = store.devices.some((device) => device.id === deviceId)
            ? store.devices.map((device) => (device.id === deviceId ? updated : device))
            : [...store.devices, updated];
          const key = `@device:${deviceId}`;
          store.treeChildren.set(key, withDevice(updated.entries, deviceId, updated.sd?.path));
          const group = store.treeRoot.find((node) => node.deviceGroup && node.deviceId === deviceId);
          if (group) {
            group.name = updated.transport === "webrepl"
              ? `Wi-Fi · ${updated.host || updated.port}`
              : `USB · ${updated.port}`;
            group.transport = updated.transport;
            group.host = updated.host;
            group.port = updated.port;
          }
        }
      } else {
        store.devices = incoming;
        store.treeRoot = store.devices.map((device) => {
          const key = `@device:${device.id}`;
          store.treeChildren.set(key, withDevice(device.entries, device.id, device.sd?.path));
          return {
            deviceGroup: true,
            deviceId: device.id,
            name: device.transport === "webrepl" ? `Wi-Fi · ${device.host || device.port}` : `USB · ${device.port}`,
            path: "/",
            treeKey: key,
            directory: true,
            transport: device.transport,
            host: device.host,
            port: device.port,
          };
        });
      }
      await Promise.all(expandedFolders.map(async (key) => {
        const split = key.lastIndexOf("::");
        if (split < 0) return;
        const deviceId = key.slice(0, split);
        const path = key.slice(split + 2);
        try {
          const result = await api("/api/files?path=" + encodeURIComponent(path), {
            headers: deviceHeaders(deviceId),
          });
          store.treeChildren.set(key, withDevice(result.entries, deviceId));
        } catch (error) {
          folderErrors.push(`${path}: ${error.message}`);
        }
      }));
      markNewFolders(scoped
        ? store.treeRoot.filter((node) => node.deviceGroup && node.deviceId === deviceId)
        : store.treeRoot);

      const docResult = refreshOpenDocs ? await refreshOpenDocuments(deviceId) : null;
      if (!store.booted) {
        store.booted = true;
        const rootMain = store.treeRoot.flatMap((group) => store.treeChildren.get(group.treeKey) || [])
          .find((entry) => !entry.directory && entry.path === "/main.py");
        if (rootMain) ctx.editor.openWorkspaceFile(rootMain.path, rootMain.deviceId);
      }
      if (announce) {
        const updated = docResult?.updated || 0;
        ctx.shell.shellWrite("note", `Board files refreshed on ${store.devices.length} connected device(s); ${expandedFolders.length} expanded folder(s) checked; ${updated} open tab(s) updated.`);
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
      return { ok: true, folders: expandedFolders.length, documents: docResult };
    } catch (error) {
      if (!store.devices.length) store.treeRoot = [];
      if (announce || store.devices.length) ctx.shell.shellWrite("err", `Could not refresh board files: ${error.message}`);
      return { ok: false, error: error.message };
    } finally {
      store.treeRefreshCount = Math.max(0, store.treeRefreshCount - 1);
    }
  }

  async function refreshOpenDocuments(deviceId = "") {
    const openDocs = [...store.docs.values()].filter(
      (doc) => doc.path && (!deviceId || doc.deviceId === deviceId)
    );
    const results = await Promise.all(openDocs.map(async (doc) => {
      try {
        const raw = !!doc.binary;
        const suffix = raw ? "&raw=1&fresh=1" : "&fresh=1";
        const data = await api(`/api/file?path=${encodeURIComponent(doc.path)}${suffix}`, {
          headers: deviceHeaders(doc.deviceId),
        });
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

  function newFile(deviceId = store.activeDeviceId) {
    const folder = store.deviceCurrentDirs.get(deviceId)
      || (deviceId === store.activeDeviceId ? store.currentDir : "")
      || "/";
    const suggested = folder === "/" ? "/main.py" : `${folder}/main.py`;
    ctx.dialogs.ask(
      `New file on ${deviceLabel(deviceId)}`,
      "The file is created on save. MicroPython runs /main.py (or boot.py) after a reset.",
      suggested
    ).then((value) => {
      if (!value) return;
      let path = normalizePath(value);
      if (!path) return ctx.shell.shellWrite("err", "Enter a file name, for example main.py");
      if (!/\.[A-Za-z0-9]+$/.test(path)) path += ".py";
      if (!deviceId) return ctx.shell.shellWrite("note", "Connect an ESP32 before creating a board file.");
      const key = `${deviceId}::${path}`;
      if (store.docs.has(key)) return ctx.editor.activate(key);
      store.docs.set(key, { key, deviceId, label: path.split("/").pop() || path, path, content: "", saved: null });
      ctx.editor.activate(key);
    });
  }

  function newFolder(deviceId = store.activeDeviceId) {
    const base = store.deviceCurrentDirs.get(deviceId)
      || (deviceId === store.activeDeviceId ? store.currentDir : "")
      || "/";
    ctx.dialogs.ask(`New folder on ${deviceLabel(deviceId)}`, "Name of the folder to create here.", "").then(async (value) => {
      if (!value) return;
      if (!deviceId) return ctx.shell.shellWrite("note", "Connect an ESP32 before creating a board folder.");
      const path = normalizePath(base + "/" + value.replace(/^\/+|\/+$/g, ""));
      if (!path) return ctx.shell.shellWrite("err", "Enter a folder name.");
      try {
        await post("/api/mkdir", { path }, { headers: deviceHeaders(deviceId) });
        await refreshTree({ deviceId });
      } catch (error) {
        ctx.shell.shellWrite("err", error.message);
      }
    });
  }

  function rekey(doc, path) {
    store.docs.delete(doc.key);
    doc.key = `${doc.deviceId}::${path}`;
    doc.path = path;
    doc.label = path.split("/").pop() || path;
    store.docs.set(doc.key, doc);
    store.activeKey = doc.key;
    ui.status.file = doc.path;
  }

  function docsUnder(path, deviceId = store.activeDeviceId) {
    return [...store.docs.values()].filter(
      (doc) => doc.deviceId === deviceId && doc.path && (doc.path === path || doc.path.startsWith(path + "/"))
    );
  }

  function remapDocs(from, to, deviceId = store.activeDeviceId) {
    for (const doc of [...store.docs.values()]) {
      if (doc.deviceId !== deviceId || !doc.path || (doc.path !== from && !doc.path.startsWith(from + "/"))) continue;
      const oldKey = doc.key;
      const next = to + doc.path.slice(from.length);
      store.docs.delete(oldKey);
      doc.key = `${deviceId}::${next}`;
      doc.path = next;
      doc.label = next.split("/").pop() || next;
      store.docs.set(doc.key, doc);
      if (store.activeKey === oldKey) {
        store.activeKey = doc.key;
        ui.status.file = doc.path;
      }
    }
  }

  function discardDocsUnder(path, deviceId = store.activeDeviceId) {
    for (const doc of docsUnder(path, deviceId)) {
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
    ctx.board.showTransfer("Moving on the ESP32", entry.deviceId);
    try {
      const result = await post("/api/move", { from: entry.path, to: target }, { headers: deviceHeaders(entry.deviceId) });
      remapDocs(entry.path, target, entry.deviceId);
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
    const dirty = docsUnder(entry.path, entry.deviceId).some(ctx.editor.isDirty);
    const what = entry.directory ? "folder and everything inside it" : "file";
    if (!confirm(`Delete the ${what} ${entry.path}?${dirty
      ? "\n\nOpen files inside it have unsaved changes and will be closed." : ""}`)) return;
    ctx.board.showTransfer("Deleting on the ESP32", entry.deviceId);
    try {
      await post("/api/delete", { path: entry.path }, { headers: deviceHeaders(entry.deviceId) });
      discardDocsUnder(entry.path, entry.deviceId);
      await refreshTree({ reload: true });
      ctx.shell.shellWrite("note", `Deleted ${entry.path}.`);
    } catch (error) {
      ctx.shell.shellWrite("err", `Could not delete ${entry.path}: ${error.message}`);
    } finally {
      ctx.board.hideTransfer(300);
    }
  }

  async function save(deviceId = "") {
    if (deviceId) {
      const dirty = [...store.docs.values()].filter(
        (doc) => doc.deviceId === deviceId && !doc.binary && ctx.editor.isDirty(doc)
      );
      if (!dirty.length) {
        ctx.shell.shellWrite("note", `No unsaved changes on ${deviceLabel(deviceId)}.`);
        return;
      }
      for (const doc of dirty) await saveDoc(doc);
      return;
    }
    const doc = ctx.editor.activeDoc();
    if (!doc) return ctx.shell.shellWrite("note", "Nothing to save.");
    if (doc.path && doc.content === doc.saved) {
      ctx.shell.shellWrite("note", "No changes to save.");
      return;
    }
    return saveDoc(doc);
  }

  async function saveDoc(doc) {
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
    ctx.board.showTransfer("Saving changes to ESP32", doc.deviceId);
    try {
      const result = await saveFile(doc.path, doc.content, doc.deviceId);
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
      ctx.shell.shellWrite("note", `Saved ${doc.path} to ${deviceLabel(doc.deviceId)} (${detail})`);
      // A new file needs a tree refresh to show up; an existing row is already there.
      if (wasNew) await refreshTree({ deviceId: doc.deviceId });
    } catch (error) {
      ctx.shell.shellWrite("err", "Save failed: " + error.message);
    } finally {
      ctx.board.hideTransfer(350);
    }
  }

  async function downloadBoardBackup(deviceId = store.activeDeviceId) {
    if (!deviceId || store.boardBackupIds.has(deviceId)) return;
    if (!store.devices.some((device) => device.id === deviceId)) {
      ctx.shell.shellWrite("note", "Connect an ESP32 before downloading a backup.");
      return;
    }
    store.boardBackupIds.add(deviceId);
    ctx.board.showTransfer(`Backing up ${deviceLabel(deviceId)}`, deviceId);
    try {
      const response = await fetch("/api/backup.zip", { headers: deviceHeaders(deviceId) });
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
      ctx.shell.shellWrite("note", `Downloaded ${filename} from ${deviceLabel(deviceId)} (${formatSize(blob.size)}).`);
    } catch (error) {
      ctx.shell.shellWrite("err", `Could not back up ${deviceLabel(deviceId)}: ${error.message}`);
    } finally {
      store.boardBackupIds.delete(deviceId);
      ctx.board.hideTransfer(350);
    }
  }

  function refreshDevice(deviceId) {
    if (!deviceId) return Promise.resolve({ ok: false });
    return refreshTree({ reload: true, refreshOpenDocs: true, deviceId });
  }

  function webreplStartPresent(source) {
    const activeCode = source.split(/\r?\n/).filter((line) => !line.trim().startsWith("#")).join("\n");
    return /webrepl\s*\.\s*start\s*\(/.test(activeCode) ||
      /^# >>> (?:Python Workbench|PySoup) WebREPL startup >>>$/m.test(source);
  }

  async function addWebReplStartup() {
    if (!store.deviceConnected) return ctx.shell.shellWrite("note", "Connect an ESP32 before changing /boot.py.");

    const bootPath = "/boot.py";
    const deviceId = store.activeDeviceId;
    const doc = store.docs.get(`${deviceId}::${bootPath}`);
    const hasUnsavedBoot = !!doc && ctx.editor.isDirty(doc);

    let source;
    try {
      if (hasUnsavedBoot) {
        source = doc.content;
      } else {
        ctx.board.showTransfer("Reading /boot.py from ESP32", deviceId);
        source = (await api(`/api/file?path=${encodeURIComponent(bootPath)}&fresh=1`, {
          headers: deviceHeaders(deviceId),
        })).content;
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

      ctx.board.showTransfer("Saving /boot.py to ESP32", deviceId);
      const result = await saveFile(bootPath, updated, deviceId);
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
    refreshDevice,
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
