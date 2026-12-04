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
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';

const ui = useUiStore();
const ctx = injectWorkbench();

const modal = computed(() => ui.modal);
const value = ref('');
const fields = ref({});
const box = ref(null);

watch(modal, async (next) => {
  if (!next) return;
  if (next.fields) {
    const draft = {};
    for (const field of next.fields) draft[field.key] = String(field.value ?? '');
    fields.value = draft;
  } else {
    value.value = next.initial || '';
  }
  await nextTick();
  const input = box.value?.querySelector('input');
  input?.focus();
  input?.select?.();
});

function cancel() {
  ctx.dialogs.finish(null);
}

function submit() {
  const current = modal.value;
  if (!current) return;
  if (current.fields) {
    const values = {};
    for (const field of current.fields) {
      const raw = fields.value[field.key] ?? '';
      if (field.required && !raw) {
        box.value?.querySelector(`input[data-key="${field.key}"]`)?.focus();
        return;
      }
      if ((field.type || 'number') === 'number') {
        const rounded = Math.round(Number(raw));
        values[field.key] = Number.isFinite(rounded)
          ? Math.min(field.max, Math.max(field.min, rounded))
          : field.value;
      } else {
        values[field.key] = raw;
      }
    }
    ctx.dialogs.finish(values);
  } else {
    ctx.dialogs.finish(value.value.trim() || null);
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="modal" class="modal-overlay" @click.self="cancel">
      <div
        :key="modal.id"
        ref="box"
        class="modal"
        @keydown.enter.prevent="submit"
        @keydown.esc.prevent="cancel"
      >
        <h3>{{ modal.title }}</h3>
        <p>{{ modal.description }}</p>
        <div v-if="modal.fields" class="modal__fields">
          <label v-for="field in modal.fields" :key="field.key">
            {{ field.label }}
            <input
              v-model="fields[field.key]"
              :data-key="field.key"
              :type="field.type || 'number'"
              :min="field.min"
              :max="field.max"
              :step="field.step || 1"
              :placeholder="field.placeholder"
              :autocomplete="field.autocomplete"
              :required="field.required"
            >
          </label>
        </div>
        <input v-else v-model="value">
        <div class="modal__actions">
          <button @click="cancel">Cancel</button>
          <button class="action-button action-button--primary" @click="submit">{{ modal.okLabel }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
