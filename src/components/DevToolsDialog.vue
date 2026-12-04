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
import { computed, onBeforeUnmount, onMounted, nextTick, ref } from 'vue';
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();

const packageName = ref('');
const target = ref('');
const catalogQuery = ref('');
const packageInput = ref(null);

const packageDisabled = computed(() => !store.deviceConnected || store.devToolBusy);
const matches = computed(() => {
  const query = catalogQuery.value.trim().toLowerCase();
  return store.mipCatalogPackages
    .filter((pkg) => `${pkg.name} ${pkg.description || ''}`.toLowerCase().includes(query));
});
const shownCatalog = computed(() => matches.value.slice(0, 40));
const catalogStatus = computed(() => {
  if (ui.devtools.catalogError) return ui.devtools.catalogError;
  if (store.mipCatalogLoading) return 'Loading the MicroPython package catalog…';
  if (!store.mipCatalogLoaded) return 'Package catalog not loaded.';
  if (catalogQuery.value.trim()) {
    const count = matches.value.length;
    return `${count} package(s) match${count === 1 ? '' : 'es'}.`;
  }
  return `${store.mipCatalogPackages.length} package(s) in the official catalog.`;
});
const installedNote = computed(() => (store.mipListLoaded
  ? 'No files were found in /lib.'
  : 'Refresh to list files in /lib.'));

const deviceInfo = computed(() => store.detectedDeviceInfo);
const deviceRows = computed(() => {
  const info = deviceInfo.value;
  if (!info || info.error) return [];
  return [
    ['Framework', info.framework],
    ['Implementation', info.implementation],
    ['Firmware version', info.version],
    ['Firmware build', info.build],
    ['Platform', info.platform],
    ['Release', info.release],
    ['Board / machine', info.machine],
    ['Chip', info.chip],
    ['CPU frequency', info.cpu_hz ? `${info.cpu_hz} Hz` : ''],
    ['Unique ID', info.unique_id],
  ].filter(([, value]) => value !== undefined && value !== null && value !== '');
});
const deviceModules = computed(() => {
  const modules = Object.entries(deviceInfo.value?.modules || {});
  return modules.map(([name, available]) => `${name}${available ? ' available' : ' unavailable'}`).join(' · ')
    || 'No modules detected';
});
const deviceNote = computed(() => {
  if (deviceInfo.value?.error) return deviceInfo.value.error;
  if (!store.deviceConnected) return 'Connect a board to detect its firmware.';
  if (!deviceInfo.value) return 'Detecting board details…';
  return '';
});

function close() {
  ctx.board.closeDeveloperTools();
}

function selectPackage(name) {
  packageName.value = name;
  packageInput.value?.focus();
  ui.setDevToolStatus(`Selected ${name}. Install it when ready.`);
}

function onEscape(event) {
  if (event.key === 'Escape' && ui.devtools.open) close();
}

onMounted(() => document.addEventListener('keydown', onEscape));
onBeforeUnmount(() => document.removeEventListener('keydown', onEscape));
</script>

