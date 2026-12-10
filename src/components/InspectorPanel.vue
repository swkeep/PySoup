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
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';
import VariablesPanel from './VariablesPanel.vue';
import DeviceStatsPanel from './DeviceStatsPanel.vue';
import BackgroundTasksPanel from './BackgroundTasksPanel.vue';

const store = useWorkbenchStore();
const ui = useUiStore();
</script>

<template>
  <aside class="inspector" :class="{ 'inspector--background-tasks-open': ui.backgroundTasks.open }" id="inspector" v-show="store.variablesVisible || ui.stats.open || ui.backgroundTasks.open">
    <VariablesPanel />
    <DeviceStatsPanel />
    <BackgroundTasksPanel />
  </aside>
</template>
