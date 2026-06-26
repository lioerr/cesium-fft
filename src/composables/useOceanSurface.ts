import { onBeforeUnmount, ref, shallowRef, watch, type Ref, type ShallowRef } from 'vue';
import { Cartesian3, Math as CesiumMath, type Viewer } from 'cesium';
import { OceanSurface } from '../cesium/ocean/OceanSurface';
import type { OceanSimulator } from '../cesium/ocean/OceanSimulator';
import { ORIGIN_LAT, ORIGIN_LON } from '../cesium/ocean/oceanPatch';
import { useOceanStore } from '../stores/ocean';

export function useOceanSurface(
  viewer: Viewer,
  simulator: OceanSimulator,
  initialSize: number,
): {
  surface: ShallowRef<OceanSurface | null>;
  error: Ref<string | null>;
} {
  const surface = shallowRef<OceanSurface | null>(null);
  const error = ref<string | null>(null);

  let stop: (() => void) | null = null;

  try {
    const s = new OceanSurface(viewer.scene, simulator);
    s.setSize(initialSize);
    viewer.scene.primitives.add(s);
    surface.value = s;

    const store = useOceanStore();
    stop = watch(
      () => store.size,
      (size) => {
        const cur = surface.value;
        if (cur && !cur.isDestroyed()) {
          cur.setSize(size);
        }
      },
    );

    // Frame the camera on the patch: south of it, looking north and down.
    viewer.camera.setView({
      destination: Cartesian3.fromDegrees(ORIGIN_LON, ORIGIN_LAT - 0.03, 2500),
      orientation: {
        heading: 0.0,
        pitch: CesiumMath.toRadians(-35.0),
        roll: 0.0,
      },
    });
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }

  onBeforeUnmount(() => {
    stop?.();
    const s = surface.value;
    if (s) {
      viewer.scene.primitives.remove(s);
      s.destroy();
      surface.value = null;
    }
  });

  return { surface, error };
}
