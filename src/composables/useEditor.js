//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// CodeMirror lifecycle, open documents, and editor actions. MicroPython
// completion and lint sources live in ../editor; tabs/status/preview/settings
// are reactive state rendered by components.
import { Compartment, EditorState } from "@codemirror/state";
import { watch } from "vue";
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection, hoverTooltip } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import {
  autocompletion,
  completionKeymap,
  closeBrackets,
  closeBracketsKeymap,
} from "@codemirror/autocomplete";
import { lintGutter, lintKeymap, linter } from "@codemirror/lint";
import { MICROPY_MODULES, MICROPY_BUILTINS, MICROPY_KEYWORDS, MICROPY_ATTRS } from "../micropython-docs.js";
import { notifyEditorChange } from "../emulator.js";
import { createPythonCompletions } from "../editor/completions.js";
import { infoNode } from "../editor/docs.js";
import { signatureHelp } from "../editor/signature-help.js";
import { pythonLintSource } from "../editor/lint.js";
import { editorThemeExtension, normalizeEditorTheme } from "../editor/themes.js";
import { insideStringOrComment, wordAt } from "../editor/text.js";
import { api, deviceHeaders, post } from "../lib/api.js";
import { downloadBlob } from "../lib/download.js";
import { formatSize, fileExtension, isBinaryFile } from "../lib/files.js";
import { useUiStore } from "../stores/ui.js";

const EDITOR_SETTINGS_KEY = "workbench.editorSettings";
const EDITOR_DRAFTS_KEY = "workbench.editorDrafts.v1";

