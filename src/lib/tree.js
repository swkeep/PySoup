//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Pure helpers shared by the file explorer components.

export function fileIconKind(name) {
  if (name.endsWith(".py")) return "python";
  if (name.endsWith(".txt") || name.endsWith(".md")) return "text";
  if (/\.(json|csv|toml|ini|cfg)$/i.test(name)) return "data";
  return "";
}

export function sortNodes(nodes) {
  const unique = new Map();
  for (const node of nodes || []) {
    const path = String(node.path || "").replace(/\\/g, "/").replace(/\/+$/, "") || "/";
    // Device groups intentionally share the virtual path "/"; scoped tree
    // keys keep each connected board visible as a distinct root.
    const key = node.treeKey || path;
    if (!unique.has(key)) unique.set(key, node);
  }
  return [...unique.values()].sort(
    (a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name)
  );
}
