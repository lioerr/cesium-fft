# cesium-fft

Real-time FFT ocean wave simulation rendered on the CesiumJS globe with Vue 3 + TypeScript + Vite.

This project implements a GPU-based Fast Fourier Transform (FFT) ocean simulator that runs entirely on the GPU via Cesium's `ComputeCommand`, and renders the resulting displacement/normal fields as a lit, animated water surface — both as a local detail patch (off the coast of San Francisco) and as a global cube-sphere ocean shell with quadtree LOD.

Heavily inspired by Jerry Tessendorf's _Simulating Ocean Water_ and the [waves](https://github.com/dlangerll/waves) reference implementation.

## Features

- **GPU FFT simulator** (`src/cesium/ocean/OceanSimulator.ts`)
  - 512×512 spectrum generation, phase animation, and butterfly FFT passes via Cesium `ComputeCommand`s.
  - Exposes `displacementTexture` and `normalTexture` for downstream rendering.
- **Ocean surface primitive** (`src/cesium/ocean/OceanSurface.ts`)
  - Renders the FFT ocean as a lit, animated, coastline-masked water patch via a custom `DrawCommand`.
  - Coastline mask baked offline by `scripts/bake-ocean-mask.mjs`.
- **Global ocean shell** (`src/cesium/ocean/GlobalOcean.ts`)
  - Cube-sphere ocean shell over the whole ellipsoid, world-space shaded and masked to coastlines by a global equirectangular mask (`scripts/bake-global-ocean-mask.mjs`).
- **Quadtree LOD** (`src/cesium/ocean/oceanTile.ts`)
  - Per-cube-face quadtree refined by screen-space error, with frustum/horizon culling and an LRU tile cache.
  - Optional LOD-debug panel that tints tiles by level.
- **Environment controls**
  - Adjustable wind direction + speed (drives the FFT spectrum via the `ocean` Pinia store).
  - Cesium-clock-driven sun: a time-of-day slider (and animate toggle) maps to `viewer.clock` with globe `enableLighting`; the ocean is lit from `czm_lightDirectionWC` transformed into the patch ENU frame.

## Tech stack

| Layer       | Choice                                   |
| ----------- | ---------------------------------------- |
| Globe / 3D  | CesiumJS `^1.142`                        |
| Framework   | Vue 3 (`^3.5`)                           |
| State       | Pinia `^3`                               |
| Build       | Vite 7 + `vite-plugin-cesium`            |
| Language    | TypeScript `~5.9`                        |

## Getting started

### Prerequisites

- Node.js 20+ (an LTS release)
- A WebGL2-capable browser

### Install & run

```bash
npm install
npm run dev
```

Then open the printed local URL (default http://localhost:5173).

### Build

```bash
npm run build      # type-check (vue-tsc) + vite build -> dist/
npm run preview    # preview the production build
```

## Project structure

```
src/
├─ cesium/ocean/            # FFT simulator + ocean primitives
│  ├─ OceanSimulator.ts     # GPU FFT via Cesium ComputeCommand
│  ├─ OceanSurface.ts       # Local detail water patch (DrawCommand)
│  ├─ GlobalOcean.ts        # Global cube-sphere ocean + quadtree LOD
│  ├─ oceanTile.ts          # Per-tile curved grid + skirt geometry
│  ├─ fftPasses.ts          # Butterfly FFT subtransform passes
│  ├─ constants.ts          # Shared simulator constants
│  └─ shaders/              # GLSL (.frag/.vert) as TS string modules
├─ components/              # Vue components (CesiumViewer, OceanScene, OceanDebugView)
├─ composables/             # useCesiumViewer, useOceanSimulator, useGlobalOcean, useSunClock
├─ stores/                  # Pinia stores (ocean, environment)
└─ App.vue
scripts/                    # Offline mask baking utilities (Node + pngjs)
docs/                       # Design notes and implementation plans
```

## How it works

The FFT ocean pipeline follows the classic Tessendorf approach, adapted to run on the GPU through Cesium's compute primitives:

1. **Initial spectrum** — A Phillips spectrum is generated in the frequency domain, seeded with wind direction/speed and animated phase over time.
2. **FFT subtransforms** — A sequence of butterfly FFT passes (X then Y) transform the frequency-domain field into the spatial domain, producing horizontal displacements and a normal map.
3. **Surface rendering** — The displacement/normal textures are sampled in a custom `DrawCommand` shader that shades the water with the sun light direction (derived from `czm_lightDirectionWC`).

For the global ocean, the ellipsoid is wrapped in a cube-sphere with per-face quadtree refinement driven by screen-space error, so distant ocean tiles are coarse and nearby tiles are fine — with frustum and horizon culling keeping the draw count manageable.

## License

[MIT](./LICENSE) © cesium-fft contributors
