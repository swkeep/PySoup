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

const treeKey = computed(() => props.entry.treeKey || props.entry.path);
const expanded = computed(() => !store.collapsedFolders.has(treeKey.value));
const loading = computed(() => store.treeLoading.has(treeKey.value));
const children = computed(() => sortNodes(store.treeChildren.get(treeKey.value)));
const isSd = computed(() => props.entry.sdRoot && props.entry.path === props.entry.sdRoot);
const activePath = computed(() => {
  const doc = store.activeKey ? store.docs.get(store.activeKey) : null;
  return doc?.deviceId === props.entry.deviceId ? doc.path || doc.key : null;
});
const indent = computed(() => ({ paddingLeft: `${5 + props.depth * 14}px` }));
const actionsIndent = computed(() => ({ paddingLeft: `${23 + props.depth * 14}px` }));
const device = computed(() => store.devices.find((item) => item.id === props.entry.deviceId) || null);
const deviceSd = computed(() => !!device.value?.sd?.mounted);
const deviceLabel = computed(() => (props.entry.transport === 'webrepl' ? 'Wi-Fi' : 'USB'));
const deviceAddress = computed(() => (props.entry.transport === 'webrepl'
  ? props.entry.host || props.entry.port || ''
  : props.entry.port || ''));

// Each board gets its own section accent, drawn from the IDE palette.
const DEVICE_ACCENTS = ['#6f9cf5', '#4cd964', '#e7b33a', '#b48ef5', '#4cc9c0', '#f08a5d'];

