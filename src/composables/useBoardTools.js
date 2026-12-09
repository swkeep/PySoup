//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// ESP32 tools dialog: MicroPython package catalog, /lib listing, board
// detection, and custom package shortcuts. Board connection state lives in
// useBoard; these actions only run while a board is connected.
import { api, deviceHeaders, post } from "../lib/api.js";
import { useUiStore } from "../stores/ui.js";

const MIP_CUSTOM_PACKAGES_KEY = "workbench.mipCustomPackages";

export function useBoardTools(ctx) {
  const { store } = ctx;
  const ui = useUiStore();

  try {
    const saved = JSON.parse(localStorage.getItem(MIP_CUSTOM_PACKAGES_KEY) || "[]");
    if (Array.isArray(saved)) {
      store.mipCustomPackages = [...new Set(saved.filter((item) => typeof item === "string" && item.trim()))];
    }
  } catch {
    // Custom package shortcuts are optional.
  }

  function saveMipCustomPackages() {
    try {
      localStorage.setItem(MIP_CUSTOM_PACKAGES_KEY, JSON.stringify(store.mipCustomPackages));
    } catch {
      // The list remains available for this session if storage is unavailable.
    }
  }

  function requireBoard() {
    if (store.deviceConnected) return true;
    ui.setDevToolStatus("Connect an ESP32 MicroPython board first.", "error");
    return false;
  }

  async function loadMipCatalog(refresh = false) {
    if (store.mipCatalogLoading || (store.mipCatalogLoaded && !refresh)) return;
    store.mipCatalogLoading = true;
    ui.devtools.catalogError = "";
    try {
      const result = await api(`/api/mip/catalog${refresh ? "?refresh=1" : ""}`);
      store.mipCatalogPackages = result.packages || [];
      store.mipCatalogLoaded = true;
      if (result.stale) ui.devtools.catalogError = "Refresh failed; showing the cached catalog.";
    } catch (error) {
      ui.devtools.catalogError = error.message;
    } finally {
      store.mipCatalogLoading = false;
    }
  }

  async function withDevTool(message, task, success) {
    if (!requireBoard()) return null;
    if (store.devToolBusy) return null;
    store.devToolBusy = true;
    const deviceId = store.activeDeviceId;
    ui.setDevToolStatus(message, "working");
    ui.devtools.log = "";
    try {
      const result = await task(deviceId);
      if (success) success(result);
      return result;
    } catch (error) {
      ui.setDevToolStatus(error.message, "error");
      return null;
    } finally {
      store.devToolBusy = false;
    }
  }

  function loadMipList() {
    return withDevTool("Listing files in /lib…", (deviceId) => post("/api/mip", { action: "list" }, { headers: deviceHeaders(deviceId) }), (result) => {
      store.mipListLoaded = true;
      store.mipPackages = result.packages || [];
      ui.setDevToolStatus(`${store.mipPackages.length} file(s) found in /lib.`, "success");
    });
  }

  function detectBoard() {
    return withDevTool("Detecting board and firmware…", (deviceId) => post("/api/device-info", {}, { headers: deviceHeaders(deviceId) }), (result) => {
      store.detectedDeviceInfo = result;
      ui.setDevToolStatus(`${result.framework || "Framework"} detected${result.machine ? ` · ${result.machine}` : ""}.`, "success");
    });
  }

  function activateDevToolTab(name) {
    ui.devtools.tab = name;
    if (name === "packages") {
      if (!store.mipCatalogLoaded) loadMipCatalog();
      if (!store.mipListLoaded && store.deviceConnected) loadMipList();
    }
    if (name === "device" && !store.detectedDeviceInfo && store.deviceConnected) detectBoard();
  }

  function openDeveloperTools() {
    if (!store.deviceConnected) {
      ctx.shell.shellWrite("note", "Connect an ESP32 MicroPython board before opening its tools.");
      return;
    }
    ui.devtools.open = true;
    activateDevToolTab("packages");
  }

  function closeDeveloperTools() {
    ui.devtools.open = false;
  }

  function installMipPackage(packageName, target = "") {
    const name = String(packageName || "").trim();
    if (!name) {
      ui.setDevToolStatus("Enter a package name or supported URL.", "error");
      return null;
    }
    return withDevTool(`Installing ${name}…`, async (deviceId) => {
      const options = { headers: deviceHeaders(deviceId) };
      const result = await post("/api/mip", { action: "install", package: name, target }, options);
      if (result.output) ui.devtools.log = result.output;
      store.mipListLoaded = false;
      const list = await post("/api/mip", { action: "list" }, options);
      store.mipListLoaded = true;
      store.mipPackages = list.packages || [];
      ui.setDevToolStatus(`${result.package || name} installed; /lib was refreshed.`, "success");
      return result;
    });
  }

  function addMipCustomPackage(packageName) {
    const entry = String(packageName || "").trim();
    if (!entry) {
      ui.setDevToolStatus("Enter a package name or custom URL to save.", "error");
      return;
    }
    if (!store.mipCustomPackages.includes(entry)) {
      store.mipCustomPackages.push(entry);
      saveMipCustomPackages();
    }
    ui.setDevToolStatus(`${entry} is saved for quick access.`, "success");
  }

  function removeMipCustomPackage(index) {
    store.mipCustomPackages.splice(index, 1);
    saveMipCustomPackages();
  }

  return {
    openDeveloperTools,
    closeDeveloperTools,
    activateDevToolTab,
    loadMipCatalog,
    loadMipList,
    installMipPackage,
    addMipCustomPackage,
    removeMipCustomPackage,
    detectBoard,
  };
}
