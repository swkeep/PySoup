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

export const useUiStore = defineStore("ui", {
  state: () => ({
    shellLines: [{
      id: ++lineSeq,
      kind: "note",
      text: "Run a MicroPython command here. When a program asks for input, type a response in the same field; use Stop to interrupt it.\n",
    }],
    shellInteractive: false,
    shellInputType: "text",
    shellHeight: 0,

    variables: [],
    variablesNote: "",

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
      note: "Updates every 4 seconds while this panel is open.",
      serial: "—",
      heapFree: "—",
      heapAlloc: "—",
      flashFree: "—",
      flashTotal: "—",
      cpu: "—",
    },

    guide: {
      open: false,
      query: "",
      frameUrl: "https://docs.micropython.org/en/latest/esp32/quickref.html",
    },

    editorSettingsOpen: false,
    compileBusy: false,
    focusShellNonce: 0,
    modal: null,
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
    addShellLine(kind, text) {
      if (text === undefined || text === null || text === "") return;
      this.shellLines.push({ id: ++lineSeq, kind, text });
    },
    appendShellText(text) {
      if (!text) return;
      const last = this.shellLines[this.shellLines.length - 1];
      if (last && last.kind === "stream") last.text += text;
      else this.shellLines.push({ id: ++lineSeq, kind: "stream", text });
    },
    clearShell() {
      this.shellLines = [];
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
