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
import { bindingFor, bindingLabel, formatEventBinding, KEYBINDINGS } from '../keybindings.js';
import { EDITOR_THEMES } from '../editor/themes.js';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();
const settingsTab = ref(ui.editorSettingsSection || 'editor');
const recording = ref('');
const captureError = ref('');
const keybindingGroups = computed(() => {
  const groups = new Map();
  for (const binding of KEYBINDINGS) {
    if (!groups.has(binding.group)) groups.set(binding.group, []);
    groups.get(binding.group).push(binding);
  }
  return [...groups.entries()].map(([name, bindings]) => ({ name, bindings }));
});
const darkThemes = EDITOR_THEMES.filter((theme) => theme.kind === 'dark');
const lightThemes = EDITOR_THEMES.filter((theme) => theme.kind === 'light');

function close() {
  ui.editorSettingsOpen = false;
}

function setSettingsTab(tab) {
  settingsTab.value = tab;
  ui.editorSettingsSection = tab;
}

function save() {
  store.editorSettings.theme = store.editorSettings.theme || 'one-dark';
  if (!['dark', 'vscode-light'].includes(store.editorSettings.ideTheme)) {
    store.editorSettings.ideTheme = 'dark';
  }
  const size = Number(store.editorSettings.fontSize);
  store.editorSettings.fontSize = Number.isFinite(size)
    ? Math.max(10, Math.min(30, size))
    : 15;
  ctx.editor.saveEditorSettings();
}

function beginCapture(id, event) {
  recording.value = id;
  captureError.value = '';
  event.currentTarget.focus();
}

function captureKey(event, id) {
  if (recording.value !== id) return;
  if (event.key === 'Escape') {
    recording.value = '';
    captureError.value = '';
    return;
  }
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  const binding = ['Backspace', 'Delete'].includes(event.key) ? '' : formatEventBinding(event);
  const definition = KEYBINDINGS.find((item) => item.id === id);
  const conflict = binding && KEYBINDINGS.find((item) => item.id !== id
    && item.scope === definition.scope
    && bindingFor(store.editorSettings, item.id) === binding);
  if (conflict) {
    captureError.value = `Already assigned to “${conflict.label}”.`;
    return;
  }
  store.editorSettings.keybindings ||= {};
  store.editorSettings.keybindings[id] = binding;
  save();
  recording.value = '';
  captureError.value = '';
}

function resetKeybindings() {
  store.editorSettings.keybindings = {};
  recording.value = '';
  captureError.value = '';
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
    <div class="settings__card" :class="{ 'settings__card--keybindings': settingsTab === 'keybindings' }">
      <div class="settings__head">
        <strong id="editor-settings-title">SETTINGS</strong>
        <button id="btn-close-editor-settings" type="button" aria-label="Close editor settings" @click="close">Close</button>
      </div>
      <div class="settings__tabs" role="tablist" aria-label="Settings sections">
        <button type="button" role="tab" :aria-selected="settingsTab === 'editor'" :class="{ 'settings__tab--active': settingsTab === 'editor' }" @click="setSettingsTab('editor')">Editor</button>
        <button type="button" role="tab" :aria-selected="settingsTab === 'keybindings'" :class="{ 'settings__tab--active': settingsTab === 'keybindings' }" @click="setSettingsTab('keybindings')">Keybindings</button>
      </div>
      <div v-if="settingsTab === 'editor'" class="settings__section">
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
            <optgroup label="Dark themes">
              <option v-for="theme in darkThemes" :key="theme.id" :value="theme.id">{{ theme.name }}</option>
            </optgroup>
            <optgroup label="Light themes">
              <option v-for="theme in lightThemes" :key="theme.id" :value="theme.id">{{ theme.name }}</option>
            </optgroup>
          </select>
        </label>
        <label class="settings__field">IDE theme
          <select id="ide-theme" v-model="store.editorSettings.ideTheme" @change="save">
            <option value="dark">Dark (Default)</option>
            <option value="vscode-light">VS Code Light</option>
          </select>
        </label>
        <p class="settings__hint">Changes apply immediately and are saved in this browser.</p>
      </div>
      <div v-else class="settings__keybindings">
        <div class="settings__keybindings-head">
          <p>Click a shortcut and press the keys you want to assign. Shortcuts are saved in this browser.</p>
          <button type="button" @click="resetKeybindings">Reset defaults</button>
        </div>
        <section v-for="group in keybindingGroups" :key="group.name" class="settings__keybinding-group">
          <h3>{{ group.name }}</h3>
          <div v-for="item in group.bindings" :key="item.id" class="settings__keybinding-row">
            <span>{{ item.label }}</span>
            <button
              type="button"
              class="settings__keybinding"
              :class="{ 'settings__keybinding--recording': recording === item.id }"
              data-keybinding-capture
              :aria-label="`Change shortcut for ${item.label}`"
              @click="beginCapture(item.id, $event)"
              @keydown="captureKey($event, item.id)"
            >{{ recording === item.id ? 'Press keys…' : (bindingLabel(store.editorSettings, item.id) || 'Unassigned') }}</button>
          </div>
        </section>
        <p v-if="captureError" class="settings__keybinding-error" role="alert">{{ captureError }}</p>
        <p class="settings__hint">Shell history and completion shortcuts apply while the Shell input is focused. Press Esc to cancel recording.</p>
      </div>
    </div>
  </section>
</template>
