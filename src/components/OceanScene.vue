<script setup lang="ts">
import { ref } from 'vue';
import type { Viewer } from 'cesium';
import OceanDebugView from './OceanDebugView.vue';
import { useOceanSimulator } from '../composables/useOceanSimulator';
import { useOceanSurface } from '../composables/useOceanSurface';
import { useSunClock } from '../composables/useSunClock';
import { useGlobalOcean } from '../composables/useGlobalOcean';
import { useOceanStore } from '../stores/ocean';

const props = defineProps<{ viewer: Viewer }>();
const showDebug = ref(true);
const store = useOceanStore();

// Called during THIS component's setup (active instance present), so the
// composables' onBeforeUnmount hooks register and fire correctly. OceanScene
// is rendered only once the viewer is ready (v-if in App.vue), so
// props.viewer is non-null. useOceanSimulator must run before useOceanSurface
// so the simulator's compute commands are enqueued before the surface draw.
const { simulator, error } = useOceanSimulator(props.viewer);
if (simulator.value) {
  useOceanSurface(props.viewer, simulator.value, store.size);
}
useSunClock(props.viewer);
const { globalOcean } = useGlobalOcean(props.viewer);
</script>

<template>
  <button class="debug-toggle" @click="showDebug = !showDebug">
    {{ showDebug ? 'Hide' : 'Show' }} debug
  </button>
  <OceanDebugView
    v-if="showDebug"
    :viewer="viewer"
    :simulator="simulator"
    :error="error"
    :global-ocean="globalOcean"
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
