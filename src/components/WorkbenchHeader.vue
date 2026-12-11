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
import { computed, ref } from 'vue';
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';
import { boardAddress } from '../lib/board.js';
import { fileExtension } from '../lib/files.js';
import { runEmulator, setEmulatorOpen } from '../emulator.js';
import { bindingLabel } from '../keybindings.js';
import MenuBar from './MenuBar.vue';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();
const simulatorMenu = ref(null);
const keyLabel = (id) => bindingLabel(store.editorSettings, id);

const activeDoc = computed(() => store.docs.get(store.activeKey) || null);
const shellDeviceConnected = computed(() => {
  const shellId = ui.shellViewDeviceId;
  const deviceId = shellId && store.devices.some((device) => device.id === shellId)
    ? shellId
    : store.activeDeviceId;
  return !!store.devices.find((device) => device.id === deviceId)?.connected;
});
const compileVisible = computed(() => !!activeDoc.value
  && !activeDoc.value.binary
  && fileExtension(activeDoc.value.label) === 'py');
const programActive = computed(() => (store.running && store.runningDeviceId === store.activeDeviceId)
  || store.shellRunningOn(store.activeDeviceId));
const switching = computed(() => store.connectionBusy || store.connectionDialogOpen || store.treeRefreshCount > 0);
const runState = computed(() => (store.running || store.anyShellRunning ? 'Running…' : 'Ready'));
const runDeviceId = computed(() => activeDoc.value?.deviceId || store.activeDeviceId);
const editorSelection = () => store.view?.state.selection.main || null;
const editorCode = () => store.view?.state.doc.toString() ?? activeDoc.value?.content ?? '';
const runInSimulator = (selectionOnly = null) => {
  if (store.emulator.running || !activeDoc.value) return;
  const view = store.view;
  const selection = editorSelection();
  const runSelection = selectionOnly === null ? !!selection && !selection.empty : selectionOnly;
  if (runSelection && (!selection || selection.empty)) return;
  const code = runSelection && selection
    ? view.state.sliceDoc(selection.from, selection.to)
    : editorCode();
  const label = runSelection ? `${activeDoc.value.label} (selection)` : activeDoc.value.label;
  setEmulatorOpen(true);
  runEmulator(code, label);
  const options = simulatorMenu.value?.querySelector('details');
  if (options) options.open = false;
};

const connectionLabel = computed(() => (store.deviceConnected
  ? `${store.deviceTransport === 'webrepl' ? 'Wi-Fi' : 'USB'} · ${boardAddress(store.devicePort, store.deviceTransport) || store.devicePort}`
  : 'Connect'));
const connectionTitle = computed(() => (store.deviceConnected
  ? `Manage ESP32 connections · Connected to ${boardAddress(store.devicePort, store.deviceTransport) || store.devicePort}`
  : 'Find and connect to an ESP32 over USB or Wi-Fi'));
const disconnectTitle = computed(() => (programActive.value
  ? 'Stop the running program before disconnecting'
  : 'Disconnect from the ESP32'));

</script>

