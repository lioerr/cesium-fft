import { shallowRef, type Ref } from 'vue'
import * as Cesium from 'cesium'

/**
 * Owns a Cesium.Viewer lifecycle for a given container element.
 * Loads the built-in offline Natural Earth II imagery — no Ion token,
 * no network required. Ion-dependent widgets are disabled.
 */
export function useCesiumViewer(container: Ref<HTMLElement | null>) {
  const viewer = shallowRef<Cesium.Viewer | null>(null)

  function init(): void {
    if (!container.value) {
      throw new Error('useCesiumViewer: container element is not mounted')
    }

    viewer.value = new Cesium.Viewer(container.value, {
      baseLayer: Cesium.ImageryLayer.fromProviderAsync(
        Cesium.TileMapServiceImageryProvider.fromUrl(
          Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII'),
        ),
        {},
      ),
      baseLayerPicker: false,
      geocoder: false,
      timeline: false,
      animation: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      homeButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
    })
  }

  function destroy(): void {
    if (viewer.value && !viewer.value.isDestroyed()) {
      viewer.value.destroy()
    }
    viewer.value = null
  }

  return { viewer, init, destroy }
}
