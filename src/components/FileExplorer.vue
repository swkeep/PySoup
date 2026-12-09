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
import { sortNodes } from '../lib/tree.js';
import FileTreeNode from './FileTreeNode.vue';
import TreeContextMenu from './TreeContextMenu.vue';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();

const menu = ref(null);
const rootEntries = computed(() => sortNodes(store.treeRoot));
const refreshDisabled = computed(() => !store.devices.length || store.treeRefreshCount > 0);
const refreshTitle = computed(() => {
  if (!store.devices.length) return 'Connect an ESP32 to refresh board files';
  if (store.treeRefreshCount > 0) return 'Refreshing board files and open tabs...';
  return 'Refresh board files and open tabs';
});
const sdTitle = computed(() => {
  if (!store.deviceConnected) return 'Connect an ESP32 to mount its SD card';
  if (store.sdMounted) {
    return `SD card mounted at ${store.SD_ROOT}${store.sdManaged ? ' · click to unmount' : ' · mounted by board'}`;
  }
  return `Mount the SD card at ${store.sdPins.path} (right-click for settings)`;
});

function openMenu(payload) {
  menu.value = payload;
}

async function select(action) {
  const entry = menu.value?.entry || null;
  menu.value = null;
  if (entry?.deviceGroup) return;
  if (entry?.deviceId && entry.deviceId !== store.activeDeviceId) await ctx.board.selectDevice(entry.deviceId);
  if (action === 'open' && entry) {
    ctx.editor.openWorkspaceFile(entry.path, entry.deviceId);
  } else if (action === 'new-file' || action === 'new-folder') {
    if (entry) {
      store.currentDir = entry.directory
        ? entry.path
        : entry.path.replace(/\/[^/]*$/, '') || '/';
    }
    if (action === 'new-file') ctx.tree.newFile();
    else ctx.tree.newFolder();
  } else if (action === 'rename' && entry) {
    ctx.tree.renameEntry(entry);
  } else if (action === 'delete' && entry) {
    ctx.tree.deleteEntry(entry);
  } else if (action === 'refresh') {
    ctx.tree.refreshTree({ reload: true });
  }
}

function refresh() {
  ctx.tree.refreshTree({ reload: true, refreshOpenDocs: true, announce: true });
}
</script>

<template>
  <aside class="sidebar" id="sidebar" :class="{ 'sidebar--collapsed': !store.sidebarOpen }" :aria-hidden="!store.sidebarOpen">
    <div class="sidebar__inner">
      <div class="panel">
        <div class="panel-heading">
          <span id="tree-title">ESP32 files</span>
          <div class="panel-heading__actions">
            <button class="icon icon--small" id="btn-new" title="New file (Ctrl+N)" @click="ctx.tree.newFile">
              <i class="pi pi-file-plus" aria-hidden="true"></i>
            </button>
            <button class="icon icon--small" id="btn-new-folder" title="New folder" @click="ctx.tree.newFolder">
              <i class="pi pi-folder-plus" aria-hidden="true"></i>
            </button>
            <button class="icon icon--small" id="btn-save" title="Save (Ctrl+S)" @click="ctx.tree.save">
              <i class="pi pi-save" aria-hidden="true"></i>
            </button>
            <button
              class="icon icon--small"
              id="btn-backup"
              type="button"
              title="Download all board files as a ZIP backup"
              aria-label="Download all board files as a ZIP backup"
              :disabled="!store.deviceConnected || store.boardBackupRunning"
              @click="ctx.tree.downloadBoardBackup"
            >
              <i class="pi pi-download" aria-hidden="true"></i>
            </button>
            <button
              class="icon icon--small"
              id="btn-sd"
              type="button"
              :class="{ 'icon--on': store.deviceConnected && store.sdMounted }"
              :title="sdTitle"
              :aria-label="sdTitle"
              :aria-pressed="!!store.sdMounted"
              :disabled="!store.deviceConnected"
              @click="ctx.board.toggleSd"
              @contextmenu.prevent="ctx.board.editSdSettings"
            >
              <i class="pi pi-database" aria-hidden="true"></i>
            </button>
            <button
              class="icon icon--small"
              id="btn-refresh"
              :class="{ 'icon--spinning': store.treeRefreshCount > 0 }"
              :title="refreshTitle"
              :aria-label="refreshTitle"
              :aria-busy="store.treeRefreshCount > 0"
              :disabled="refreshDisabled"
              @click="refresh"
            >
              <i class="pi pi-refresh" aria-hidden="true"></i>
            </button>
            <!-- Kept for keyboard/automation hooks; the visible action is #btn-new. -->
            <button class="icon icon--small" id="btn-new-file" title="Create a file" hidden @click="ctx.tree.newFile">
              <i class="pi pi-file" aria-hidden="true"></i>
            </button>
          </div>
        </div>

        <div v-if="ui.reconnect.visible" class="reconnect" id="reconnect">
          <span id="reconnect-text">{{ ui.reconnect.text }}</span>
          <button id="btn-reconnect" @click="ctx.board.reconnectRememberedBoard">Reconnect</button>
          <button class="reconnect__dismiss" id="btn-dismiss-reconnect" title="Dismiss" @click="ui.setReconnect(false)">✕</button>
        </div>

        <div
          class="tree__body tree"
          id="tree"
          :aria-busy="store.treeRefreshCount > 0"
          @contextmenu.prevent="openMenu({ x: $event.clientX, y: $event.clientY, entry: null })"
          @scroll="menu = null"
        >
          <ul v-if="rootEntries.length" class="tree__list">
            <FileTreeNode
              v-for="entry in rootEntries"
              :key="entry.treeKey || entry.path"
              :entry="entry"
              :depth="0"
              @menu="openMenu"
            />
          </ul>
          <div v-else class="empty-state">
            {{ store.deviceConnected
              ? 'No files on this ESP32 yet. Press ＋ to create main.py.'
              : 'Connect an ESP32 to browse its files.' }}
          </div>
        </div>
      </div>
    </div>

    <TreeContextMenu
      v-if="menu && !menu.entry?.deviceGroup"
      :x="menu.x"
      :y="menu.y"
      :entry="menu.entry"
      @select="select"
      @close="menu = null"
    />
  </aside>
</template>
