<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api, deviceHeaders, post } from '../lib/api.js';
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';

const store = useWorkbenchStore();
const ui = useUiStore();
const board = ref(null);
const error = ref('');
const loading = ref(false);
const stopping = ref('');
const selectedDeviceId = computed(() => {
  const shellId = ui.shellViewDeviceId;
  return shellId && store.devices.some((device) => device.id === shellId)
    ? shellId
    : store.activeDeviceId;
});
const selectedDevice = computed(() => store.devices.find((device) => device.id === selectedDeviceId.value) || null);
let timer = 0;
let activeRequest = null;

function deviceLabel(device) {
  const address = device.transport === 'webrepl' ? (device.host || device.port) : device.port;
  return `${device.transport === 'webrepl' ? 'Wi-Fi' : 'USB'} · ${address}`;
}

async function refresh() {
  if (!ui.backgroundTasks.open) return;
  const device = selectedDevice.value;
  if (!device?.connected) {
    activeRequest = null;
    loading.value = false;
    error.value = device ? 'Reconnect to the board selected in Shell to inspect its background tasks.' : 'Select or connect an ESP32 in Shell to inspect its background tasks.';
    board.value = null;
    return;
  }
  if (activeRequest?.deviceId === device.id) return;
  const request = { deviceId: device.id };
  activeRequest = request;
  loading.value = true;
  error.value = '';
  try {
    const result = await api('/api/background-tasks', { headers: deviceHeaders(device.id) });
    if (activeRequest === request && selectedDeviceId.value === device.id) {
      board.value = { id: device.id, label: deviceLabel(device), tasks: result.tasks || [] };
    }
  } catch (cause) {
    if (activeRequest === request) error.value = cause.message;
  } finally {
    if (activeRequest === request) {
      activeRequest = null;
      loading.value = false;
    }
  }
}

async function stopTask(task) {
  const device = selectedDevice.value;
  if (!device?.connected || board.value?.id !== device.id || stopping.value) return;
  stopping.value = task.id;
  try {
    const result = await post('/api/background-tasks/stop', { task_id: task.id }, { headers: deviceHeaders(device.id) });
    if (!result.stopped) error.value = `${task.name} is no longer running.`;
    await refresh();
  } catch (cause) {
    error.value = cause.message;
  } finally {
    stopping.value = '';
  }
}

function updatePolling() {
  clearInterval(timer);
  activeRequest = null;
  loading.value = false;
  board.value = null;
  error.value = '';
  if (ui.backgroundTasks.open) {
    refresh();
    timer = setInterval(refresh, 5000);
  }
}

watch([() => ui.backgroundTasks.open, selectedDeviceId], updatePolling, { immediate: true });
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <section class="panel background-tasks" id="background-tasks-panel" role="region" aria-label="Background tasks" v-show="ui.backgroundTasks.open">
    <div class="panel-heading">
      <span>Background tasks</span>
      <div class="panel-heading__actions">
        <button class="icon icon--small" type="button" title="Refresh background tasks" aria-label="Refresh background tasks" :disabled="loading" @click="refresh">
          <i class="pi pi-refresh" aria-hidden="true"></i>
        </button>
        <button class="icon icon--small" type="button" title="Close background tasks" aria-label="Close background tasks" @click="ui.backgroundTasks.open = false">
          <i class="pi pi-times" aria-hidden="true"></i>
        </button>
      </div>
    </div>
    <div class="background-tasks__body">
      <p v-if="error" class="background-tasks__message background-tasks__message--error">
        {{ board?.tasks.length ? `Refresh failed; showing ${board.tasks.length} last known task${board.tasks.length === 1 ? '' : 's'}. ${error}` : error }}
      </p>
      <p v-if="!error && loading && !board" class="background-tasks__message">Looking for cooperative tasks…</p>
      <section v-if="board" class="background-tasks__board">
        <h3 class="background-tasks__board-title">{{ board.label }} · selected in Shell</h3>
        <p v-if="!error && !board.tasks.length" class="background-tasks__message">No cooperative tasks are running on this board.</p>
        <article v-for="task in board.tasks" :key="`${board.id}:${task.id}`" class="background-task">
          <div class="background-task__info">
            <span class="background-task__name">{{ task.name }}</span>
            <code>{{ task.id }}</code>
            <small v-if="task.details">{{ task.details }}</small>
          </div>
          <button type="button" class="background-task__stop" :disabled="!!stopping || !selectedDevice?.connected" @click="stopTask(task)">
            {{ stopping === task.id ? 'Stopping…' : 'Stop' }}
          </button>
        </article>
      </section>
      <p class="background-tasks__help">Tasks must check a truthy <code>*_running</code> flag in their loop. Flags can be global or inside <code>_shared</code>. Stop takes effect at the next check; MicroPython cannot safely force-kill arbitrary threads.</p>
    </div>
  </section>
</template>
