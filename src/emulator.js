//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

import { pinia, useWorkbenchStore } from "./stores/workbench.js";

const W = 128;
const H = 64;
const $ = (selector) => document.querySelector(selector);
const workbenchStore = useWorkbenchStore(pinia);

let worker = null;
let workerReady = false;
let frameCount = 0;
let stopTimer = 0;
let getActiveCode = () => "";
let getActiveLabel = () => "main.py";

const ON = (255 << 24) | (255 << 16) | (204 << 8) | 127; // rgba(127,204,255,255)
const OFF = 255 << 24; // rgba(0,0,0,255)

let screenLayer = null;

function getScreen() {
  if (screenLayer) return screenLayer;
  const canvas = $("#emu-screen");
  const ctx = canvas?.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(W, H);
  screenLayer = { ctx, img, d32: new Uint32Array(img.data.buffer) };
  return screenLayer;
}

function clearScreen() {
  const screen = getScreen();
  if (!screen) return;
  screen.d32.fill(OFF);
  screen.ctx.putImageData(screen.img, 0, 0);
}

function drawFrame(w, h, bytes) {
  const screen = getScreen();
  if (!screen || w > W || h > H) return;
  const nbytes = (w * h) >> 3;
  if (bytes.length < nbytes) return;
  for (let y = 0; y < h; y++) {
    const page = (y >> 3) * w;
    const bit = 1 << (y & 7);
    const row = y * w;
    for (let x = 0; x < w; x++) {
      screen.d32[row + x] = bytes[page + x] & bit ? ON : OFF;
    }
  }
  screen.ctx.putImageData(screen.img, 0, 0);
  frameCount++;
}

function log(kind, text) {
  if (text === undefined || text === null || text === "") return;
  workbenchStore.logEmulator(kind, String(text).replace(/\n$/, ""));
}

function clearConsole() {
  workbenchStore.clearEmulatorConsole();
}

function setStatus(text) {
  workbenchStore.emulator.status = text;
}

function sendInput() {
  worker?.postMessage({ type: "input", pins: Array.from(workbenchStore.emulator.inState), adc: workbenchStore.emulator.adcValue });
}

function finishRun(status) {
  clearTimeout(stopTimer);
  stopTimer = 0;
  workbenchStore.emulator.running = false;
  workbenchStore.emulator.stopping = false;
  setStatus(status);
}

function handleWorkerMessage(event) {
  const message = event.data || {};
  switch (message.type) {
    case "loading":
      setStatus("Loading MicroPython…");
      break;
    case "ready":
      workerReady = true;
      if (!workbenchStore.emulator.running) setStatus("Ready");
      break;
    case "stdout":
      log("out", message.text);
      break;
    case "stderr":
      log("err", message.text);
      break;
    case "frame":
      drawFrame(message.w, message.h, new Uint8Array(message.buffer));
      break;
    case "out":
      workbenchStore.emulator.outState[message.pin] = message.value ? 1 : 0;
      break;
    case "started":
      setStatus("Running…");
      break;
    case "done":
      log("note", "Program finished.");
      finishRun("Finished");
      break;
    case "stopped":
      log("note", "Stopped.");
      finishRun("Stopped");
      break;
    case "error":
      log("err", message.message);
      finishRun("Error");
      break;
    default:
      break;
  }
}

function createWorker() {
  const instance = new Worker(new URL("./micropython-worker.js", import.meta.url), {
    type: "module",
  });
  instance.onmessage = handleWorkerMessage;
  instance.onerror = (event) => {
    log("err", `Simulator worker failed: ${event.message || "unknown error"}`);
    finishRun("Error");
    instance.terminate();
    if (worker === instance) {
      worker = null;
      workerReady = false;
    }
  };
  return instance;
}

function ensureWorker() {
  if (!worker) {
    worker = createWorker();
    workerReady = false;
    sendInput();
  }
  return worker;
}

function setRunningUI(value) {
  workbenchStore.emulator.running = value;
}

function syncFromEditor() {
  const code = getActiveCode() || "";
  workbenchStore.emulator.syncedLabel = getActiveLabel() || "main.py";
  workbenchStore.emulator.syncedLines = code ? code.split("\n").length : 0;
  workbenchStore.emulator.stale = false;
  return code;
}

function markEditorChanged() {
  if (!workbenchStore.emulator.open || workbenchStore.emulator.running) return;
  workbenchStore.emulator.stale = true;
}

