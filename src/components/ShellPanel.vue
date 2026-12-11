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
import { computed, nextTick, ref, watch } from 'vue';
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';
import { boardAddress } from '../lib/board.js';
import { bindingFor, eventMatchesBinding } from '../keybindings.js';
import ShellCommandsDialog from './ShellCommandsDialog.vue';
import SerialPlotter from './SerialPlotter.vue';
import { parseTerminalText } from '../lib/terminal.js';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();

const inputEl = ref(null);
const outEl = ref(null);
const panelTab = ref('shell');
const textFilter = ref('');
const levelFilter = ref('all');
const afterFilter = ref('');
const beforeFilter = ref('');

const OUTPUT_CLASSES = {
  command: 'shell__command',
  out: 'shell__output--stdout',
  stream: 'shell__output--stdout',
  err: 'shell__output--error',
  note: 'shell__output--note',
};

// The device whose Shell is on screen. It can differ from the workbench's
// active device, e.g. watching one board's output while editing files on
// another; each device keeps its own buffered Shell.
const shellDeviceId = computed(() => {
  const id = ui.shellViewDeviceId;
  return id && store.devices.some((device) => device.id === id) ? id : store.activeDeviceId;
});
const shellView = computed(() => ui.shellViews.get(shellDeviceId.value) || null);
const shellLines = computed(() => {
  const query = textFilter.value.trim().toLocaleLowerCase();
  const after = afterFilter.value ? new Date(afterFilter.value).getTime() : 0;
  const before = beforeFilter.value ? new Date(beforeFilter.value).getTime() : Infinity;
  return (shellView.value?.lines || []).filter((line) => {
    const lineTime = Number(line.timestamp) || 0;
    return (!query || String(line.text || '').toLocaleLowerCase().includes(query))
      && (levelFilter.value === 'all' || line.kind === levelFilter.value)
      && lineTime >= after && lineTime <= before;
  });
});
const issues = computed(() => [...store.docs.values()]
  .filter((doc) => !doc.binary && (doc.path || doc.label || '').toLowerCase().endsWith('.py'))
  .flatMap((doc) => (ui.issuesByDoc.get(doc.key) || []).map((issue) => ({ ...issue, key: doc.key })))
  .sort((left, right) => left.path.localeCompare(right.path) || left.line - right.line || left.column - right.column));
const shellSession = computed(() => store.shellFor(shellDeviceId.value));
const shellInteractive = computed(() => !!shellView.value?.interactive);
const canRunSavedCommand = computed(() => !!shellDeviceId.value
  && store.devices.some((device) => device.id === shellDeviceId.value)
  && !shellInteractive.value
  && !shellSession.value?.starting);
const command = computed({
  get: () => shellView.value?.input || '',
  set: (value) => {
    ui.ensureShellView(shellDeviceId.value).input = value;
  },
});

const targetText = computed(() => {
  const device = store.devices.find((item) => item.id === shellDeviceId.value);
  if (!device) return 'no board';
  return device.transport === 'webrepl' ? (device.host || device.port) : (boardAddress(device.port, device.transport) || 'connected');
});
const targetTitle = computed(() => store.devices.length
  ? `Shell commands run on the ESP32 at ${targetText.value}. Each board keeps its own Shell.`
  : 'Connect an ESP32 to run Shell commands');
const placeholder = computed(() => shellInteractive.value
  ? 'Program is running; type its input and press Enter'
  : "print('hello')");
const inputTitle = computed(() => shellInteractive.value
  ? 'Input is sent to the running MicroPython program. Use Stop to interrupt it.'
  : 'Use Tab to complete saved aliases or object attributes.');

watch(
  () => store.devices.map((device) => device.id).join('|'),
  () => {
    if (!ui.shellViewDeviceId || !store.devices.some((device) => device.id === ui.shellViewDeviceId)) {
      ui.shellViewDeviceId = store.activeDeviceId || '';
    }
    ui.ensureShellView(ui.shellViewDeviceId || store.activeDeviceId || '');
  },
  { immediate: true },
);

watch(
  shellDeviceId,
  (id) => {
    ui.ensureShellView(id);
    nextTick(scrollToEnd);
  },
  { immediate: true },
);

watch(shellLines, scrollToEnd, { deep: true });

watch(() => ui.focusShellNonce, () => inputEl.value?.focus());

function outputClass(kind) {
  return OUTPUT_CLASSES[kind] || 'shell__output--note';
}

function shellSegments(line) {
  return parseTerminalText(line.text || '');
}

