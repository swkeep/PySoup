//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Live ESP32 device statistics for every connected board. Polling only runs
// while the panel is open and no file transfer is using a board's REPL.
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
    const devices = store.devices.filter((device) => device.connected);
    if (!devices.length) {
      ui.stats.note = "Connect an ESP32 to read device stats.";
      polling = false;
      return;
    }
    ui.stats.note = `Reading stats from ${devices.length} connected board${devices.length === 1 ? "" : "s"}…`;
    try {
      const results = await Promise.allSettled(devices.map(async (device) => {
        const values = await api("/api/device-stats", { headers: deviceHeaders(device.id) });
        return {
          serial: `${values.port} · ${values.baud} baud`,
          heapFree: showStatBytes(values.heap_free),
          heapAlloc: showStatBytes(values.heap_alloc),
          flashFree: showStatBytes(values.flash_free),
          flashTotal: showStatBytes(values.flash_total),
          cpu: Number.isFinite(values.cpu_hz) ? `${(values.cpu_hz / 1_000_000).toFixed(0)} MHz` : "Unavailable",
          error: "",
          updatedAt: Date.now(),
        };
      }));
      const byDevice = new Map(ui.stats.byDevice);
      let failed = 0;
      results.forEach((result, index) => {
        if (result.status === "fulfilled") byDevice.set(devices[index].id, result.value);
        else {
          failed += 1;
          byDevice.set(devices[index].id, {
            ...(byDevice.get(devices[index].id) || {}),
            error: result.reason?.message || "Could not read stats.",
          });
        }
      });
      ui.stats.byDevice = byDevice;
      ui.stats.note = `Updated ${new Date().toLocaleTimeString()} · ${devices.length - failed}/${devices.length} boards. Refreshes every 4 seconds.`;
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
