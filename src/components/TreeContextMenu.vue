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
import { onBeforeUnmount, onMounted, ref } from 'vue';

const props = defineProps({
  x: { type: Number, required: true },
  y: { type: Number, required: true },
  entry: { type: Object, default: null },
});
const emit = defineEmits(['select', 'close']);

const menu = ref(null);
const left = ref(props.x);
const top = ref(props.y);

function onDocumentClick(event) {
  if (!menu.value?.contains(event.target)) emit('close');
}
function onKeydown(event) {
  if (event.key === 'Escape') emit('close');
}

onMounted(() => {
  // Measure after render so the menu stays inside the viewport, like the
  // imperative version did.
  const box = menu.value?.getBoundingClientRect();
  if (box) {
    left.value = Math.max(6, Math.min(props.x, window.innerWidth - box.width - 8));
    top.value = Math.max(6, Math.min(props.y, window.innerHeight - box.height - 8));
  }
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick);
  document.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <Teleport to="body">
    <div
      id="tree-menu"
      ref="menu"
      class="tree__menu"
      :style="{ left: `${left}px`, top: `${top}px` }"
      @click.stop
    >
      <template v-if="entry">
        <button type="button" @click="emit('select', 'open')">Open</button>
        <div class="menu-divider"></div>
      </template>
      <button type="button" @click="emit('select', 'new-file')">New file here</button>
      <button type="button" @click="emit('select', 'new-folder')">New folder here</button>
      <template v-if="entry">
        <div class="menu-divider"></div>
        <button type="button" @click="emit('select', 'rename')">Rename or move…</button>
        <button type="button" @click="emit('select', 'delete')">
          {{ entry.directory ? 'Delete folder' : 'Delete file' }}
        </button>
      </template>
      <template v-else>
        <div class="menu-divider"></div>
        <button type="button" @click="emit('select', 'refresh')">Refresh files</button>
      </template>
    </div>
  </Teleport>
</template>
