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
import { computed, nextTick, ref, watch } from 'vue';
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';
import { boardAddress } from '../lib/board.js';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();

const command = ref('');
const inputEl = ref(null);
const outEl = ref(null);

const OUTPUT_CLASSES = {
  command: 'shell__command',
  out: 'shell__output--stdout',
  stream: 'shell__output--stdout',
  err: 'shell__output--error',
  note: 'shell__output--note',
};

const targetText = computed(() => {
  const device = store.devices.find((item) => item.id === (store.shellSessionId ? store.shellDeviceId : store.activeDeviceId));
  if (!device) return 'no board';
  return device.transport === 'webrepl' ? (device.host || device.port) : (boardAddress(device.port, device.transport) || 'connected');
});
const targetTitle = computed(() => store.devices.length
  ? `Shell commands run on the ESP32 at ${targetText.value}`
  : 'Connect an ESP32 to run Shell commands');
const placeholder = computed(() => ui.shellInteractive
  ? 'Program is running; type its input and press Enter'
  : "print('hello')");
const inputTitle = computed(() => ui.shellInteractive
  ? 'Input is sent to the running MicroPython program. Use Stop to interrupt it.'
  : 'Use Tab after an object dot to complete its attributes.');

watch(
  () => ui.shellLines,
  async () => {
    await nextTick();
    if (outEl.value) outEl.value.scrollTop = outEl.value.scrollHeight;
  },
  { deep: true },
);

watch(() => ui.focusShellNonce, () => inputEl.value?.focus());

function outputClass(kind) {
  return OUTPUT_CLASSES[kind] || 'shell__output--note';
}

function focusEnd() {
  nextTick(() => {
    const input = inputEl.value;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
}

function submit() {
  const code = command.value;
  if (!code.trim() && !store.shellSessionId) return;
  if (store.shellSessionId) {
    command.value = '';
    ctx.shell.sendInput(code);
    return;
  }
  if (store.shellStarting) return;
  command.value = '';
  ctx.shell.submitCode(code);
}

async function complete() {
  const result = await ctx.shell.completeInput(command.value, command.value.length);
  if (!result) return;
  command.value = result.value;
  nextTick(() => inputEl.value?.setSelectionRange(result.cursor, result.cursor));
}

function historyStep(direction) {
  if (!store.shellHistory.length) return;
  if (direction < 0) {
    store.historyIndex = Math.max(0, store.historyIndex - 1);
    command.value = store.shellHistory[store.historyIndex] || '';
  } else {
    store.historyIndex = Math.min(store.shellHistory.length, store.historyIndex + 1);
    command.value = store.historyIndex >= store.shellHistory.length
      ? ''
      : store.shellHistory[store.historyIndex];
  }
  focusEnd();
}

function onKeydown(event) {
  if (event.key === 'Tab' && !event.shiftKey) {
    event.preventDefault();
    if (!store.shellSessionId) complete();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    historyStep(-1);
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    historyStep(1);
  }
}
</script>

<template>
  <section
    class="shell"
    id="shell"
    :hidden="!store.shellVisible"
    :style="ui.shellHeight ? { flexBasis: `${ui.shellHeight}px` } : null"
  >
    <div class="shell__head">
      <strong>SHELL</strong>
      <span
        class="shell__target"
        id="shell-target"
        :class="{ 'shell__target--connected': store.deviceConnected }"
        :title="targetTitle"
      >{{ targetText }}</span>
      <span class="layout-spacer"></span>
      <button
        id="btn-webrepl-boot"
        type="button"
        :disabled="!store.deviceConnected"
        :title="store.deviceConnected
          ? 'Add WebREPL startup to the top of the ESP32\'s /boot.py'
          : 'Connect an ESP32 before changing /boot.py'"
        @click="ctx.tree.addWebReplStartup"
      >Add WebREPL to boot.py</button>
      <button id="btn-shell-clear" @click="ctx.shell.shellClear">Clear</button>
      <button id="btn-shell-toggle" @click="ctx.layout.toggleShell">{{ store.shellVisible ? 'Hide' : 'Show' }}</button>
    </div>

    <div class="shell__output" id="shell-out" ref="outEl">
      <span
        v-for="line in ui.shellLines"
        :key="line.id"
        class="shell__output"
        :class="outputClass(line.kind)"
      ><span v-if="line.kind === 'command'" class="shell__prompt">&gt;&gt;&gt; </span>{{ line.text }}</span>
    </div>

    <form class="shell-input" id="shell-form" autocomplete="off" @submit.prevent="submit">
      <span class="shell__prompt" id="shell-prompt">{{ ui.shellInteractive ? '...' : '>>>' }}</span>
      <input
        id="shell-input"
        ref="inputEl"
        v-model="command"
        :type="ui.shellInputType"
        :placeholder="placeholder"
        :title="inputTitle"
        spellcheck="false"
        @keydown="onKeydown"
      >
    </form>
  </section>
</template>
