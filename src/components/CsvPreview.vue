<script setup>
import { computed } from 'vue';

const props = defineProps({ content: { type: String, default: '' } });
defineEmits(['edit']);

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field.length === 0) quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += char;
  }
  if (field.length || row.length || (text.length && !/[\r\n]$/.test(text))) {
    row.push(field); rows.push(row);
  }
  return rows;
}

const rows = computed(() => parseCsv(props.content));
const columns = computed(() => Math.max(0, ...rows.value.map((row) => row.length)));
</script>

<template>
  <section class="csv-preview" aria-label="CSV table preview">
    <div class="csv-preview__toolbar">
      <span>{{ rows.length }} rows · {{ columns }} columns</span>
      <button type="button" @click="$emit('edit')">View source</button>
    </div>
    <div v-if="rows.length" class="csv-preview__scroll">
      <table>
        <thead><tr><th v-for="(cell, index) in rows[0]" :key="index">{{ cell || `Column ${index + 1}` }}</th></tr></thead>
        <tbody>
          <tr v-for="(row, rowIndex) in rows.slice(1)" :key="rowIndex">
            <td v-for="column in columns" :key="column">{{ row[column - 1] ?? '' }}</td>
          </tr>
          <tr v-if="rows.length === 1 && columns"><td v-for="column in columns" :key="column"></td></tr>
        </tbody>
      </table>
    </div>
    <p v-else class="csv-preview__empty">This CSV file is empty.</p>
  </section>
</template>
