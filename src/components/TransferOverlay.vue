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

const ui = useUiStore();
</script>

<template>
  <div
    v-if="ui.transfer.visible"
    class="transfer"
    id="transfer"
    :class="{ 'transfer--indeterminate': ui.transfer.indeterminate }"
    aria-live="polite"
  >
    <div class="transfer__card">
      <div class="transfer__row">
        <span class="transfer__spinner"></span>
        <strong id="transfer-title">{{ ui.transfer.title }}</strong>
        <span class="transfer__percent" id="transfer-percent">{{ ui.transfer.percent }}</span>
        <span class="transfer__time" id="transfer-time">{{ ui.transfer.elapsed }}</span>
      </div>
      <div class="transfer__file" id="transfer-path">{{ ui.transfer.path }}</div>
      <div class="transfer__bar"><i id="transfer-fill" :style="{ width: `${ui.transfer.progress}%` }"></i></div>
    </div>
  </div>
</template>
