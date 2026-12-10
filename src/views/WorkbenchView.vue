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
import { onBeforeUnmount, onMounted, provide, ref, watch } from 'vue';
import WorkbenchHeader from '../components/WorkbenchHeader.vue';
import GlobalDialogs from '../components/GlobalDialogs.vue';
import FileExplorer from '../components/FileExplorer.vue';
import EditorWorkspace from '../components/EditorWorkspace.vue';
import InspectorPanel from '../components/InspectorPanel.vue';
import WorkbenchStatusBar from '../components/WorkbenchStatusBar.vue';
import { WORKBENCH_KEY } from '../composables/context.js';
import { useWorkbench } from '../composables/useWorkbench.js';

const root = ref(null);
const workbench = useWorkbench(root);
provide(WORKBENCH_KEY, workbench.ctx);

const stopIdeThemeWatch = watch(
  () => workbench.store.editorSettings.ideTheme || 'dark',
  (theme) => { document.documentElement.dataset.ideTheme = theme; },
  { immediate: true },
);

onMounted(() => workbench.mount());
onBeforeUnmount(() => {
  stopIdeThemeWatch();
  delete document.documentElement.dataset.ideTheme;
  workbench.dispose();
});
</script>

<template>
  <div class="app" ref="root" :data-ide-theme="workbench.store.editorSettings.ideTheme || 'dark'">
    <WorkbenchHeader />
    <GlobalDialogs />
    <main class="workspace">
      <FileExplorer />
      <EditorWorkspace />
      <InspectorPanel />
    </main>
    <WorkbenchStatusBar />
  </div>
</template>
