//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Provide/inject channel between the workbench controllers and the components.
// The key is a symbol so components can't accidentally read an unrelated value.
// The context shape is built once in useWorkbench():
// { store, $, dialogs, guide, shell, editor, tree, board, layout, menus }.
import { inject } from "vue";

export const WORKBENCH_KEY = Symbol("workbench");

export function injectWorkbench() {
  const ctx = inject(WORKBENCH_KEY);
  if (!ctx) throw new Error("Workbench context is missing; render the component inside WorkbenchView.");
  return ctx;
}