<template>
  <section
    v-show="ui.devtools.open"
    class="settings devtools--dialog devtools"
    id="dev-tools"
    role="dialog"
    aria-modal="true"
    aria-labelledby="dev-tools-title"
    @click.self="close"
  >
    <div class="settings__card devtools__card">
      <div class="settings__head">
        <strong id="dev-tools-title">ESP32 TOOLS</strong>
        <span class="layout-spacer"></span>
        <button id="btn-close-dev-tools" type="button" aria-label="Close ESP32 tools" @click="close">Close</button>
      </div>
      <div class="devtools__tabs" role="tablist" aria-label="ESP32 tools">
        <button
          class="devtools__tab"
          :class="{ 'devtools__tab--active': ui.devtools.tab === 'packages' }"
          type="button"
          role="tab"
          :aria-selected="ui.devtools.tab === 'packages'"
          data-dev-tab="packages"
          @click="ctx.board.activateDevToolTab('packages')"
        >Packages</button>
        <button
          class="devtools__tab"
          :class="{ 'devtools__tab--active': ui.devtools.tab === 'device' }"
          type="button"
          role="tab"
          :aria-selected="ui.devtools.tab === 'device'"
          data-dev-tab="device"
          @click="ctx.board.activateDevToolTab('device')"
        >Device</button>
      </div>
      <div class="devtools__status" id="devtools-status" :data-state="ui.devtools.statusState" aria-live="polite">{{ ui.devtools.status }}</div>

      <section v-show="ui.devtools.tab === 'packages'" class="devtools__pane package-tools" data-dev-pane="packages" role="tabpanel">
        <p>Browse the official package catalog or enter a package name or custom URL. The ESP32 needs network access for installation.</p>
        <label class="devtools__field">Search official packages
          <input id="mip-catalog-search" v-model="catalogQuery" type="search" autocomplete="off" spellcheck="false" placeholder="Filter by package name or description">
        </label>
        <div class="devtools__actions">
          <button id="btn-mip-catalog-refresh" type="button" :disabled="store.mipCatalogLoading" @click="ctx.board.loadMipCatalog(true)">
            {{ store.mipCatalogLoading ? 'Loading…' : 'Refresh catalog' }}
          </button>
        </div>
        <div class="package-tools__catalog-status" id="mip-catalog-status" aria-live="polite">{{ catalogStatus }}</div>
        <div class="devtools__list package-tools__catalog-list" id="mip-catalog-results" aria-label="Official MicroPython packages" aria-live="polite">
          <button
            v-for="pkg in shownCatalog"
            :key="pkg.name"
            type="button"
            class="devtools__result package-tools__catalog-package"
            :title="`Select ${pkg.name} for installation`"
            @click="selectPackage(pkg.name)"
          >
            <strong>{{ pkg.name }}</strong>
            <span v-if="pkg.version">Latest: {{ pkg.version }}</span>
            <p v-if="pkg.description" class="package-tools__description">{{ pkg.description }}</p>
          </button>
          <div v-if="!shownCatalog.length" class="empty-state">
            {{ catalogQuery.trim()
              ? 'No packages match this search.'
              : (store.mipCatalogLoaded ? 'The official package catalog is empty.' : 'Loading packages…') }}
          </div>
          <div v-else-if="matches.length > shownCatalog.length" class="empty-state">
            Showing {{ shownCatalog.length }} of {{ matches.length }}; refine your search to see more.
          </div>
        </div>
        <label class="devtools__field">Package name or custom URL
          <input id="mip-package" ref="packageInput" v-model="packageName" type="text" maxlength="400" autocomplete="off" spellcheck="false" placeholder="e.g. umqtt.simple or https://example.com/package.json" @keydown.enter.prevent="ctx.board.installMipPackage(packageName, target)">
        </label>
        <label class="devtools__field">Install target (optional)
          <input id="mip-target" v-model="target" type="text" maxlength="160" autocomplete="off" spellcheck="false" placeholder="Default: /lib">
        </label>
        <div class="devtools__actions">
          <button class="action-button action-button--primary" id="btn-mip-install" type="button" :disabled="packageDisabled" @click="ctx.board.installMipPackage(packageName, target)">Install package</button>
          <button id="btn-mip-add-custom" type="button" :disabled="packageDisabled" @click="ctx.board.addMipCustomPackage(packageName)">Save custom entry</button>
          <button id="btn-mip-refresh" type="button" :disabled="packageDisabled" @click="ctx.board.loadMipList">Refresh installed files</button>
        </div>
        <strong class="package-tools__section-title">Saved custom packages and URLs</strong>
        <div class="devtools__list package-tools__custom-list" id="mip-custom-results" aria-live="polite">
          <div v-if="!store.mipCustomPackages.length" class="empty-state">Save a package name or URL above for quick access.</div>
          <div v-for="(entry, index) in store.mipCustomPackages" :key="entry" class="package-tools__custom-row">
            <button type="button" class="devtools__result" @click="selectPackage(entry)">
              <strong>{{ entry }}</strong>
              <span>{{ /^https?:\/\//i.test(entry) ? 'Custom package URL' : 'Custom package name' }}</span>
            </button>
            <button
              type="button"
              class="package-tools__remove-custom"
              :aria-label="`Remove ${entry} from saved packages`"
              @click="ctx.board.removeMipCustomPackage(index)"
            >Remove</button>
          </div>
        </div>
        <strong class="package-tools__section-title">Installed files in /lib</strong>
        <div class="devtools__list package-tools__installed-list" id="mip-results" aria-live="polite">
          <div v-if="!store.mipPackages.length" class="empty-state">{{ installedNote }}</div>
          <ul v-else class="devtools__file-list">
            <li v-for="name in store.mipPackages" :key="name">{{ name }}</li>
          </ul>
        </div>
      </section>

      <section v-show="ui.devtools.tab === 'device'" class="devtools__pane" data-dev-pane="device" role="tabpanel">
        <p>Detected board, firmware, framework, and available radio/package modules.</p>
        <div class="devtools__actions">
          <button class="action-button action-button--primary" id="btn-device-detect" type="button" :disabled="packageDisabled" @click="ctx.board.detectBoard">Detect again</button>
        </div>
        <div class="devtools__list" id="device-results" aria-live="polite">
          <div v-if="deviceNote" class="empty-state">{{ deviceNote }}</div>
          <template v-else>
            <dl class="devtools__info">
              <template v-for="[label, value] in deviceRows" :key="label">
                <dt>{{ label }}</dt><dd>{{ value }}</dd>
              </template>
            </dl>
            <div class="devtools__module-row">
              <strong>Modules</strong>
              <span>{{ deviceModules }}</span>
            </div>
            <div v-if="deviceInfo.sys_path?.length" class="devtools__module-row">
              <strong>Import paths</strong>
              <span>{{ deviceInfo.sys_path.join(' · ') }}</span>
            </div>
          </template>
        </div>
      </section>

      <pre v-if="ui.devtools.log" class="devtools__log" id="devtools-log" aria-live="polite">{{ ui.devtools.log }}</pre>
    </div>
  </section>
</template>