function accentAlpha(hex, alpha) {
  const value = parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

const deviceAccent = computed(() => {
  const index = store.devices.findIndex((item) => item.id === props.entry.deviceId);
  return DEVICE_ACCENTS[(index < 0 ? 0 : index) % DEVICE_ACCENTS.length];
});

const deviceStyle = computed(() => {
  if (!props.entry.deviceGroup) return {};
  const accent = deviceAccent.value;
  return {
    '--device-accent': accent,
    '--device-accent-soft': accentAlpha(accent, 0.16),
    '--device-accent-faint': accentAlpha(accent, 0.07),
    '--device-accent-line': accentAlpha(accent, 0.45),
    '--device-accent-hover': accentAlpha(accent, 0.22),
  };
});
const backupRunning = computed(() => store.boardBackupIds.has(props.entry.deviceId));
const deviceActive = computed(() => (store.running && store.runningDeviceId === props.entry.deviceId)
  || store.shellRunningOn(props.entry.deviceId));
const disconnectTitle = computed(() => (deviceActive.value
  ? `Stop the running program on ${props.entry.name} before disconnecting`
  : `Disconnect from ${props.entry.name}`));
const dirtyCount = computed(() => [...store.docs.values()].filter(
  (doc) => doc.deviceId === props.entry.deviceId && !doc.binary && ctx.editor.isDirty(doc)
).length);
const saveTitle = computed(() => (dirtyCount.value
  ? `Save ${dirtyCount.value} unsaved file${dirtyCount.value === 1 ? "" : "s"} on ${props.entry.name}`
  : `No unsaved changes on ${props.entry.name}`));
const sdTitle = computed(() => {
  if (deviceSd.value) {
    return device.value?.sd?.managed
      ? `Unmount the SD card on ${props.entry.name}`
      : `SD card mounted on ${props.entry.name} by the board`;
  }
  return `Mount the SD card on ${props.entry.name} (right-click for settings)`;
});

function openMenu(event) {
  emit('menu', { x: event.clientX, y: event.clientY, entry: props.entry });
}

async function open() {
  if (props.entry.deviceId !== store.activeDeviceId) await ctx.board.selectDevice(props.entry.deviceId);
  ctx.editor.openWorkspaceFile(props.entry.path, props.entry.deviceId);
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

  <li
    v-else
    class="tree__item"
    :class="{ 'tree__item--collapsed': !expanded, 'tree__item--device': entry.deviceGroup }"
    :style="deviceStyle"
  >
    <div
      class="tree__row"
      :class="{ 'tree__row--loading': loading, 'tree__row--device': entry.deviceGroup, 'tree__row--device-active': entry.deviceGroup && entry.deviceId === store.activeDeviceId }"
      :style="indent"
      role="treeitem"
      tabindex="0"
      :aria-expanded="expanded"
      :title="entry.deviceGroup ? `${entry.transport === 'webrepl' ? 'WebREPL' : 'USB serial'} · ${entry.name}` : (isSd ? `SD card · ${entry.path}` : entry.path)"
      @click="toggle"
      @keydown.enter.prevent="toggle"
      @keydown.space.prevent="toggle"
      @contextmenu.prevent.stop="openMenu"
    >
      <span class="tree__chevron-wrap"><i class="pi pi-chevron-right chevron" aria-hidden="true"></i></span>
      <i class="pi tree__file-icon" :class="entry.deviceGroup ? (entry.transport === 'webrepl' ? 'pi-wifi' : 'pi-desktop') : (isSd ? 'pi-database tree__file-icon--sd' : 'pi-folder')" aria-hidden="true"></i>
      <span class="tree__file-name">{{ entry.deviceGroup ? deviceLabel : entry.name }}</span>
      <span v-if="entry.deviceGroup" class="tree__device-address">
        <span class="tree__device-dot" aria-hidden="true"></span>
        {{ deviceAddress }}
      </span>
    </div>

    <div
      v-if="entry.deviceGroup"
      class="tree__device-actions"
      :class="{ 'tree__device-actions--active': entry.deviceId === store.activeDeviceId }"
      :style="actionsIndent"
      role="toolbar"
      :aria-label="`Actions for ${entry.name}`"
    >
      <div class="tree__device-actions-group">
        <button class="tree__device-action" type="button" :title="`New file on ${entry.name}`" :aria-label="`New file on ${entry.name}`" @click.stop="ctx.tree.newFile(entry.deviceId)">
          <i class="pi pi-file-plus" aria-hidden="true"></i>
        </button>
        <button class="tree__device-action" type="button" :title="`New folder on ${entry.name}`" :aria-label="`New folder on ${entry.name}`" @click.stop="ctx.tree.newFolder(entry.deviceId)">
          <i class="pi pi-folder-plus" aria-hidden="true"></i>
        </button>
      </div>
      <span class="tree__device-actions-sep" aria-hidden="true"></span>
      <div class="tree__device-actions-group">
        <button class="tree__device-action" :class="{ 'tree__device-action--dirty': dirtyCount }" type="button" :title="saveTitle" :aria-label="saveTitle" :disabled="!dirtyCount" @click.stop="ctx.tree.save(entry.deviceId)">
          <i class="pi pi-save" aria-hidden="true"></i>
        </button>
        <button class="tree__device-action" :class="{ 'tree__device-action--busy': backupRunning }" type="button" :title="`Download a ZIP backup of ${entry.name}`" :aria-label="`Download a ZIP backup of ${entry.name}`" :disabled="backupRunning" @click.stop="ctx.tree.downloadBoardBackup(entry.deviceId)">
          <i class="pi" :class="backupRunning ? 'pi-spinner' : 'pi-download'" aria-hidden="true"></i>
        </button>
      </div>
      <span class="tree__device-actions-sep" aria-hidden="true"></span>
      <div class="tree__device-actions-group">
        <button class="tree__device-action" :class="{ 'tree__device-action--on': deviceSd }" type="button" :title="sdTitle" :aria-label="sdTitle" :aria-pressed="deviceSd" @click.stop="ctx.board.toggleSd(entry.deviceId)" @contextmenu.prevent.stop="ctx.board.editSdSettings">
          <i class="pi pi-database" aria-hidden="true"></i>
        </button>
        <button class="tree__device-action" :class="{ 'tree__device-action--busy': store.treeRefreshCount > 0 }" type="button" :title="`Refresh files on ${entry.name}`" :aria-label="`Refresh files on ${entry.name}`" :disabled="store.treeRefreshCount > 0" @click.stop="ctx.tree.refreshDevice(entry.deviceId)">
          <i class="pi pi-refresh" aria-hidden="true"></i>
        </button>
      </div>
      <div class="tree__device-actions-group tree__device-actions-group--end">
        <span class="tree__device-actions-sep" aria-hidden="true"></span>
        <button class="tree__device-action tree__device-action--danger" type="button" :title="disconnectTitle" :aria-label="disconnectTitle" :disabled="deviceActive || store.connectionBusy || store.treeRefreshCount > 0" @click.stop="ctx.board.disconnectDevice(entry.deviceId)">
          <i class="pi pi-power-off" aria-hidden="true"></i>
        </button>
      </div>
    </div>

    <ul v-if="expanded" class="tree__list">
      <FileTreeNode
        v-for="child in children"
        :key="child.treeKey || child.path"
        :entry="child"
        :depth="depth + 1"
        @menu="emit('menu', $event)"
      />
    </ul>
  </li>
</template>
