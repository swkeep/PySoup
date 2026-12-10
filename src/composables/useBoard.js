//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// ESP32 connection state, serial ports/WebREPL, run/stop, SD-card mounting and
// startup. Transfers, device stats, and the ESP32 tools dialog live in their
// own composables; this module owns the board lifecycle.
import sharedConfig from "../../shared/config.json";
import { api, deviceHeaders, post, setActiveDeviceId } from "../lib/api.js";
import { boardStatusLabel } from "../lib/board.js";
import { useUiStore } from "../stores/ui.js";

const SD_SETTINGS_KEY = "workbench.sdSettings";
const SD_LIMITS = sharedConfig.sd.limits;
const SD_FREQ_STEP = sharedConfig.sd.freqStep;
const SD_DEFAULT_SETTINGS = { path: sharedConfig.sd.root, ...sharedConfig.sd.defaults };
const LAST_BOARD_KEY = "workbench.lastBoard";
const SAVED_BOARDS_KEY = "workbench.savedBoards";
const BACKEND_SESSION_KEY = "workbench.backendSession";

/* Shared with backend/config.py through shared/config.json, inlined at build
   time. The backend reads the same value at start-up, so a stale process is
   caught instead of silently keeping old transfer code. */
const UI_BUILD = sharedConfig.build;

