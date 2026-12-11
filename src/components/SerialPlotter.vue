<script setup>
import { computed, ref, watch } from 'vue';

const props = defineProps({ lines: { type: Array, default: () => [] } });
const paused = ref(false);
const frozenSamples = ref([]);
const resetId = ref(0);
const enabled = ref({});
const MAX_SAMPLES = 300;

function parseSamples(lines) {
  const result = [];
  let previous = '';
  for (const line of lines) {
    if (!['stream', 'out'].includes(line.kind)) continue;
    const combined = previous + String(line.text || '');
    const records = combined.split(/\r?\n/);
    previous = records.pop() || '';
    for (const record of records) {
      const values = {};
      const tokens = record.trim().split(/[\s,;]+/).filter(Boolean);
      for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i];
        const label = token.match(/^([A-Za-z_][\w.-]*):$/);
        if (label && /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(tokens[i + 1] || '')) {
          values[label[1]] = Number(tokens[++i]);
          continue;
        }
        const match = token.match(/^([A-Za-z_][\w.-]*)(?:[:=])([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)$/i);
        if (match) values[match[1]] = Number(match[2]);
        else if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(token)) values[`Value ${Object.keys(values).length + 1}`] = Number(token);
      }
      if (Object.keys(values).length) result.push({ time: Number(line.timestamp) || Date.now(), values });
    }
  }
  return result.slice(-MAX_SAMPLES);
}

const liveSamples = computed(() => parseSamples(props.lines.filter((line) => line.id > resetId.value)));
watch(liveSamples, (samples) => { if (!paused.value) frozenSamples.value = samples; }, { immediate: true });
const samples = computed(() => paused.value ? frozenSamples.value : liveSamples.value);
const series = computed(() => [...new Set(samples.value.flatMap((sample) => Object.keys(sample.values)))]);
watch(series, (names) => {
  for (const name of names) if (!(name in enabled.value)) enabled.value[name] = true;
});
const colors = ['#65d6ad', '#68a7ff', '#f2bd55', '#ed7b84', '#be91ff', '#55c9d7'];
const activeSeries = computed(() => series.value.filter((name) => enabled.value[name] !== false));
const range = computed(() => {
  const values = samples.value.flatMap((sample) => activeSeries.value.map((name) => sample.values[name]).filter(Number.isFinite));
  if (!values.length) return { min: 0, max: 1 };
  return { min: Math.min(...values), max: Math.max(...values) };
});
const paths = computed(() => activeSeries.value.map((name, index) => {
  const points = samples.value.map((sample, i) => ({ i, value: sample.values[name] })).filter((point) => Number.isFinite(point.value));
  if (!points.length) return { name, color: colors[index % colors.length], d: '' };
  const span = range.value.max - range.value.min || 1;
  return { name, color: colors[index % colors.length], d: points.map((point, i) => `${i ? 'L' : 'M'} ${(points.length < 2 ? 0 : point.i / (samples.value.length - 1)) * 1000} ${190 - ((point.value - range.value.min) / span) * 170}`).join(' ') };
}));
</script>

<template>
  <div class="plotter" role="tabpanel" aria-label="Serial data plotter">
    <div class="plotter__toolbar">
      <span>{{ samples.length }} samples · {{ series.length }} series</span>
      <span class="layout-spacer"></span>
      <label v-for="(name, i) in series" :key="name" class="plotter__series">
        <input v-model="enabled[name]" type="checkbox"><i :style="{ background: colors[i % colors.length] }"></i>{{ name }}
      </label>
      <button type="button" @click="paused = !paused">{{ paused ? 'Resume' : 'Pause' }}</button>
      <button type="button" @click="resetId = Math.max(0, ...props.lines.map((line) => line.id || 0)); frozenSamples = []">Clear</button>
    </div>
    <div v-if="!paths.some((path) => path.d)" class="plotter__empty">Print numeric values from your running program to see them plotted.<br><code>print('temperature:', temperature, 'humidity:', humidity)</code></div>
    <svg v-else class="plotter__chart" viewBox="0 0 1000 200" preserveAspectRatio="none" role="img" aria-label="Live numeric serial data chart">
      <path v-for="tick in [45, 90, 135, 190]" :key="tick" :d="`M0 ${tick} H1000`" class="plotter__grid" />
      <path v-for="path in paths" :key="path.name" :d="path.d" fill="none" :stroke="path.color" stroke-width="2.5" vector-effect="non-scaling-stroke" />
    </svg>
  </div>
</template>
