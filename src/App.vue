<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue';
import type { Viewer } from 'cesium';
import CesiumViewer from './components/CesiumViewer.vue';
import OceanDebugView from './components/OceanDebugView.vue';
import { useOceanSimulator } from './composables/useOceanSimulator';
import { useOceanSurface } from './composables/useOceanSurface';
import { useOceanStore } from './stores/ocean';
import type { OceanSimulator } from './cesium/ocean/OceanSimulator';

const viewer = ref<Viewer | null>(null);
const simulator = shallowRef<OceanSimulator | null>(null);
const simError = ref<string | null>(null);
const showDebug = ref(true);
const store = useOceanStore();

watch(viewer, (v) => {
  if (!v) {
    return;
  }
  const sim = useOceanSimulator(v);
  simulator.value = sim.simulator.value;
  simError.value = sim.error.value;
  if (simulator.value) {
    useOceanSurface(v, simulator.value, store.size);
  }
});
</script>

<template>
  <CesiumViewer @ready="(v: Viewer) => (viewer = v)" />
  <button class="debug-toggle" @click="showDebug = !showDebug">
    {{ showDebug ? 'Hide' : 'Show' }} debug
  </button>
  <OceanDebugView
    v-if="viewer && showDebug"
    :viewer="viewer"
    :simulator="simulator"
    :error="simError"
  />
</template>

<style scoped>
.debug-toggle {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 10;
  padding: 4px 10px;
  font: 12px sans-serif;
  cursor: pointer;
}
</style>
