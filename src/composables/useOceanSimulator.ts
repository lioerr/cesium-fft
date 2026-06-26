import { onBeforeUnmount, ref, shallowRef, watch, type Ref, type ShallowRef } from 'vue';
import type { Viewer } from 'cesium';
import { OceanSimulator } from '../cesium/ocean/OceanSimulator';
import { useOceanStore } from '../stores/ocean';

function windVector(speed: number, dirDeg: number): [number, number] {
  const rad = (dirDeg * Math.PI) / 180
  return [speed * Math.cos(rad), speed * Math.sin(rad)]
}

export function useOceanSimulator(viewer: Viewer): {
  simulator: ShallowRef<OceanSimulator | null>;
  error: Ref<string | null>;
} {
  const simulator = shallowRef<OceanSimulator | null>(null);
  const error = ref<string | null>(null);
  const store = useOceanStore();

  try {
    const sim = new OceanSimulator(viewer.scene);
    viewer.scene.primitives.add(sim);
    // seed from store
    const [wx, wy] = windVector(store.windSpeed, store.windDirectionDeg);
    sim.setWind(wx, wy);
    sim.setSize(store.size);
    sim.setChoppiness(store.choppiness);
    simulator.value = sim;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }

  const stop = watch(
    () => [store.windSpeed, store.windDirectionDeg, store.size, store.choppiness] as const,
    ([speed, dir, s, c]) => {
      const sim = simulator.value;
      if (!sim || sim.isDestroyed()) {
        return;
      }
      const [wx, wy] = windVector(speed, dir);
      sim.setWind(wx, wy);
      sim.setSize(s);
      sim.setChoppiness(c);
    },
  );

  onBeforeUnmount(() => {
    stop();
    const sim = simulator.value;
    if (sim) {
      viewer.scene.primitives.remove(sim);
      sim.destroy(); // explicit; destroy() is idempotent if Cesium already freed it
      simulator.value = null;
    }
  });

  return { simulator, error };
}
