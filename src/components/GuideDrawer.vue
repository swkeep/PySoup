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
import { matchGuideEntries } from '../composables/useGuide.js';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();

const search = ref(null);
const results = computed(() => matchGuideEntries(store.guideIndex, ui.guide.query));
const hint = computed(() => (ui.guide.query.trim()
  ? `No built-in guide entry found for “${ui.guide.query.trim()}”. Try a module such as machine, a method such as Pin.value, or a topic such as Wi-Fi.`
  : 'Search for a Python or MicroPython method, module, keyword, or code template.'));

watch(() => ui.guide.open, async (open) => {
  if (!open) return;
  await nextTick();
  search.value?.focus();
  search.value?.select();
});

function openSection(item) {
  ui.guide.frameUrl = item.url;
}
</script>

<template>
  <section
    v-show="ui.guide.open"
    class="guide"
    id="guide-drawer"
    role="dialog"
    aria-label="MicroPython guide"
  >
    <div class="guide__head">
      <strong>MICROPYTHON GUIDE</strong><span class="layout-spacer"></span>
      <button id="btn-close-guide" type="button" aria-label="Close guide" @click="ctx.guide.setGuideOpen(false)">Close</button>
    </div>
    <input
      id="guide-search"
      ref="search"
      v-model="ui.guide.query"
      class="guide__search"
      type="search"
      placeholder="Search a method, module, or topic…"
      autocomplete="off"
    >
    <div class="guide__results" id="guide-results" aria-live="polite">
      <p v-if="!results.length" class="guide__hint">{{ hint }}</p>
      <template v-else>
        <article v-for="item in results" :key="item.name" class="guide__card">
          <div class="guide__card-head">
            <code>{{ item.signature }}</code>
            <span class="guide__type">{{ item.category }}</span>
            <button
              class="guide__open"
              type="button"
              title="Show this section in the documentation viewer"
              @click="openSection(item)"
            >Open section</button>
            <a
              class="guide__open"
              :href="item.url"
              target="_blank"
              rel="noopener noreferrer"
            >Open in browser</a>
          </div>
          <p>{{ item.description || 'No short description is available.' }}</p>
        </article>
      </template>
    </div>
    <iframe
      class="guide__frame"
      id="guide-frame"
      title="Official MicroPython documentation"
      :src="ui.guide.frameUrl"
      loading="lazy"
    ></iframe>
    <div class="guide__hint">Rendered documentation from the MicroPython docs source · click a result to open its section here, or use Open in browser. <a href="https://github.com/micropython/micropython/tree/master/docs" target="_blank" rel="noopener noreferrer" style="color:#9ecbff">Browse docs source on GitHub</a></div>
  </section>
</template>
