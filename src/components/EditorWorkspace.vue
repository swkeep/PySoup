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
import { computed, ref } from 'vue';
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';
import EditorTabs from './EditorTabs.vue';
import ShellPanel from './ShellPanel.vue';
import TransferOverlay from './TransferOverlay.vue';
import BinaryPreview from './BinaryPreview.vue';
import SymbolPeek from './SymbolPeek.vue';
import { bindingLabel } from '../keybindings.js';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();
const shellRef = ref(null);

const activeDoc = computed(() => store.docs.get(store.activeKey) || null);
const keyLabel = (id) => bindingLabel(store.editorSettings, id);

const editorStyle = computed(() => {
  const { fontFamily, fontSize, theme } = store.editorSettings;
  const light = theme === 'light';
  return {
    '--editor-font-family': fontFamily,
    '--editor-font-size': `${fontSize}px`,
    '--editor-bg': light ? '#fbfbfc' : '#1b1b1b',
    '--editor-fg': light ? '#24272b' : '#e6e6e6',
    '--editor-gutter': light ? '#72777f' : '#6b6b6b',
    '--editor-active-line': light ? 'rgba(0,0,0,.045)' : 'rgba(255,255,255,.028)',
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

      <div class="editor" id="editor">
        <div
          id="cm-editor"
          class="codemirror-host"
          aria-label="Python code editor"
          :style="editorStyle"
          :data-theme="store.editorSettings.theme"
          v-show="!!activeDoc && !activeDoc.binary"
        ></div>
        <BinaryPreview v-if="activeDoc?.binary" :bytes="activeDoc.binary" />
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
