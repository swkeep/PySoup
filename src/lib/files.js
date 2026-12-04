//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Path and size helpers shared by the workbench.

const BINARY_EXTENSIONS = ["mpy", "bin", "uf2", "hex", "png", "jpg", "jpeg", "gif", "webp", "ico", "pdf", "zip"];

export function formatSize(bytes) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

export function normalizePath(value) {
  const path = "/" + String(value).replace(/\\/g, "/").trim().replace(/^\/+/, "");
  const parts = path.split("/").filter(Boolean);
  if (!parts.length || parts.some((part) => part === "." || part === "..")) return null;
  return "/" + parts.join("/");
}

export function fileExtension(label) {
  return String(label || "").split(".").pop().toLowerCase();
}

export function isBinaryFile(label) {
  return BINARY_EXTENSIONS.includes(fileExtension(label));
}
