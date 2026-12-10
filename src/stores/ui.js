//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

import { defineStore } from "pinia";
let lineSeq = 0;
let modalSeq = 0;

const SHELL_WELCOME = "Run a MicroPython command here. When a program asks for input, type a response in the same field; use Stop to interrupt it.\n";

export const useUiStore = defineStore("ui", {
  state: () => ({
    // One rendered Shell per device, so switching shows that board's full
    // history instead of replacing it.
    shellViews: new Map(),
    shellViewDeviceId: "",
    shellHeight: 0,

    variables: [],
    variablesNote: "",
    variablesByDevice: new Map(),
    variablesNoteByDevice: new Map(),
    issuesByDoc: new Map(),

    status: {
      workspace: "not connected",
      file: "no file open",
      cursor: "Ln 1, Col 1",
    },

    transfer: {
      visible: false,
      title: "",
      path: "",
      percent: "",
      elapsed: "0.0s",
      indeterminate: true,
      progress: 0,
    },

    stats: {
      open: false,
      byDevice: new Map(),
      note: "Updates every 4 seconds while this panel is open.",
      serial: "—",
      heapFree: "—",
      heapAlloc: "—",
      flashFree: "—",
      flashTotal: "—",
      cpu: "—",
    },

    backgroundTasks: { open: false },

    guide: {
      open: false,
      query: "",
      frameUrl: "https://docs.micropython.org/en/latest/esp32/quickref.html",
    },

    editorSettingsOpen: false,
    editorSettingsSection: "editor",
    compileBusy: false,
    focusShellNonce: 0,
    modal: null,
    connectionPickerOpen: false,
    shellCommandsOpen: false,
    savedShellCommands: [],
    symbolPeek: null,

    reconnect: { visible: false, text: "" },

    devtools: {
      open: false,
      tab: "packages",
      status: "Connect an ESP32 MicroPython board to use these tools.",
      statusState: "",
      log: "",
      catalogError: "",
    },
  }),
  actions: {
    ensureShellView(deviceId) {
      let view = this.shellViews.get(deviceId);
      if (!view) {
        view = {
          lines: [{ id: ++lineSeq, kind: "note", text: SHELL_WELCOME, timestamp: Date.now() }],
          interactive: false,
          inputType: "text",
          input: "",
        };
        this.shellViews.set(deviceId, view);
      }
      return view;
    },
    updateShellView(deviceId, patch) {
      const view = this.ensureShellView(deviceId);
      Object.assign(view, patch);
      return view;
    },
    addShellLine(deviceId, kind, text) {
      if (text === undefined || text === null || text === "") return;
      this.ensureShellView(deviceId).lines.push({ id: ++lineSeq, kind, text, timestamp: Date.now() });
    },
    appendShellText(deviceId, text) {
      if (!text) return;
      const lines = this.ensureShellView(deviceId).lines;
      const last = lines[lines.length - 1];
      if (last && last.kind === "stream") last.text += text;
      else lines.push({ id: ++lineSeq, kind: "stream", text, timestamp: Date.now() });
    },
    clearShell(deviceId) {
      this.ensureShellView(deviceId).lines = [];
    },
    openModal(descriptor) {
      this.modal = { id: ++modalSeq, ...descriptor };
    },
    closeModal() {
      this.modal = null;
    },
    setDevToolStatus(message, state = "") {
      this.devtools.status = message;
      this.devtools.statusState = state;
    },
    setReconnect(visible, text = "") {
      this.reconnect = { visible, text };
    },
  },
});
