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
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';

const ui = useUiStore();
const ctx = injectWorkbench();
</script>

<template>
  <section class="panel stats" id="device-stats" role="region" aria-label="ESP32 stats" v-show="ui.stats.open">
    <div class="panel-heading">
      <span>ESP32 Stats</span>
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
        <span class="stats__label">Serial</span><span class="stats__value" id="stats-serial">{{ ui.stats.serial }}</span>
        <span class="stats__label">Heap free</span><span class="stats__value" id="stats-heap-free">{{ ui.stats.heapFree }}</span>
        <span class="stats__label">Heap allocated</span><span class="stats__value" id="stats-heap-alloc">{{ ui.stats.heapAlloc }}</span>
        <span class="stats__label">Storage free</span><span class="stats__value" id="stats-flash-free">{{ ui.stats.flashFree }}</span>
        <span class="stats__label">Storage total</span><span class="stats__value" id="stats-flash-total">{{ ui.stats.flashTotal }}</span>
        <span class="stats__label">CPU frequency</span><span class="stats__value" id="stats-cpu">{{ ui.stats.cpu }}</span>
      </div>
      <div class="stats__note" id="stats-note">{{ ui.stats.note }}</div>
    </div>
  </section>
</template>
