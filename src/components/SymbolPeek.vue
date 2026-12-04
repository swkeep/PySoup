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

const ctx = injectWorkbench();
const ui = useUiStore();

function close() {
  ui.symbolPeek = null;
}

function open(location) {
  ctx.editor.jumpToLocation(location);
}
</script>

<template>
  <div v-if="ui.symbolPeek" id="symbol-peek" class="symbol-peek">
    <div class="symbol-peek__head">
      <strong>{{ ui.symbolPeek.title }} ({{ ui.symbolPeek.locations.length }})</strong>
      <button type="button" title="Close" @click="close">×</button>
    </div>
    <button
      v-for="(location, index) in ui.symbolPeek.locations.slice(0, 80)"
      :key="index"
      type="button"
      class="symbol-peek__row"
      @click="open(location)"
    >
      <span class="symbol-peek__where">{{ location.path || 'external' }}:{{ location.line || '?' }}:{{ (location.column || 0) + 1 }}</span>
      <code>{{ location.text }}</code>
    </button>
    <p v-if="!ui.symbolPeek.locations.length">No matches found in open files.</p>
  </div>
</template>
