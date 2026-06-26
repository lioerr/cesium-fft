<script setup lang="ts">
import { ref, watch } from 'vue';
import type { Viewer } from 'cesium';
import CesiumViewer from './components/CesiumViewer.vue';
import OceanDebugView from './components/OceanDebugView.vue';
import { useOceanSurface } from './composables/useOceanSurface';

const viewer = ref<Viewer | null>(null);

watch(viewer, (v) => {
  if (v) {
    useOceanSurface(v);
  }
});
</script>

<template>
  <CesiumViewer @ready="(v: Viewer) => (viewer = v)" />
  <OceanDebugView v-if="viewer" :viewer="viewer" />
</template>