export function useEditor(ctx) {
  const { store, $ } = ctx;
  const ui = useUiStore();
  let draftSaveTimer = null;
  let stopDraftWatch = null;
  const persistedTabs = new Map();
  const documentViews = new Map();

  function persistDrafts() {
    clearTimeout(draftSaveTimer);
    for (const doc of store.docs.values()) {
      if (doc.path) persistedTabs.set(doc.key, { key: doc.key, deviceId: doc.deviceId, path: doc.path });
    }
    const tabs = [...persistedTabs.values()];
    const docs = [...store.docs.values()]
      .filter((doc) => !doc.binary && (doc.saved === null || doc.content !== doc.saved))
      .map(({ key, deviceId, label, path, content, saved }) => ({
        key, deviceId, label, path, content, saved,
      }));
    try {
      if (docs.length || tabs.length) {
        localStorage.setItem(EDITOR_DRAFTS_KEY, JSON.stringify({
          version: 1,
          activeKey: store.activeKey,
          tabs,
          docs,
          updatedAt: Date.now(),
        }));
      } else {
        localStorage.removeItem(EDITOR_DRAFTS_KEY);
      }
    } catch (error) {
      console.warn("Could not save editor drafts in browser storage:", error);
    }
  }

  function scheduleDraftSave() {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(persistDrafts, 250);
  }

  function restoreDrafts() {
    let snapshot;
    try {
      snapshot = JSON.parse(localStorage.getItem(EDITOR_DRAFTS_KEY) || "null");
    } catch {
      try { localStorage.removeItem(EDITOR_DRAFTS_KEY); } catch { /* Storage may be disabled. */ }
      return 0;
    }
    if (snapshot?.version !== 1 || !Array.isArray(snapshot.docs)) return 0;
    for (const tab of snapshot.tabs || []) {
      if (tab && typeof tab.key === "string" && typeof tab.deviceId === "string" && typeof tab.path === "string") {
        persistedTabs.set(tab.key, tab);
      }
    }
    let restored = 0;
    for (const draft of snapshot.docs) {
      if (!draft || typeof draft.key !== "string" || typeof draft.content !== "string") continue;
      store.docs.set(draft.key, {
        key: draft.key,
        deviceId: typeof draft.deviceId === "string" ? draft.deviceId : "",
        label: typeof draft.label === "string" ? draft.label : "Recovered draft",
        path: typeof draft.path === "string" ? draft.path : "",
        content: draft.content,
        saved: typeof draft.saved === "string" ? draft.saved : null,
      });
      restored++;
    }
    const active = store.docs.get(snapshot.activeKey);
    if (active && !active.binary) {
      store.activeKey = active.key;
      buildView(active);
      ui.status.file = active.path || active.label;
    }
    return restored;
  }

  const editorHost = () => $("#cm-editor");
  const pythonCompletions = createPythonCompletions({
    store,
    refreshSessionVars: () => ctx.shell.refreshSessionVars(),
    requestJediCompletions: (state, position) => {
      const doc = store.docs.get(store.activeKey);
      const line = state.doc.lineAt(position);
      return post("/api/language", {
        method: "complete",
        path: doc?.path || "",
        code: state.doc.toString(),
        line: line.number,
        column: position - line.from,
      }, { headers: deviceHeaders(doc?.deviceId || store.activeDeviceId) });
    },
  });
  const pythonSignatureHelp = signatureHelp((state, position) => {
    const doc = store.docs.get(store.activeKey);
    const line = state.doc.lineAt(position);
    return post("/api/language", {
      method: "signature",
      path: doc?.path || "",
      code: state.doc.toString(),
      line: line.number,
      column: position - line.from,
    }, { headers: deviceHeaders(doc?.deviceId || store.activeDeviceId) });
  });

  /* ------------------------------------------------------ symbol navigation */

  function symbolDefinitions(name) {
    const found = [];
    for (const doc of store.docs.values()) {
      const lines = doc.content.split("\n");
      for (let index = 0; index < lines.length; index++) {
        if (new RegExp(`^\\s*(?:(?:async\\s+)?def|class)\\s+${name}\\b|^\\s*${name}\\s*=(?!=)`).test(lines[index])) {
          found.push({
            key: doc.key,
            label: doc.label,
            path: doc.path || doc.label,
            line: index + 1,
            column: Math.max(1, lines[index].search(/\S/) + 1),
            text: lines[index].trim(),
          });
        }
      }
    }
    return found;
  }

  function symbolReferences(name) {
    const found = [];
    if (!/^[A-Za-z_]\w*$/.test(name)) return found;
    const pattern = new RegExp(`\\b${name}\\b`, "g");
    for (const doc of store.docs.values()) {
      const state = EditorState.create({ doc: doc.content, extensions: [python()] });
      for (let lineNo = 1; lineNo <= state.doc.lines; lineNo++) {
        const line = state.doc.line(lineNo);
        pattern.lastIndex = 0;
        let match;
        while ((match = pattern.exec(line.text))) {
          const from = line.from + match.index;
          if (insideStringOrComment(state, from)) continue;
          found.push({
            key: doc.key,
            label: doc.label,
            path: doc.path || doc.label,
            line: lineNo,
            column: match.index + 1,
            text: line.text.trim(),
          });
        }
      }
    }
    return found;
  }

  async function jumpToLocation(location) {
    if (location.key && store.docs.has(location.key)) {
      await activate(location.key);
    } else if (location.path) {
      await openWorkspaceFile(location.path);
    }
    if (!store.view || !location.line) return;
    const target = Math.min(store.view.state.doc.line(location.line).from + (location.column || 0), store.view.state.doc.length);
    store.view.dispatch({ selection: { anchor: target }, scrollIntoView: true });
    store.view.focus();
    closeSymbolPeek();
  }

  function closeSymbolPeek() {
    ui.symbolPeek = null;
  }

  function showSymbolPeek(title, locations) {
    ui.symbolPeek = { title, locations };
  }

  function editorLanguageContext(method, position) {
    if (!store.view || !store.activeKey) return Promise.resolve({ results: [] });
    const doc = store.docs.get(store.activeKey);
    const line = store.view.state.doc.lineAt(position);
    store.jediPending++;
    return post("/api/language", {
      method,
      path: doc?.path || "",
      code: store.view.state.doc.toString(),
      line: line.number,
      column: position - line.from,
    }, { headers: deviceHeaders(doc?.deviceId || store.activeDeviceId) }).then((result) => {
      store.jediLastError = "";
      return result;
    }).catch((error) => {
      store.jediLastError = error.message;
      throw error;
    }).finally(() => {
      store.jediPending = Math.max(0, store.jediPending - 1);
    });
  }

  function languageLocation(result) {
    if (!result?.path || !result.line) return null;
    const syntheticBuffer = result.path === "__editor_buffer__.py";
    const active = store.docs.get(store.activeKey);
    return {
      key: syntheticBuffer ? store.activeKey : [...store.docs.values()].find(
        (doc) => doc.deviceId === store.activeDeviceId && doc.path === result.path
      )?.key || null,
      path: syntheticBuffer ? active?.path || active?.label || result.path : result.path,
      line: result.line,
      column: result.column || 0,
      text: result.description || result.name || "",
    };
  }

  async function navigateSymbolRequest(kind, word) {
    try {
      const response = await editorLanguageContext(kind, word.from);
      const results = response.results || [];
      if (kind === "definition") {
        const target = results.map(languageLocation).find(Boolean);
        if (target) await jumpToLocation(target);
        else if (store.guideIndex.some((item) => item.name === word.name)) ctx.guide.setGuideOpen(true, word.name);
        else ctx.shell.shellWrite("note", `No definition found for ${word.name}.`);
      } else {
        const locations = results.map(languageLocation).filter(Boolean);
        showSymbolPeek(`References to ${word.name}`, locations);
      }
    } catch (error) {
      ctx.shell.shellWrite("err", `Language service: ${error.message}`);
    }
  }

  function navigateSymbol(kind) {
    if (!store.view) return false;
    const word = wordAt(store.view.state, store.view.state.selection.main.head);
    if (!word) return false;
    navigateSymbolRequest(kind, word);
    return true;
  }

  function localSymbolHover(view, position) {
    const word = wordAt(view.state, position);
    if (!word || insideStringOrComment(view.state, word.from)) return null;
    const definition = symbolDefinitions(word.name)[0];
    const builtin = MICROPY_BUILTINS[word.name] || MICROPY_MODULES[word.name];
    let item = builtin || (MICROPY_KEYWORDS[word.name]
      ? { sig: word.name, doc: MICROPY_KEYWORDS[word.name] }
      : null);
    if (!item) {
      for (const table of Object.values(MICROPY_ATTRS)) {
        if (table[word.name]) { item = table[word.name]; break; }
      }
    }
    const runtime = store.sessionVars.find((entry) => entry.name === word.name);
    if (!definition && !item && !runtime) return null;
    return {
      pos: word.from,
      end: word.to,
      above: true,
      create() {
        const dom = infoNode({
          label: word.name,
          docSig: item?.sig || (definition ? definition.text : `${word.name}: ${runtime.type}`),
          docText: item?.doc || (runtime ? runtime.repr : `Defined at ${definition.path}:${definition.line}`),
          docSource: item ? "Python / MicroPython" : runtime ? "Session" : "Open file",
        });
        return { dom };
      },
    };
  }

  async function symbolHover(view, position) {
    const word = wordAt(view.state, position);
    if (!word || insideStringOrComment(view.state, word.from)) return null;
    const hasFastDocs = MICROPY_BUILTINS[word.name] || MICROPY_MODULES[word.name] || MICROPY_KEYWORDS[word.name] ||
      store.sessionVars.some((entry) => entry.name === word.name) ||
      Object.values(MICROPY_ATTRS).some((table) => table[word.name]);
    if (hasFastDocs) return localSymbolHover(view, position);
    try {
      const response = await editorLanguageContext("hover", word.from);
      const result = response.results?.[0];
      if (!result) return localSymbolHover(view, position);
      return {
        pos: word.from,
        end: word.to,
        above: true,
        create() {
          return {
            dom: infoNode({
              label: word.name,
              docSig: result.description || result.name || word.name,
              docText: result.doc || "No documentation available.",
              docSource: result.path ? "Project" : result.type || "Python",
              docMeta: result.path ? `${result.path}:${result.line || "?"}` : "",
            }),
          };
        },
      };
    } catch {
      return localSymbolHover(view, position);
    }
  }

  /* -------------------------------------------------------------- documents */

  function isDirty(doc) {
    return doc.content !== doc.saved;
  }

  function activeDoc() {
    return store.docs.get(store.activeKey);
  }

  function updateCursor(state) {
    const position = state.selection.main.head;
    const line = state.doc.lineAt(position);
    ui.status.cursor = `Ln ${line.number}, Col ${position - line.from + 1}`;
  }

  function buildView(doc) {
    const host = editorHost();
    if (!host) return;
    for (const [key, entry] of documentViews) entry.host.hidden = key !== doc.key;
    const existing = documentViews.get(doc.key);
    if (existing) {
      store.setEditorView(existing.view);
      existing.view.focus();
      updateCursor(existing.view.state);
      existing.view.requestMeasure();
      return;
    }
    const isPythonFile = (doc.path || doc.label || "").toLowerCase().endsWith(".py");
    const themeCompartment = new Compartment();
    const extensions = [
      history(),
      foldGutter(),
      bracketMatching(),
      search(),
      closeBrackets(),
      lineNumbers(),
      lintGutter(),
      linter(isPythonFile ? pythonLintSource((issues) => {
        if (!store.docs.has(doc.key)) return;
        ui.issuesByDoc.set(doc.key, issues.map((issue) => ({
          ...issue,
          key: doc.key,
          path: doc.path || doc.label,
          deviceId: doc.deviceId,
        })));
      }) : null, { delay: 450 }),
      highlightActiveLine(),
      drawSelection(),
      keymap.of([
        ...completionKeymap.filter((binding) => binding.key !== "Enter" && binding.key !== "Ctrl-Space"
          && !["Alt-`", "Alt-i"].includes(binding.mac)),
        ...closeBracketsKeymap,
        ...lintKeymap,
        ...searchKeymap,
        ...historyKeymap.filter((binding) => !["Mod-z", "Mod-y", "Ctrl-Shift-z"].includes(binding.key)
          && binding.linux !== "Ctrl-Shift-z"),
        ...defaultKeymap.filter((binding) => binding.key !== "Mod-a"),
        ...foldKeymap,
      ]),
      autocompletion({
        override: [pythonCompletions],
        activateOnTyping: true,
        closeOnBlur: true,
        maxRenderedOptions: 60,
        defaultKeymap: false,
      }),
      ...pythonSignatureHelp,
      hoverTooltip(symbolHover, { hoverTime: 350 }),
      indentOnInput(),
      python(),
      themeCompartment.of(editorThemeExtension(store.editorSettings.theme)),
      EditorView.theme({
        "&": { height: "100%", backgroundColor: "var(--editor-bg)", color: "var(--editor-fg)" },
        "&.cm-focused": { outline: "none" },
        ".cm-scroller": {
          fontFamily: "var(--editor-font-family)",
          fontSize: "var(--editor-font-size)",
          lineHeight: "1.8",
        },
        ".cm-gutters": { backgroundColor: "var(--editor-bg)", color: "var(--editor-gutter)", border: "none" },
        ".cm-activeLine": { backgroundColor: "var(--editor-active-line)" },
        ".cm-activeLineGutter": { backgroundColor: "var(--editor-active-line)" },
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          doc.content = update.state.doc.toString();
          notifyEditorChange();
        }
        if (update.selectionSet || update.docChanged) updateCursor(update.state);
      }),
      EditorView.domEventHandlers({
        click(event, editorView) {
          if (!event.ctrlKey || event.button !== 0) return false;
          const position = editorView.posAtCoords({ x: event.clientX, y: event.clientY });
          if (position == null) return false;
          const word = wordAt(editorView.state, position);
          if (!word) return false;
          editorView.dispatch({ selection: { anchor: word.from, head: word.to } });
          navigateSymbol("definition");
          return true;
        },
      }),
    ];

    const viewHost = document.createElement("div");
    viewHost.className = "codemirror-document";
    viewHost.dataset.documentKey = doc.key;
    host.append(viewHost);
    const view = new EditorView({
      state: EditorState.create({ doc: doc.content, extensions }),
      parent: viewHost,
    });
    documentViews.set(doc.key, { host: viewHost, view, themeCompartment });
    store.setEditorView(view);
    view.focus();
    updateCursor(view.state);
  }

  function destroyDocumentView(key) {
    const entry = documentViews.get(key);
    if (!entry) return;
    entry.view.destroy();
    entry.host.remove();
    documentViews.delete(key);
  }

  async function activate(key) {
    const doc = store.docs.get(key);
    if (!doc) return;
    if (doc.deviceId && doc.deviceId !== store.activeDeviceId &&
        store.devices.some((device) => device.id === doc.deviceId)) {
      await ctx.board.selectDevice(doc.deviceId);
    }
    store.activeKey = key;
    if (doc.binary) {
      if (store.view) {
        store.setEditorView(null);
      }
      for (const entry of documentViews.values()) entry.host.hidden = true;
    } else {
      buildView(doc);
    }
    ui.status.file = doc.path || doc.label;
    persistDrafts();
    ctx.board.setRunning(store.running);
  }

  function clearEditor() {
    if (store.view) {
      store.setEditorView(null);
    }
    for (const entry of documentViews.values()) entry.host.hidden = true;
    ui.status.file = "no file open";
    ui.status.cursor = "Ln 1, Col 1";
  }

  function closeDoc(key) {
    const doc = store.docs.get(key);
    if (doc && isDirty(doc) && !confirm(`Discard unsaved changes in ${doc.label}?`)) return;
    destroyDocumentView(key);
    store.docs.delete(key);
    ui.issuesByDoc.delete(key);
    persistedTabs.delete(key);
    persistDrafts();
    if (key === store.activeKey) {
      const next = [...store.docs.keys()].pop() || null;
      store.activeKey = null;
      clearEditor();
      if (next) activate(next);
      else ctx.board.setRunning(false);
    }
  }

  function closeAllDocs() {
    for (const key of [...documentViews.keys()]) destroyDocumentView(key);
    store.docs.clear();
    ui.issuesByDoc.clear();
    persistedTabs.clear();
    persistDrafts();
    store.activeKey = null;
    clearEditor();
    ctx.shell.renderVariables([], "Run something to see variables here.");
    ctx.board.setRunning(false);
  }

  function replaceSavedDocument(doc, content) {
    doc.content = content;
    doc.saved = content;
    if (store.activeKey === doc.key && store.view) {
      store.view.dispatch({ changes: { from: 0, to: store.view.state.doc.length, insert: content } });
    }
  }

  async function openWorkspaceFile(path, deviceId = store.activeDeviceId) {
    if (!deviceId) return ctx.shell.shellWrite("note", "Connect an ESP32 before opening its files.");
    if (deviceId !== store.activeDeviceId) await ctx.board.selectDevice(deviceId);
    const key = `${deviceId}::${path}`;
    const existing = store.docs.get(key);
    if (existing) return activate(key);
      ctx.board.showTransfer("Opening from ESP32", deviceId);
    let cached = false;
    try {
      const binary = isBinaryFile(path);
      const csvLazy = !binary && path.toLowerCase().endsWith(".csv");
      const data = await api(`/api/file?path=${encodeURIComponent(path)}${binary ? "&raw=1" : csvLazy ? "&range=1&offset=0&length=0" : ""}`, {
        headers: deviceHeaders(deviceId),
      });
      cached = !!data.cached;
      const doc = {
        key,
        deviceId,
        label: path.split("/").pop() || path,
        path,
        content: binary || csvLazy ? "" : data.content,
        saved: binary || csvLazy ? "" : data.content,
        csvLazy,
        binary: binary ? Uint8Array.from(atob(data.base64), (character) => character.charCodeAt(0)) : null,
      };
      store.docs.set(key, doc);
      await activate(key);
    } catch (error) {
      ctx.shell.shellWrite("err", error.message);
    } finally {
      ctx.board.hideTransfer(cached ? 0 : 350);
    }
  }

  async function restoreDeviceTabs(deviceId) {
    if (!deviceId || !store.devices.some((device) => device.id === deviceId)) return;
    let snapshot;
    try {
      snapshot = JSON.parse(localStorage.getItem(EDITOR_DRAFTS_KEY) || "null");
    } catch {
      return;
    }
    if (snapshot?.version !== 1 || !Array.isArray(snapshot.tabs)) return;
    const activeBefore = store.activeKey;
    const tabs = snapshot.tabs.filter((tab) => tab?.deviceId === deviceId && typeof tab.path === "string");
    for (const tab of tabs) {
      if (store.docs.has(tab.key)) continue;
      await openWorkspaceFile(tab.path, deviceId);
    }
    for (const [key, tab] of persistedTabs) {
      if (tab.deviceId === deviceId && !store.docs.has(key)) persistedTabs.delete(key);
    }
    persistDrafts();
    const preferredKey = activeBefore && store.docs.has(activeBefore)
      ? activeBefore
      : snapshot.activeKey && store.docs.get(snapshot.activeKey)?.deviceId === deviceId
        ? snapshot.activeKey
        : null;
    if (preferredKey) await activate(preferredKey);
  }

  function downloadDoc(doc) {
    downloadBlob(new Blob([doc.content], { type: "text/x-python" }), doc.label);
  }

  async function compileMpy() {
    const doc = activeDoc();
    if (!doc || fileExtension(doc.label) !== "py") return;
    ui.compileBusy = true;
    try {
      const result = await post("/api/compile-mpy", { code: doc.content, filename: doc.label }, { headers: deviceHeaders(doc.deviceId) });
      const bytes = Uint8Array.from(atob(result.base64), (character) => character.charCodeAt(0));
      downloadBlob(new Blob([bytes], { type: "application/octet-stream" }), result.filename);
      ctx.shell.shellWrite("note", `Compiled ${doc.label} to ${result.filename} (${formatSize(bytes.length)}).`);
    } catch (error) {
      ctx.shell.shellWrite("err", `Could not compile .mpy: ${error.message}`);
    } finally {
      ui.compileBusy = false;
    }
  }

  /* -------------------------------------------------------- editor settings */

  function saveEditorSettings() {
    store.editorSettings.theme = normalizeEditorTheme(store.editorSettings.theme);
    try {
      localStorage.setItem(EDITOR_SETTINGS_KEY, JSON.stringify(store.editorSettings));
    } catch {
      // Keep the current session setting.
    }
    for (const { view, themeCompartment } of documentViews.values()) {
      view.dispatch({ effects: themeCompartment.reconfigure(editorThemeExtension(store.editorSettings.theme)) });
    }
    store.view?.requestMeasure();
  }

  function forgetPersistedTab(key) {
    persistedTabs.delete(key);
    persistDrafts();
  }

  /* ------------------------------------------------------------- lifecycle */

  function mount() {
    try {
      const stored = JSON.parse(localStorage.getItem(EDITOR_SETTINGS_KEY) || "null");
      if (stored && typeof stored === "object") store.editorSettings = { ...store.editorSettings, ...stored };
    } catch {
      // Settings remain available for this session.
    }
    if (!store.editorSettings.keybindings || typeof store.editorSettings.keybindings !== "object"
        || Array.isArray(store.editorSettings.keybindings)) {
      store.editorSettings.keybindings = {};
    }
    store.editorSettings.theme = normalizeEditorTheme(store.editorSettings.theme);
    const restored = restoreDrafts();
    stopDraftWatch = watch(
      () => [...store.docs.values()].map((doc) => [doc.key, doc.deviceId, doc.label, doc.path, doc.content, doc.saved, !!doc.binary]),
      scheduleDraftSave,
    );
    window.addEventListener("beforeunload", persistDrafts);
    if (restored) ctx.shell.shellWrite("note", `Recovered ${restored} unsaved editor draft${restored === 1 ? "" : "s"} from this browser.`);
  }

  function dispose() {
    persistDrafts();
    window.removeEventListener("beforeunload", persistDrafts);
    stopDraftWatch?.();
    stopDraftWatch = null;
    store.attributeCache.clear();
    for (const key of [...documentViews.keys()]) destroyDocumentView(key);
    store.setEditorView(null);
  }

  return {
    mount,
    dispose,
    activate,
    closeDoc,
    closeAllDocs,
    clearEditor,
    openWorkspaceFile,
    restoreDeviceTabs,
    replaceSavedDocument,
    downloadDoc,
    compileMpy,
    isDirty,
    activeDoc,
    navigateSymbol,
    jumpToLocation,
    saveEditorSettings,
    persistDrafts,
    forgetPersistedTab,
  };
}
