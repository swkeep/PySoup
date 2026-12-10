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
import { injectWorkbench } from '../composables/context.js';
import { deviceAccent, accentAlpha } from '../lib/device-accent.js';
import { bindingLabel } from '../keybindings.js';

const store = useWorkbenchStore();
const ctx = injectWorkbench();
const newFileBinding = () => bindingLabel(store.editorSettings, 'newFile');

const tabs = computed(() => [...store.docs.values()].map((doc) => {
  const device = store.devices.find((item) => item.id === doc.deviceId);
  const accent = deviceAccent(doc.deviceId, store.devices);
  const deviceLabel = device
    ? device.transport === 'webrepl' ? `Wi-Fi · ${device.host || device.port}` : `USB · ${device.port}`
    : doc.deviceId || 'Local file';
  return {
    key: doc.key,
    label: doc.label,
    dirty: doc.content !== doc.saved,
    deviceLabel,
    style: {
      '--tab-device-accent': accent,
      '--tab-device-faint': accentAlpha(accent, 0.09),
      '--tab-device-soft': accentAlpha(accent, 0.18),
    },
  };
}));

function activate(key) {
  ctx.editor.activate(key);
}

function close(key) {
  ctx.editor.closeDoc(key);
}
</script>

<template>
  <div class="editor-tabs" id="tabs">
    <div
      v-for="tab in tabs"
      :key="tab.key"
      class="editor-tabs__tab"
      :class="{
        'editor-tabs__tab--active': tab.key === store.activeKey,
        'editor-tabs__tab--dirty': tab.dirty,
      }"
      :style="tab.style"
      :title="`${tab.label} · ${tab.deviceLabel}`"
      :aria-label="`${tab.label}, ${tab.deviceLabel}`"
      role="tab"
      tabindex="0"
      :aria-selected="tab.key === store.activeKey"
      @click="activate(tab.key)"
      @keydown.enter.prevent="activate(tab.key)"
      @keydown.space.prevent="activate(tab.key)"
    >
      <span class="editor-tabs__dot">Py</span>
      <span>{{ tab.label }}</span>
      <span class="editor-tabs__dirty-dot"></span>
      <button
        type="button"
        class="editor-tabs__close"
        aria-label="Close tab"
        title="Close"
        @click.stop="close(tab.key)"
        @keydown.stop
      >×</button>
    </div>
    <button type="button" class="editor-tabs__new-tab" :title="`New file (${newFileBinding()})`" aria-label="New file" @click="ctx.tree.newFile()">＋</button>
  </div>
</template>
