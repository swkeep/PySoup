<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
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
const POLL_INTERVAL_KEY = 'workbench.csvPollInterval.v1';
const POLL_INTERVALS = [2000, 5000, 10000];
function savedPollInterval() {
  try {
    const value = Number(localStorage.getItem(POLL_INTERVAL_KEY));
    return POLL_INTERVALS.includes(value) ? value : 5000;
  } catch {
    return 5000;
  }
}
const pollInterval = ref(savedPollInterval());
watch(pollInterval, (value) => {
  try { localStorage.setItem(POLL_INTERVAL_KEY, String(value)); } catch { /* Browser storage may be unavailable. */ }
});
const liveMode = ref(false);
const livePaused = ref(false);
const rows = ref([]);
const size = ref(0);
const offset = ref(0);
const loading = ref(false);
const error = ref('');
const columns = ref(0);
const done = ref(false);
const scrollPane = ref(null);
let decoder = new TextDecoder();
let field = '';
let row = [];
let quoted = false;
let afterQuote = false;
let skipLf = false;
let header = null;
let liveCursor = 0;
let pollTimer = null;
let pollBusy = false;
let rowSequence = 0;
const rowIds = new WeakMap();

const loadedCount = computed(() => rows.value.length + (columns.value ? 1 : 0));

function addField() { row.push(field); field = ''; }

function rowKey(item) {
  if (!rowIds.has(item)) rowIds.set(item, ++rowSequence);
  return rowIds.get(item);
}

async function readRange(start, length) {
  const data = await api(`/api/file?path=${encodeURIComponent(props.path)}&range=1&offset=${start}&length=${length}`, {
    headers: deviceHeaders(props.deviceId),
  });
  return Uint8Array.from(atob(data.base64), (character) => character.charCodeAt(0));
}

async function readFileSize() {
  const data = await api(`/api/file?path=${encodeURIComponent(props.path)}&range=1&offset=0&length=0`, {
    headers: deviceHeaders(props.deviceId),
  });
  return data.size;
}

function parseCsvLine(text) {
  const cells = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (char === '"') quoted = false;
      else value += char;
    } else if (char === '"' && value.length === 0) quoted = true;
    else if (char === ',') { cells.push(value); value = ''; }
    else value += char;
  }
  cells.push(value);
  return cells;
}

function completeLines(bytes, discardFirst = false) {
  const lastBreak = bytes.lastIndexOf(10);
  if (lastBreak < 0) return { records: [], consumed: 0 };
  let start = 0;
  if (discardFirst) {
    const firstBreak = bytes.indexOf(10);
    if (firstBreak < 0 || firstBreak === lastBreak) return { records: [], consumed: lastBreak + 1 };
    start = firstBreak + 1;
  }
  const text = new TextDecoder().decode(bytes.slice(start, lastBreak));
  const records = text.split('\n').filter((line) => line.length).map((line) => parseCsvLine(line.endsWith('\r') ? line.slice(0, -1) : line));
  return { records, consumed: lastBreak + 1 };
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = liveMode.value && !livePaused.value
    ? setInterval(pollLiveTail, pollInterval.value)
    : null;
}