<template>
  <header class="header">
    <div class="header__group header__left">
      <MenuBar />
    </div>

    <div class="header__group header__right">
      <div class="header__device">
        <button
          class="connection-trigger"
          :class="{ 'connection-trigger--connected': store.deviceConnected }"
          id="btn-connections"
          type="button"
          :title="connectionTitle"
          aria-label="Manage ESP32 connections"
          :disabled="switching"
          @click="ctx.board.openConnectionPicker"
        >
          <i :class="store.deviceConnected ? 'pi pi-check-circle' : 'pi pi-plug'" aria-hidden="true"></i>
          <span>{{ connectionLabel }}</span>
          <i class="pi pi-chevron-down" aria-hidden="true"></i>
        </button>
        <button
          class="icon icon--disconnect"
          id="btn-disconnect"
          type="button"
          :title="disconnectTitle"
          aria-label="Disconnect from the ESP32"
          :hidden="!store.deviceConnected"
          :disabled="switching || programActive"
          @click="ctx.board.disconnectBoard"
        >
          <i class="pi pi-power-off" aria-hidden="true"></i>
        </button>
      </div>
      <span class="header__separator"></span>
      <div class="header__file-actions">
        <button
          class="icon"
          id="btn-compile-mpy"
          type="button"
          title="Compile current Python file to .mpy"
          aria-label="Compile to .mpy"
          :hidden="!compileVisible"
          :disabled="ui.compileBusy"
          @click="ctx.editor.compileMpy"
        >
          <i class="pi pi-file-export" aria-hidden="true"></i>
        </button>
      </div>
      <span class="header__separator"></span>
      <div class="header__run-actions">
        <span class="run-state" id="run-state" :class="{ 'run-state--busy': store.running || store.anyShellRunning }">{{ runState }}</span>
        <button
          class="icon icon--play"
          id="btn-run"
          :title="`Run the full current file, including unsaved changes (${keyLabel('run')})`"
          :aria-label="`Run the full current file (${keyLabel('run')})`"
          :disabled="store.running || store.shellRunningOn(runDeviceId) || !store.activeKey"
          @click="ctx.board.runScript()"
        >
          <i class="pi pi-play" aria-hidden="true"></i>
        </button>
        <div class="simulator-run-menu" ref="simulatorMenu">
          <button
            class="icon simulator-run-menu__trigger"
            id="btn-run-simulator"
            type="button"
            title="Run selected code in the MicroPython simulator, or the full file when nothing is selected"
            aria-label="Run selected code in the simulator, or the full file when nothing is selected"
            :disabled="store.emulator.running || !activeDoc"
            @click="runInSimulator()"
          >
            <i class="pi pi-desktop" aria-hidden="true"></i>
          </button>
          <details class="simulator-run-menu__options">
            <summary class="icon" title="Choose simulator run target" aria-label="Choose simulator run target">
              <i class="pi pi-chevron-down" aria-hidden="true"></i>
            </summary>
            <div class="simulator-run-menu__popover">
              <button type="button" :disabled="store.emulator.running || !activeDoc" @click="runInSimulator(false)">
                <i class="pi pi-file" aria-hidden="true"></i><span>Run file in simulator</span>
              </button>
              <button type="button" :disabled="store.emulator.running || !activeDoc" @click="runInSimulator(true)">
                <i class="pi pi-highlighter" aria-hidden="true"></i><span>Run selection in simulator</span>
              </button>
              <p>Select code in the editor to enable selection runs.</p>
            </div>
          </details>
        </div>
        <button
          class="icon icon--stop"
          id="btn-stop"
          :title="`Stop execution (${keyLabel('stop')})`"
          :disabled="!store.running && !store.anyShellRunning"
          @click="ctx.board.stopRun"
        >
          <i class="pi pi-stop" aria-hidden="true"></i>
        </button>
      </div>
      <span class="header__separator"></span>
      <div class="header__utilities">
        <button
          class="icon"
          id="btn-dev-tools"
          type="button"
          title="ESP32 tools: packages and device details"
          aria-label="Open ESP32 tools"
          :disabled="!shellDeviceConnected"
          @click="ctx.board.openDeveloperTools"
        >
          <i class="pi pi-cog" aria-hidden="true"></i>
        </button>
        <button
          class="icon"
          id="btn-device-stats"
          type="button"
          title="Show current ESP32 stats"
          aria-label="Show current ESP32 stats"
          :disabled="!store.deviceConnected"
          @click="ctx.board.setStatsOpen(!ui.stats.open)"
        >
          <i class="pi pi-chart-bar" aria-hidden="true"></i>
        </button>
        <button
          class="icon"
          id="btn-background-tasks"
          type="button"
          title="Show cooperative background tasks"
          aria-label="Show cooperative background tasks"
          :aria-expanded="ui.backgroundTasks.open"
          :disabled="!store.deviceConnected"
          @click="ui.backgroundTasks.open = !ui.backgroundTasks.open"
        >
          <i class="pi pi-list" aria-hidden="true"></i>
        </button>
        <button
          class="icon"
          id="btn-guide"
          type="button"
          :title="`Open Guide (${keyLabel('openGuide')})`"
          :aria-label="`Open Guide (${keyLabel('openGuide')})`"
          :aria-expanded="ui.guide.open"
          @click="ctx.guide.toggleGuide"
        >
          <i class="pi pi-book" aria-hidden="true"></i>
        </button>
        <button
          class="icon"
          id="btn-emu"
          type="button"
          :title="`MicroPython simulator (${keyLabel('openSimulator')})`"
          aria-label="Open MicroPython simulator"
          :aria-expanded="store.emulator.open"
          :class="{ 'icon--active': store.emulator.open }"
          @click="setEmulatorOpen(!store.emulator.open)"
        >
          <i class="pi pi-desktop" aria-hidden="true"></i>
        </button>
        <button
          class="icon"
          id="btn-restart"
          :title="`Restart the Python shell / soft-reboot the board (${keyLabel('restart')})`"
          @click="ctx.board.restartShell"
        >
          <i class="pi pi-replay" aria-hidden="true"></i>
        </button>
      </div>
    </div>
  </header>
</template>
