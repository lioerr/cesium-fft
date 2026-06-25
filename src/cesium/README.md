# src/cesium/

> The Cesium Viewer / scene / WebGL context is created by `src/composables/useCesiumViewer.ts`; the FFT ocean simulator lives here.

## Subproject 2 — FFT simulator (DONE)
`ocean/OceanSimulator.ts` runs the GPU FFT via Cesium ComputeCommands and exposes
`displacementTexture` / `normalTexture` (Cesium.Texture). Driven by the Pinia
`ocean` store; previewed by `components/OceanDebugView.vue`.

## Subproject 3 — Cesium ocean primitive (NEXT)
Sample `OceanSimulator.displacementTexture` / `.normalTexture` in an ocean
primitive's shaders; apply the geojson land/ocean mask so waves render only over sea.
