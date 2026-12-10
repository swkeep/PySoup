<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';

const props = defineProps({
  deviceId: { type: String, default: '' },
  canRun: { type: Boolean, default: false },
});

const COMMANDS_KEY = 'workbench.savedShellCommands';
const ui = useUiStore();
const ctx = injectWorkbench();
const commands = ref(loadCommands());
const editingId = ref('');
const nameDraft = ref('');
const aliasDraft = ref('');
const codeDraft = ref('');
const editorOpen = ref(false);
const nameInput = ref(null);
const aliasError = computed(() => {
  const alias = aliasDraft.value.trim();
  if (!alias) return 'Enter an alias for Tab completion.';
  if (!/^[A-Za-z_]\w*$/.test(alias)) return 'Use a Python name: letters, numbers, and underscores; do not start with a number.';
  if (commands.value.some((item) => item.alias?.toLowerCase() === alias.toLowerCase() && item.id !== editingId.value)) {
    return 'That alias is already used by another saved command.';
  }
  return '';
});

function loadCommands() {
  try {
    const parsed = JSON.parse(localStorage.getItem(COMMANDS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const usedAliases = new Set();
    return parsed
      .filter((item) => item && typeof item.name === 'string' && typeof item.code === 'string')
      .map((item) => {
        const base = /^[A-Za-z_]\w*$/.test(item.alias || '') ? item.alias : aliasFromName(item.name);
        let alias = base;
        let suffix = 2;
        while (usedAliases.has(alias.toLowerCase())) alias = `${base}_${suffix++}`;
        usedAliases.add(alias.toLowerCase());
        return { ...item, id: item.id || makeId(), alias };
      });
  } catch {
    return [];
  }
}

function aliasFromName(name) {
  let alias = String(name).trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!alias) alias = 'command';
  if (!/^[a-z_]/.test(alias)) alias = `cmd_${alias}`;
  return alias;
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

ui.savedShellCommands = commands.value;

watch(commands, (value) => {
  ui.savedShellCommands = value;
  try {
    localStorage.setItem(COMMANDS_KEY, JSON.stringify(value));
  } catch {
    // Saved commands remain available until the app closes if storage is unavailable.
  }
}, { deep: true });

watch(() => ui.shellCommandsOpen, async (open) => {
  if (!open) return;
  editorOpen.value = false;
  editingId.value = '';
  await nextTick();
  nameInput.value?.focus();
});

function close() {
  ui.shellCommandsOpen = false;
}

async function addCommand() {
  editingId.value = '';
  nameDraft.value = '';
  aliasDraft.value = '';
  codeDraft.value = '';
  editorOpen.value = true;
  await nextTick();
  nameInput.value?.focus();
}

async function editCommand(command) {
  editingId.value = command.id;
  nameDraft.value = command.name;
  aliasDraft.value = command.alias || aliasFromName(command.name);
  codeDraft.value = command.code;
  editorOpen.value = true;
  await nextTick();
  nameInput.value?.focus();
}

function cancelEdit() {
  editorOpen.value = false;
  editingId.value = '';
}

function saveCommand() {
  const name = nameDraft.value.trim();
  const alias = aliasDraft.value.trim();
  if (!name || !codeDraft.value.trim() || aliasError.value) return;
  if (editingId.value) {
    commands.value = commands.value.map((item) => item.id === editingId.value
      ? { ...item, name, alias, code: codeDraft.value }
      : item);
  } else {
    commands.value.push({ id: makeId(), name, alias, code: codeDraft.value });
  }
  editorOpen.value = false;
  editingId.value = '';
}

function removeCommand(id) {
  commands.value = commands.value.filter((item) => item.id !== id);
}

function runCommand(command) {
  if (!props.canRun || !props.deviceId) return;
  ctx.shell.submitCode(command.code, props.deviceId);
  close();
}
</script>

<template>
  <Teleport to="body">
    <div v-if="ui.shellCommandsOpen" class="shell-commands-overlay" @click.self="close">
      <section
        class="shell-commands-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shell-commands-title"
        @keydown.esc.prevent="close"
      >
        <header class="shell-commands-dialog__header">
          <div>
            <h2 id="shell-commands-title">{{ editorOpen ? (editingId ? 'Edit command' : 'New command') : 'Saved Shell commands' }}</h2>
            <p v-if="editorOpen">Give the snippet an alias you can complete with Tab in the Shell.</p>
            <p v-else>Run a saved command in the {{ props.canRun ? 'current' : 'selected' }} board’s Shell.</p>
          </div>
          <button type="button" class="shell-commands-dialog__close" aria-label="Close" @click="close">×</button>
        </header>

        <form v-if="editorOpen" class="shell-command-editor" @submit.prevent="saveCommand">
          <label>
            Name
            <input ref="nameInput" v-model="nameDraft" type="text" maxlength="60" placeholder="Read temperature" required>
          </label>
          <label>
            Shell alias
            <input v-model="aliasDraft" type="text" maxlength="48" placeholder="read_temp" spellcheck="false" required>
            <small class="shell-command-field-hint">Type the alias in the Shell and press Tab. Enter runs its saved code.</small>
            <small v-if="aliasDraft && aliasError" class="shell-command-field-error">{{ aliasError }}</small>
          </label>
          <label>
            MicroPython command
            <textarea ref="codeInput" v-model="codeDraft" rows="5" spellcheck="false" placeholder="print(sensor.temperature())" required></textarea>
          </label>
          <div class="shell-commands-dialog__actions">
            <button type="button" @click="cancelEdit">Cancel</button>
            <button class="shell-command-primary" type="submit" :disabled="!nameDraft.trim() || !codeDraft.trim() || !!aliasError">Save command</button>
          </div>
        </form>

        <div v-else class="shell-command-list">
          <div v-if="!commands.length" class="shell-command-empty">
            <i class="pi pi-bolt" aria-hidden="true"></i>
            <strong>No saved commands yet</strong>
            <span>Add snippets you use often, such as checking a sensor or toggling a pin.</span>
          </div>
          <article v-for="command in commands" :key="command.id" class="shell-command-card">
            <div class="shell-command-card__body">
              <strong>{{ command.name }}</strong>
              <span class="shell-command-alias">{{ command.alias }}</span>
              <pre>{{ command.code }}</pre>
            </div>
            <div class="shell-command-card__actions">
              <button class="shell-command-primary" type="button" :disabled="!props.canRun" :title="props.canRun ? 'Run in the selected Shell' : 'Connect a board and wait for the Shell prompt'" @click="runCommand(command)">
                <i class="pi pi-play" aria-hidden="true"></i> Run
              </button>
              <button type="button" title="Edit command" @click="editCommand(command)"><i class="pi pi-pencil" aria-hidden="true"></i></button>
              <button type="button" class="shell-command-delete" title="Delete command" :aria-label="`Delete ${command.name}`" @click="removeCommand(command.id)"><i class="pi pi-trash" aria-hidden="true"></i></button>
            </div>
          </article>
          <p v-if="!props.canRun" class="shell-command-hint">Connect a board and wait for its Shell prompt before running a saved command.</p>
          <div class="shell-commands-dialog__actions">
            <button type="button" @click="close">Done</button>
            <button type="button" class="shell-command-primary" @click="addCommand"><i class="pi pi-plus" aria-hidden="true"></i> Add command</button>
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>
