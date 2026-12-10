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
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { injectWorkbench } from '../composables/context.js';

const ctx = injectWorkbench();

const NAMES = ['file', 'edit', 'view', 'run', 'help'];
const LABELS = { file: 'File', edit: 'Edit', view: 'View', run: 'Run', help: 'Help' };

const open = ref('');
const left = ref(0);
const top = ref(0);
const entries = computed(() => (open.value ? ctx.menus.items[open.value] || [] : []));

function toggle(name, event) {
  if (open.value === name) {
    open.value = '';
    return;
  }
  // Fixed positioning at body level: the header clips overflowing children.
  const rect = event.currentTarget.getBoundingClientRect();
  left.value = Math.max(6, Math.min(rect.left, window.innerWidth - 231));
  top.value = Math.round(rect.bottom + 6);
  open.value = name;
}

function close() {
  open.value = '';
}

function labelFor(entry) {
  return typeof entry.label === 'function' ? entry.label() : entry.label;
}

function keysFor(entry) {
  const keys = typeof entry.keys === 'function' ? entry.keys() : entry.keys;
  return typeof keys === 'string' ? keys.replace('Backtick', '`') : keys;
}

function run(entry) {
  close();
  entry.action();
}

function onDocumentClick() {
  close();
}

function onKeydown(event) {
  if (event.key === 'Escape') close();
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick);
  document.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <nav class="menubar" id="menu-left">
    <button
      v-for="name in NAMES"
      :key="name"
      type="button"
      class="menubar__item"
      :class="{ 'menubar__item--open': open === name }"
      :data-menu="name"
      :aria-expanded="open === name"
      @click.stop="toggle(name, $event)"
    >{{ LABELS[name] }}</button>
  </nav>

  <Teleport to="body">
    <div
      v-if="open"
      class="menu-dropdown"
      :style="{ left: `${left}px`, top: `${top}px` }"
      @click.stop
    >
      <template v-for="(entry, index) in entries" :key="index">
        <div v-if="entry.rule" class="menu-divider"></div>
        <button v-else @click="run(entry)">
          <span>{{ labelFor(entry) }}</span>
          <span v-if="keysFor(entry)" class="menu-dropdown__keys">{{ keysFor(entry) }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>
