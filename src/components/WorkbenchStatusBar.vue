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
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';
import packageMeta from '../../package.json';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();

const jedi = computed(() => {
  const status = store.languageStatusInfo;
  if (!status?.language_service) {
    return {
      label: 'Jedi unavailable',
      state: 'unavailable',
      title: 'Install Jedi from requirements.txt to enable Python language features.',
    };
  }
  if (store.jediPending) {
    return { label: `Jedi working (${store.jediPending})`, state: 'working', title: 'Jedi is answering a language request.' };
  }
  if (store.jediLastError) {
    return { label: 'Jedi error', state: 'error', title: store.jediLastError };
  }
  return { label: 'Jedi ready', state: 'ready', title: 'Python language service is ready.' };
});

const index = computed(() => {
  const cache = store.languageStatusInfo?.language_cache || { state: 'unavailable' };
  const progress = cache.total ? `${cache.done}/${cache.total}` : '';
  const labels = {
    indexing: `Indexing ${progress || 'board'}`,
    refreshing: `Refreshing ${progress || 'board'}`,
    ready: `Board indexed (${cache.total || 0})`,
    queued: 'Index queued',
    error: 'Index error',
    disconnected: 'Board index off',
    unavailable: 'Index unavailable',
  };
  return {
    label: labels[cache.state] || 'Index pending',
    state: cache.state || 'unavailable',
    title: cache.error || (cache.state === 'ready'
      ? `${cache.total || 0} board Python file(s) are indexed for Jedi.`
      : 'ESP32 Python project cache status.'),
  };
});
</script>

<template>
  <footer class="statusbar">
    <button
      class="icon"
      id="btn-sidebar-toggle"
      type="button"
      title="Toggle sidebar (Ctrl/Meta + B)"
      aria-label="Toggle sidebar"
      :class="{ 'icon--active': store.sidebarOpen }"
      :aria-expanded="store.sidebarOpen"
      aria-controls="sidebar"
      @click="store.toggleSidebar()"
    >
      <i class="pi pi-sidebar" aria-hidden="true"></i>
    </button>
    <button
      class="icon"
      id="btn-footer-shell-toggle"
      type="button"
      :class="{ 'icon--active': store.shellVisible }"
      :aria-expanded="store.shellVisible"
      :aria-label="store.shellVisible ? 'Hide terminal' : 'Show terminal'"
      :title="(store.shellVisible ? 'Hide' : 'Show') + ' terminal (Ctrl/Meta + backtick)'"
      aria-controls="shell"
      @click="ctx.layout.toggleShell"
    >
      <i class="pi pi-code" aria-hidden="true"></i>
    </button>
    <span class="statusbar__logo">Py</span>
    <nav class="statusbar__breadcrumbs">
      <span id="status-workspace">{{ ui.status.workspace }}</span>
      <i class="pi pi-angle-right statusbar__chevron" aria-hidden="true"></i>
      <span class="statusbar__current-file" id="status-file">{{ ui.status.file }}</span>
    </nav>
    <div class="statusbar__right">
      <span id="status-pos">{{ ui.status.cursor }}</span>
      <span class="statusbar__language" id="status-jedi" :data-state="jedi.state" :title="jedi.title">{{ jedi.label }}</span>
      <span class="statusbar__language" id="status-index" :data-state="index.state" :title="index.title">{{ index.label }}</span>
      <span id="status-version" class="statusbar__version" :title="`PySoup version ${packageMeta.version}`">v{{ packageMeta.version }}</span>
    </div>
  </footer>
</template>
