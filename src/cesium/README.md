# src/cesium/

> The Cesium Viewer / scene / WebGL context is created by `src/composables/useCesiumViewer.ts`; the FFT ocean simulator lives here.

## Subproject 2 — FFT simulator (DONE)
`ocean/OceanSimulator.ts` runs the GPU FFT via Cesium ComputeCommands and exposes
`displacementTexture` / `normalTexture` (Cesium.Texture). Driven by the Pinia
`ocean` store; previewed by `components/OceanDebugView.vue`.

## Subproject 3 — Ocean surface primitive (DONE)
`ocean/OceanSurface.ts` renders the FFT ocean as a lit, animated, coastline-masked
water patch off San Francisco via a custom `DrawCommand`. Mask baked offline by
`scripts/bake-ocean-mask.mjs`.
