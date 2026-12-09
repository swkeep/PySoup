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
import { undo, redo, selectAll } from "@codemirror/commands";
import { openEmulator } from "../emulator.js";
import { useUiStore } from "../stores/ui.js";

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
    ctx.shell.shellWrite("note", `Shortcuts
F5            Run the current script on the board
Ctrl+Shift+Enter Run selected code on the board
F1            Open the MicroPython Guide for the name at the cursor
Shift+F5      Interrupt the board
Ctrl+S        Save to the ESP32
Ctrl+N        New file on the ESP32
Ctrl+Backtick Toggle the Shell
Ctrl+Alt+V    Show / hide the Variables panel
Ctrl+Alt+E    Open the MicroPython simulator
Ctrl+Shift+F5 Restart shell / soft-reboot ESP32
Ctrl+Space    Autocomplete at the cursor
Tab           Insert the selected completion
Shell Tab     Complete board object attributes
Ctrl+Z / Y    Undo / redo`);
  }

  const items = {
    file: [
      { label: "New file", keys: "Ctrl+N", action: () => ctx.tree.newFile() },
      { label: "Save", keys: "Ctrl+S", action: () => ctx.tree.save() },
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
      { label: "Undo", keys: "Ctrl+Z", action: () => store.view && undo(store.view) },
      { label: "Redo", keys: "Ctrl+Y", action: () => store.view && redo(store.view) },
      { rule: true },
      { label: "Select all", keys: "Ctrl+A", action: () => store.view && selectAll(store.view) },
      { label: "Focus Shell", keys: "Ctrl+`", action: () => { ui.focusShellNonce += 1; } },
    ],
    view: [
      { label: "Editor settings…", action: () => { ui.editorSettingsOpen = true; } },
      { rule: true },
      { label: "Toggle Shell", keys: "Ctrl+`", action: () => ctx.layout.toggleShell() },
      {
        label: () => (store.variablesVisible ? "Hide Variables panel" : "Show Variables panel"),
        keys: "Ctrl+Alt+V",
        action: () => ctx.layout.toggleVariables(),
      },
      { label: "ESP32 device stats", action: () => ctx.board.setStatsOpen(true) },
      { rule: true },
      { label: "Refresh files", action: () => ctx.tree.refreshTree() },
      { label: "Save Shell log", action: () => ctx.shell.exportTranscript() },
      { label: "Clear Shell", action: () => ctx.shell.shellClear() },
    ],
    run: [
      { label: "Run current script", keys: "F5", action: () => ctx.board.runScript() },
      { label: "Run selected code", keys: "Ctrl+Shift+Enter", action: () => ctx.board.runScript(true) },
      { label: "Stop / restart backend", keys: "Shift+F5", action: () => ctx.board.stopRun() },
      { rule: true },
      { label: "ESP32 tools", action: () => ctx.board.openDeveloperTools() },
      { label: "MicroPython simulator", keys: "Ctrl+Alt+E", action: () => openEmulator() },
      { label: "Restart shell / soft-reboot board", action: () => ctx.board.restartShell() },
    ],
    help: [
      { label: "MicroPython Guide", keys: "F1", action: () => ctx.guide.toggleGuide() },
      { label: "Keyboard shortcuts", action: shortcuts },
      { label: "About PySoup", action: about },
    ],
  };

  function handleShortcut(event) {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.shiftKey && event.key === "Enter" && store.view?.hasFocus) {
      event.preventDefault();
      ctx.board.runScript(true);
      return;
    }
    if (event.key === "F5") {
      event.preventDefault();
      if (mod && event.shiftKey) ctx.board.restartShell();
      else event.shiftKey ? ctx.board.stopRun() : ctx.board.runScript(false);
      return;
    }
    if (!mod) return;
    const key = event.key.toLowerCase();
    if (key === "v" && event.altKey) {
      event.preventDefault();
      ctx.layout.toggleVariables();
    } else if (key === "s") {
      event.preventDefault();
      ctx.tree.save();
    } else if (key === "n") {
      event.preventDefault();
      ctx.tree.newFile();
    } else if (key === "`") {
      event.preventDefault();
      ctx.layout.toggleShell();
    } else if (key === "b" && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      store.toggleSidebar();
    }
  }

  function mount() {
    controller?.abort();
    controller = new AbortController();
    document.addEventListener("keydown", handleShortcut, { signal: controller.signal });
  }

  function dispose() {
    controller?.abort();
    controller = null;
  }

  return { mount, dispose, items };
}
