//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Shell visibility and the Variables panel preference. The layout itself is
// rendered by the components; only the persisted preference lives here.
const VARS_VISIBLE_KEY = "workbench.varsVisible";

export function useLayout(ctx) {
  const { store } = ctx;

  function setVariablesVisible(value) {
    store.variablesVisible = value;
    try {
      localStorage.setItem(VARS_VISIBLE_KEY, value ? "1" : "0");
    } catch {
      // Persisting the choice is optional.
    }
  }

  function toggleVariables() {
    setVariablesVisible(!store.variablesVisible);
  }

  function toggleShell() {
    store.setShellVisible(!store.shellVisible);
    if (store.shellVisible) store.view?.requestMeasure();
  }

  function mount() {
    try {
      store.variablesVisible = localStorage.getItem(VARS_VISIBLE_KEY) !== "0";
    } catch {
      // Private mode: the panel simply starts visible.
    }
    setVariablesVisible(store.variablesVisible);
    // On narrow screens the explorer is an overlay, so start with it closed.
    if (window.matchMedia("(max-width: 820px)").matches) store.sidebarOpen = false;
  }

  function dispose() {}

  return { mount, dispose, toggleShell, toggleVariables };
}