export function useBoard(ctx, { transfer, stats }) {
  const { store } = ctx;
  const ui = useUiStore();
  let statusTimer = 0;
  const autoReconnectAttempts = new Map();

  try {
    const saved = JSON.parse(localStorage.getItem(SAVED_BOARDS_KEY) || "[]");
    const last = JSON.parse(localStorage.getItem(LAST_BOARD_KEY) || "null");
    store.savedBoards = Array.isArray(saved) ? saved : [];
    if (last && !store.savedBoards.some((item) => sameBoard(item, last))) store.savedBoards.unshift(last);
  } catch {
    store.savedBoards = [];
  }

  try {
    const stored = JSON.parse(localStorage.getItem(SD_SETTINGS_KEY) || "null");
    if (stored && typeof stored === "object") store.sdPins = { ...SD_DEFAULT_SETTINGS, ...stored };
  } catch {
    // Private mode: fall back to the defaults.
  }

  /* --------------------------------------------------------------- running */

  function setRunning(value) {
    store.running = value;
  }

  async function runScript(selectionOnly = false) {
    selectionOnly = selectionOnly === true;
    const doc = ctx.editor.activeDoc();
    if (!doc) return ctx.shell.shellWrite("note", "Open a file (or start a new one) before running.");
    if (store.running) return;
    let code = doc.content;
    if (selectionOnly) {
      const selection = store.view?.state.selection.main;
      if (!selection || selection.empty) {
        return ctx.shell.shellWrite("note", "Select some code in the editor before running the selection.");
      }
      code = store.view.state.sliceDoc(selection.from, selection.to);
      if (!code.trim()) return ctx.shell.shellWrite("note", "The selected code is empty.");
    }
    setRunning(true);
    const deviceId = doc.deviceId || store.activeDeviceId;
    store.runningDeviceId = deviceId;
    ctx.shell.shellWrite("note", `>>> Run ${selectionOnly ? "selection from " : ""}${doc.path || doc.label}`, deviceId);
    try {
      const result = await post("/api/run", { code, path: doc.path || "" }, { headers: deviceHeaders(deviceId) });
      ctx.shell.printResult(result, deviceId);
      ctx.shell.renderVariables(result.vars, "This run did not create any variables.", deviceId);
      ctx.shell.shellWrite("note", "Program finished on the ESP32.", deviceId);
    } catch (error) {
      ctx.shell.shellWrite("err", error.message, deviceId);
    } finally {
      setRunning(false);
      store.runningDeviceId = "";
    }
  }

  async function stopRun() {
    try {
      const target = store.runningDeviceId || store.runningShellDeviceId || store.activeDeviceId;
      await post("/api/stop", {}, { headers: deviceHeaders(target) });
      ctx.shell.shellWrite("note", "Interrupted the ESP32.");
      ctx.shell.renderVariables([], "Interrupt the board and evaluate something to see its variables.", target);
    } catch (error) {
      ctx.shell.shellWrite("err", error.message);
    } finally {
      setRunning(false);
    }
  }

  async function restartShell() {
    try {
      await post("/api/restart");
      ctx.shell.renderVariables([]);
      ctx.shell.shellWrite("note", "ESP32 restarted (soft reboot).");
    } catch (error) {
      ctx.shell.shellWrite("err", error.message);
    }
  }

  /* --------------------------------------------------------------- firmware */

  function pickFirmwareFile() {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".bin,application/octet-stream";
      input.addEventListener("change", () => resolve(input.files?.[0] || null), { once: true });
      input.addEventListener("cancel", () => resolve(null), { once: true });
      input.click();
    });
  }

  function bytesToBase64(bytes) {
    let binary = "";
    const chunk = 0x8000;
    for (let start = 0; start < bytes.length; start += chunk) {
      binary += String.fromCharCode(...bytes.subarray(start, start + chunk));
    }
    return btoa(binary);
  }

  async function flashFirmware() {
    const file = await pickFirmwareFile();
    if (!file) return;
    const defaultPort = store.deviceTransport === "serial"
      ? store.devicePort
      : (store.ports[0]?.device || "");
    if (!defaultPort) {
      ctx.shell.shellWrite("err", "Connect the ESP32 over USB serial before flashing firmware.");
      return;
    }
    const values = await ctx.dialogs.askFields(
      "Flash ESP32 firmware",
      `Write ${file.name} to the board's flash over USB serial. The board is disconnected from PySoup, flashed with esptool, and restarted. Do not unplug it while flashing.`,
      [
        { key: "port", label: "USB serial port", type: "text", value: defaultPort, required: true },
        { key: "address", label: "Flash address", type: "text", value: "0x0", required: true },
        { key: "baud", label: "Flash baud", type: "number", value: 460800, min: 9600, max: 921600 },
      ],
      "Flash"
    );
    if (!values) return;
    const port = values.port.trim();
    const address = values.address.trim();
    if (!/^0x[0-9a-f]{1,8}$/i.test(address)) {
      ctx.shell.shellWrite("err", "Flash address must look like 0x0.");
      return;
    }
    const device = store.devices.find((item) => item.transport === "serial" && item.port === port);
    if (device && (store.shellRunningOn(device.id)
      || (store.running && store.runningDeviceId === device.id))) {
      ctx.shell.shellWrite("note", "Stop the program on that board before flashing its firmware.");
      return;
    }

    transfer.showTransfer(`Flashing ${file.name}`, device?.id || "");
    ctx.shell.shellWrite("note", `Flashing ${file.name} to ${port} at ${address}. Do not unplug the board.`, device?.id);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!bytes.length) throw new Error("The selected firmware file is empty.");
      if (bytes.length > 16 * 1024 * 1024) throw new Error("Firmware images larger than 16 MB are not supported.");
      const result = await post("/api/firmware/flash", {
        port,
        address,
        baud: values.baud,
        filename: file.name,
        base64: bytesToBase64(bytes),
        reconnect: true,
      });
      applyStatus(result.status);
      rememberBoard({ transport: "serial", port });
      await refreshPorts();
      await ctx.tree.refreshTree({ reload: true });
      const flash = result.flash || {};
      const size = `${Math.max(1, Math.round((flash.bytes || bytes.length) / 1024))} KB`;
      ctx.shell.shellWrite("note", `Flashed ${flash.filename || file.name} (${size}) to ${port}.`);
      if (result.reconnected) {
        ctx.shell.shellWrite("note", `Reconnected to ${port} and re-indexed its files.`);
      } else if (result.reconnect_error) {
        ctx.shell.shellWrite("err", `Firmware was flashed, but reconnecting failed: ${result.reconnect_error}`);
      }
    } catch (error) {
      ctx.shell.shellWrite("err", `Firmware flash failed: ${error.message}`);
      try {
        applyStatus(await api("/api/status"));
        await refreshPorts();
      } catch {
        // Keep the last visible state if the backend is unavailable.
      }
    } finally {
      transfer.hideTransfer(400);
    }
  }

  /* --------------------------------------------------------------- status */

  function renderLanguageStatus(info = store.languageStatusInfo) {
    store.languageStatusInfo = info || store.languageStatusInfo;
  }

  function setConnectionBusy(active, message = "") {
    store.connectionBusy = active;
    if (active && message) ui.status.workspace = message;
  }

  function applyStatus(info) {
    if (!store.buildWarned && info.build !== UI_BUILD) {
      store.buildWarned = true;
      ctx.shell.shellWrite(
        "err",
        `The PySoup backend is running an older build (${info.build || "unknown"}). ` +
        `Restart the backend so it loads build ${UI_BUILD}.`
      );
    }
    renderLanguageStatus(info);
    store.webreplAvailable = info.webrepl !== false;
    store.devices = info.devices || store.devices || [];
    const selectedId = info.active_device_id || info.device?.id || "";
    store.activeDeviceId = selectedId;
    setActiveDeviceId(selectedId);
    store.currentDir = selectedId ? (store.deviceCurrentDirs.get(selectedId) || "/") : "";
    store.devicePort = info.device?.port || "";
    store.deviceTransport = info.device?.transport || "";
    store.deviceConnected = !!info.device?.connected;
    store.detectedDeviceInfo = info.device_info || null;
    if (!store.deviceConnected) {
      store.mipListLoaded = false;
      ui.devtools.open = false;
      ui.setDevToolStatus("Connect an ESP32 MicroPython board to use these tools.");
    }
    if (!store.devices.some((device) => device.connected) && ui.stats.open) stats.setStatsOpen(false);
    store.sdMounted = !!info.sd?.mounted;
    store.sdManaged = !!info.sd?.managed;
    store.SD_ROOT = info.sd?.path || store.sdPins.path || SD_DEFAULT_SETTINGS.path;

    ui.status.workspace = store.deviceConnected
      ? boardStatusLabel(store.devicePort, store.deviceTransport)
      : "not connected";
  }

  /* ------------------------------------------------------------- SD card */

  function saveSdSettings(values) {
    store.sdPins = { ...SD_DEFAULT_SETTINGS, ...values };
    try {
      localStorage.setItem(SD_SETTINGS_KEY, JSON.stringify(store.sdPins));
    } catch {
      // Persisting the wiring is optional.
    }
  }

  async function editSdSettings() {
    const path = await ctx.dialogs.ask(
      "SD card mount path",
      "Choose where PySoup should mount the card. Existing board mounts are detected automatically.",
      store.sdPins.path || SD_DEFAULT_SETTINGS.path,
      "Next"
    );
    if (!path) return;
    const values = await ctx.dialogs.askFields(
      "SD card wiring",
      "SPI bus and pins of the card reader on this board. Mounting uses them, and the sdcard.py SPI driver is uploaded to the board the first time.",
      [
        { key: "spi", label: "SPI bus", value: store.sdPins.spi, min: SD_LIMITS.spi[0], max: SD_LIMITS.spi[1] },
        { key: "sck", label: "SCK pin", value: store.sdPins.sck, min: SD_LIMITS.sck[0], max: SD_LIMITS.sck[1] },
        { key: "mosi", label: "MOSI pin", value: store.sdPins.mosi, min: SD_LIMITS.mosi[0], max: SD_LIMITS.mosi[1] },
        { key: "miso", label: "MISO pin", value: store.sdPins.miso, min: SD_LIMITS.miso[0], max: SD_LIMITS.miso[1] },
        { key: "cs", label: "CS pin", value: store.sdPins.cs, min: SD_LIMITS.cs[0], max: SD_LIMITS.cs[1] },
        { key: "freq", label: "Frequency (Hz)", value: store.sdPins.freq, min: SD_LIMITS.freq[0], max: SD_LIMITS.freq[1], step: SD_FREQ_STEP },
      ]
    );
    if (!values) return;
    values.path = path.startsWith("/") ? path : "/" + path;
    saveSdSettings(values);
    ctx.shell.shellWrite(
      "note",
      `SD card settings saved: mount path ${store.sdPins.path}, SPI ${store.sdPins.spi}, sck ${store.sdPins.sck}, mosi ${store.sdPins.mosi}, miso ${store.sdPins.miso}, cs ${store.sdPins.cs}, ${store.sdPins.freq} Hz.`
    );
  }

  function deviceSdState(deviceId) {
    const device = store.devices.find((item) => item.id === deviceId);
    return device?.sd || null;
  }

  function updateDeviceSd(deviceId, sd) {
    const device = store.devices.find((item) => item.id === deviceId);
    if (device) device.sd = { ...(device.sd || {}), ...sd };
    if (deviceId === store.activeDeviceId) {
      store.sdMounted = !!sd.mounted;
      store.sdManaged = !!sd.managed;
      if (sd.path) store.SD_ROOT = sd.path;
    }
  }

  async function toggleSd(deviceId = store.activeDeviceId) {
    if (!deviceId) {
      ctx.shell.shellWrite("note", "Connect an ESP32 before using its SD card.");
      return;
    }
    const sd = deviceSdState(deviceId) || { mounted: false, managed: false, path: store.sdPins.path };
    const root = sd.path || store.sdPins.path || SD_DEFAULT_SETTINGS.path;
    if (sd.mounted) {
      if (!sd.managed) {
        ctx.shell.shellWrite("note", `The board already has an SD card mounted at ${root}; it remains under board control.`);
        return;
      }
      if ([...store.docs.values()].some((doc) => doc.deviceId === deviceId && doc.path?.startsWith(root + "/") && ctx.editor.isDirty(doc))) {
        ctx.shell.shellWrite("err", "Save or close the changed SD card files before unmounting.");
        return;
      }
      if (!confirm("Unmount the SD card? Nothing is deleted; the files stay on the card.")) return;
      try {
        await post("/api/sd/unmount", {}, { headers: deviceHeaders(deviceId) });
        updateDeviceSd(deviceId, { mounted: false, managed: false, path: root });
        store.treeChildren.delete(`${deviceId}::${root}`);
        await ctx.tree.refreshDevice(deviceId);
        ctx.shell.shellWrite("note", "SD card unmounted.");
      } catch (error) {
        ctx.shell.shellWrite("err", "Could not unmount the SD card: " + error.message);
      }
      return;
    }
    transfer.showTransfer("Mounting SD card", deviceId);
    try {
      const result = await post("/api/sd/mount", store.sdPins, { headers: deviceHeaders(deviceId) });
      updateDeviceSd(deviceId, {
        mounted: !!result.mounted,
        managed: !!result.managed,
        path: result.path || root,
      });
      await ctx.tree.refreshDevice(deviceId);
      ctx.shell.shellWrite(
        "note",
        `SD card mounted at ${result.path || root} (${result.config}).${result.driver === "uploaded"
          ? " sdcard.py was uploaded to the board."
          : ""} It works like any folder: create, edit, rename, move and delete files there.`
      );
    } catch (error) {
      ctx.shell.shellWrite("err", error.message);
    } finally {
      transfer.hideTransfer(300);
    }
  }

  /* ------------------------------------------------------------ connections */

  function backendRestarted(session) {
    if (!session) return false;
    let previous = null;
    try {
      previous = sessionStorage.getItem(BACKEND_SESSION_KEY);
      sessionStorage.setItem(BACKEND_SESSION_KEY, session);
    } catch {
      return false;
    }
    return !!previous && previous !== session;
  }

  function rememberedBoard() {
    try {
      return JSON.parse(localStorage.getItem(LAST_BOARD_KEY) || "null");
    } catch {
      return null;
    }
  }

  function sameBoard(left, right) {
    if (!left || !right || left.transport !== right.transport) return false;
    return left.transport === "webrepl"
      ? String(left.host || "").toLowerCase() === String(right.host || "").toLowerCase()
        && Number(left.webrepl_port || 8266) === Number(right.webrepl_port || 8266)
      : String(left.port || "").toLowerCase() === String(right.port || "").toLowerCase();
  }

  function rememberBoard(board) {
    if (!board) return;
    try {
      localStorage.setItem(LAST_BOARD_KEY, JSON.stringify(board));
      store.savedBoards = [board, ...store.savedBoards.filter((item) => !sameBoard(item, board))];
      localStorage.setItem(SAVED_BOARDS_KEY, JSON.stringify(store.savedBoards));
    } catch {
      // Private mode or a full quota: remembering is optional.
    }
  }

  function forgetSavedBoard(board) {
    store.savedBoards = store.savedBoards.filter((item) => !sameBoard(item, board));
    try {
      localStorage.setItem(SAVED_BOARDS_KEY, JSON.stringify(store.savedBoards));
      if (sameBoard(rememberedBoard(), board)) localStorage.removeItem(LAST_BOARD_KEY);
    } catch {
      // Private mode: the saved list remains available for this session.
    }
  }

  function maybeOfferReconnect(info) {
    const board = rememberedBoard();
    const restarted = backendRestarted(info?.session);
    const isWebRepl = board?.transport === "webrepl";
    if (!restarted || info?.device?.connected || (isWebRepl ? !board?.host : !board?.port)) {
      ui.setReconnect(false);
      return;
    }
    ui.setReconnect(
      true,
      isWebRepl
        ? `Last board: ${board.host} over Wi-Fi. Re-enter its WebREPL password to reconnect.`
        : `Last board: ${board.port}. The backend restarted, so its serial session is closed.`
    );
  }

  async function refreshPorts() {
    if (store.portsRefreshing || store.connectionBusy || store.connectionDialogOpen) return [];
    store.portsRefreshing = true;
    try {
      const data = await api("/api/ports");
      store.ports = data.ports || [];
      if (data.error) ctx.shell.shellWrite("err", data.error);
      return store.ports;
    } catch (error) {
      ctx.shell.shellWrite("err", error.message);
      return [];
    } finally {
      store.portsRefreshing = false;
    }
  }

  async function chooseInterpreter(value) {
    if (!value || store.connectionBusy || store.connectionDialogOpen || store.treeRefreshCount > 0) return;
    const existing = store.devices.find((device) => device.transport === "serial" && device.port === value);
    if (existing) {
      const portInfo = store.ports.find((port) => port.device === existing.port);
      rememberBoard({ transport: "serial", port: existing.port, description: portInfo?.description || "" });
      return selectDevice(existing.id);
    }
    ui.setReconnect(false);
    setConnectionBusy(true, `Connecting to ${value}…`);
    try {
      const info = await post("/api/interpreter", { port: value, baud: sharedConfig.serialBaud });
      applyStatus(info);
      const portInfo = store.ports.find((port) => port.device === info.device.port);
      rememberBoard({ transport: "serial", port: info.device.port, description: portInfo?.description || "" });
      store.currentDir = "/";
      store.deviceCurrentDirs.set(store.activeDeviceId, "/");
      await ctx.tree.refreshTree({ reload: true });
      await ctx.editor.restoreDeviceTabs(store.activeDeviceId);
      ctx.shell.shellWrite("note", `Connected to ${info.device.port}. The Shell runs on the board over this serial port, board files are on the left, and Run sends this editor to the board.`);
    } catch (error) {
      ctx.shell.shellWrite("err", "Could not connect: " + error.message);
      try {
        applyStatus(await api("/api/status"));
        await ctx.tree.refreshTree();
      } catch {
        // Keep the previous connection state.
      }
    } finally {
      setConnectionBusy(false);
    }
  }

  async function retryRememberedSerial(device) {
    if (device.transport !== "serial" || store.connectionBusy || store.connectionDialogOpen) return;
    const saved = store.savedBoards.find((board) => board.transport === "serial" && board.port === device.port);
    if (!saved) return;
    const attempt = autoReconnectAttempts.get(device.id) || { count: 0, nextAt: 0, busy: false };
    if (attempt.busy || attempt.count >= 5 || Date.now() < attempt.nextAt) return;
    attempt.busy = true;
    attempt.nextAt = Date.now() + 3000;
    autoReconnectAttempts.set(device.id, attempt);
    try {
      const ports = await api("/api/ports");
      if (!(ports.ports || []).some((port) => port.device === device.port)) return;
      attempt.count += 1;
      const info = await post("/api/interpreter", { port: device.port, baud: sharedConfig.serialBaud });
      autoReconnectAttempts.delete(device.id);
      applyStatus(info);
      store.currentDir = "/";
      store.deviceCurrentDirs.set(store.activeDeviceId, "/");
      await ctx.tree.refreshTree({ reload: true });
      await ctx.editor.restoreDeviceTabs(store.activeDeviceId);
      ctx.shell.shellWrite("note", `Reconnected to ${device.port} automatically.`);
    } catch {
      if (attempt.count >= 5) {
        ctx.shell.shellWrite("note", `Could not reconnect to ${device.port} after 5 tries. Reconnect it from the device picker.`);
      }
    } finally {
      attempt.busy = false;
    }
  }

  async function connectWebRepl(defaultHost = "", defaultPort = 8266, suppliedValues = null) {
    if (store.connectionBusy || store.connectionDialogOpen || store.treeRefreshCount > 0) return;
    let values = suppliedValues;
    if (!values) {
      store.connectionDialogOpen = true;
      try {
        values = await ctx.dialogs.askFields(
          "Connect ESP32 over the local network",
          "Connect to the ESP32 using its IP address and WebREPL. The board must be connected to Wi-Fi, and your computer must be on the same local network (Wi-Fi or wired Ethernet).",
          [
            { key: "host", label: "ESP32 IP address or hostname", type: "text", value: defaultHost, placeholder: "192.168.1.50", required: true },
            { key: "webrepl_port", label: "WebREPL port", type: "number", value: defaultPort, min: 1, max: 65535 },
            { key: "password", label: "WebREPL password", type: "password", value: "", autocomplete: "current-password", required: true },
          ],
          "Connect"
        );
      } finally {
        store.connectionDialogOpen = false;
      }
    }
    if (!values) return;
    const host = values.host.trim();
    ui.setReconnect(false);
    setConnectionBusy(true, `Connecting to ${host} over Wi-Fi…`);
    try {
      const info = await post("/api/interpreter", {
        transport: "webrepl",
        host,
        webrepl_port: values.webrepl_port,
        password: values.password,
      });
      applyStatus(info);
      rememberBoard({ transport: "webrepl", host, webrepl_port: values.webrepl_port });
      store.currentDir = "/";
      store.deviceCurrentDirs.set(store.activeDeviceId, "/");
      await ctx.tree.refreshTree({ reload: true });
      await ctx.editor.restoreDeviceTabs(store.activeDeviceId);
      ctx.shell.shellWrite("note", `Connected to ${info.device.port}. The Shell, board files, Run, and Stop now use WebREPL over Wi-Fi.`);
    } catch (error) {
      ctx.shell.shellWrite("err", "Could not connect over Wi-Fi: " + error.message);
      try {
        applyStatus(await api("/api/status"));
        await ctx.tree.refreshTree();
      } catch {
        // Keep the current view if the backend itself is unavailable.
      }
    } finally {
      setConnectionBusy(false);
    }
  }

  function openConnectionPicker() {
    ui.connectionPickerOpen = true;
  }

  async function selectDevice(deviceId) {
    if (!deviceId || deviceId === store.activeDeviceId) return;
    try {
      const info = await post("/api/device/select", { device_id: deviceId });
      applyStatus(info);
      store.currentDir = store.deviceCurrentDirs.get(deviceId) || "/";
    } catch (error) {
      ctx.shell.shellWrite("err", `Could not switch device: ${error.message}`);
    }
  }

  function reconnectRememberedBoard() {
    const board = rememberedBoard();
    ui.setReconnect(false);
    if (board?.transport === "webrepl" && board.host) {
      connectWebRepl(board.host, board.webrepl_port || 8266);
    } else if (board?.port) {
      chooseInterpreter(board.port);
    }
  }

  function deviceLabel(device) {
    return device.transport === "webrepl"
      ? device.host || device.port
      : device.port;
  }

  async function disconnectDevice(deviceId = store.activeDeviceId, { confirm: ask = true } = {}) {
    if (!deviceId || store.connectionBusy || store.treeRefreshCount > 0) return;
    const device = store.devices.find((item) => item.id === deviceId);
    if (!device) return;
    if ((store.running && store.runningDeviceId === deviceId) || store.shellRunningOn(deviceId)) {
      ctx.shell.shellWrite("note", "Stop the running program before disconnecting from the board.");
      return;
    }
    const label = deviceLabel(device);
    if (ask && !confirm(`Disconnect from ${label}? Open tabs and unsaved edits are kept.`)) return;
    setConnectionBusy(true, `Disconnecting from ${label}…`);
    try {
      const info = await post("/api/disconnect", {}, { headers: deviceHeaders(deviceId) });
      applyStatus(info);
      await ctx.tree.refreshTree({ reload: true });
      ctx.shell.shellWrite("note", `Disconnected from ${label}. Open tabs and unsaved edits were kept.`);
    } catch (error) {
      ctx.shell.shellWrite("err", `Could not disconnect cleanly: ${error.message}`);
      try {
        const info = await api("/api/status");
        applyStatus(info);
        if (!info.devices?.some((item) => item.id === deviceId)) await ctx.tree.refreshTree();
      } catch {
        // Keep the last visible state if the backend is unavailable.
      }
    } finally {
      setConnectionBusy(false);
    }
  }

  function disconnectBoard() {
    return disconnectDevice(store.activeDeviceId, { confirm: false });
  }

  /* --------------------------------------------------------------- startup */

  async function boot() {
    let info = null;
    try {
      info = await api("/api/status");
      applyStatus(info);
    } catch (error) {
      ctx.shell.shellWrite("err", error.message);
    }
    await refreshPorts();
    await ctx.tree.refreshTree();
    for (const device of store.devices) await ctx.editor.restoreDeviceTabs(device.id);
    if (info) maybeOfferReconnect(info);
    setRunning(false);
    ctx.shell.refreshSessionVars();
    statusTimer = setInterval(async () => {
      try {
        const previousConnectedIds = new Set(store.devices.filter((device) => device.connected).map((device) => device.id));
        const status = await api("/api/status");
        const droppedIds = new Set((status.devices || [])
          .filter((device) => !device.connected && previousConnectedIds.has(device.id))
          .map((device) => device.id));
        applyStatus(status);
        for (const device of status.devices || []) {
          if (!device.connected && device.transport === "serial") void retryRememberedSerial(device);
          if (!device.connected && device.transport === "webrepl" && droppedIds.has(device.id)) {
            ui.setReconnect(true, `Wi-Fi board ${device.host || device.port} disconnected. Reconnect and enter its WebREPL password.`);
          }
          if (device.connected) autoReconnectAttempts.delete(device.id);
        }
      } catch { }
    }, 1500);
  }

  function dispose() {
    clearInterval(statusTimer);
    transfer.dispose();
    stats.dispose();
  }

  return {
    boot,
    dispose,
    setRunning,
    renderLanguageStatus,
    refreshPorts,
    chooseInterpreter,
    selectDevice,
    connectWebRepl,
    openConnectionPicker,
    forgetSavedBoard,
    disconnectBoard,
    disconnectDevice,
    reconnectRememberedBoard,
    flashFirmware,
    toggleSd,
    editSdSettings,
    runScript,
    stopRun,
    restartShell,
  };
}
