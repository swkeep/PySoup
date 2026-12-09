//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Browser file download helper: creates a temporary object URL, triggers the
// download, then releases the URL.

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  // Keep the URL alive long enough for a large download (a full board backup)
  // to start; revoking too early can truncate it in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