async function openLiveTail() {
  if (loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    const currentSize = await readFileSize();
    size.value = currentSize;
    if (!currentSize) {
      header = null;
      columns.value = 0;
      liveCursor = 0;
      done.value = true;
      startPolling();
      return;
    }
    const prefix = await readRange(0, Math.min(4096, currentSize));
    const prefixText = new TextDecoder().decode(prefix);
    const headerEnd = prefixText.indexOf('\n');
    if (headerEnd < 0 && currentSize > prefix.length) throw new Error('CSV header is longer than 4 KiB; live tail needs a shorter header.');
    header = parseCsvLine((headerEnd < 0 ? prefixText : prefixText.slice(0, headerEnd)).replace(/\r$/, ''));
    columns.value = header.length;

    const start = Math.max(0, currentSize - pageBytes.value);
    const bytes = await readRange(start, currentSize - start);
    const result = completeLines(bytes, start > 0);
    const dataRows = start === 0 ? result.records.slice(1) : result.records;
    rows.value = dataRows.reverse().slice(0, 500);
    liveCursor = start + result.consumed;
    done.value = false;
    startPolling();
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
}

async function pollLiveTail() {
  if (pollBusy || !liveMode.value || livePaused.value) return;
  pollBusy = true;
  try {
    const currentSize = await readFileSize();
    size.value = currentSize;
    if (!header && currentSize > 0) {
      await openLiveTail();
      return;
    }
    if (currentSize < liveCursor) {
      livePaused.value = true;
      error.value = 'The CSV file was truncated. Reopen Live tail to read it again.';
      startPolling();
      return;
    }
    if (currentSize <= liveCursor) return;
    const start = Math.max(liveCursor, currentSize - pageBytes.value);
    const bytes = await readRange(start, currentSize - start);
    const result = completeLines(bytes, start > liveCursor);
    if (result.records.length) {
      rows.value = [...result.records.reverse(), ...rows.value].slice(0, 500);
    }
    liveCursor = start + result.consumed;
  } catch (err) {
    livePaused.value = true;
    error.value = err.message;
    startPolling();
  } finally {
    pollBusy = false;
  }
}

function toggleLive() {
  if (liveMode.value) {
    liveMode.value = false;
    livePaused.value = false;
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
    rows.value = [];
    size.value = 0;
    offset.value = 0;
    error.value = '';
    columns.value = 0;
    done.value = false;
    header = null;
    decoder = new TextDecoder();
    field = ''; row = []; quoted = false; afterQuote = false; skipLf = false;
    loadMore();
    return;
  }
  liveMode.value = true;
  livePaused.value = false;
  rows.value = [];
  size.value = 0;
  offset.value = 0;
  error.value = '';
  columns.value = 0;
  done.value = false;
  header = null;
  decoder = new TextDecoder();
  field = ''; row = []; quoted = false; afterQuote = false; skipLf = false;
  openLiveTail();
}

function togglePause() {
  livePaused.value = !livePaused.value;
  startPolling();
}

watch(pollInterval, startPolling);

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
  if (liveMode.value || loading.value || done.value || error.value) return;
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
    if (!liveMode.value && !error.value && !done.value && pane && pane.scrollHeight <= pane.clientHeight + 4) loadMore();
  }
}

function onScroll(event) {
  if (liveMode.value) return;
  const element = event.currentTarget;
  if (element.scrollHeight - element.scrollTop - element.clientHeight < 240) loadMore();
}

onMounted(loadMore);
onBeforeUnmount(() => { if (pollTimer) clearInterval(pollTimer); });
onBeforeUnmount(() => { if (pollTimer) clearInterval(pollTimer); });
</script>

<template>
  <section class="csv-preview" aria-label="CSV table preview">
    <div class="csv-preview__toolbar">
      <span v-if="liveMode">{{ rows.length }} recent rows · latest first{{ livePaused ? ' · paused' : ' · live' }}</span>
      <span v-else>{{ loadedCount }} loaded · {{ columns }} columns{{ size ? ` · ${Math.round(offset / size * 100)}%` : '' }}</span>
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
        <label v-if="liveMode" class="csv-preview__page-size">
          <span>Refresh</span>
          <select v-model.number="pollInterval" aria-label="Logger refresh interval">
            <option :value="2000">2 sec</option>
            <option :value="5000">5 sec</option>
            <option :value="10000">10 sec</option>
          </select>
        </label>
        <button type="button" :disabled="loading" :title="liveMode ? 'Return to the start of the CSV' : 'Live mode reads one CSV record per line'" @click="toggleLive">{{ liveMode ? 'All rows' : 'Live tail' }}</button>
        <button v-if="liveMode" type="button" @click="togglePause">{{ livePaused ? 'Resume' : 'Pause' }}</button>
        <button type="button" @click="emit('edit')">View source</button>
      </div>
    </div>
    <div v-if="header" ref="scrollPane" class="csv-preview__scroll" @scroll.passive="onScroll">
      <table>
        <thead><tr><th v-for="(cell, index) in header" :key="index">{{ cell || `Column ${index + 1}` }}</th></tr></thead>
        <TransitionGroup name="csv-row" tag="tbody">
          <tr v-for="(item, rowIndex) in rows" :key="rowKey(item)">
            <td v-for="column in columns" :key="column">{{ item[column - 1] ?? '' }}</td>
          </tr>
        </TransitionGroup>
      </table>
      <p v-if="loading" class="csv-preview__status">{{ liveMode ? 'Reading logger…' : 'Loading more rows…' }}</p>
      <p v-else-if="error" class="csv-preview__status csv-preview__status--error">{{ error }}</p>
      <p v-else-if="done && !liveMode" class="csv-preview__status">End of file</p>
    </div>
    <p v-else-if="error" class="csv-preview__empty">{{ error }}</p>
    <p v-else-if="done && !liveMode" class="csv-preview__empty">This CSV file is empty.</p>
    <p v-else-if="liveMode && done" class="csv-preview__empty">Waiting for the logger to write its CSV header.</p>
    <p v-else class="csv-preview__empty">Loading CSV…</p>
  </section>
</template>
