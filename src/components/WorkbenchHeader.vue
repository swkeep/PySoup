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
import { setEmulatorOpen } from '../emulator.js';
import MenuBar from './MenuBar.vue';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();
const serialToConnect = ref('');

const activeDoc = computed(() => store.docs.get(store.activeKey) || null);
const compileVisible = computed(() => !!activeDoc.value
  && !activeDoc.value.binary
  && fileExtension(activeDoc.value.label) === 'py');
const programActive = computed(() => (store.running && store.runningDeviceId === store.activeDeviceId)
  || store.shellRunningOn(store.activeDeviceId));
const switching = computed(() => store.connectionBusy || store.connectionDialogOpen || store.treeRefreshCount > 0);
const runState = computed(() => (store.running ? 'Running…' : 'Ready'));

const portOptions = computed(() => {
  const options = store.ports.map((port) => ({
    value: port.device,
    label: `ESP32 · ${port.device}${port.description && port.description !== 'n/a' ? ` — ${port.description}` : ''}`,
  }));
  if (store.devicePort && !options.some((option) => option.value === store.devicePort)) {
    // Keep the connected board selected even if its port is not enumerated right now.
    options.push({
      value: store.devicePort,
      label: `ESP32 · ${store.devicePort}${store.deviceTransport === 'webrepl' ? '' : ' (not detected)'}`,
    });
  }
  return options;
});
const portPlaceholder = computed(() => (store.ports.length
  ? 'Select USB serial board'
  : 'No USB serial ports found'));

const boardDotTitle = computed(() => (store.deviceConnected
  ? `Connected: ${boardAddress(store.devicePort, store.deviceTransport) || store.devicePort}`
  : 'No ESP32 connected'));
const webreplTitle = computed(() => (!store.webreplAvailable
  ? 'Install backend requirements to enable WebREPL Wi-Fi connections'
  : 'Connect to an ESP32 over Wi-Fi with WebREPL'));
const disconnectTitle = computed(() => (programActive.value
  ? 'Stop the running program before disconnecting'
  : 'Disconnect from the ESP32'));

function choosePort(event) {
  const port = event.target.value;
  serialToConnect.value = '';
  ctx.board.chooseInterpreter(port);
}

function switchDevice(event) {
  ctx.board.selectDevice(event.target.value);
}
</script>

<template>
  <header class="header">
    <div class="header__group header__left">
      <MenuBar />
    </div>

    <div class="header__group header__right">
      <div class="header__device">
        <select
          v-if="store.devices.length"
          id="active-device"
          class="device-switcher"
          :value="store.activeDeviceId"
          aria-label="Active ESP32 device"
          title="Switch the active ESP32; other connections stay available"
          @change="switchDevice"
        >
          <option v-for="device in store.devices" :key="device.id" :value="device.id">
            {{ device.transport === 'webrepl' ? `Wi-Fi · ${device.host || device.port}` : `USB · ${device.port}` }}
          </option>
        </select>
        <div class="port-select port-select--interpreter" title="Choose an ESP32 USB serial port">
          <span
            class="header__board-status"
            id="board-dot"
            :class="{ 'header__board-status--connected': store.deviceConnected }"
            :title="boardDotTitle"
          ></span>
          <select id="interpreter" v-model="serialToConnect" :disabled="switching" @change="choosePort">
            <option value="" disabled>{{ portPlaceholder }}</option>
            <option v-for="option in portOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
          <i class="pi pi-chevron-down chevron" aria-hidden="true"></i>
          <button
            class="port-select__refresh"
            id="btn-ports"
            type="button"
            :class="{ 'port-select__refresh--spinning': store.portsRefreshing }"
            :disabled="switching || store.portsRefreshing"
            :title="store.portsRefreshing ? 'Refreshing USB serial ports…' : 'Refresh USB serial ports'"
            aria-label="Refresh serial ports"
            :aria-busy="store.portsRefreshing"
            @click="ctx.board.refreshPorts"
          >
            <i class="pi pi-refresh" aria-hidden="true"></i>
          </button>
        </div>
        <button
          class="icon"
          id="btn-webrepl"
          type="button"
          :title="webreplTitle"
          aria-label="Connect over Wi-Fi"
          :disabled="switching || !store.webreplAvailable"
          @click="ctx.board.offerWebRepl"
        >
          <i class="pi pi-wifi" aria-hidden="true"></i>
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
        <span class="run-state" id="run-state" :class="{ 'run-state--busy': store.running }">{{ runState }}</span>
        <button
          class="icon icon--play"
          id="btn-run"
          title="Run the full current file, including unsaved changes (F5)"
          aria-label="Run the full current file (F5)"
          :disabled="store.running || !store.activeKey"
          @click="ctx.board.runScript()"
        >
          <i class="pi pi-play" aria-hidden="true"></i>
        </button>
        <button
          class="icon icon--stop"
          id="btn-stop"
          title="Stop execution (Shift+F5)"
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
          id="btn-firmware"
          type="button"
          title="Flash ESP32 firmware (.bin) over USB serial"
          aria-label="Flash ESP32 firmware"
          :disabled="!store.ports.length && store.deviceTransport !== 'serial'"
          @click="ctx.board.flashFirmware"
        >
          <i class="pi pi-upload" aria-hidden="true"></i>
        </button>
        <button
          class="icon"
          id="btn-dev-tools"
          type="button"
          title="ESP32 tools: packages and device details"
          aria-label="Open ESP32 tools"
          :disabled="!store.deviceConnected"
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
          id="btn-guide"
          type="button"
          title="Open Guide (F1)"
          aria-label="Open Guide (F1)"
          :aria-expanded="ui.guide.open"
          @click="ctx.guide.toggleGuide"
        >
          <i class="pi pi-book" aria-hidden="true"></i>
        </button>
        <button
          class="icon"
          id="btn-emu"
          type="button"
          title="MicroPython simulator (Ctrl+Alt+E)"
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
          title="Restart the Python shell / soft-reboot the board (Ctrl+Shift+F5)"
          @click="ctx.board.restartShell"
        >
          <i class="pi pi-replay" aria-hidden="true"></i>
        </button>
      </div>
    </div>
  </header>
</template>
