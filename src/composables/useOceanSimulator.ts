import { onBeforeUnmount, ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import type { Viewer } from 'cesium';
import { OceanSimulator } from '../cesium/ocean/OceanSimulator';

export function useOceanSimulator(viewer: Viewer): {
  simulator: ShallowRef<OceanSimulator | null>;
  error: Ref<string | null>;
} {
  const simulator = shallowRef<OceanSimulator | null>(null);
  const error = ref<string | null>(null);

  try {
    const sim = new OceanSimulator(viewer.scene);
    viewer.scene.primitives.add(sim);
    simulator.value = sim;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }

  onBeforeUnmount(() => {
    const sim = simulator.value;
    if (sim) {
      // primitives.remove() calls sim.destroy() (Cesium owns added primitives).
      viewer.scene.primitives.remove(sim);
      simulator.value = null;
    }
  });

  return { simulator, error };
}
