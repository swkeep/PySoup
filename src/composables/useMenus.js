//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Menubar entries and global keyboard shortcuts. MenuBar.vue renders the
// dropdown; nothing here touches the DOM except the keydown listener.
import { undo, redo, selectAll, indentLess, indentMore } from "@codemirror/commands";
import { acceptCompletion, startCompletion } from "@codemirror/autocomplete";
import { openEmulator } from "../emulator.js";
import { useUiStore } from "../stores/ui.js";
import { bindingFor, bindingLabel, eventMatchesBinding, KEYBINDINGS } from "../keybindings.js";

export function useMenus(ctx) {
  const { store } = ctx;
  const ui = useUiStore();
  let controller = null;

  function about() {
    ctx.shell.shellWrite("note", `PySoup — a MicroPython IDE for the ESP32 in the browser.
Board: ${ui.status.workspace}
Serial shell: variables persist on the board between submissions.`);
  }

  function shortcuts() {
    ui.editorSettingsSection = "keybindings";
    ui.editorSettingsOpen = true;
  }

  const items = {
    file: [
      { label: "New file", keys: () => bindingLabel(store.editorSettings, "newFile"), action: () => ctx.tree.newFile() },
      { label: "Save", keys: () => bindingLabel(store.editorSettings, "save"), action: () => ctx.tree.save() },
      {
        label: "Download a copy",
        action: () => {
          const doc = ctx.editor.activeDoc();
          if (doc) ctx.editor.downloadDoc(doc);
        },
      },
      { rule: true },
      { label: () => (store.sdMounted ? "Unmount SD card" : "Mount SD card"), action: () => ctx.board.toggleSd() },
      { label: "SD card settings…", action: () => ctx.board.editSdSettings() },
      { label: "Refresh files", action: () => ctx.tree.refreshTree({ reload: true }) },
      { label: "Refresh serial ports", action: () => ctx.board.refreshPorts() },
    ],
    edit: [
      { label: "Undo", keys: () => bindingLabel(store.editorSettings, "undo"), action: () => store.view && undo(store.view) },
      { label: "Redo", keys: () => bindingLabel(store.editorSettings, "redo"), action: () => store.view && redo(store.view) },
      { rule: true },
      { label: "Select all", keys: () => bindingLabel(store.editorSettings, "selectAll"), action: () => store.view && selectAll(store.view) },
      { label: "Focus Shell", action: () => { ui.focusShellNonce += 1; } },
    ],
    view: [
      { label: "Editor settings…", action: () => { ui.editorSettingsSection = "editor"; ui.editorSettingsOpen = true; } },
      { rule: true },
      { label: "Toggle Shell", keys: () => bindingLabel(store.editorSettings, "toggleShell"), action: () => ctx.layout.toggleShell() },
      {
        label: () => (store.variablesVisible ? "Hide Variables panel" : "Show Variables panel"),
        keys: () => bindingLabel(store.editorSettings, "toggleVariables"),
        action: () => ctx.layout.toggleVariables(),
      },
      { label: "ESP32 device stats", action: () => ctx.board.setStatsOpen(true) },
      { rule: true },
      { label: "Refresh files", action: () => ctx.tree.refreshTree() },
      { label: "Save Shell log", action: () => ctx.shell.exportTranscript() },
      { label: "Clear Shell", action: () => ctx.shell.shellClear() },
    ],
    run: [
      { label: "Run current script", keys: () => bindingLabel(store.editorSettings, "run"), action: () => ctx.board.runScript() },
      { label: "Run selected code", keys: () => bindingLabel(store.editorSettings, "runSelection"), action: () => ctx.board.runScript(true) },
      { label: "Stop / restart backend", keys: () => bindingLabel(store.editorSettings, "stop"), action: () => ctx.board.stopRun() },
      { rule: true },
      { label: "ESP32 tools", action: () => ctx.board.openDeveloperTools() },
      { label: "MicroPython simulator", keys: () => bindingLabel(store.editorSettings, "openSimulator"), action: () => openEmulator() },
      { label: "Restart shell / soft-reboot board", keys: () => bindingLabel(store.editorSettings, "restart"), action: () => ctx.board.restartShell() },
    ],
    help: [
      { label: "MicroPython Guide", keys: () => bindingLabel(store.editorSettings, "openGuide"), action: () => ctx.guide.toggleGuide() },
      { label: "Keyboard shortcuts", action: shortcuts },
      { label: "About PySoup", action: about },
    ],
  };

  function handleShortcut(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("[data-keybinding-capture]")) return;
    const isTextInput = !!target?.closest("input, textarea, select");
    const editorFocused = !!store.view?.hasFocus;

    const actions = {
      run: () => ctx.board.runScript(false),
      runSelection: () => ctx.board.runScript(true),
      stop: () => ctx.board.stopRun(),
      restart: () => ctx.board.restartShell(),
      save: () => ctx.tree.save(),
      newFile: () => ctx.tree.newFile(),
      toggleShell: () => ctx.layout.toggleShell(),
      toggleVariables: () => ctx.layout.toggleVariables(),
      toggleSidebar: () => store.toggleSidebar(),
      openSimulator: () => openEmulator(),
      openGuide: () => ctx.guide.toggleGuide(),
      autocomplete: () => store.view && startCompletion(store.view),
      acceptCompletion: () => store.view && (acceptCompletion(store.view) || indentMore(store.view)),
      outdent: () => store.view && indentLess(store.view),
      undo: () => store.view && undo(store.view),
      redo: () => store.view && redo(store.view),
      selectAll: () => store.view && selectAll(store.view),
      definition: () => ctx.editor.navigateSymbol("definition"),
      references: () => ctx.editor.navigateSymbol("references"),
    };

    for (const definition of KEYBINDINGS) {
      if (definition.scope === "shell") continue;
      if (definition.scope === "editor" && !editorFocused) continue;
      if (isTextInput && !editorFocused && !["run", "stop", "restart"].includes(definition.id)) continue;
      if (!eventMatchesBinding(event, bindingFor(store.editorSettings, definition.id))) continue;
      const handled = actions[definition.id]?.();
      if (handled === false) continue;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
  }

  function mount() {
    controller?.abort();
    controller = new AbortController();
    document.addEventListener("keydown", handleShortcut, { capture: true, signal: controller.signal });
  }

  function dispose() {
    controller?.abort();
    controller = null;
  }

  return { mount, dispose, items };
}
