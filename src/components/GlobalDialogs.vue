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
import GuideDrawer from './GuideDrawer.vue';
import DevToolsDialog from './DevToolsDialog.vue';
import EmulatorDrawer from './EmulatorDrawer.vue';
import EditorSettingsDialog from './EditorSettingsDialog.vue';
import WorkbenchModals from './WorkbenchModals.vue';
import DeviceConnectionDialog from './DeviceConnectionDialog.vue';
</script>

<template>
  <GuideDrawer />
  <DevToolsDialog />
  <EmulatorDrawer />

  <EditorSettingsDialog />
  <WorkbenchModals />
  <DeviceConnectionDialog />
</template>
