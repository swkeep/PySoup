//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Small syntax-aware helpers over a CodeMirror EditorState.
import { syntaxTree } from "@codemirror/language";

export function insideStringOrComment(state, pos) {
  const node = syntaxTree(state).resolveInner(pos, -1);
  for (let current = node; current; current = current.parent) {
    if (/String|Comment/.test(current.name)) return true;
  }
  return false;
}

export function wordAt(state, position) {
  const line = state.doc.lineAt(position);
  const offset = position - line.from;
  const words = line.text.match(/[A-Za-z_]\w*/g) || [];
  let cursor = 0;
  for (const word of words) {
    const from = line.text.indexOf(word, cursor);
    const to = from + word.length;
    cursor = to;
    if (offset >= from && offset <= to) {
      return { name: word, from: line.from + from, to: line.from + to };
    }
  }
  return null;
}
