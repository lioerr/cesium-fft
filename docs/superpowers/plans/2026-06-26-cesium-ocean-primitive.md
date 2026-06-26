# Cesium Ocean Surface Primitive (Subproject 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render the subproject-2 FFT ocean as a real, lit, animated water surface draped over a fixed ~6 km tangent patch off San Francisco on the Cesium globe, transparent over land so the globe imagery shows through.

**Architecture:** A custom Cesium primitive (`OceanSurface`) owns a GPU mesh (a flat ENU tangent-plane grid), a `ShaderProgram`, and a `DrawCommand`. Each frame it pushes the draw command into `frameState.commandList`. The vertex shader displaces grid vertices by sampling subproject 2's displacement texture (tiled with `REPEAT` wrap); the fragment shader shades the water (Fresnel sky/ocean mix ported from `waves-master/simulation.js`) and reads a baked coastline mask texture to make land areas transparent. The patch is placed via `Transforms.eastNorthUpToFixedFrame`, so `czm_modelViewProjection` maps local ENU metres to the ellipsoid automatically.

**Tech Stack:** Vue 3 + TypeScript + Vite, CesiumJS 1.142 (internal renderer API: `DrawCommand`, `ShaderProgram`, `VertexArray`, `Buffer`, `RenderState`, `Pass`), GLSL 3.00 ES (Cesium `ShaderSource` style), Node + `pngjs` for an offline mask-bake script, Pinia (`ocean` store).

## Global Constraints

Copied verbatim from the design spec (`docs/superpowers/specs/2026-06-25-cesium-ocean-primitive-design.md`). Every task's requirements implicitly include this section.

