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
import { useWorkbenchStore } from '../stores/workbench.js';
import { useUiStore } from '../stores/ui.js';
import { injectWorkbench } from '../composables/context.js';

const store = useWorkbenchStore();
const ui = useUiStore();
const ctx = injectWorkbench();

function toggle(name) {
  store.selectedVar = store.selectedVar === name ? null : name;
}
</script>

<template>
  <section class="panel" id="variables-panel" v-show="store.variablesVisible">
    <div class="panel-heading">
      <span>Variables</span>
      <div class="panel-heading__actions">
        <button class="icon icon--small" id="btn-refresh-vars" title="Refresh variables" @click="ctx.shell.refreshVariables">
          <i class="pi pi-refresh" aria-hidden="true"></i>
        </button>
      </div>
    </div>
    <div class="variables" id="variables">
      <template v-if="ui.variables.length">
        <div
          v-for="item in ui.variables"
          :key="item.name"
          class="variables__item"
          :class="{
            'variables__item--selected': item.name === store.selectedVar,
            'variables__item--expanded': item.name === store.selectedVar,
          }"
          :title="item.name === store.selectedVar ? 'Click to collapse' : 'Click to show the full value'"
          @click="toggle(item.name)"
        >
          <div class="variables__item-top">
            <span class="variables__item-name" :title="item.name">{{ item.name }}</span>
            <span class="variables__item-type">{{ item.type }}</span>
          </div>
          <span class="variables__item-representation" :title="item.repr">{{ item.repr }}</span>
        </div>
      </template>
      <div v-else class="empty-state">
        {{ ui.variablesNote || 'No variables yet. Run a script or evaluate something in the Shell.' }}
      </div>
    </div>
  </section>
</template>
