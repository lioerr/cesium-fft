<script setup lang="ts">
import { ref } from 'vue';
import type { Viewer } from 'cesium';
import CesiumViewer from './components/CesiumViewer.vue';
import OceanDebugView from './components/OceanDebugView.vue';

const viewer = ref<Viewer | null>(null);
</script>

<template>
  <CesiumViewer @ready="(v: Viewer) => (viewer = v)" />
  <OceanDebugView v-if="viewer" :viewer="viewer" />
</template>
