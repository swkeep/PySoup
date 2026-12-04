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
import { formatSize } from '../lib/files.js';
import {
  fileIconKind,
  sortNodes,
} from '../lib/tree.js';

const props = defineProps({
  entry: { type: Object, required: true },
  depth: { type: Number, default: 0 },
});
const emit = defineEmits(['menu']);

const store = useWorkbenchStore();
const ctx = injectWorkbench();

const expanded = computed(() => !store.collapsedFolders.has(props.entry.path));
const loading = computed(() => store.treeLoading.has(props.entry.path));
const children = computed(() => sortNodes(store.treeChildren.get(props.entry.path)));
const isSd = computed(() => props.entry.path === store.SD_ROOT);
const activePath = computed(() => {
  const doc = store.activeKey ? store.docs.get(store.activeKey) : null;
  return doc ? doc.path || doc.key : null;
});
const indent = computed(() => ({ paddingLeft: `${5 + props.depth * 14}px` }));

function openMenu(event) {
  emit('menu', { x: event.clientX, y: event.clientY, entry: props.entry });
}

function open() {
  ctx.editor.openWorkspaceFile(props.entry.path);
  // The explorer is an overlay on narrow screens; get out of the way.
  if (window.matchMedia('(max-width: 820px)').matches) store.sidebarOpen = false;
}

function toggle() {
  ctx.tree.toggleFolder(props.entry);
}
</script>

<template>
  <li v-if="!entry.directory">
    <div
      class="tree__row"
      :class="{ 'tree__row--active-file': activePath === entry.path }"
      :style="indent"
      role="treeitem"
      tabindex="0"
      :aria-selected="activePath === entry.path"
      :title="`${entry.path} · ${formatSize(entry.size)}`"
      @click="open"
      @keydown.enter.prevent="open"
      @keydown.space.prevent="open"
      @contextmenu.prevent.stop="openMenu"
    >
      <i class="pi pi-file tree__file-icon" :class="fileIconKind(entry.name) ? 'tree__file-icon--' + fileIconKind(entry.name) : ''" aria-hidden="true"></i>
      <span class="tree__file-name">{{ entry.name }}</span>
    </div>
  </li>

  <li v-else class="tree__item" :class="{ 'tree__item--collapsed': !expanded }">
    <div
      class="tree__row"
      :class="{ 'tree__row--loading': loading }"
      :style="indent"
      role="treeitem"
      tabindex="0"
      :aria-expanded="expanded"
      :title="isSd ? `SD card · ${entry.path}` : entry.path"
      @click="toggle"
      @keydown.enter.prevent="toggle"
      @keydown.space.prevent="toggle"
      @contextmenu.prevent.stop="openMenu"
    >
      <span class="tree__chevron-wrap"><i class="pi pi-chevron-right chevron" aria-hidden="true"></i></span>
      <i class="pi tree__file-icon" :class="isSd ? 'pi-database tree__file-icon--sd' : 'pi-folder'" aria-hidden="true"></i>
      <span class="tree__file-name">{{ entry.name }}</span>
    </div>

    <ul v-if="expanded" class="tree__list">
      <FileTreeNode
        v-for="child in children"
        :key="child.path"
        :entry="child"
        :depth="depth + 1"
        @menu="emit('menu', $event)"
      />
    </ul>
  </li>
</template>
