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
import { computed, ref, watch } from 'vue';
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';
import EditorTabs from './EditorTabs.vue';
import ShellPanel from './ShellPanel.vue';
import TransferOverlay from './TransferOverlay.vue';
import BinaryPreview from './BinaryPreview.vue';
import CsvPreview from './CsvPreview.vue';
import SymbolPeek from './SymbolPeek.vue';
import { bindingLabel } from '../keybindings.js';
import { editorThemeVariables } from '../editor/themes.js';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();
const shellRef = ref(null);
const csvSource = ref(false);

const activeDoc = computed(() => store.docs.get(store.activeKey) || null);
const isCsv = computed(() => /\.csv$/i.test(activeDoc.value?.path || activeDoc.value?.label || ''));
watch(() => store.activeKey, () => { csvSource.value = false; });
const keyLabel = (id) => bindingLabel(store.editorSettings, id);

const editorStyle = computed(() => {
  const { fontFamily, fontSize, theme } = store.editorSettings;
  return {
    '--editor-font-family': fontFamily,
    '--editor-font-size': `${fontSize}px`,
    ...editorThemeVariables(theme),
  };
});

function onSplitterDown(event) {
  event.preventDefault();
  const shell = shellRef.value?.$el;
  const startY = event.clientY;
  const startHeight = shell ? shell.getBoundingClientRect().height : 220;
  const onMove = (move) => {
    const height = Math.min(window.innerHeight * 0.7, Math.max(90, startHeight + (startY - move.clientY)));
    ui.shellHeight = height;
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    store.view?.requestMeasure();
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}
</script>

<template>
  <div class="editor-layout">
    <section class="panel editor-panel">
      <EditorTabs />

      <div class="editor" id="editor" :style="editorStyle" :data-theme="store.editorSettings.theme">
        <div
          id="cm-editor"
          class="codemirror-host"
          aria-label="Python code editor"
          v-show="!!activeDoc && !activeDoc.binary && (!isCsv || csvSource)"
        ></div>
        <BinaryPreview v-if="activeDoc?.binary" :bytes="activeDoc.binary" />
        <CsvPreview v-if="isCsv && !csvSource && !activeDoc?.binary" :content="activeDoc?.content || ''" @edit="csvSource = true" />
        <SymbolPeek />
        <TransferOverlay />

        <div v-if="!store.activeKey" class="welcome" id="welcome">
          <span class="welcome__mark" aria-hidden="true">Py</span>
          <strong>Open a file to start</strong>
          <p class="welcome__copy">Choose a script in <b>ESP32 files</b>, or create a new one. Run sends it to the board, and the Shell below runs MicroPython interactively.</p>
          <div class="welcome__actions">
            <button type="button" class="welcome__button" @click="ctx.tree.newFile()">
              <i class="pi pi-plus" aria-hidden="true"></i>
              New file
            </button>
            <button type="button" class="welcome__button welcome__button--ghost" @click="ctx.guide.setGuideOpen(true)">
              MicroPython guide
            </button>
          </div>
          <span class="welcome__hint"><kbd>{{ keyLabel('newFile') }}</kbd> new file <span>·</span> <kbd>{{ keyLabel('openGuide') }}</kbd> docs</span>
        </div>
      </div>

      <div
        class="splitter"
        id="splitter"
        title="Drag to resize the Shell"
        :hidden="!store.shellVisible"
        @mousedown.prevent="onSplitterDown"
      ></div>

      <ShellPanel ref="shellRef" />
    </section>
  </div>
</template>
