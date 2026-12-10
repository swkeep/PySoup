<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { api, deviceHeaders } from '../lib/api.js';

const props = defineProps({ path: String, deviceId: String });
const emit = defineEmits(['edit']);
const PAGE_SIZE_KEY = 'workbench.csvPageSize.v1';
const PAGE_SIZES = [1024, 2048, 4096, 8192, 16384, 32768];
function savedPageSize() {
  try {
    const value = Number(localStorage.getItem(PAGE_SIZE_KEY));
    return PAGE_SIZES.includes(value) ? value : 8192;
  } catch {
    return 8192;
  }
}
const pageBytes = ref(savedPageSize());
watch(pageBytes, (value) => {
  try { localStorage.setItem(PAGE_SIZE_KEY, String(value)); } catch { /* Browser storage may be unavailable. */ }
});
const rows = ref([]);
const size = ref(0);
const offset = ref(0);
const loading = ref(false);
const error = ref('');
const columns = ref(0);
const done = ref(false);
const scrollPane = ref(null);
const decoder = new TextDecoder();
let field = '';
let row = [];
let quoted = false;
let afterQuote = false;
let skipLf = false;
let header = null;

const loadedCount = computed(() => rows.value.length + (columns.value ? 1 : 0));

function addField() { row.push(field); field = ''; }

function consume(text, final = false) {
  const parsed = [];
  for (const char of text) {
    if (skipLf) { skipLf = false; if (char === '\n') continue; }
    if (afterQuote) {
      afterQuote = false;
      if (char === '"') { field += '"'; quoted = true; continue; }
    }
    if (quoted) {
      if (char === '"') { quoted = false; afterQuote = true; }
      else field += char;
    } else if (char === '"' && field.length === 0) quoted = true;
    else if (char === ',') addField();
    else if (char === '\r' || char === '\n') {
      addField(); parsed.push(row); row = [];
      if (char === '\r') skipLf = true;
    } else field += char;
  }
  if (final && (field.length || row.length || afterQuote)) { addField(); parsed.push(row); row = []; afterQuote = false; }
  if (parsed.length) {
    if (!header) {
      header = parsed.shift();
      columns.value = header.length;
    }
    rows.value.push(...parsed);
  }
}

async function loadMore() {
  if (loading.value || done.value || error.value) return;
  loading.value = true;
  try {
    if (offset.value === 0 && size.value === 0) {
      const meta = await api(`/api/file?path=${encodeURIComponent(props.path)}&range=1&offset=0&length=0`, {
        headers: deviceHeaders(props.deviceId),
      });
      size.value = meta.size;
      if (!size.value) { done.value = true; return; }
    }
    const length = Math.min(pageBytes.value, size.value - offset.value);
    const data = await api(`/api/file?path=${encodeURIComponent(props.path)}&range=1&offset=${offset.value}&length=${length}`, {
      headers: deviceHeaders(props.deviceId),
    });
    const bytes = Uint8Array.from(atob(data.base64), (character) => character.charCodeAt(0));
    offset.value += bytes.length;
    consume(decoder.decode(bytes, { stream: offset.value < size.value }));
    if (!bytes.length || offset.value >= size.value) {
      consume(decoder.decode());
      consume('', true);
      done.value = true;
    }
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
    await nextTick();
    const pane = scrollPane.value;
    if (!error.value && !done.value && pane && pane.scrollHeight <= pane.clientHeight + 4) loadMore();
  }
}

function onScroll(event) {
  const element = event.currentTarget;
  if (element.scrollHeight - element.scrollTop - element.clientHeight < 240) loadMore();
}

onMounted(loadMore);
</script>

<template>
  <section class="csv-preview" aria-label="CSV table preview">
    <div class="csv-preview__toolbar">
      <span>{{ loadedCount }} loaded · {{ columns }} columns{{ size ? ` · ${Math.round(offset / size * 100)}%` : '' }}</span>
      <div class="csv-preview__actions">
        <label class="csv-preview__page-size">
          <span>Page size</span>
          <select v-model.number="pageBytes" aria-label="CSV page size">
            <option :value="1024">1 KiB</option>
            <option :value="2048">2 KiB</option>
            <option :value="4096">4 KiB</option>
            <option :value="8192">8 KiB</option>
            <option :value="16384">16 KiB</option>
            <option :value="32768">32 KiB</option>
          </select>
        </label>
        <button type="button" @click="emit('edit')">View source</button>
      </div>
    </div>
    <div v-if="header" ref="scrollPane" class="csv-preview__scroll" @scroll.passive="onScroll">
      <table>
        <thead><tr><th v-for="(cell, index) in header" :key="index">{{ cell || `Column ${index + 1}` }}</th></tr></thead>
        <TransitionGroup name="csv-row" tag="tbody">
          <tr v-for="(item, rowIndex) in rows" :key="rowIndex">
            <td v-for="column in columns" :key="column">{{ item[column - 1] ?? '' }}</td>
          </tr>
        </TransitionGroup>
      </table>
      <p v-if="loading" class="csv-preview__status">Loading more rows…</p>
      <p v-else-if="error" class="csv-preview__status csv-preview__status--error">{{ error }}</p>
      <p v-else-if="done" class="csv-preview__status">End of file</p>
    </div>
    <p v-else-if="error" class="csv-preview__empty">{{ error }}</p>
    <p v-else-if="done" class="csv-preview__empty">This CSV file is empty.</p>
    <p v-else class="csv-preview__empty">Loading CSV…</p>
  </section>
</template>
