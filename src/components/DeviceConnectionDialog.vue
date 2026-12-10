<script setup>
import { computed, ref, watch } from 'vue';
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();
const host = ref('');
const webreplPort = ref('8266');
const password = ref('');

const serialDevices = computed(() => {
  const options = new Map();
  for (const port of store.ports) options.set(port.device, { port: port.device, description: port.description || '', available: true });
  for (const device of store.devices) {
    if (device.transport === 'serial' && !options.has(device.port)) {
      options.set(device.port, { port: device.port, description: 'Connected', available: true });
    }
  }
  for (const device of store.savedBoards) {
    if (device.transport === 'serial' && !options.has(device.port)) {
      options.set(device.port, { port: device.port, description: device.description || 'Saved port', saved: true, available: false });
    } else if (device.transport === 'serial') {
      options.get(device.port).saved = true;
    }
  }
  return [...options.values()];
});
const savedWifiDevices = computed(() => store.savedBoards.filter((device) => device.transport === 'webrepl'));
const activeDevice = computed(() => store.devices.find((device) => device.id === store.activeDeviceId));
const busy = computed(() => store.connectionBusy || store.treeRefreshCount > 0);

watch(() => ui.connectionPickerOpen, (open) => {
  if (!open) return;
  const wifi = activeDevice.value?.transport === 'webrepl' ? activeDevice.value : null;
  host.value = wifi?.host || '';
  webreplPort.value = String(wifi?.webrepl_port || 8266);
  password.value = '';
  ctx.board.refreshPorts();
});

function close() {
  if (!busy.value) ui.connectionPickerOpen = false;
}

function connectSerial(port) {
  ui.connectionPickerOpen = false;
  ctx.board.chooseInterpreter(port);
}

function connectWifi() {
  const address = host.value.trim();
  if (!address || !password.value || busy.value) return;
  const port = Math.min(65535, Math.max(1, Math.round(Number(webreplPort.value) || 8266)));
  ui.connectionPickerOpen = false;
  ctx.board.connectWebRepl(address, port, { host: address, webrepl_port: port, password: password.value });
}

function useSavedWifi(device) {
  host.value = device.host;
  webreplPort.value = String(device.webrepl_port || 8266);
  password.value = '';
}

function forgetDevice(device) {
  ctx.board.forgetSavedBoard(device);
}
</script>

<template>
  <Teleport to="body">
    <div v-if="ui.connectionPickerOpen" class="connection-overlay" @click.self="close">
      <section class="connection-dialog" role="dialog" aria-modal="true" aria-labelledby="connection-title" @keydown.esc.prevent="close">
        <header class="connection-dialog__header">
          <div>
            <h2 id="connection-title">Connect to an ESP32</h2>
            <p>Find a USB board or connect over Wi-Fi from here.</p>
          </div>
          <button class="connection-dialog__close" type="button" aria-label="Close" :disabled="busy" @click="close">×</button>
        </header>

        <section class="connection-section">
          <div class="connection-section__title">
            <span class="connection-section__icon"><i class="pi pi-desktop" aria-hidden="true"></i></span>
            <div><h3>USB serial</h3><p>Connected boards and remembered ports</p></div>
            <button class="connection-refresh" type="button" :disabled="store.portsRefreshing || busy" aria-label="Refresh USB devices" title="Refresh USB devices" @click="ctx.board.refreshPorts">
              <i class="pi pi-refresh" :class="{ 'connection-refresh--spinning': store.portsRefreshing }" aria-hidden="true"></i>
            </button>
          </div>
          <div v-if="serialDevices.length" class="connection-device-list">
            <div v-for="device in serialDevices" :key="device.port" class="connection-device-row">
              <button class="connection-device" type="button" :disabled="busy" @click="connectSerial(device.port)">
                <span class="connection-device__name">{{ device.port }}</span>
                <span class="connection-device__description">{{ device.description || 'USB serial device' }}</span>
                <span v-if="store.devices.some((item) => item.transport === 'serial' && item.port === device.port && item.id === store.activeDeviceId)" class="connection-device__status">Active</span>
                <span v-else-if="device.saved && !device.available" class="connection-device__saved">Saved</span>
                <i v-else class="pi pi-angle-right" aria-hidden="true"></i>
              </button>
              <button v-if="device.saved" class="connection-forget" type="button" :aria-label="`Forget ${device.port}`" title="Forget saved port" @click="forgetDevice({ transport: 'serial', port: device.port })">×</button>
            </div>
          </div>
          <div v-else class="connection-empty">
            <span>{{ store.portsRefreshing ? 'Scanning USB ports…' : 'No USB serial boards found.' }}</span>
            <button type="button" :disabled="store.portsRefreshing || busy" @click="ctx.board.refreshPorts">Scan again</button>
          </div>
        </section>

        <section class="connection-section connection-section--wifi">
          <div class="connection-section__title">
            <span class="connection-section__icon"><i class="pi pi-wifi" aria-hidden="true"></i></span>
            <div><h3>Wi-Fi</h3><p>Connect using the board’s WebREPL address</p></div>
          </div>
          <div v-if="savedWifiDevices.length" class="connection-saved-wifi">
            <span class="connection-saved-wifi__label">Saved addresses</span>
            <div v-for="device in savedWifiDevices" :key="`${device.host}:${device.webrepl_port || 8266}`" class="connection-saved-wifi__row">
              <button type="button" class="connection-saved-wifi__use" @click="useSavedWifi(device)">
                <span>{{ device.host }}</span><small>Port {{ device.webrepl_port || 8266 }}</small>
              </button>
              <button type="button" class="connection-forget" :aria-label="`Forget ${device.host}`" title="Forget saved address" @click="forgetDevice(device)">×</button>
            </div>
            <p class="connection-saved-wifi__hint">Select an address, then enter its WebREPL password. Passwords are not saved.</p>
          </div>
          <form class="connection-wifi-form" @submit.prevent="connectWifi">
            <label>IP address or hostname<input v-model="host" type="text" placeholder="192.168.1.50" autocomplete="off" required></label>
            <div class="connection-wifi-form__row">
              <label>WebREPL port<input v-model="webreplPort" type="number" min="1" max="65535" required></label>
              <label>Password<input v-model="password" type="password" autocomplete="current-password" required></label>
            </div>
            <p v-if="!store.webreplAvailable" class="connection-error">Install backend requirements to enable WebREPL Wi-Fi connections.</p>
            <button class="connection-primary" type="submit" :disabled="busy || !store.webreplAvailable || !host.trim() || !password">Connect over Wi-Fi</button>
          </form>
        </section>
        <footer class="connection-dialog__footer">
          <span v-if="activeDevice">Currently connected: {{ activeDevice.transport === 'webrepl' ? `Wi-Fi · ${activeDevice.host || activeDevice.port}` : `USB · ${activeDevice.port}` }}</span>
          <span v-else>No board connected</span>
          <button type="button" :disabled="busy" @click="close">Done</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>
