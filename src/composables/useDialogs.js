//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Promise-based modal helpers. The dialog itself is rendered by
// WorkbenchModals.vue; this composable only queues it and resolves the caller.
import { useUiStore } from "../stores/ui.js";

export function useDialogs() {
  const ui = useUiStore();
  let pending = null;

  function open(descriptor) {
    return new Promise((resolve) => {
      pending = resolve;
      ui.openModal(descriptor);
    });
  }

  function ask(title, description, initial, okLabel = "Create") {
    return open({ title, description, initial, okLabel });
  }

  function askFields(title, description, fields, okLabel = "Save") {
    return open({ title, description, fields, okLabel });
  }

  function finish(value) {
    ui.closeModal();
    const resolve = pending;
    pending = null;
    if (resolve) resolve(value);
  }

  return { ask, askFields, finish };
}
