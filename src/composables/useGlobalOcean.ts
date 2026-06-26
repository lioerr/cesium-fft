import { onBeforeUnmount, shallowRef, type ShallowRef } from 'vue';
import type { Viewer } from 'cesium';
import { GlobalOcean } from '../cesium/ocean/GlobalOcean';

export function useGlobalOcean(viewer: Viewer): {
  globalOcean: ShallowRef<GlobalOcean | null>;
} {
  const globalOcean = shallowRef<GlobalOcean | null>(null);

  const g = new GlobalOcean(viewer.scene);
  viewer.scene.primitives.add(g);
  globalOcean.value = g;

  onBeforeUnmount(() => {
    const cur = globalOcean.value;
    if (cur) {
      viewer.scene.primitives.remove(cur);
      cur.destroy();
      globalOcean.value = null;
    }
  });

  return { globalOcean };
}
