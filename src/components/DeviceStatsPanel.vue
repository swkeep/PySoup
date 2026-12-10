<!--
                _
               | |
   _____      _| | _____  ___ _ __
  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
  \__ \\ V  V /|   <  __/  __/ |_) |
  |___/ \_/\_/ |_|\_\___|\___| .__/
                             | |
                             |_|
 https://github.com/swkeep
-->

<script setup>
import { computed } from 'vue';
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();
const selectedDevice = computed(() => {
  const id = ui.shellViewDeviceId || store.activeDeviceId;
  return store.devices.find((device) => device.id === id) || null;
});
const selectedStats = computed(() => selectedDevice.value?.connected
  ? ui.stats.byDevice.get(selectedDevice.value.id) || null
  : null);
const selectedDeviceLabel = computed(() => {
  const device = selectedDevice.value;
  if (!device) return 'No board selected';
  const address = device.transport === 'webrepl' ? (device.host || device.port) : device.port;
  return `${device.transport === 'webrepl' ? 'Wi-Fi' : 'USB'} · ${address}${device.connected ? '' : ' · disconnected'}`;
});
const statsNote = computed(() => {
  if (selectedDevice.value && !selectedDevice.value.connected) return 'The board selected in Shell is disconnected.';
  return selectedStats.value?.error || ui.stats.note;
});
</script>

<template>
  <section class="panel stats" id="device-stats" role="region" aria-label="ESP32 stats" v-show="ui.stats.open">
    <div class="panel-heading">
      <span>Stats <small class="stats__device">{{ selectedDeviceLabel }}</small></span>
      <div class="panel-heading__actions">
        <button class="icon icon--small" id="btn-refresh-stats" type="button" title="Refresh stats" aria-label="Refresh stats" @click="ctx.board.refreshDeviceStats">
          <i class="pi pi-refresh" aria-hidden="true"></i>
        </button>
        <button class="icon icon--small" id="btn-close-stats" type="button" title="Close stats" aria-label="Close stats" @click="ctx.board.setStatsOpen(false)">
          <i class="pi pi-times" aria-hidden="true"></i>
        </button>
      </div>
    </div>
    <div class="stats__body">
      <div class="stats__grid">
        <span class="stats__label">Serial</span><span class="stats__value" id="stats-serial">{{ selectedStats?.serial || '—' }}</span>
        <span class="stats__label">Heap free</span><span class="stats__value" id="stats-heap-free">{{ selectedStats?.heapFree || '—' }}</span>
        <span class="stats__label">Heap allocated</span><span class="stats__value" id="stats-heap-alloc">{{ selectedStats?.heapAlloc || '—' }}</span>
        <span class="stats__label">Storage free</span><span class="stats__value" id="stats-flash-free">{{ selectedStats?.flashFree || '—' }}</span>
        <span class="stats__label">Storage total</span><span class="stats__value" id="stats-flash-total">{{ selectedStats?.flashTotal || '—' }}</span>
        <span class="stats__label">CPU frequency</span><span class="stats__value" id="stats-cpu">{{ selectedStats?.cpu || '—' }}</span>
      </div>
      <div class="stats__note" id="stats-note">{{ statsNote }}</div>
    </div>
  </section>
</template>
