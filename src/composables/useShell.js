//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// ESP32 shell sessions and the Variables inspector data. Every connected board
// has its own output buffer, session and history, and each running session is
// polled independently. Switching the visible Shell never pauses the others,
// so output produced in the background is still there when you come back.
import { api, deviceHeaders, post } from "../lib/api.js";
import { downloadBlob } from "../lib/download.js";
import { useUiStore } from "../stores/ui.js";

export function useShell(ctx) {
  const { store } = ctx;
  const ui = useUiStore();
  const pollTimers = new Map();
  let sessionVarsFetch = null;

  // The device a shell action applies to: an explicit device when given, then
  // the Shell currently on screen, then the workbench's active board.
  function shellDeviceId(deviceId) {
    if (deviceId) return deviceId;
    if (ui.shellViewDeviceId && store.devices.some((item) => item.id === ui.shellViewDeviceId)) {
      return ui.shellViewDeviceId;
    }
    return store.activeDeviceId;
  }

  function shellWrite(kind, text, deviceId) {
    if (text === undefined || text === null || text === "") return;
    const id = shellDeviceId(deviceId);
    ui.addShellLine(id, kind, text.endsWith("\n") ? text : text + "\n");
  }

  function shellStreamWrite(text, deviceId) {
    if (!text) return;
    const id = shellDeviceId(deviceId);
    const displayText = String(text)
      .replace(/\r\n?/g, "\n")
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1A\x1C-\x1F\x7F]/g, "");
    if (!displayText) return;
    ui.appendShellText(id, displayText);
    const previous = store.shellFor(id)?.promptTail || "";
    const tail = (previous + displayText).slice(-240);
    const entry = store.updateShell(id, { promptTail: tail });
    if (entry?.sessionId) {
      ui.updateShellView(id, {
        inputType: /password[^\r\n]*[:>]\s*$/i.test(tail) ? "password" : "text",
      });
    }
  }

  function shellCommand(code, deviceId) {
    ui.addShellLine(shellDeviceId(deviceId), "command", code + "\n");
  }

  function shellClear() {
    const id = shellDeviceId();
    ui.clearShell(id);
  }

  function printResult(result, deviceId) {
    const id = shellDeviceId(deviceId);
    if (result.stdout) shellWrite("out", result.stdout.replace(/\n$/, ""), id);
    if (result.stderr) shellWrite("err", result.stderr.replace(/\n$/, ""), id);
    if (result.error) shellWrite("err", result.error.trimEnd(), id);
  }

  function setShellInteractive(deviceId, active) {
    const id = shellDeviceId(deviceId);
    ui.updateShellView(id, { interactive: active, inputType: "text" });
    if (!active) store.updateShell(id, { promptTail: "" });
  }

  // Point the Shell panel at another board; its buffered output and variables
  // are already maintained by its own poll loop.
  function viewShell(deviceId) {
    if (!deviceId) return null;
    ui.shellViewDeviceId = deviceId;
    const view = ui.ensureShellView(deviceId);
    ui.variables = ui.variablesByDevice.get(deviceId) || [];
    ui.variablesNote = ui.variablesNoteByDevice.get(deviceId) || "";
    return view;
  }

  function schedulePoll(deviceId, sessionId) {
    clearTimeout(pollTimers.get(deviceId));
    pollTimers.set(deviceId, setTimeout(() => pollShellSession(deviceId, sessionId), 150));
  }

  async function pollShellSession(deviceId, sessionId) {
    const current = store.shellFor(deviceId);
    if (!current || current.sessionId !== sessionId) return;
    try {
      const poll = await post(
        "/api/shell/poll",
        { session: sessionId, cursor: current.cursor },
        { headers: deviceHeaders(deviceId) },
      );
      // The session ended or the board was disconnected while we were away.
      const entry = store.shellFor(deviceId);
      if (!entry || entry.sessionId !== sessionId) return;
      if (poll.truncated) {
        shellWrite("note", "[earlier output trimmed while the program was producing output]", deviceId);
      }
      for (const chunk of poll.chunks || []) shellStreamWrite(chunk, deviceId);
      store.updateShell(deviceId, { cursor: poll.cursor || entry.cursor });
      if (poll.done) {
        store.updateShell(deviceId, { sessionId: "", promptTail: "" });
        setShellInteractive(deviceId, false);
        const result = poll.result || {};
        if (result.stderr) shellWrite("err", result.stderr.trimEnd(), deviceId);
        if (result.error) shellWrite("err", result.error.trimEnd(), deviceId);
        renderVariables(result.vars || [], "", deviceId);
        return;
      }
      schedulePoll(deviceId, sessionId);
    } catch (error) {
      const entry = store.shellFor(deviceId);
      if (entry && entry.sessionId === sessionId) {
        store.updateShell(deviceId, { sessionId: "", promptTail: "" });
        setShellInteractive(deviceId, false);
        shellWrite("err", `Shell session ended: ${error.message}`, deviceId);
      }
    }
  }

  async function completeInput(value, cursor = value.length, deviceId) {
    const id = shellDeviceId(deviceId);
    const before = value.slice(0, cursor);
    const aliasMatch = before.match(/^(\s*)([A-Za-z_]\w*)$/);
    if (aliasMatch) {
      const prefix = aliasMatch[2];
      const aliases = [...new Set((ui.savedShellCommands || [])
        .map((command) => command.alias)
        .filter((alias) => typeof alias === "string" && alias.startsWith(prefix)))];
      if (aliases.length === 1 && aliases[0] !== prefix) {
        const start = aliasMatch[1].length;
        return { value: value.slice(0, start) + aliases[0] + value.slice(cursor), cursor: start + aliases[0].length };
      }
      if (aliases.length > 1) shellWrite("note", aliases.join("   "), id);
      return null;
    }
    const match = before.match(/^(.*)\.([A-Za-z_]\w*)?$/);
    if (!match || !/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(match[1])) return null;

    try {
      const result = await post("/api/complete", { expr: match[1] }, { headers: deviceHeaders(id) });
      const prefix = match[2] || "";
      const names = (result.completions || [])
        .map((item) => item.name)
        .filter((name) => typeof name === "string" && name.startsWith(prefix));
      if (names.length === 1) {
        const start = cursor - prefix.length;
        return {
          value: value.slice(0, start) + names[0] + value.slice(cursor),
          cursor: start + names[0].length,
        };
      }
      if (names.length > 1) shellWrite("note", names.join("   "), id);
      return null;
    } catch (error) {
      shellWrite("err", `Shell completion failed: ${error.message}`, id);
      return null;
    }
  }

  function expandAlias(code) {
    const typed = String(code || "").trim();
    const command = (ui.savedShellCommands || []).find((item) => item.alias === typed);
    return command ? command.code : code;
  }

  function sendInput(line, deviceId) {
    const id = shellDeviceId(deviceId);
    const entry = store.shellFor(id);
    post("/api/shell/input", { session: entry?.sessionId || "", line }, { headers: deviceHeaders(id) })
      .catch((error) => shellWrite("err", error.message, id));
  }

  function submitCode(code, deviceId, { echoCommand = true } = {}) {
    const id = shellDeviceId(deviceId);
    const entry = id ? store.ensureShell(id) : null;
    if (!entry) {
      shellWrite("err", "Connect an ESP32 before running a Shell command.", id);
      return;
    }
    if (entry.sessionId) {
      sendInput(code, id);
      return;
    }
    if (entry.starting) return;
    entry.history.push(code);
    entry.historyIndex = entry.history.length;
    if (echoCommand) shellCommand(code, id);
    store.updateShell(id, { starting: true });
    return post("/api/shell/start", { code }, { headers: deviceHeaders(id) })
      .then((started) => {
        store.updateShell(id, { sessionId: started.session, cursor: 0 });
        setShellInteractive(id, true);
        pollShellSession(id, started.session);
      })
      .catch((error) => {
        shellWrite("err", error.message, id);
      })
      .finally(() => {
        store.updateShell(id, { starting: false });
      });
  }

  async function refreshSessionVars() {
    if (sessionVarsFetch) return sessionVarsFetch;
    sessionVarsFetch = api("/api/variables", { headers: deviceHeaders(store.activeDeviceId) })
      .then((data) => {
        if (Array.isArray(data.vars)) {
          store.sessionVars = data.vars;
          store.sessionVarsAt = Date.now();
        }
      })
      .catch(() => {})
      .finally(() => {
        sessionVarsFetch = null;
      });
    return sessionVarsFetch;
  }

  function renderVariables(vars, note = "", deviceId) {
    const id = shellDeviceId(deviceId);
    const list = Array.isArray(vars) ? vars : [];
    ui.variablesByDevice.set(id, list);
    ui.variablesNoteByDevice.set(id, note);
    if (id === shellDeviceId()) {
      ui.variables = list;
      ui.variablesNote = note;
    }
    if (id === store.activeDeviceId) {
      store.sessionVars = list;
      store.sessionVarsAt = Date.now();
    }
  }

  async function refreshVariables() {
    const id = shellDeviceId();
    try {
      const data = await api("/api/variables", { headers: deviceHeaders(id) });
      renderVariables(data.vars, "", id);
    } catch (error) {
      shellWrite("err", error.message, id);
    }
  }

  // Save the visible board's buffered Shell output as a plain-text log.
  function exportTranscript() {
    const id = shellDeviceId();
    const view = ui.ensureShellView(id);
    const device = store.devices.find((item) => item.id === id);
    const label = device
      ? (device.transport === "webrepl" ? `Wi-Fi ${device.host || device.port}` : `USB ${device.port}`)
      : "no board";
    const lines = view.lines.map((line) => {
      const text = String(line.text || "").replace(/\n$/, "");
      return line.kind === "command" ? `>>> ${text}` : text;
    });
    const stamp = new Date();
    const text = [
      "# PySoup Shell transcript",
      `# Device: ${label}`,
      `# Saved: ${stamp.toISOString()}`,
      "",
      ...lines,
      "",
    ].join("\n");
    const safe = (device?.host || device?.port || "board").replace(/[^A-Za-z0-9._-]+/g, "-");
    const suffix = stamp.toISOString().replace(/[:.]/g, "-").slice(0, 19);
    downloadBlob(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
      `pysoup-shell-${safe}-${suffix}.txt`,
    );
    shellWrite("note", `Shell transcript saved (${lines.length} lines).`, id);
  }

  function dispose() {
    for (const timer of pollTimers.values()) clearTimeout(timer);
    pollTimers.clear();
  }

  return {
    dispose,
    shellWrite,
    shellClear,
    printResult,
    renderVariables,
    refreshSessionVars,
    refreshVariables,
    completeInput,
    expandAlias,
    submitCode,
    sendInput,
    viewShell,
    exportTranscript,
  };
}
