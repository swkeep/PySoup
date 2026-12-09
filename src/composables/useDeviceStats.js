//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Live ESP32 device statistics for the inspector panel. Polling only runs while
// the panel is open and no file transfer is using the REPL.
import { api, deviceHeaders } from "../lib/api.js";
import { formatSize } from "../lib/files.js";
import { useUiStore } from "../stores/ui.js";

export function useDeviceStats(ctx) {
  const { store } = ctx;
  const ui = useUiStore();
  let statsTimer = 0;
  let polling = false;

  function showStatBytes(value) {
    return Number.isFinite(value) ? formatSize(value) : "Unavailable";
  }

  function setStatsOpen(open) {
    ui.stats.open = open;
    clearInterval(statsTimer);
    if (open) {
      refreshDeviceStats();
      statsTimer = setInterval(refreshDeviceStats, 4000);
    }
  }

  async function refreshDeviceStats() {
    if (polling || !ui.stats.open) return;
    if (ui.transfer.visible) return;
    polling = true;
    const deviceId = store.activeDeviceId;
    ui.stats.note = "Reading live stats…";
    try {
      const stats = await api("/api/device-stats", { headers: deviceHeaders(deviceId) });
      if (deviceId !== store.activeDeviceId) return;
      ui.stats.serial = `${stats.port} · ${stats.baud} baud`;
      ui.stats.heapFree = showStatBytes(stats.heap_free);
      ui.stats.heapAlloc = showStatBytes(stats.heap_alloc);
      ui.stats.flashFree = showStatBytes(stats.flash_free);
      ui.stats.flashTotal = showStatBytes(stats.flash_total);
      ui.stats.cpu = Number.isFinite(stats.cpu_hz)
        ? `${(stats.cpu_hz / 1_000_000).toFixed(0)} MHz`
        : "Unavailable";
      ui.stats.note = `Updated ${new Date().toLocaleTimeString()}. Refreshes every 4 seconds.`;
    } catch (error) {
      ui.stats.note = error.message;
    } finally {
      polling = false;
    }
  }

  function dispose() {
    clearInterval(statsTimer);
  }

  return { setStatsOpen, refreshDeviceStats, dispose };
}
