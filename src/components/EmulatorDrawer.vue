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
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useWorkbenchStore } from '../stores/workbench.js';
import {
  clearEmulatorConsole,
  pressEmulatorKey,
  runEmulator,
  setEmulatorAdc,
  setEmulatorOpen,
  stopEmulator,
  syncEmulator,
} from '../emulator.js';

const store = useWorkbenchStore();

const PAD_KEYS = [
  { pin: 0, label: '▲', area: 'u' },
  { pin: 2, label: '◀', area: 'l' },
  { pin: 1, label: '▼', area: 'd' },
  { pin: 3, label: '▶', area: 'r' },
];
const ACTION_KEYS = [
  { pin: 4, label: 'A' },
  { pin: 5, label: 'B' },
];
const OUTPUT_CLASSES = {
  out: 'emulator__output--out',
  err: 'emulator__output--error',
  note: 'emulator__output--note',
};

const present = ref(store.emulator.open);
const visible = ref(store.emulator.open);
const consoleEl = ref(null);
let hideTimer = 0;

const fileLabel = computed(() => {
  const emulator = store.emulator;
  if (!emulator.syncedLabel) return 'no file open';
  if (emulator.stale) return `${emulator.syncedLabel} · editor changed`;
  return `${emulator.syncedLabel} · ${emulator.syncedLines} line${emulator.syncedLines === 1 ? '' : 's'}`;
});
const fileTitle = computed(() => store.emulator.syncedLabel
  ? 'The simulator runs the current editor buffer when you press Run.'
  : '');
const fpsLabel = computed(() => (store.emulator.fps > 0 ? `${store.emulator.fps} fps` : ''));

function outputClass(kind) {
  return OUTPUT_CLASSES[kind] || '';
}

function press(pin) {
  pressEmulatorKey(pin, true);
}

function release(pin) {
  pressEmulatorKey(pin, false);
}

watch(() => store.emulator.open, async (open) => {
  clearTimeout(hideTimer);
  if (open) {
    present.value = true;
    await nextTick();
    requestAnimationFrame(() => {
      if (store.emulator.open) visible.value = true;
    });
  } else {
    visible.value = false;
    hideTimer = setTimeout(() => {
      if (!store.emulator.open) present.value = false;
    }, 220);
  }
});

watch(
  () => store.emulator.console[store.emulator.console.length - 1]?.id,
  async () => {
    await nextTick();
    if (consoleEl.value) consoleEl.value.scrollTop = consoleEl.value.scrollHeight;
  },
);

onBeforeUnmount(() => clearTimeout(hideTimer));
</script>

<template>
  <section
    class="emulator"
    id="emu-drawer"
    role="dialog"
    aria-label="MicroPython simulator"
    :hidden="!present"
    :class="{ 'emulator--open': visible }"
  >
    <div class="emulator__head">
      <strong>SIMULATOR</strong>
      <span class="emulator__file" id="emu-file" :title="fileTitle">{{ fileLabel }}</span>
      <span class="layout-spacer"></span>
      <span class="emulator__status" id="emu-status">{{ store.emulator.status }}</span>
      <button id="btn-close-emu" type="button" aria-label="Close simulator" @click="setEmulatorOpen(false)">Close</button>
    </div>
    <div class="emulator__body">
      <div class="emulator__oled-frame">
        <canvas id="emu-screen" width="128" height="64" aria-label="Emulated SSD1306 display"></canvas>
      </div>

      <div class="emulator__controls">
        <div class="emulator__pad">
          <button
            v-for="key in PAD_KEYS"
            :key="key.pin"
            class="emulator__key"
            :class="{ 'emulator__key--active': store.emulator.inState[key.pin] === 0 }"
            :data-pin="key.pin"
            :style="{ gridArea: key.area }"
            type="button"
            @pointerdown.prevent="press(key.pin)"
            @pointerup="release(key.pin)"
            @pointerleave="release(key.pin)"
            @pointercancel="release(key.pin)"
          >{{ key.label }}<small>{{ key.pin }}</small></button>
        </div>
        <div class="emulator__ab-buttons">
          <button
            v-for="key in ACTION_KEYS"
            :key="key.pin"
            class="emulator__key"
            :class="{ 'emulator__key--active': store.emulator.inState[key.pin] === 0 }"
            :data-pin="key.pin"
            type="button"
            @pointerdown.prevent="press(key.pin)"
            @pointerup="release(key.pin)"
            @pointerleave="release(key.pin)"
            @pointercancel="release(key.pin)"
          >{{ key.label }}<small>{{ key.pin }}</small></button>
        </div>
        <div class="emulator__adc">
          <span>ADC · Pin 26</span>
          <input
            type="range"
            id="emu-adc"
            min="0"
            max="65535"
            :value="store.emulator.adcValue"
            @input="setEmulatorAdc($event.target.value)"
          >
          <span id="emu-adc-value">{{ store.emulator.adcValue }}</span>
        </div>
        <div class="emulator__leds">
          <span>out</span>
          <span
            v-for="pin in 8"
            :key="pin"
            class="emulator__led"
            :class="{ 'emulator__led--on': store.emulator.outState[pin - 1] === 1 }"
            :data-led="pin - 1"
          ></span>
        </div>
      </div>
      <p class="emulator__help">Buttons are active-low pull-ups (pressed reads <code>0</code>). Animate with <code>await emu.frame(20)</code>.</p>

      <div class="emulator__console-head">
        <span>CONSOLE</span>
        <span class="emulator__fps" id="emu-fps">{{ fpsLabel }}</span>
        <span class="layout-spacer"></span>
        <button id="btn-emu-clear" type="button" @click="clearEmulatorConsole">Clear</button>
      </div>
      <pre class="emulator__console" id="emu-console" ref="consoleEl" aria-live="polite"><span
        v-for="line in store.emulator.console"
        :key="line.id"
        class="emulator__output"
        :class="outputClass(line.kind)"
      >{{ line.text + '\n' }}</span></pre>
    </div>
    <div class="emulator__foot">
      <button class="emulator__button" id="btn-emu-run" type="button" :disabled="store.emulator.running" @click="runEmulator">Run</button>
      <button
        class="emulator__button emulator__button--ghost"
        id="btn-emu-stop"
        type="button"
        :disabled="!store.emulator.running || store.emulator.stopping"
        @click="stopEmulator"
      >Stop</button>
      <button class="emulator__button emulator__button--ghost" id="btn-emu-sync" type="button" title="Load the current editor buffer" @click="syncEmulator">Sync editor</button>
      <span class="emulator__hint">Runs the active editor file locally in WebAssembly.</span>
    </div>
  </section>
</template>
