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
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();

function close() {
  ui.editorSettingsOpen = false;
}

function save() {
  const size = Number(store.editorSettings.fontSize);
  store.editorSettings.fontSize = Number.isFinite(size)
    ? Math.max(10, Math.min(30, size))
    : 15;
  ctx.editor.saveEditorSettings();
}
</script>

<template>
  <section
    v-show="ui.editorSettingsOpen"
    class="settings"
    id="editor-settings"
    role="dialog"
    aria-modal="true"
    aria-labelledby="editor-settings-title"
    @click.self="close"
  >
    <div class="settings__card">
      <div class="settings__head">
        <strong id="editor-settings-title">EDITOR SETTINGS</strong>
        <button id="btn-close-editor-settings" type="button" aria-label="Close editor settings" @click="close">Close</button>
      </div>
      <label class="settings__field">Font family
        <select id="editor-font-family" v-model="store.editorSettings.fontFamily" @change="save">
          <option value='"JetBrains Mono", "Fira Code", Consolas, monospace'>JetBrains Mono / Fira Code</option>
          <option value="Consolas, monospace">Consolas</option>
          <option value='"Courier New", monospace'>Courier New</option>
          <option value="monospace">System monospace</option>
        </select>
      </label>
      <label class="settings__field">Font size <span><input id="editor-font-size" v-model.number="store.editorSettings.fontSize" type="number" min="10" max="30" step="1" @change="save"> px</span></label>
      <label class="settings__field">Editor theme
        <select id="editor-theme" v-model="store.editorSettings.theme" @change="save">
          <option value="dark">Dark</option><option value="light">Light</option>
        </select>
      </label>
      <p class="settings__hint">Changes apply immediately and are saved in this browser.</p>
    </div>
  </section>
</template>
