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

## Subproject 5b-1 — Global ocean quadtree LOD (DONE)
`ocean/GlobalOcean.ts` refines the global ocean as a per-cube-face quadtree by
screen-space error (`ocean/oceanTile.ts` builds each tile's curved grid + skirt),
with frustum/horizon culling and an LRU tile cache. Flat-shaded; waves are SP5b-2.
A "LOD debug" panel toggle tints tiles by level.

## Subproject 5a — Global ocean shell (DONE)
`ocean/GlobalOcean.ts` renders a cube-sphere ocean shell over the whole ellipsoid,
world-space shaded and masked to coastlines by a global equirectangular mask baked
offline (`scripts/bake-global-ocean-mask.mjs`). Coexists with the SF detail patch.

## Subproject 4 — Environment controls (DONE)
Adjustable wind direction+speed (`ocean` store → simulator), and a Cesium-clock-driven
sun: the `environment` store + `composables/useSunClock.ts` map a time-of-day slider
(and an animate toggle) to `viewer.clock` with globe `enableLighting`; the ocean is lit
from `czm_lightDirectionWC` transformed into the patch ENU frame.
