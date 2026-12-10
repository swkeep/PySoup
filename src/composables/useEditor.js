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
import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection, hoverTooltip } from "@codemirror/view";
import { defaultKeymap, history, indentWithTab } from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import {
  autocompletion,
  completionKeymap,
  acceptCompletion,
  closeBrackets,
  closeBracketsKeymap,
} from "@codemirror/autocomplete";
import { lintGutter, lintKeymap, linter } from "@codemirror/lint";
import { oneDark } from "@codemirror/theme-one-dark";
import { MICROPY_MODULES, MICROPY_BUILTINS, MICROPY_KEYWORDS, MICROPY_ATTRS } from "../micropython-docs.js";
import { notifyEditorChange } from "../emulator.js";
import { createPythonCompletions } from "../editor/completions.js";
import { infoNode } from "../editor/docs.js";
import { signatureHelp } from "../editor/signature-help.js";
import { pythonLintSource } from "../editor/lint.js";
import { insideStringOrComment, wordAt } from "../editor/text.js";
import { api, deviceHeaders, post } from "../lib/api.js";
import { downloadBlob } from "../lib/download.js";
import { formatSize, fileExtension, isBinaryFile } from "../lib/files.js";
import { useUiStore } from "../stores/ui.js";

const EDITOR_SETTINGS_KEY = "workbench.editorSettings";

export function useEditor(ctx) {
  const { store, $ } = ctx;
  const ui = useUiStore();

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
    const isPythonFile = (doc.path || doc.label || "").toLowerCase().endsWith(".py");
    const extensions = [
      history(),
      foldGutter(),
      bracketMatching(),
      search(),
      closeBrackets(),
      lineNumbers(),
      lintGutter(),
      linter(isPythonFile ? pythonLintSource() : null, { delay: 450 }),
      highlightActiveLine(),
      drawSelection(),
      keymap.of([
        ...completionKeymap.filter((binding) => binding.key !== "Enter"),
        ...closeBracketsKeymap,
        ...lintKeymap,
        ...searchKeymap,
        { key: "Tab", run: acceptCompletion },
        { key: "F12", run: () => navigateSymbol("definition") },
        { key: "Shift-F12", run: () => navigateSymbol("references") },
        ...foldKeymap,
        ...defaultKeymap,
        indentWithTab,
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
      oneDark,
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

    if (store.view) store.view.destroy();
    store.setEditorView(new EditorView({
      state: EditorState.create({ doc: doc.content, extensions }),
      parent: host,
    }));
    store.view.focus();
    updateCursor(store.view.state);
  }

  async function activate(key) {
    const doc = store.docs.get(key);
    if (!doc) return;
    if (doc.deviceId && doc.deviceId !== store.activeDeviceId) {
      await ctx.board.selectDevice(doc.deviceId);
    }
    store.activeKey = key;
    if (doc.binary) {
      if (store.view) {
        store.view.destroy();
        store.setEditorView(null);
      }
    } else {
      buildView(doc);
    }
    ui.status.file = doc.path || doc.label;
    ctx.board.setRunning(store.running);
  }

  function clearEditor() {
    if (store.view) {
      store.view.destroy();
      store.setEditorView(null);
    }
    ui.status.file = "no file open";
    ui.status.cursor = "Ln 1, Col 1";
  }

  function closeDoc(key) {
    const doc = store.docs.get(key);
    if (doc && isDirty(doc) && !confirm(`Discard unsaved changes in ${doc.label}?`)) return;
    store.docs.delete(key);
    if (key === store.activeKey) {
      const next = [...store.docs.keys()].pop() || null;
      store.activeKey = null;
      clearEditor();
      if (next) activate(next);
      else ctx.board.setRunning(false);
    }
  }

  function closeAllDocs() {
    store.docs.clear();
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
      const data = await api(`/api/file?path=${encodeURIComponent(path)}${binary ? "&raw=1" : ""}`, {
        headers: deviceHeaders(deviceId),
      });
      cached = !!data.cached;
      const doc = {
        key,
        deviceId,
        label: path.split("/").pop() || path,
        path,
        content: binary ? "" : data.content,
        saved: binary ? "" : data.content,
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
    try {
      localStorage.setItem(EDITOR_SETTINGS_KEY, JSON.stringify(store.editorSettings));
    } catch {
      // Keep the current session setting.
    }
    store.view?.requestMeasure();
  }

  /* ------------------------------------------------------------- lifecycle */

  function mount() {
    try {
      const stored = JSON.parse(localStorage.getItem(EDITOR_SETTINGS_KEY) || "null");
      if (stored && typeof stored === "object") store.editorSettings = { ...store.editorSettings, ...stored };
    } catch {
      // Settings remain available for this session.
    }
  }

  function dispose() {
    store.attributeCache.clear();
    if (store.view) {
      store.view.destroy();
      store.setEditorView(null);
    }
  }

  return {
    mount,
    dispose,
    activate,
    closeDoc,
    closeAllDocs,
    clearEditor,
    openWorkspaceFile,
    replaceSavedDocument,
    downloadDoc,
    compileMpy,
    isDirty,
    activeDoc,
    navigateSymbol,
    jumpToLocation,
    saveEditorSettings,
  };
}
