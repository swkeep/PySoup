//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

import { createPinia, defineStore } from "pinia";
import { markRaw } from "vue";
import sharedConfig from "../../shared/config.json";

export const pinia = createPinia();

const editorDefaults = {
  fontFamily: '"JetBrains Mono", "Fira Code", Consolas, monospace',
  fontSize: 15,
  theme: "dark",
};

let emulatorLineSeq = 0;

export const useWorkbenchStore = defineStore("workbench", {
  state: () => ({
    sidebarOpen: true,
    shellVisible: true,
    docs: new Map(),
    activeKey: null,
    treeRoot: [],
    treeLoading: new Set(),
    devices: [],
    activeDeviceId: "",
    deviceCurrentDirs: new Map(),
    ports: [],
    mipPackages: [],
    view: null,
    currentDir: "",
    running: false,
    runningDeviceId: "",
    editorSettings: { ...editorDefaults },
    selectedVar: null,

    shellHistory: [],
    historyIndex: -1,
    booted: false,
    deviceConnected: false,
    devicePort: "",
    deviceTransport: "",
    webreplAvailable: true,
    connectionBusy: false,
    connectionDialogOpen: false,
    portsRefreshing: false,
    shellSessionId: "",
    shellDeviceId: "",
    shellSessionCursor: 0,
    shellStarting: false,
    shellPromptTail: "",
    boardBackupRunning: false,
    sessionVars: [],
    sessionVarsAt: 0,

    // board and editor settings
    SD_ROOT: sharedConfig.sd.root,
    sdMounted: false,
    sdManaged: false,
    sdPins: { path: sharedConfig.sd.root, ...sharedConfig.sd.defaults },
    jediPending: 0,
    jediLastError: "",
    languageStatusInfo: null,

    attributeCache: new Map(),
    guideIndex: [],
    collapsedFolders: new Set(),
    treeChildren: new Map(),
    treeCacheMode: null,
    treeRefreshCount: 0,

    variablesVisible: true,
    detectedDeviceInfo: null,
    mipListLoaded: false,
    mipCatalogLoaded: false,
    mipCatalogLoading: false,
    mipCatalogPackages: [],
    devToolBusy: false,
    mipCustomPackages: [],
    buildWarned: false,

    // simulator states
    emulator: {
      inState: Array(8).fill(1), // Pull-up buttons start released.
      outState: Array(8).fill(0), // Driven output pins start low.
      adcValue: 32768,
      running: false,
      stopping: false,
      open: false,
      status: "Idle",
      fps: 0,
      console: [],
      syncedLabel: "",
      syncedLines: 0,
      stale: false,
    },
  }),
  actions: {
    toggleSidebar() {
      this.sidebarOpen = !this.sidebarOpen;
    },
    setShellVisible(visible) {
      this.shellVisible = visible;
    },
    setEditorView(view) {
      this.view = view ? markRaw(view) : null;
    },
    logEmulator(kind, text) {
      if (text === undefined || text === null || text === "") return;
      this.emulator.console.push({ id: ++emulatorLineSeq, kind, text: String(text) });
      if (this.emulator.console.length > 1500) {
        this.emulator.console.splice(0, this.emulator.console.length - 1500);
      }
    },
    clearEmulatorConsole() {
      this.emulator.console = [];
    },
  },
});