function scrollToEnd() {
  if (outEl.value) outEl.value.scrollTop = outEl.value.scrollHeight;
}

function deviceLabel(device) {
  return device.transport === 'webrepl' ? `Wi-Fi · ${device.host || device.port}` : `USB · ${device.port}`;
}

function focusEnd() {
  nextTick(() => {
    const input = inputEl.value;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
}

function switchShell(deviceId) {
  if (!deviceId || deviceId === shellDeviceId.value) return;
  ctx.shell.viewShell(deviceId);
  focusEnd();
}

function jumpToIssue(issue) {
  ctx.editor.jumpToLocation(issue);
}

function submit() {
  const code = command.value;
  const deviceId = shellDeviceId.value;
  if (!code.trim() && !shellSession.value?.sessionId) return;
  if (shellSession.value?.sessionId) {
    command.value = '';
    ctx.shell.sendInput(code, deviceId);
    return;
  }
  if (shellSession.value?.starting) return;
  command.value = '';
  ctx.shell.submitCode(ctx.shell.expandAlias(code), deviceId);
}

async function complete() {
  const result = await ctx.shell.completeInput(command.value, command.value.length, shellDeviceId.value);
  if (!result) return;
  command.value = result.value;
  nextTick(() => inputEl.value?.setSelectionRange(result.cursor, result.cursor));
}

function historyStep(direction) {
  const session = shellSession.value;
  if (!session?.history.length) return;
  if (direction < 0) {
    session.historyIndex = Math.max(0, session.historyIndex - 1);
    command.value = session.history[session.historyIndex] || '';
  } else {
    session.historyIndex = Math.min(session.history.length, session.historyIndex + 1);
    command.value = session.historyIndex >= session.history.length
      ? ''
      : session.history[session.historyIndex];
  }
  focusEnd();
}

function onKeydown(event) {
  if (eventMatchesBinding(event, bindingFor(store.editorSettings, 'shellComplete'))) {
    event.preventDefault();
    if (!shellSession.value?.sessionId) complete();
  } else if (eventMatchesBinding(event, bindingFor(store.editorSettings, 'shellHistoryPrevious'))) {
    event.preventDefault();
    historyStep(-1);
  } else if (eventMatchesBinding(event, bindingFor(store.editorSettings, 'shellHistoryNext'))) {
    event.preventDefault();
    historyStep(1);
  }
}
</script>

<template>
  <section
    class="shell"
    id="shell"
    :hidden="!store.shellVisible"
    :style="ui.shellHeight ? { flexBasis: `${ui.shellHeight}px` } : null"
  >
    <div class="shell__head">
      <div class="shell__tabs" role="tablist" aria-label="Shell panel views">
        <button
          id="shell-tab-terminal"
          type="button"
          class="shell__tab"
          :class="{ 'shell__tab--active': panelTab === 'shell' }"
          role="tab"
          :aria-selected="panelTab === 'shell'"
          aria-controls="shell-panel-terminal"
          @click="panelTab = 'shell'"
        >Shell</button>
        <button
          id="shell-tab-issues"
          type="button"
          class="shell__tab"
          :class="{ 'shell__tab--active': panelTab === 'issues' }"
          role="tab"
          :aria-selected="panelTab === 'issues'"
          aria-controls="shell-panel-issues"
          @click="panelTab = 'issues'"
        >Issues <span class="shell__issue-count">{{ issues.length }}</span></button>
        <button
          id="shell-tab-plotter"
          type="button"
          class="shell__tab"
          :class="{ 'shell__tab--active': panelTab === 'plotter' }"
          role="tab"
          :aria-selected="panelTab === 'plotter'"
          aria-controls="shell-panel-plotter"
          @click="panelTab = 'plotter'"
        >Plotter</button>
      </div>
      <div
        v-if="panelTab === 'shell' && store.devices.length"
        class="shell__device-radio"
        role="radiogroup"
        aria-label="Shell device"
        :title="targetTitle"
      >
        <button
          v-for="device in store.devices"
          :key="device.id"
          type="button"
          class="shell__device-option"
          :class="{
            'shell__device-option--active': device.id === shellDeviceId,
            'shell__device-option--running': store.shellRunningOn(device.id),
          }"
          role="radio"
          :aria-checked="device.id === shellDeviceId"
          :title="`View the ${deviceLabel(device)} Shell${store.shellRunningOn(device.id) ? ' (program running)' : ''}`"
          @click="switchShell(device.id)"
        >
          <span class="shell__device-dot" aria-hidden="true"></span>
          <span class="shell__device-label">{{ deviceLabel(device) }}</span>
        </button>
      </div>
      <span
        v-else-if="panelTab === 'shell'"
        class="shell__target"
        id="shell-target"
        :title="targetTitle"
      >{{ targetText }}</span>
      <span class="layout-spacer"></span>
      <button v-if="panelTab === 'shell'" id="btn-shell-commands" class="shell-commands-trigger" type="button" title="Manage saved Shell commands" @click="ui.shellCommandsOpen = true"><i class="pi pi-bolt" aria-hidden="true"></i> Commands</button>
      <button v-if="panelTab === 'shell'"
        id="btn-shell-export"
        type="button"
        title="Save this board's Shell output as a text file"
        @click="ctx.shell.exportTranscript"
      >Save log</button>
      <button v-if="panelTab === 'shell'" id="btn-shell-clear" @click="ctx.shell.shellClear">Clear</button>
      <button id="btn-shell-toggle" @click="ctx.layout.toggleShell">{{ store.shellVisible ? 'Hide' : 'Show' }}</button>
    </div>

    <div v-if="panelTab === 'shell'" class="shell__output" id="shell-out" ref="outEl" role="tabpanel" aria-labelledby="shell-tab-terminal">
      <div class="shell__filters" role="search" aria-label="Filter Shell output">
        <input v-model="textFilter" type="search" aria-label="Filter Shell text" placeholder="Filter text…">
        <select v-model="levelFilter" aria-label="Filter Shell level">
          <option value="all">All levels</option>
          <option value="command">Commands</option>
          <option value="out">Output</option>
          <option value="stream">Program output</option>
          <option value="err">Errors</option>
          <option value="note">Notes</option>
        </select>
        <label>After <input v-model="afterFilter" type="datetime-local" aria-label="Show output after"></label>
        <label>Before <input v-model="beforeFilter" type="datetime-local" aria-label="Show output before"></label>
        <button type="button" title="Clear Shell filters" @click="textFilter = ''; levelFilter = 'all'; afterFilter = ''; beforeFilter = ''">Reset</button>
        <span class="shell__filter-count">{{ shellLines.length }} / {{ shellView?.lines.length || 0 }}</span>
      </div>
      <span
        v-for="line in shellLines"
        :key="line.id"
        class="shell__output"
        :class="outputClass(line.kind)"
      ><time class="shell__line-time" :datetime="new Date(line.timestamp || 0).toISOString()" :title="new Date(line.timestamp || 0).toLocaleString()">{{ new Date(line.timestamp || 0).toLocaleTimeString() }}</time><span v-if="line.kind === 'command'" class="shell__prompt">&gt;&gt;&gt; </span><span v-for="(segment, index) in shellSegments(line)" :key="index" :style="segment.style">{{ segment.text }}</span></span>
    </div>

    <SerialPlotter v-else-if="panelTab === 'plotter'" id="shell-panel-plotter" :lines="shellView?.lines || []" />

    <div v-else class="shell__issues" id="shell-panel-issues" role="tabpanel" aria-labelledby="shell-tab-issues">
      <div v-if="!issues.length" class="shell__issues-empty">
        {{ store.docs.size ? 'No issues found in the diagnostics for open Python files.' : 'Open a Python file to see its issues here.' }}
      </div>
      <button
        v-for="(issue, index) in issues"
        :key="`${issue.key}:${issue.line}:${issue.column}:${index}`"
        type="button"
        class="shell__issue"
        :class="`shell__issue--${issue.severity}`"
        :title="`Open ${issue.path} at line ${issue.line}`"
        @click="jumpToIssue(issue)"
      >
        <i class="pi" :class="issue.severity === 'info' ? 'pi-info-circle' : 'pi-exclamation-triangle'" aria-hidden="true"></i>
        <span class="shell__issue-message">{{ issue.message }}</span>
        <span class="shell__issue-location">{{ issue.path }}:{{ issue.line }}</span>
      </button>
    </div>

    <form v-if="panelTab === 'shell'" class="shell-input" id="shell-form" autocomplete="off" @submit.prevent="submit">
      <span class="shell__prompt" id="shell-prompt">{{ shellInteractive ? '...' : '>>>' }}</span>
      <input
        id="shell-input"
        ref="inputEl"
        v-model="command"
        :type="shellView?.inputType || 'text'"
        :placeholder="placeholder"
        :title="inputTitle"
        spellcheck="false"
        @keydown="onKeydown"
      >
    </form>
    <ShellCommandsDialog :device-id="shellDeviceId" :can-run="canRunSavedCommand" />
  </section>
</template>
