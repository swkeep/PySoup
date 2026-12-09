//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// ESP32 shell sessions and the Variables inspector data. Output and variables
// live in the UI store; ShellPanel.vue and VariablesPanel.vue render them.
import { api, deviceHeaders, post } from "../lib/api.js";
import { useUiStore } from "../stores/ui.js";

export function useShell(ctx) {
  const { store } = ctx;
  const ui = useUiStore();
  let sessionTimer = 0;
  let sessionVarsFetch = null;

  function shellWrite(kind, text) {
    if (text === undefined || text === null || text === "") return;
    ui.addShellLine(kind, text.endsWith("\n") ? text : text + "\n");
  }

  function shellStreamWrite(text) {
    if (!text) return;
    ui.appendShellText(text);
    store.shellPromptTail = (store.shellPromptTail + text).slice(-240);
    if (store.shellSessionId) {
      ui.shellInputType = /password[^\r\n]*[:>]\s*$/i.test(store.shellPromptTail) ? "password" : "text";
    }
  }

  function shellCommand(code) {
    ui.addShellLine("command", code + "\n");
  }

  function shellClear() {
    ui.clearShell();
    shellWrite("note", "Shell cleared. Variables are kept.");
  }

  function printResult(result) {
    if (result.stdout) shellWrite("out", result.stdout.replace(/\n$/, ""));
    if (result.stderr) shellWrite("err", result.stderr.replace(/\n$/, ""));
    if (result.error) shellWrite("err", result.error.trimEnd());
  }

  function setShellInteractive(active) {
    ui.shellInteractive = active;
    if (!active) {
      ui.shellInputType = "text";
      store.shellPromptTail = "";
    }
  }

  async function pollShellSession(sessionId) {
    if (sessionId !== store.shellSessionId) return;
    try {
      const poll = await post("/api/shell/poll", { session: sessionId, cursor: store.shellSessionCursor }, { headers: deviceHeaders(store.shellDeviceId) });
      if (poll.truncated) {
        shellWrite("note", "[earlier output trimmed while the program was producing output]");
      }
      for (const chunk of poll.chunks || []) shellStreamWrite(chunk);
      store.shellSessionCursor = poll.cursor || store.shellSessionCursor;
      if (poll.done) {
        store.shellSessionId = "";
        store.shellDeviceId = "";
        setShellInteractive(false);
        const result = poll.result || {};
        if (result.stderr) shellWrite("err", result.stderr.trimEnd());
        if (result.error) shellWrite("err", result.error.trimEnd());
        renderVariables(result.vars || []);
        return;
      }
      sessionTimer = setTimeout(() => pollShellSession(sessionId), 150);
    } catch (error) {
      store.shellSessionId = "";
      store.shellDeviceId = "";
      setShellInteractive(false);
      shellWrite("err", `Shell session ended: ${error.message}`);
    }
  }

  async function completeInput(value, cursor = value.length) {
    const before = value.slice(0, cursor);
    const match = before.match(/^(.*)\.([A-Za-z_]\w*)?$/);
    if (!match || !/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(match[1])) return null;

    try {
      const result = await post("/api/complete", { expr: match[1] }, { headers: deviceHeaders(store.shellSessionId ? store.shellDeviceId : store.activeDeviceId) });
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
      if (names.length > 1) shellWrite("note", names.join("   "));
      return null;
    } catch (error) {
      shellWrite("err", `Shell completion failed: ${error.message}`);
      return null;
    }
  }

  function sendInput(line) {
    post("/api/shell/input", { session: store.shellSessionId, line }, { headers: deviceHeaders(store.shellDeviceId) })
      .then(() => {
        shellWrite("note", "[input sent to running program]");
      })
      .catch((error) => shellWrite("err", error.message));
  }

  function submitCode(code) {
    if (store.shellSessionId) {
      sendInput(code);
      return;
    }
    if (store.shellStarting) return;
    store.shellHistory.push(code);
    store.historyIndex = store.shellHistory.length;
    shellCommand(code);
    store.shellStarting = true;
    store.shellDeviceId = store.activeDeviceId;
    post("/api/shell/start", { code }, { headers: deviceHeaders(store.shellDeviceId) })
      .then((started) => {
        store.shellSessionId = started.session;
        store.shellSessionCursor = 0;
        setShellInteractive(true);
        pollShellSession(store.shellSessionId);
      })
      .catch((error) => {
        store.shellDeviceId = "";
        shellWrite("err", error.message);
      })
      .finally(() => {
        store.shellStarting = false;
      });
  }

  function noteSessionVars(vars) {
    if (Array.isArray(vars)) {
      store.sessionVars = vars;
      store.sessionVarsAt = Date.now();
    }
  }

  function refreshSessionVars() {
    if (sessionVarsFetch) return sessionVarsFetch;
    sessionVarsFetch = api("/api/variables", { headers: deviceHeaders(store.shellSessionId ? store.shellDeviceId : store.activeDeviceId) })
      .then((data) => noteSessionVars(data.vars))
      .catch(() => {})
      .finally(() => {
        sessionVarsFetch = null;
      });
    return sessionVarsFetch;
  }

  function renderVariables(vars, note = "") {
    noteSessionVars(vars);
    ui.variables = vars || [];
    ui.variablesNote = note;
  }

  async function refreshVariables() {
    try {
      const data = await api("/api/variables", { headers: deviceHeaders(store.shellSessionId ? store.shellDeviceId : store.activeDeviceId) });
      renderVariables(data.vars);
    } catch (error) {
      shellWrite("err", error.message);
    }
  }

  function dispose() {
    clearTimeout(sessionTimer);
    store.shellSessionId = "";
    setShellInteractive(false);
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
    submitCode,
    sendInput,
  };
}