export function runEmulator(codeOverride, labelOverride) {
  if (workbenchStore.emulator.running) return;
  const code = codeOverride === undefined ? syncFromEditor() : String(codeOverride ?? "");
  if (codeOverride !== undefined) {
    workbenchStore.emulator.syncedLabel = labelOverride || getActiveLabel() || "main.py";
    workbenchStore.emulator.syncedLines = code ? code.split("\n").length : 0;
    workbenchStore.emulator.stale = false;
  }
  if (!code.trim()) {
    clearConsole();
    log("note", "Open a Python file in the editor first.");
    return;
  }
  clearConsole();
  clearScreen();
  frameCount = 0;
  setRunningUI(true);
  workbenchStore.emulator.stopping = false;
  setStatus("Running…");
  log("note", `>>> Run ${workbenchStore.emulator.syncedLabel}`);
  ensureWorker().postMessage({ type: "run", code });
}

export function stopEmulator() {
  if (!workbenchStore.emulator.running || workbenchStore.emulator.stopping) return;
  workbenchStore.emulator.stopping = true;
  setStatus("Stopping…");
  worker?.postMessage({ type: "stop" });
  clearTimeout(stopTimer);
  stopTimer = setTimeout(() => {
    if (!workbenchStore.emulator.running) return;
    worker?.terminate();
    worker = null;
    workerReady = false;
    log("note", "Stopped (interpreter restarted).");
    finishRun("Stopped");
  }, 300);
}

export function setEmulatorOpen(value) {
  workbenchStore.emulator.open = value;
  if (!value) {
    workbenchStore.emulator.fps = 0;
    return;
  }
  syncFromEditor();
  if (!workbenchStore.emulator.running) {
    const instance = ensureWorker();
    if (workerReady) setStatus("Ready");
    else instance.postMessage({ type: "boot" });
  }
}

export function openEmulator() {
  setEmulatorOpen(true);
}

export function notifyEditorChange() {
  markEditorChanged();
}

const KEYMAP = {
  ArrowUp: 0, ArrowDown: 1, ArrowLeft: 2, ArrowRight: 3,
  KeyW: 0, KeyS: 1, KeyA: 2, KeyD: 3,
  KeyZ: 4, Space: 4, Enter: 4,
  KeyX: 5,
};

function setInput(pin, value) {
  workbenchStore.emulator.inState[pin] = value;
  sendInput();
}

export function pressEmulatorKey(pin, pressed) {
  setInput(pin, pressed ? 0 : 1);
}

export function setEmulatorAdc(value) {
  const next = Number(value);
  if (!Number.isFinite(next)) return;
  workbenchStore.emulator.adcValue = Math.max(0, Math.min(65535, next));
  sendInput();
}

export function clearEmulatorConsole() {
  clearConsole();
}

function typingTarget(target) {
  return !!target?.closest?.("input, textarea, select, [contenteditable='true'], .cm-editor");
}

function bindKeyboardInput() {
  window.addEventListener("keydown", (event) => {
    if (!workbenchStore.emulator.open || typingTarget(event.target)) return;
    const pin = KEYMAP[event.code];
    if (pin === undefined) return;
    event.preventDefault();
    if (!event.repeat) setInput(pin, 0);
  });

  window.addEventListener("keyup", (event) => {
    if (!workbenchStore.emulator.open) return;
    const pin = KEYMAP[event.code];
    if (pin === undefined) return;
    event.preventDefault();
    setInput(pin, 1);
  });
}

export function initEmulator(options = {}) {
  if (options.getCode) getActiveCode = options.getCode;
  if (options.getLabel) getActiveLabel = options.getLabel;
  if (!$("#emu-drawer")) return;

  clearScreen();
  bindKeyboardInput();

  document.addEventListener("keydown", (event) => {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.altKey && event.code === "KeyE") {
      event.preventDefault();
      setEmulatorOpen(!workbenchStore.emulator.open);
      return;
    }
    if (event.key === "Escape" && workbenchStore.emulator.open) setEmulatorOpen(false);
  });

  let lastFrames = 0;
  let lastTime = performance.now();
  setInterval(() => {
    if (!workbenchStore.emulator.open) return;
    const now = performance.now();
    const dt = now - lastTime;
    if (dt < 400) return;
    const fps = Math.round(((frameCount - lastFrames) * 1000) / dt);
    workbenchStore.emulator.fps = fps > 0 ? fps : 0;
    lastFrames = frameCount;
    lastTime = now;
  }, 400);

  if (workbenchStore.emulator.stale) markEditorChanged();
}
