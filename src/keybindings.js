export const KEYBINDINGS = [
  { id: "run", label: "Run current file", group: "Run", scope: "workbench", defaultKey: "F5" },
  { id: "runSelection", label: "Run selected code", group: "Run", scope: "editor", defaultKey: "Ctrl+Shift+Enter" },
  { id: "stop", label: "Stop running code", group: "Run", scope: "workbench", defaultKey: "Shift+F5" },
  { id: "restart", label: "Restart shell / board", group: "Run", scope: "workbench", defaultKey: "Ctrl+Shift+F5" },
  { id: "save", label: "Save current file", group: "Files", scope: "workbench", defaultKey: "Ctrl+S" },
  { id: "newFile", label: "Create a new file", group: "Files", scope: "workbench", defaultKey: "Ctrl+N" },
  { id: "toggleShell", label: "Toggle Shell panel", group: "View", scope: "workbench", defaultKey: "Ctrl+Backtick" },
  { id: "toggleVariables", label: "Toggle Variables panel", group: "View", scope: "workbench", defaultKey: "Ctrl+Alt+V" },
  { id: "toggleSidebar", label: "Toggle file explorer", group: "View", scope: "workbench", defaultKey: "Ctrl+B" },
  { id: "openSimulator", label: "Open MicroPython simulator", group: "View", scope: "workbench", defaultKey: "Ctrl+Alt+E" },
  { id: "openGuide", label: "Open MicroPython guide", group: "Help", scope: "workbench", defaultKey: "F1" },
  { id: "autocomplete", label: "Trigger code completion", group: "Editor", scope: "editor", defaultKey: "Ctrl+Space" },
  { id: "acceptCompletion", label: "Accept completion / indent", group: "Editor", scope: "editor", defaultKey: "Tab" },
  { id: "outdent", label: "Outdent selection", group: "Editor", scope: "editor", defaultKey: "Shift+Tab" },
  { id: "undo", label: "Undo", group: "Editor", scope: "editor", defaultKey: "Ctrl+Z" },
  { id: "redo", label: "Redo", group: "Editor", scope: "editor", defaultKey: "Ctrl+Y" },
  { id: "selectAll", label: "Select all", group: "Editor", scope: "editor", defaultKey: "Ctrl+A" },
  { id: "definition", label: "Go to definition", group: "Editor", scope: "editor", defaultKey: "F12" },
  { id: "references", label: "Find references", group: "Editor", scope: "editor", defaultKey: "Shift+F12" },
  { id: "shellComplete", label: "Complete Shell command / alias", group: "Shell", scope: "shell", defaultKey: "Tab" },
  { id: "shellHistoryPrevious", label: "Previous Shell command", group: "Shell", scope: "shell", defaultKey: "ArrowUp" },
  { id: "shellHistoryNext", label: "Next Shell command", group: "Shell", scope: "shell", defaultKey: "ArrowDown" },
];

export function bindingFor(settings, id) {
  const definition = KEYBINDINGS.find((item) => item.id === id);
  return settings?.keybindings?.[id] || definition?.defaultKey || "";
}

export function formatEventBinding(event) {
  let key = event.key;
  if (["Control", "Shift", "Alt", "Meta"].includes(key)) return "";
  if (key === " ") key = "Space";
  else if (key === "`") key = "Backtick";
  else if (key.length === 1) key = key.toUpperCase();
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

export function eventMatchesBinding(event, binding) {
  if (!binding) return false;
  return formatEventBinding(event) === binding;
}

export function bindingLabel(settings, id) {
  return bindingFor(settings, id).replace("Backtick", "`");
}
