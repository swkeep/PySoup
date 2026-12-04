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
import { computed } from 'vue';
import { formatSize } from '../lib/files.js';

const props = defineProps({
  bytes: { type: Uint8Array, required: true },
});

const LIMIT = 65536;

const rows = computed(() => {
  const result = [];
  const limit = Math.min(props.bytes.length, LIMIT);
  for (let offset = 0; offset < limit; offset += 16) {
    const chunk = props.bytes.subarray(offset, offset + 16);
    result.push({
      offset,
      address: offset.toString(16).padStart(8, '0'),
      hex: Array.from(chunk, (byte) => byte.toString(16).padStart(2, '0')).join(' '),
      ascii: Array.from(chunk, (byte) => (byte >= 32 && byte < 127 ? String.fromCharCode(byte) : '.')).join(''),
    });
  }
  return result;
});

const truncated = computed(() => props.bytes.length > LIMIT);
</script>

<template>
  <div class="preview-pane" id="file-preview">
    <div v-for="row in rows" :key="row.offset" class="preview-pane__hex-row">
      <span>{{ row.address }}</span>
      <span>{{ row.hex }}</span>
      <span class="preview-pane__hex-ascii">{{ row.ascii }}</span>
    </div>
    <p v-if="truncated">Showing first {{ formatSize(LIMIT) }} of {{ formatSize(bytes.length) }}.</p>
  </div>
</template>