- **No test framework in this project (scaffold decision).** Each task's verification gate is: (1) `npm run build` exits 0 (runs `vue-tsc -b && vite build` — type-check + bundle), and (2) a manual `npm run dev` preview observation described per-task. No unit tests are written. This matches the subproject-1 and subproject-2 plans in this repo.
- **All commands run from the project root `d:/script/waves/cesium-demo`** (the Vue app). The reference implementation and GeoJSON live one level up in `d:/script/waves/`.
- **Patch single source of truth:** the constants in `src/cesium/ocean/oceanPatch.ts` (origin lon/lat, patch size, resolutions) are imported by BOTH the runtime and the offline bake script. Never hard-code these values anywhere else.
- **Only one line of subproject-2 code may change:** the wrap mode of the displacement and normal textures in `OceanSimulator.ts` (`CLAMP_TO_EDGE` → `REPEAT`). Do not otherwise modify subproject 2.
- **Cesium internal renderer classes are absent from the public `.d.ts`.** Declare only what is used in `src/cesium/ocean/cesium-internal.d.ts` (extend the existing file), and keep the header comment noting these are internal APIs verified against `cesium@1.142`.
- **GLSL style matches subproject 2:** GLSL 3.00 ES written without an explicit `#version` line (Cesium's `ShaderSource` injects it); use `in`/`out`, `texture(...)`, and write fragment output to `out_FragColor`. Reference Cesium automatic uniforms by their `czm_` names (e.g. `czm_modelViewProjection`).
- **Commit after every task** with a `feat(ocean):` / `chore(ocean):` style message ending with the `Co-Authored-By` trailer the repo uses.

---

## File Structure

**Created:**
- `src/cesium/ocean/oceanPatch.ts` — patch geometry/mask constants (shared by runtime + bake script).
- `src/cesium/ocean/OceanSurface.ts` — the custom primitive: builds the grid `VertexArray`, `ShaderProgram`, `DrawCommand`; `update(frameState)` enqueues the draw; `destroy()` frees GL resources; `setSize()` for live tiling; loads the mask texture.
- `src/cesium/ocean/shaders/oceanSurface.vert.ts` — vertex shader (displacement + tiling).
- `src/cesium/ocean/shaders/oceanSurface.frag.ts` — fragment shader (water shading + mask transparency).
- `src/composables/useOceanSurface.ts` — mounts the surface, frames the camera on the patch, wires the store, handles lifecycle.
- `scripts/bake-ocean-mask.mjs` — offline Node script: `ocean.geojson` → `src/assets/sf-ocean-mask.png`.
- `src/assets/sf-ocean-mask.png` — committed baked coastline mask (sea = white, land = black).

**Modified:**
- `src/cesium/ocean/cesium-internal.d.ts` — add `Buffer`, `VertexArray`, `ShaderProgram`, `DrawCommand`, `RenderState`, `Pass`, `BufferUsage` declarations.
- `src/cesium/ocean/OceanSimulator.ts` — displacement + normal texture wrap → `REPEAT` (the one allowed SP2 change).
- `src/App.vue` — own the simulator at app level; mount `OceanSurface`; toggle the debug view.
- `src/components/OceanDebugView.vue` — accept the simulator as a prop instead of creating its own.
- `package.json` — add `pngjs` (+ `@types/pngjs`) as devDependencies.
- `src/cesium/README.md` — mark subproject 3 done.

---

## Task 1: Walking skeleton — flat patch renders via a custom DrawCommand

**Goal of this task:** Prove the hardest, riskiest part end-to-end — that a hand-built `VertexArray` + `ShaderProgram` + `DrawCommand` primitive renders at all on the Cesium globe at the right place — by drawing a flat, UV-coloured grid patch off San Francisco. No simulator, no displacement, no mask yet.

**Files:**
- Create: `src/cesium/ocean/oceanPatch.ts`
- Modify: `src/cesium/ocean/cesium-internal.d.ts`
- Create: `src/cesium/ocean/shaders/oceanSurface.vert.ts`
- Create: `src/cesium/ocean/shaders/oceanSurface.frag.ts`
- Create: `src/cesium/ocean/OceanSurface.ts`
- Create: `src/composables/useOceanSurface.ts`
- Modify: `src/App.vue`

**Interfaces:**
- Produces:
  - `oceanPatch.ts` exports: `ORIGIN_LON: number`, `ORIGIN_LAT: number`, `PATCH_SIZE: number`, `GEOMETRY_RESOLUTION: number`, `MASK_RESOLUTION: number`, `EARTH_RADIUS: number`.
  - `class OceanSurface { constructor(scene: Scene); update(frameState: { commandList: unknown[] }): void; destroy(): void; isDestroyed(): boolean; }`
  - `function useOceanSurface(viewer: Viewer): { surface: ShallowRef<OceanSurface | null>; error: Ref<string | null> }`

- [ ] **Step 1: Create the patch constants module**

Create `src/cesium/ocean/oceanPatch.ts`:

```ts
// Single source of truth for the ocean patch geometry and mask raster.
// Imported by BOTH the runtime (OceanSurface) and the offline bake script
// (scripts/bake-ocean-mask.mjs). Do not duplicate these values elsewhere.

/** Patch centre longitude (degrees), off the San Francisco coast. */
export const ORIGIN_LON = -122.5;

/** Patch centre latitude (degrees). */
export const ORIGIN_LAT = 37.8;

/** Side length of the square patch, in metres. */
export const PATCH_SIZE = 6000;

/** Number of grid vertices per side (so PATCH_SIZE / (N-1) metres apart). */
export const GEOMETRY_RESOLUTION = 512;

/** Pixel resolution of the baked coastline mask (square). */
export const MASK_RESOLUTION = 2048;

/** WGS84 equatorial radius (m), used for the flat-earth lon/lat <-> metre map. */
export const EARTH_RADIUS = 6378137;
```

- [ ] **Step 2: Extend the internal Cesium type declarations**

In `src/cesium/ocean/cesium-internal.d.ts`, add the following inside the existing `declare module 'cesium' { ... }` block (after the `Framebuffer` class, before `ComputeCommand`). These mirror the runtime-exported renderer classes that are missing from Cesium's public `.d.ts` (verified against `cesium@1.142`):

```ts
  // --- Renderer classes used by the OceanSurface custom primitive ---
  // Exported from 'cesium' at runtime but absent from the public .d.ts.

  export enum BufferUsage {
    STREAM_DRAW = 35040,
    STATIC_DRAW = 35044,
    DYNAMIC_DRAW = 35048,
  }

  export enum Pass {
    ENVIRONMENT = 0,
    COMPUTE = 1,
    GLOBE = 2,
    OPAQUE = 8,
    TRANSLUCENT = 9,
    OVERLAY = 13,
  }

  export class Buffer {
    static createVertexBuffer(options: {
      context: object;
      typedArray: ArrayBufferView;
      usage: BufferUsage;
    }): Buffer;
    static createIndexBuffer(options: {
      context: object;
      typedArray: ArrayBufferView;
      usage: BufferUsage;
      indexDatatype: IndexDatatype;
    }): Buffer;
    destroy(): void;
    isDestroyed(): boolean;
  }

  export class VertexArray {
    constructor(options: {
      context: object;
      attributes: Array<{
        index: number;
        vertexBuffer: Buffer;
        componentsPerAttribute: number;
        componentDatatype?: ComponentDatatype;
        offsetInBytes?: number;
        strideInBytes?: number;
        normalize?: boolean;
      }>;
      indexBuffer?: Buffer;
    });
    destroy(): void;
    isDestroyed(): boolean;
  }

  export class ShaderProgram {
    static fromCache(options: {
      context: object;
      vertexShaderSource: string;
      fragmentShaderSource: string;
      attributeLocations: Record<string, number>;
    }): ShaderProgram;
    destroy(): void;
    isDestroyed(): boolean;
  }

  export class RenderState {
    static fromCache(options?: object): object;
  }

  export class DrawCommand {
    constructor(options: {
      modelMatrix?: Matrix4;
      vertexArray?: VertexArray;
      shaderProgram?: ShaderProgram;
      uniformMap?: Record<string, () => unknown>;
      renderState?: object;
      pass?: Pass;
      primitiveType?: PrimitiveType;
      count?: number;
      owner?: object;
      cull?: boolean;
      boundingVolume?: object;
    });
    modelMatrix: Matrix4;
  }
```

Add the needed type imports to the existing top-of-file `import type { ... } from 'cesium';` line so they resolve: `Matrix4`, `IndexDatatype`, `ComponentDatatype`, `PrimitiveType` (these ARE in the public `.d.ts`). The file's first import line becomes:

```ts
import type {
  PixelFormat,
  PixelDatatype,
  Matrix4,
  IndexDatatype,
  ComponentDatatype,
  PrimitiveType,
} from 'cesium';
```

- [ ] **Step 3: Create the placeholder vertex shader**

Create `src/cesium/ocean/shaders/oceanSurface.vert.ts`. This minimal version just projects the flat grid (no displacement yet — added in Task 2):

```ts
// Ocean surface vertex shader. Task 1: flat projection only.
export const OCEAN_SURFACE_VERT = /* glsl */ `
in vec3 a_position;   // patch-local ENU metres (east, north, up=0)
in vec2 a_uv;         // [0,1] across the patch

out vec2 v_uv;
out vec2 v_maskUv;
out vec3 v_positionENU;

void main() {
  vec3 positionENU = a_position;
  v_uv = a_uv;
  v_maskUv = a_uv;
  v_positionENU = positionENU;
  gl_Position = czm_modelViewProjection * vec4(positionENU, 1.0);
}
`;
```

- [ ] **Step 4: Create the placeholder fragment shader**

Create `src/cesium/ocean/shaders/oceanSurface.frag.ts`. Minimal version outputs UV as colour so we can confirm orientation:

```ts
// Ocean surface fragment shader. Task 1: UV debug colour only.
export const OCEAN_SURFACE_FRAG = /* glsl */ `
in vec2 v_uv;
in vec2 v_maskUv;
in vec3 v_positionENU;

void main() {
  out_FragColor = vec4(v_uv, 0.5, 1.0);
}
`;
```

- [ ] **Step 5: Create the OceanSurface primitive (flat grid)**

Create `src/cesium/ocean/OceanSurface.ts`:

```ts
import {
  Buffer,
  BufferUsage,
  Cartesian3,
  ComponentDatatype,
  DrawCommand,
  IndexDatatype,
  Matrix4,
  Pass,
  PrimitiveType,
  RenderState,
  ShaderProgram,
  Transforms,
  VertexArray,
  type Scene,
} from 'cesium';
import {
  GEOMETRY_RESOLUTION,
  ORIGIN_LAT,
  ORIGIN_LON,
  PATCH_SIZE,
} from './oceanPatch';
import { OCEAN_SURFACE_VERT } from './shaders/oceanSurface.vert';
import { OCEAN_SURFACE_FRAG } from './shaders/oceanSurface.frag';

const ATTRIBUTE_LOCATIONS = { a_position: 0, a_uv: 1 };

export class OceanSurface {
  private readonly scene: Scene;
  private readonly modelMatrix: Matrix4;
  private readonly vertexArray: VertexArray;
  private readonly shaderProgram: ShaderProgram;
  private readonly command: DrawCommand;
  private destroyed = false;

  constructor(scene: Scene) {
    this.scene = scene;
    const context = scene.context as unknown as object;

    // ENU frame centred on the patch origin; local metres -> ECEF.
    this.modelMatrix = Transforms.eastNorthUpToFixedFrame(
      Cartesian3.fromDegrees(ORIGIN_LON, ORIGIN_LAT, 0.0),
    );

    const { positions, uvs, indices } = buildGrid();
    const vertexBuffer = Buffer.createVertexBuffer({
      context,
      typedArray: positions,
      usage: BufferUsage.STATIC_DRAW,
    });
    const uvBuffer = Buffer.createVertexBuffer({
      context,
      typedArray: uvs,
      usage: BufferUsage.STATIC_DRAW,
    });
    const indexBuffer = Buffer.createIndexBuffer({
      context,
      typedArray: indices,
      usage: BufferUsage.STATIC_DRAW,
      indexDatatype: IndexDatatype.UNSIGNED_INT,
    });

    this.vertexArray = new VertexArray({
      context,
      attributes: [
        {
          index: ATTRIBUTE_LOCATIONS.a_position,
          vertexBuffer,
          componentsPerAttribute: 3,
          componentDatatype: ComponentDatatype.FLOAT,
        },
        {
          index: ATTRIBUTE_LOCATIONS.a_uv,
          vertexBuffer: uvBuffer,
          componentsPerAttribute: 2,
          componentDatatype: ComponentDatatype.FLOAT,
        },
      ],
      indexBuffer,
    });

    this.shaderProgram = ShaderProgram.fromCache({
      context,
      vertexShaderSource: OCEAN_SURFACE_VERT,
      fragmentShaderSource: OCEAN_SURFACE_FRAG,
      attributeLocations: ATTRIBUTE_LOCATIONS,
    });

    const renderState = RenderState.fromCache({
      depthTest: { enabled: true },
      cull: { enabled: false },
    });

    this.command = new DrawCommand({
      modelMatrix: this.modelMatrix,
      vertexArray: this.vertexArray,
      shaderProgram: this.shaderProgram,
      uniformMap: {},
      renderState,
      pass: Pass.OPAQUE,
      primitiveType: PrimitiveType.TRIANGLES,
      count: indices.length,
      owner: this,
    });
  }

  /** Cesium primitive hook: enqueue the draw command for this frame. */
  update(frameState: { commandList: unknown[] }): void {
    if (this.destroyed) {
      return;
    }
    frameState.commandList.push(this.command);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.vertexArray.destroy();
    this.shaderProgram.destroy();
  }
}

/** Build a centred PATCH_SIZE grid of GEOMETRY_RESOLUTION^2 vertices. */
function buildGrid(): {
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
} {
  const n = GEOMETRY_RESOLUTION;
  const positions = new Float32Array(n * n * 3);
  const uvs = new Float32Array(n * n * 2);
  const indices = new Uint32Array((n - 1) * (n - 1) * 6);

  let p = 0;
  let t = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const v = j / (n - 1);
      positions[p * 3 + 0] = (u - 0.5) * PATCH_SIZE; // east
      positions[p * 3 + 1] = (v - 0.5) * PATCH_SIZE; // north
      positions[p * 3 + 2] = 0.0; // up
      uvs[p * 2 + 0] = u;
      uvs[p * 2 + 1] = v;
      p++;
    }
  }

  let idx = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      indices[idx++] = a;
      indices[idx++] = c;
      indices[idx++] = b;
      indices[idx++] = b;
      indices[idx++] = c;
      indices[idx++] = d;
    }
  }
  void t;
  return { positions, uvs, indices };
}
```

(The `void t;` line is leftover — remove the `let t = 0;` and `void t;` lines; they are not needed. Final `buildGrid` declares only `p` and `idx`.)

- [ ] **Step 6: Create the useOceanSurface composable**

Create `src/composables/useOceanSurface.ts`:

```ts
import { onBeforeUnmount, ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import { Cartesian3, Math as CesiumMath, type Viewer } from 'cesium';
import { OceanSurface } from '../cesium/ocean/OceanSurface';
import { ORIGIN_LAT, ORIGIN_LON } from '../cesium/ocean/oceanPatch';

export function useOceanSurface(viewer: Viewer): {
  surface: ShallowRef<OceanSurface | null>;
  error: Ref<string | null>;
} {
  const surface = shallowRef<OceanSurface | null>(null);
  const error = ref<string | null>(null);

  try {
    const s = new OceanSurface(viewer.scene);
    viewer.scene.primitives.add(s);
    surface.value = s;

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
    const s = surface.value;
    if (s) {
      viewer.scene.primitives.remove(s);
      s.destroy();
      surface.value = null;
    }
  });

  return { surface, error };
}
```

- [ ] **Step 7: Mount the surface in App.vue**

Edit `src/App.vue` — add the surface mount alongside the existing debug view (the debug view keeps its own simulator for now; that is replaced in Task 2). Replace the whole file with:

```vue
<script setup lang="ts">
import { ref, watch } from 'vue';
import type { Viewer } from 'cesium';
import CesiumViewer from './components/CesiumViewer.vue';
import OceanDebugView from './components/OceanDebugView.vue';
import { useOceanSurface } from './composables/useOceanSurface';

const viewer = ref<Viewer | null>(null);

watch(viewer, (v) => {
  if (v) {
    useOceanSurface(v);
  }
});
</script>

<template>
  <CesiumViewer @ready="(v: Viewer) => (viewer = v)" />
  <OceanDebugView v-if="viewer" :viewer="viewer" />
</template>
```

> Note: calling a composable from inside `watch` means its `onBeforeUnmount` registers against the current component instance — acceptable here because `App` is the root and lives for the whole session. Task 2 restructures this into a single owned setup path.

- [ ] **Step 8: Verify the build**

Run: `npm run build`
Expected: exits 0, no TypeScript errors. If `czm_modelViewProjection` or the renderer classes error at type-check, re-check Step 2 declarations.

- [ ] **Step 9: Verify in the browser**

Run: `npm run dev`, open the served URL.
Expected: A flat square patch off the San Francisco coast, coloured by a red/green UV gradient (red increases eastward, green northward), lying flat on the globe at sea level. Camera is framed on it. Dragging/zooming the globe moves the patch correctly with the terrain (it is anchored to the ellipsoid, not the screen). The existing wave debug-texture overlay still shows in the corner.

- [ ] **Step 10: Commit**

```bash
git add src/cesium/ocean/oceanPatch.ts src/cesium/ocean/cesium-internal.d.ts \
  src/cesium/ocean/shaders/oceanSurface.vert.ts src/cesium/ocean/shaders/oceanSurface.frag.ts \
  src/cesium/ocean/OceanSurface.ts src/composables/useOceanSurface.ts src/App.vue
git commit -m "feat(ocean): render flat tangent patch via custom DrawCommand

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 2: Animated, lit waves — wire the simulator, displace and shade the surface

**Goal of this task:** Lift the `OceanSimulator` ownership up to `App.vue` so the surface and debug view share one instance, switch its output textures to `REPEAT` wrap, then make `OceanSurface` consume the displacement/normal textures to produce tiled, animated, Fresnel-shaded water across the whole patch (still opaque over land — masking is Task 3).

**Files:**
- Modify: `src/cesium/ocean/OceanSimulator.ts` (wrap → REPEAT, 2 textures)
- Modify: `src/cesium/ocean/shaders/oceanSurface.vert.ts` (full displacement version)
- Modify: `src/cesium/ocean/shaders/oceanSurface.frag.ts` (full water shading version)
- Modify: `src/cesium/ocean/OceanSurface.ts` (constructor takes simulator; uniformMap; setSize)
- Modify: `src/composables/useOceanSurface.ts` (takes simulator; seeds size)
- Modify: `src/components/OceanDebugView.vue` (simulator becomes a prop)
- Modify: `src/App.vue` (own the simulator; pass it to surface + debug view)

**Interfaces:**
- Consumes (from subproject 2, already present): `OceanSimulator.displacementTexture: Texture`, `OceanSimulator.normalTexture: Texture`, `OceanSimulator.update(frameState)`, `OceanSimulator.isDestroyed()`.
- Produces:
  - `class OceanSurface { constructor(scene: Scene, simulator: OceanSimulator); setSize(size: number): void; /* update/destroy/isDestroyed as Task 1 */ }`
  - `function useOceanSurface(viewer: Viewer, simulator: OceanSimulator, initialSize: number): { surface, error }`
  - `OceanDebugView` props: `{ viewer: Viewer; simulator: OceanSimulator | null; error: string | null }`

- [ ] **Step 1: Switch simulator output textures to REPEAT wrap**

In `src/cesium/ocean/OceanSimulator.ts`, find the `displacementTextureInternal = new Texture({...})` block (~line 100) and the `normalTextureInternal = new Texture({...})` block (~line 115). In BOTH, change the sampler wrap from `CLAMP_TO_EDGE` to `REPEAT`:

```ts
        wrapS: TextureWrap.REPEAT,
        wrapT: TextureWrap.REPEAT,
```

Leave every other texture (spectrum/phase/transform intermediates) unchanged. This is the only permitted SP2 change.

- [ ] **Step 2: Write the full displacement vertex shader**

Replace the contents of `src/cesium/ocean/shaders/oceanSurface.vert.ts`:

```ts
// Ocean surface vertex shader: tiled FFT displacement over the patch.
export const OCEAN_SURFACE_VERT = /* glsl */ `
in vec3 a_position;   // patch-local ENU metres (east, north, up=0)
in vec2 a_uv;         // [0,1] across the patch

out vec2 v_uv;        // tiled sample coordinate (for the normal map)
out vec2 v_maskUv;    // untiled [0,1] (for the coastline mask)
out vec3 v_positionENU;

uniform sampler2D u_displacementMap;
uniform float u_size;       // FFT domain size in metres (store 'size')
uniform float u_patchSize;  // PATCH_SIZE metres
uniform float u_amplitude;  // displacement gain

void main() {
  float tiles = u_patchSize / u_size;
  vec2 sampleUv = a_uv * tiles;            // REPEAT wrap -> seamless tiling
  vec3 d = texture(u_displacementMap, sampleUv).rgb * u_amplitude;
  // waves-master convention: x=east, y=up, z=north -> ENU (east, north, up)
  vec3 disp = vec3(d.r, d.b, d.g);
  vec3 positionENU = a_position + disp;
  v_uv = sampleUv;
  v_maskUv = a_uv;
  v_positionENU = positionENU;
  gl_Position = czm_modelViewProjection * vec4(positionENU, 1.0);
}
`;
```

- [ ] **Step 3: Write the full water-shading fragment shader**

Replace the contents of `src/cesium/ocean/shaders/oceanSurface.frag.ts` (mask sampling is added in Task 3 — this version is opaque):

```ts
// Ocean surface fragment shader: Fresnel sky/ocean mix in the local ENU frame.
// Ported from waves-master/simulation.js OCEAN_FRAGMENT_SOURCE.
export const OCEAN_SURFACE_FRAG = /* glsl */ `
in vec2 v_uv;
in vec2 v_maskUv;
in vec3 v_positionENU;

uniform sampler2D u_normalMap;
uniform vec3 u_cameraPositionENU;
uniform vec3 u_oceanColor;
uniform vec3 u_skyColor;
uniform vec3 u_sunDirectionENU;
uniform float u_exposure;

vec3 hdr(vec3 color, float exposure) {
  return 1.0 - exp(-color * exposure);
}

void main() {
  vec3 n = texture(u_normalMap, v_uv).rgb;
  // waves-master convention: x=east, y=up, z=north -> ENU (east, north, up)
  vec3 normal = normalize(vec3(n.r, n.b, n.g));

  vec3 view = normalize(u_cameraPositionENU - v_positionENU);
  float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(normal, view), 0.0), 5.0);
  vec3 sky = fresnel * u_skyColor;

  float diffuse = clamp(dot(normal, normalize(u_sunDirectionENU)), 0.0, 1.0);
  vec3 water = (1.0 - fresnel) * u_oceanColor * u_skyColor * diffuse;

  vec3 color = hdr(sky + water, u_exposure);
  out_FragColor = vec4(color, 1.0);
}
`;
```

- [ ] **Step 4: Wire the simulator and uniforms into OceanSurface**

Edit `src/cesium/ocean/OceanSurface.ts`:

1. Add imports at the top:

```ts
import { Cartesian3, Matrix4, type Texture } from 'cesium';
```

(merge `Texture` into the existing `cesium` import; `Cartesian3`/`Matrix4` are already imported). Also import the simulator and the patch size:

```ts
import { OceanSimulator } from './OceanSimulator';
```

and add `PATCH_SIZE` is already imported — keep it.

2. Change the constructor signature and add fields. Replace `constructor(scene: Scene) {` with:

```ts
  private readonly simulator: OceanSimulator;
  private readonly inverseModelMatrix: Matrix4;
  private readonly cameraEnuScratch = new Cartesian3();
  private size: number;

  constructor(scene: Scene, simulator: OceanSimulator) {
    this.scene = scene;
    this.simulator = simulator;
    this.size = 250; // seeded; updated via setSize()
```

3. After computing `this.modelMatrix`, add:

```ts
    this.inverseModelMatrix = Matrix4.inverse(this.modelMatrix, new Matrix4());
```

4. Replace the `uniformMap: {}` in the `DrawCommand` options with a real uniform map:

```ts
      uniformMap: {
        u_displacementMap: () => this.simulator.displacementTexture,
        u_normalMap: () => this.simulator.normalTexture,
        u_size: () => this.size,
        u_patchSize: () => PATCH_SIZE,
        u_amplitude: () => 1.0,
        u_cameraPositionENU: () => this.cameraPositionENU(),
        u_oceanColor: () => new Cartesian3(0.004, 0.016, 0.047),
        u_skyColor: () => new Cartesian3(3.2, 5.4, 9.0),
        u_sunDirectionENU: () => new Cartesian3(0.3, 0.3, 0.9),
        u_exposure: () => 0.35,
      },
```

5. Add a helper method and `setSize` to the class (e.g. after `update`):

```ts
  /** Set the FFT domain size (metres); controls tile count = PATCH_SIZE / size. */
  setSize(size: number): void {
    this.size = size;
  }

  /** Camera position transformed into the patch-local ENU frame. */
  private cameraPositionENU(): Cartesian3 {
    return Matrix4.multiplyByPoint(
      this.inverseModelMatrix,
      this.scene.camera.positionWC,
      this.cameraEnuScratch,
    );
  }
```

> The `u_*Color`/`u_sunDirectionENU`/`u_exposure` defaults above are starting values ported/tuned from waves-master; final colour tuning is Task 5... (this plan has 4 tasks; tuning happens in Task 4). Treat them as reasonable defaults for now.

- [ ] **Step 5: Update the composable to take the simulator**

Edit `src/composables/useOceanSurface.ts`:

1. Change the signature and the `OceanSurface` construction:

```ts
import { OceanSimulator } from '../cesium/ocean/OceanSimulator';
// ...
export function useOceanSurface(
  viewer: Viewer,
  simulator: OceanSimulator,
  initialSize: number,
): {
  surface: ShallowRef<OceanSurface | null>;
  error: Ref<string | null>;
} {
  // ...
    const s = new OceanSurface(viewer.scene, simulator);
    s.setSize(initialSize);
    viewer.scene.primitives.add(s);
    surface.value = s;
  // ...
}
```

(Keep the camera framing and `onBeforeUnmount` cleanup unchanged.)

- [ ] **Step 6: Make OceanDebugView accept the simulator as a prop**

Edit `src/components/OceanDebugView.vue` `<script setup>`:

1. Remove the `useOceanSimulator` import and its call.
2. Change the props to receive the simulator:

```ts
const props = defineProps<{
  viewer: Viewer;
  simulator: OceanSimulator | null;
  error: string | null;
}>();
```

3. Replace every reference to the old local `simulator` ref with `props.simulator`, and the old `error` ref with `props.error`. Concretely:
   - The old line `const { simulator, error } = useOceanSimulator(props.viewer);` is deleted.
   - In `onMounted`, `const sim = simulator.value;` becomes `const sim = props.simulator;`.
   - In the `postRender` listener, `if (!simulator.value || simulator.value.isDestroyed())` becomes `if (!props.simulator || props.simulator.isDestroyed())`, and `simulator.value.renderPreview()` becomes `props.simulator.renderPreview()`.
   - Any `error`/`error.value` usage in the template/script becomes `props.error`.
4. Add the import for the type: `import type { OceanSimulator } from '../cesium/ocean/OceanSimulator';`
5. The store/slider wiring in OceanDebugView stays as-is (it still reads/writes the `ocean` store).

> If `OceanDebugView` previously seeded the simulator from the store, that seeding now lives in `App.vue` (next step). The slider two-way binding via `storeToRefs` still works because the store is the shared source of truth that `useOceanSimulator`'s watcher (in App) observes.

- [ ] **Step 7: Own the simulator in App.vue**

Replace `src/App.vue`:

```vue
<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue';
import type { Viewer } from 'cesium';
import CesiumViewer from './components/CesiumViewer.vue';
import OceanDebugView from './components/OceanDebugView.vue';
import { useOceanSimulator } from './composables/useOceanSimulator';
import { useOceanSurface } from './composables/useOceanSurface';
import { useOceanStore } from './stores/ocean';
import type { OceanSimulator } from './cesium/ocean/OceanSimulator';

const viewer = ref<Viewer | null>(null);
const simulator = shallowRef<OceanSimulator | null>(null);
const simError = ref<string | null>(null);
const store = useOceanStore();

watch(viewer, (v) => {
  if (!v) {
    return;
  }
  const sim = useOceanSimulator(v);
  simulator.value = sim.simulator.value;
  simError.value = sim.error.value;
  if (simulator.value) {
    useOceanSurface(v, simulator.value, store.size);
  }
});
</script>

<template>
  <CesiumViewer @ready="(v: Viewer) => (viewer = v)" />
  <OceanDebugView
    v-if="viewer"
    :viewer="viewer"
    :simulator="simulator"
    :error="simError"
  />
</template>
```

> `useOceanSimulator` already adds the simulator to `scene.primitives` and registers the store watcher + unmount cleanup, so the simulator's `update()` runs every frame regardless of the debug view. The surface is added after, so its draw command runs after the compute commands that fill the textures.

- [ ] **Step 8: Verify the build**

Run: `npm run build`
Expected: exits 0. Watch for: unused `useOceanSimulator` import in OceanDebugView (must be removed), and the `OceanSurface` constructor arity change reflected in the composable.

- [ ] **Step 9: Verify in the browser**

Run: `npm run dev`.
Expected: The patch is now an animated water surface — moving swells with Fresnel-bright sky reflection near grazing angles and darker ocean colour face-on. The wave pattern tiles across the patch (the 250 m FFT tile repeats ~24×). Moving the wind/choppiness sliders in the debug panel visibly changes the waves. The water currently covers the whole square (land included) — that is expected; masking is Task 3. The debug texture overlay still updates.

- [ ] **Step 10: Commit**

```bash
git add src/cesium/ocean/OceanSimulator.ts src/cesium/ocean/shaders/oceanSurface.vert.ts \
  src/cesium/ocean/shaders/oceanSurface.frag.ts src/cesium/ocean/OceanSurface.ts \
  src/composables/useOceanSurface.ts src/components/OceanDebugView.vue src/App.vue
git commit -m "feat(ocean): displace and shade the surface from the FFT simulator

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 3: Coastline mask — bake the mask and make land transparent

**Goal of this task:** Bake `ocean.geojson` into a small coastline mask PNG aligned to the patch, load it as a texture, and use it in the fragment shader to discard/blend land areas so the globe shows through, with the surface drawn in the translucent pass.

**Files:**
- Modify: `package.json` (add `pngjs`, `@types/pngjs` devDeps)
- Create: `scripts/bake-ocean-mask.mjs`
- Create: `src/assets/sf-ocean-mask.png` (generated, then committed)
- Modify: `src/cesium/ocean/shaders/oceanSurface.frag.ts` (sample mask → alpha)
- Modify: `src/cesium/ocean/OceanSurface.ts` (load mask texture; translucent render state + pass)
- Possibly modify: `src/vite-env.d.ts` (ensure `*.png` import typing)

**Interfaces:**
- Consumes: `oceanPatch.ts` constants (`ORIGIN_LON/LAT`, `PATCH_SIZE`, `MASK_RESOLUTION`, `EARTH_RADIUS`).
- Produces: `src/assets/sf-ocean-mask.png`; `OceanSurface` now samples `u_maskMap` and renders translucent.

- [ ] **Step 1: Add the pngjs dev dependency**

Run: `npm install --save-dev pngjs @types/pngjs`
Expected: `package.json` devDependencies gains `pngjs` and `@types/pngjs`; exit 0.

- [ ] **Step 2: Write the mask-bake script**

Create `scripts/bake-ocean-mask.mjs`:

```js
// Offline: rasterize the SF coastline from ocean.geojson into a patch-aligned
// mask PNG (sea = white, land = black). Run: node scripts/bake-ocean-mask.mjs
// Imports the SAME patch constants the runtime uses, so the mask aligns exactly.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { PNG } from 'pngjs';
import {
  ORIGIN_LON,
  ORIGIN_LAT,
  PATCH_SIZE,
  MASK_RESOLUTION,
  EARTH_RADIUS,
} from '../src/cesium/ocean/oceanPatch.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const GEOJSON_PATH = resolve(__dirname, '../../ocean.geojson');
const OUT_PATH = resolve(__dirname, '../src/assets/sf-ocean-mask.png');

const N = MASK_RESOLUTION;
const DEG2RAD = Math.PI / 180;
const cosLat = Math.cos(ORIGIN_LAT * DEG2RAD);

// Patch lon/lat bbox (with margin) for cheap polygon culling.
const half = PATCH_SIZE / 2;
const dLat = half / EARTH_RADIUS / DEG2RAD;
const dLon = half / (EARTH_RADIUS * cosLat) / DEG2RAD;
const margin = 1.3;
const lonMin = ORIGIN_LON - dLon * margin;
const lonMax = ORIGIN_LON + dLon * margin;
const latMin = ORIGIN_LAT - dLat * margin;
const latMax = ORIGIN_LAT + dLat * margin;

function toPixel(lon, lat) {
  const east = (lon - ORIGIN_LON) * cosLat * DEG2RAD * EARTH_RADIUS;
  const north = (lat - ORIGIN_LAT) * DEG2RAD * EARTH_RADIUS;
  const u = east / PATCH_SIZE + 0.5;
  const v = north / PATCH_SIZE + 0.5;
  // North-up image: row 0 = top = max north.
  return [u * N, (1 - v) * N];
}

// Even-odd scanline fill of one polygon (outer ring + hole rings) into mask.
function fillPolygon(rings, mask) {
  for (let y = 0; y < N; y++) {
    const yc = y + 0.5;
    const xs = [];
    for (const ring of rings) {
      for (let k = 0; k < ring.length - 1; k++) {
        const [x1, y1] = ring[k];
        const [x2, y2] = ring[k + 1];
        if (y1 === y2) continue;
        if ((yc >= y1 && yc < y2) || (yc >= y2 && yc < y1)) {
          xs.push(x1 + ((yc - y1) / (y2 - y1)) * (x2 - x1));
        }
      }
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xStart = Math.max(0, Math.ceil(xs[i] - 0.5));
      const xEnd = Math.min(N - 1, Math.floor(xs[i + 1] - 0.5));
      for (let x = xStart; x <= xEnd; x++) mask[y * N + x] = 255;
    }
  }
}

function ringBboxIntersects(ring) {
  let loMin = Infinity, loMax = -Infinity, laMin = Infinity, laMax = -Infinity;
  for (const [lon, lat] of ring) {
    if (lon < loMin) loMin = lon;
    if (lon > loMax) loMax = lon;
    if (lat < laMin) laMin = lat;
    if (lat > laMax) laMax = lat;
  }
  return loMax >= lonMin && loMin <= lonMax && laMax >= latMin && laMin <= latMax;
}

console.log('Reading', GEOJSON_PATH);
const geojson = JSON.parse(readFileSync(GEOJSON_PATH, 'utf8'));
const mask = new Uint8Array(N * N); // 0 = land

let filled = 0;
for (const feature of geojson.features) {
  const geom = feature.geometry;
  const polygons =
    geom.type === 'MultiPolygon'
      ? geom.coordinates
      : geom.type === 'Polygon'
        ? [geom.coordinates]
        : [];
  for (const polygon of polygons) {
    const outer = polygon[0];
    if (!ringBboxIntersects(outer)) continue;
    const rings = polygon.map((ring) => ring.map(([lon, lat]) => toPixel(lon, lat)));
    fillPolygon(rings, mask);
    filled++;
  }
}
console.log('Rasterized', filled, 'ocean polygon(s) intersecting the patch.');

const png = new PNG({ width: N, height: N });
for (let i = 0; i < N * N; i++) {
  const v = mask[i];
  png.data[i * 4 + 0] = v;
  png.data[i * 4 + 1] = v;
  png.data[i * 4 + 2] = v;
  png.data[i * 4 + 3] = 255;
}
writeFileSync(OUT_PATH, PNG.sync.write(png));
console.log('Wrote', OUT_PATH);
```

> The script imports a `.ts` constants file. Run it with Node's TS stripping. If `node scripts/bake-ocean-mask.mjs` errors on the `.ts` import, run it via `npx tsx scripts/bake-ocean-mask.mjs` (add `tsx` to devDeps) — `tsx` is the reliable cross-version way to import the shared `.ts` constants. Prefer `tsx`.

- [ ] **Step 3: Install tsx and run the bake**

Run: `npm install --save-dev tsx`
Then run: `npx tsx scripts/bake-ocean-mask.mjs`
Expected: logs `Rasterized N ocean polygon(s)...` with N ≥ 1, and `Wrote .../src/assets/sf-ocean-mask.png`. The PNG should be roughly black on the land side and white on the sea side.

- [ ] **Step 4: Sanity-check the mask image**

Open `src/assets/sf-ocean-mask.png` in an image viewer.
Expected: A 2048×2048 image with a recognizable San Francisco coastline — white (sea) on the west/ocean side, black (land) on the east. If the image is entirely black or entirely white, the bbox/scale is wrong: re-check `oceanPatch.ts` values and the `toPixel` mapping before proceeding.

- [ ] **Step 5: Ensure PNG imports are typed**

Check `src/vite-env.d.ts` exists and contains `/// <reference types="vite/client" />` (this provides `*.png` default-string-URL typing). If the file is missing, create `src/vite-env.d.ts` with exactly:

```ts
/// <reference types="vite/client" />
```

- [ ] **Step 6: Sample the mask in the fragment shader**

Edit `src/cesium/ocean/shaders/oceanSurface.frag.ts`. Add the mask uniform and apply it to alpha. Add near the other uniforms:

```ts
uniform sampler2D u_maskMap;
```

and replace the final two lines of `main()` (`vec3 color = ...; out_FragColor = ...;`) with:

```ts
  vec3 color = hdr(sky + water, u_exposure);

  float mask = texture(u_maskMap, v_maskUv).r; // 1 = sea, 0 = land
  if (mask < 0.01) {
    discard;
  }
  out_FragColor = vec4(color, mask);
```

- [ ] **Step 7: Load the mask texture and render translucent in OceanSurface**

Edit `src/cesium/ocean/OceanSurface.ts`:

1. Add imports (merge into existing `cesium` import + add the asset import):

```ts
import {
  PixelDatatype,
  PixelFormat,
  Sampler,
  Texture,
  TextureMagnificationFilter,
  TextureMinificationFilter,
  TextureWrap,
  BlendingState,
} from 'cesium';
import maskUrl from '../../assets/sf-ocean-mask.png';
import { MASK_RESOLUTION } from './oceanPatch';
```

2. Add a mutable mask-texture field and a 1×1 white placeholder so the uniform is always valid. In the constructor, after creating `this.shaderProgram`, add:

```ts
    this.maskTexture = this.createPlaceholderMask(context);
    this.loadMask(context);
```

and declare the field: `private maskTexture: Texture;`

3. Add the mask uniform to the `uniformMap`:

```ts
        u_maskMap: () => this.maskTexture,
```

4. Change the render state to translucent (depth test on, depth writes off, alpha blend):

```ts
    const renderState = RenderState.fromCache({
      depthTest: { enabled: true },
      depthMask: false,
      blending: BlendingState.ALPHA_BLEND,
      cull: { enabled: false },
    });
```

5. Change the command's pass: `pass: Pass.TRANSLUCENT,`.

6. Add the two helper methods:

```ts
  private createPlaceholderMask(context: object): Texture {
    return new Texture({
      context,
      width: 1,
      height: 1,
      pixelFormat: PixelFormat.RGBA,
      pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
      source: { arrayBufferView: new Uint8Array([255, 255, 255, 255]), width: 1, height: 1 },
      sampler: new Sampler({
        minificationFilter: TextureMinificationFilter.LINEAR,
        magnificationFilter: TextureMagnificationFilter.LINEAR,
        wrapS: TextureWrap.CLAMP_TO_EDGE,
        wrapT: TextureWrap.CLAMP_TO_EDGE,
      }),
    });
  }

  private loadMask(context: object): void {
    const img = new Image();
    img.onload = () => {
      if (this.destroyed) {
        return;
      }
      const n = MASK_RESOLUTION;
      const canvas = document.createElement('canvas');
      canvas.width = n;
      canvas.height = n;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return;
      }
      ctx.drawImage(img, 0, 0, n, n);
      const top = ctx.getImageData(0, 0, n, n).data; // row 0 = top (north-up)
      // Flip vertically so GL's bottom-up rows align with v = north fraction.
      const flipped = new Uint8Array(n * n * 4);
      for (let row = 0; row < n; row++) {
        const src = (n - 1 - row) * n * 4;
        flipped.set(top.subarray(src, src + n * 4), row * n * 4);
      }
      const tex = new Texture({
        context,
        width: n,
        height: n,
        pixelFormat: PixelFormat.RGBA,
        pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
        source: { arrayBufferView: flipped, width: n, height: n },
        sampler: new Sampler({
          minificationFilter: TextureMinificationFilter.LINEAR,
          magnificationFilter: TextureMagnificationFilter.LINEAR,
          wrapS: TextureWrap.CLAMP_TO_EDGE,
          wrapT: TextureWrap.CLAMP_TO_EDGE,
        }),
      });
      const old = this.maskTexture;
      this.maskTexture = tex;
      old.destroy();
    };
    img.src = maskUrl;
  }
```

7. In `destroy()`, add `this.maskTexture.destroy();` alongside the existing VAO/shader destruction.

- [ ] **Step 8: Verify the build**

Run: `npm run build`
Expected: exits 0. If `BlendingState` / `Sampler` / `Texture` type errors appear, confirm the imports and the existing `cesium-internal.d.ts` `Texture`/`Sampler` declarations cover the `source.arrayBufferView` shape (they do from SP2).

- [ ] **Step 9: Verify in the browser**

Run: `npm run dev`.
Expected: Waves now render ONLY over the sea; the land portion of the patch is transparent and shows the Cesium globe imagery underneath, with the coastline following the real San Francisco shoreline. Briefly at load the whole patch may be sea (placeholder mask) before the real mask swaps in. If sea/land is inverted or mirrored, the mask v-flip or `mask < 0.01` test is the place to fix.

- [ ] **Step 10: Commit (including the generated PNG)**

```bash
git add package.json package-lock.json scripts/bake-ocean-mask.mjs \
  src/assets/sf-ocean-mask.png src/cesium/ocean/shaders/oceanSurface.frag.ts \
  src/cesium/ocean/OceanSurface.ts src/vite-env.d.ts
git commit -m "feat(ocean): mask land via baked coastline texture, render translucent

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 4: Polish — live size→tiling, colour tuning, debug toggle, docs

**Goal of this task:** Make the `size` slider drive tiling live, tune the water/sky/sun/exposure to sit harmoniously on the Cesium globe, make the debug overlay toggleable, and update the README to mark subproject 3 complete.

**Files:**
- Modify: `src/composables/useOceanSurface.ts` (watch store.size → surface.setSize)
- Modify: `src/cesium/ocean/OceanSurface.ts` (final tuned colour/sun/exposure defaults)
- Modify: `src/App.vue` (debug-view toggle)
- Modify: `src/cesium/README.md` (mark SP3 done)

**Interfaces:**
- Consumes: `OceanSurface.setSize(size)` (Task 2), the `ocean` store's `size`.

- [ ] **Step 1: Drive tiling from the store live**

Edit `src/composables/useOceanSurface.ts`. Import Vue's `watch` and the store, and add a watcher after the surface is created. Add imports:

```ts
import { watch } from 'vue';
import { useOceanStore } from '../stores/ocean';
```

After `surface.value = s;` (inside the `try`), add:

```ts
    const store = useOceanStore();
    const stop = watch(
      () => store.size,
      (size) => {
        const cur = surface.value;
        if (cur && !cur.isDestroyed()) {
          cur.setSize(size);
        }
      },
    );
```

In the existing `onBeforeUnmount`, call `stop()` first:

```ts
  onBeforeUnmount(() => {
    stop?.();
    const s = surface.value;
    // ...existing cleanup...
  });
```

(Declare `let stop: (() => void) | null = null;` before the `try` and assign `stop = watch(...)` so it is in scope for `onBeforeUnmount`.)

- [ ] **Step 2: Verify size slider changes tiling**

Run: `npm run dev`. Move the `size` slider.
Expected: A smaller `size` makes the wave tiles smaller/denser (more repetitions across the patch); larger `size` makes fewer, larger tiles. Change is immediate.

- [ ] **Step 3: Tune the water appearance**

In `src/cesium/ocean/OceanSurface.ts`, adjust the colour/sun/exposure uniform values so the water reads as ocean against the Cesium globe (not too dark, not blown out). Use these tuned defaults (replace the Task-2 placeholders in `uniformMap`):

```ts
        u_oceanColor: () => new Cartesian3(0.0, 0.05, 0.08),
        u_skyColor: () => new Cartesian3(3.0, 5.0, 8.0),
        u_sunDirectionENU: () => new Cartesian3(0.2, -0.4, 0.9),
        u_exposure: () => 0.4,
        u_amplitude: () => 1.0,
```

Then run `npm run dev` and visually confirm. If the water is too dark, raise `u_exposure` toward 0.5; if highlights are blown out, lower it toward 0.3. Adjust `u_sunDirectionENU` (east, north, up) so the sun glint sits where expected relative to the camera. These are visual judgements — iterate until it looks like lit water blending with the globe horizon.

- [ ] **Step 4: Add a debug-view toggle in App.vue**

Edit `src/App.vue`. Add a `showDebug` ref and a small toggle button; gate the `OceanDebugView` on it. Update the script and template:

```vue
<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue';
import type { Viewer } from 'cesium';
import CesiumViewer from './components/CesiumViewer.vue';
import OceanDebugView from './components/OceanDebugView.vue';
import { useOceanSimulator } from './composables/useOceanSimulator';
import { useOceanSurface } from './composables/useOceanSurface';
import { useOceanStore } from './stores/ocean';
import type { OceanSimulator } from './cesium/ocean/OceanSimulator';

const viewer = ref<Viewer | null>(null);
const simulator = shallowRef<OceanSimulator | null>(null);
const simError = ref<string | null>(null);
const showDebug = ref(true);
const store = useOceanStore();

watch(viewer, (v) => {
  if (!v) {
    return;
  }
  const sim = useOceanSimulator(v);
  simulator.value = sim.simulator.value;
  simError.value = sim.error.value;
  if (simulator.value) {
    useOceanSurface(v, simulator.value, store.size);
  }
});
</script>

<template>
  <CesiumViewer @ready="(v: Viewer) => (viewer = v)" />
  <button class="debug-toggle" @click="showDebug = !showDebug">
    {{ showDebug ? 'Hide' : 'Show' }} debug
  </button>
  <OceanDebugView
    v-if="viewer && showDebug"
    :viewer="viewer"
    :simulator="simulator"
    :error="simError"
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
```

- [ ] **Step 5: Update the subproject README**

Edit `src/cesium/README.md`. Mark subproject 3 as done — change its status line/checkbox to complete and add a one-line summary, e.g.:

```markdown
- [x] **Subproject 3 — Ocean surface primitive**: FFT ocean rendered as a lit,
  animated, coastline-masked water patch off San Francisco via a custom
  `DrawCommand` (`OceanSurface`). Mask baked offline by `scripts/bake-ocean-mask.mjs`.
```

(Match the existing README's formatting for the subproject list; if it uses a different status convention, follow that.)

- [ ] **Step 6: Verify the build**

Run: `npm run build`
Expected: exits 0.

- [ ] **Step 7: Final browser verification**

Run: `npm run dev`.
Expected, all together:
  - Animated, lit water over the sea only; land shows the globe.
  - `wind` and `choppiness` sliders change the waves; `size` changes tiling — all live.
  - The "Hide/Show debug" button toggles the texture-preview overlay.
  - Dragging/zooming the globe keeps the patch anchored to the SF coast; the horizon occludes the far edge of the patch correctly.
  - No console errors; navigating away (HMR reload) does not leak WebGL contexts (no "too many contexts" warnings).

- [ ] **Step 8: Commit**

```bash
git add src/composables/useOceanSurface.ts src/cesium/ocean/OceanSurface.ts \
  src/App.vue src/cesium/README.md
git commit -m "feat(ocean): live size tiling, tuned shading, debug toggle, docs

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage** (against `2026-06-25-cesium-ocean-primitive-design.md`):
- Custom Primitive + DrawCommand (Approach A) → Task 1.
- ENU tangent patch via `eastNorthUpToFixedFrame`, REPEAT tiling, ~6 km → Tasks 1–2 (`oceanPatch.ts`, model matrix, tiling).
- Ported vertex/fragment shaders with local-ENU lighting → Task 2.
- One-line SP2 wrap change → Task 2 Step 1.
- Pre-rasterized coastline mask (baked PNG), Canvas2D decode → texture, transparency over land → Task 3.
- TRANSLUCENT pass + alpha blend → Task 3.
- Store wiring (size→tiling live; wind/chop via simulator) → Task 4 + Task 2 (simulator shared).
- Error handling: simulator null → no surface (App gates `useOceanSurface` on `simulator.value`); mask load failure → placeholder all-sea texture stays (Task 3 placeholder) → covered.
- OceanDebugView as toggleable dev panel → Task 4.
- Verification gates (build + manual preview, no unit tests) → every task.
- File structure matches the spec's listed files.

**Placeholder scan:** No "TBD"/"add error handling"/"similar to Task N" — all code is shown in full. One cleanup noted inline (the stray `let t`/`void t` in `buildGrid` to delete).

**Type consistency:** `OceanSurface` constructor `(scene)` in Task 1 → `(scene, simulator)` in Task 2 (signature change is explicit and propagated to `useOceanSurface` and `App.vue`). `setSize(size: number)` used consistently (Task 2 defines, Task 4 calls). `displacementTexture`/`normalTexture` getters match the verified SP2 API. `uniformMap` callbacks return `Texture`/`number`/`Cartesian3`, consistent with the `Record<string, () => unknown>` declared type. `Pass.TRANSLUCENT`, `BlendingState.ALPHA_BLEND`, `IndexDatatype.UNSIGNED_INT`, `BufferUsage.STATIC_DRAW` all match the verified enum values.
