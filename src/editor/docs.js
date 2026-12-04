//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// CodeMirror completion/tooltip info requires a real DOM node, so this is the
// one editor helper that builds markup directly.
export function infoNode(option) {
  const wrap = document.createElement("div");
  wrap.className = "completion-docs";
  const head = document.createElement("div");
  head.className = "completion-docs__head";
  const sig = document.createElement("code");
  sig.textContent = option.docSig || option.label;
  head.append(sig);
  const badge = document.createElement("span");
  badge.className = "completion-docs__badge";
  badge.textContent = option.docSource || option.detail || option.type || "MicroPython";
  head.append(badge);
  wrap.append(head);
  if (option.docText) {
    const text = document.createElement("p");
    text.textContent = option.docText;
    wrap.append(text);
  }
  if (option.docMeta) {
    const meta = document.createElement("div");
    meta.className = "completion-docs__meta";
    meta.textContent = option.docMeta;
    wrap.append(meta);
  }
  return wrap;
}
