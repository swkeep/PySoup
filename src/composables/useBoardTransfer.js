//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Transfer overlay polling. This is presentation-only: the UI store holds the
// progress the overlay renders, and the timer never owns board state.
import { api, deviceHeaders } from "../lib/api.js";
import { useUiStore } from "../stores/ui.js";

export function useBoardTransfer() {
  const ui = useUiStore();
  let transferStart = 0;
  let transferTimer = 0;
  let transferHideTimer = 0;
  let polling = false;
  let targetDeviceId = "";

  function showTransfer(title, deviceId = "") {
    clearTimeout(transferHideTimer);
    clearInterval(transferTimer);
    ui.transfer = {
      visible: true,
      title,
      path: "",
      percent: "",
      elapsed: "0.0s",
      indeterminate: true,
      progress: 0,
    };
    transferStart = Date.now();
    targetDeviceId = deviceId;
    transferTimer = setInterval(pollTransfer, 180);
    pollTransfer();
  }

  async function pollTransfer() {
    if (!ui.transfer.visible || polling) return;
    polling = true;
    ui.transfer.elapsed = ((Date.now() - transferStart) / 1000).toFixed(1) + "s";
    try {
      const state = await api("/api/transfer", { headers: deviceHeaders(targetDeviceId) });
      if (!state.active) return;
      ui.transfer.path = state.path || "";
      if (state.total > 0) {
        const percent = Math.min(99, Math.round((state.done / state.total) * 100));
        ui.transfer.indeterminate = false;
        ui.transfer.progress = percent;
        ui.transfer.percent = percent + "%";
      }
    } catch {
      // Progress is best effort; the transfer itself reports its own errors.
    } finally {
      polling = false;
    }
  }

  function hideTransfer(minMs = 0) {
    const wait = Math.max(0, minMs - (Date.now() - transferStart));
    clearTimeout(transferHideTimer);
    transferHideTimer = setTimeout(() => {
      clearInterval(transferTimer);
      ui.transfer.visible = false;
      ui.transfer.indeterminate = true;
    }, wait);
  }

  function dispose() {
    clearInterval(transferTimer);
    clearTimeout(transferHideTimer);
  }

  return { showTransfer, hideTransfer, dispose };
}
