# Global Ocean Shell (Subproject 5a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render a coastline-masked, sun-shaded ocean over the whole WGS84 ellipsoid as a cube-sphere shell, viewable from orbit, coexisting with the existing SF detail patch.

**Architecture:** A new `GlobalOcean` custom primitive builds a cube-sphere mesh of ECEF world-space vertices at sea level (+2 m), rendered with `modelMatrix = identity` so `czm_modelViewProjection` maps world coordinates directly. The fragment shader shades in world space (Fresnel + deep-ocean colour + sun specular via `czm_lightDirectionWC`/`czm_viewerPositionWC`) and discards land by sampling a baked global equirectangular water mask (from `ocean.geojson`) at the per-fragment geodetic (lon, lat). Mirrors the SP3 `OceanSurface` renderer pattern (VertexArray + ShaderProgram + DrawCommand + async mask texture).

**Tech Stack:** Vue 3 + TypeScript + Vite, CesiumJS 1.142 (internal renderer API already declared in `cesium-internal.d.ts`; automatic uniforms `czm_modelViewProjection`/`czm_lightDirectionWC`/`czm_viewerPositionWC`; `Cartesian3.fromRadians`, `Matrix4.IDENTITY`), GLSL 3.00 ES, Node + `pngjs` + `tsx` for the offline mask bake.

## Global Constraints

Copied from the design spec (`docs/superpowers/specs/2026-06-26-global-ocean-shell-design.md`). Every task's requirements implicitly include this section.

- **No test framework (scaffold decision).** Each task's gate is: (1) `npm run build` exits 0 (`vue-tsc -b && vite build`), and (2) a manual `npm run dev` preview observation described per-task. No unit tests. Subagents have no browser — the visual checks are flagged outstanding for a human.
- **All commands run from `d:/script/waves/cesium-demo`.**
- **No `as any` / `as never` casts.** The only accepted cast is `scene.context as unknown as object` (renderer Context).
- **GLSL style matches existing shaders:** no explicit `#version`; `in`/`out`, `texture(...)`, write `out_FragColor`; reference automatic uniforms by `czm_` name. World-space lighting (positions are ECEF; `modelMatrix` is identity).
- **Shared constants live ONLY in `src/cesium/ocean/globalOcean.ts`** (`CUBE_FACE_RESOLUTION`, `MASK_WIDTH`, `MASK_HEIGHT`, `SEA_LEVEL_OFFSET`, `A_OVER_B_SQ`) and are imported by both the runtime and the bake script — never re-hard-coded. Exact values: `CUBE_FACE_RESOLUTION = 128`, `MASK_WIDTH = 8192`, `MASK_HEIGHT = 4096`, `SEA_LEVEL_OFFSET = 2.0`, `A_OVER_B_SQ = 1.0067394967422765`.
- **Mask source is `ocean.geojson`** (sea = inside the Ocean polygons; correctly excludes inland lakes). Equirectangular bake: `px = (lon+180)/360·W`, `py = (90−lat)/180·H` (north-up). Runtime samples geodetic lat `atan(A_OVER_B_SQ·z, sqrt(x²+y²))`, lon `atan(y, x)`, `u=(lon+π)/2π`, `v=(lat+π/2)/π`, with the PNG flipped vertically at load (GL v=0 = south). `mask < 0.5` ⇒ discard.
- **Index buffer is 32-bit** (`IndexDatatype.UNSIGNED_INT`, `Uint32Array`): 6·128² = 98304 vertices exceed 16-bit range.
- **Cull disabled** (`cull: { enabled: false }`) — robust against per-face winding; depth handles the far hemisphere. `Pass.OPAQUE`, `depthTest` on, `depthMask` on.
- **Commit after every task** with the repo's `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>` trailer.

---

## File Structure

**Created:**
- `src/cesium/ocean/globalOcean.ts` — shared constants.
- `src/cesium/ocean/GlobalOcean.ts` — cube-sphere shell primitive (geometry, shaders, draw command, mask).
- `src/cesium/ocean/shaders/globalOcean.vert.ts` — vertex shader (world projection + worldPos passthrough).
- `src/cesium/ocean/shaders/globalOcean.frag.ts` — fragment shader (grows: solid → shaded → masked).
- `src/composables/useGlobalOcean.ts` — mount/lifecycle.
- `scripts/bake-global-ocean-mask.mjs` — offline equirect mask bake.
- `src/assets/global-ocean-mask.png` — committed baked global mask.

**Modified:**
- `src/components/OceanScene.vue` — mount `useGlobalOcean`.
- `src/cesium/README.md` — mark subproject 5a done.

---

## Task 1: Cube-sphere shell skeleton

**Goal:** Prove the cube-sphere geometry + world-space DrawCommand renders over the globe — a solid opaque blue shell at sea level, from orbit. No shading or mask yet.

**Files:**
- Create: `src/cesium/ocean/globalOcean.ts`
- Create: `src/cesium/ocean/shaders/globalOcean.vert.ts`
- Create: `src/cesium/ocean/shaders/globalOcean.frag.ts`
- Create: `src/cesium/ocean/GlobalOcean.ts`
- Create: `src/composables/useGlobalOcean.ts`
- Modify: `src/components/OceanScene.vue`

**Interfaces:**
- Produces:
  - `globalOcean.ts` exports `CUBE_FACE_RESOLUTION`, `MASK_WIDTH`, `MASK_HEIGHT`, `SEA_LEVEL_OFFSET`, `A_OVER_B_SQ` (all `number`).
  - `class GlobalOcean { constructor(scene: Scene); update(frameState: { commandList: unknown[] }): void; destroy(): void; isDestroyed(): boolean; }`
  - `function useGlobalOcean(viewer: Viewer): { globalOcean: ShallowRef<GlobalOcean | null> }`

- [ ] **Step 1: Create the shared constants**

Create `src/cesium/ocean/globalOcean.ts`:

```ts
// Single source of truth for the global ocean shell + mask raster.
// Imported by BOTH the runtime (GlobalOcean) and the bake script
// (scripts/bake-global-ocean-mask.mjs).

/** Vertices per cube-face edge (6 faces, each N×N). */
export const CUBE_FACE_RESOLUTION = 128;

/** Equirectangular mask texture size. */
export const MASK_WIDTH = 8192;
export const MASK_HEIGHT = 4096;

/** Shell height above the ellipsoid (m); avoids z-fighting with globe imagery. */
export const SEA_LEVEL_OFFSET = 2.0;

/** WGS84 (a/b)^2 = (6378137 / 6356752.314245)^2, for geodetic latitude from ECEF. */
export const A_OVER_B_SQ = 1.0067394967422765;
```

- [ ] **Step 2: Create the vertex shader**

Create `src/cesium/ocean/shaders/globalOcean.vert.ts`:

```ts
// Global ocean shell vertex shader: project ECEF world positions.
export const GLOBAL_OCEAN_VERT = /* glsl */ `
in vec3 a_position;   // ECEF world position (sea level + offset)

out vec3 v_worldPos;

void main() {
  v_worldPos = a_position;
  gl_Position = czm_modelViewProjection * vec4(a_position, 1.0);
}
`;
```

- [ ] **Step 3: Create the placeholder fragment shader**

Create `src/cesium/ocean/shaders/globalOcean.frag.ts` (solid colour for now; shading in Task 2, mask in Task 3):

```ts
// Global ocean shell fragment shader. Task 1: solid colour.
export const GLOBAL_OCEAN_FRAG = /* glsl */ `
in vec3 v_worldPos;

void main() {
  out_FragColor = vec4(0.0, 0.05, 0.08, 1.0);
}
`;
```

- [ ] **Step 4: Create the GlobalOcean primitive**

Create `src/cesium/ocean/GlobalOcean.ts`:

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
  VertexArray,
  type Scene,
} from 'cesium';
import {
  A_OVER_B_SQ,
  CUBE_FACE_RESOLUTION,
  SEA_LEVEL_OFFSET,
} from './globalOcean';
import { GLOBAL_OCEAN_VERT } from './shaders/globalOcean.vert';
import { GLOBAL_OCEAN_FRAG } from './shaders/globalOcean.frag';

const ATTRIBUTE_LOCATIONS = { a_position: 0 };

// Cube faces: vertex direction = normalize(forward + s*right + t*up), s,t in [-1,1].
const FACES = [
  { forward: [1, 0, 0], right: [0, 0, -1], up: [0, 1, 0] }, // +X
  { forward: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] }, // -X
  { forward: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] }, // +Y
  { forward: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] }, // -Y
  { forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] }, // +Z
  { forward: [0, 0, -1], right: [-1, 0, 0], up: [0, 1, 0] }, // -Z
];

export class GlobalOcean {
  private readonly vertexArray: VertexArray;
  private readonly shaderProgram: ShaderProgram;
  private readonly command: DrawCommand;
  private destroyed = false;

  constructor(scene: Scene) {
    const context = scene.context as unknown as object;

    const { positions, indices } = buildCubeSphere();
    const vertexBuffer = Buffer.createVertexBuffer({
      context,
      typedArray: positions,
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
      ],
      indexBuffer,
    });

    this.shaderProgram = ShaderProgram.fromCache({
      context,
      vertexShaderSource: GLOBAL_OCEAN_VERT,
      fragmentShaderSource: GLOBAL_OCEAN_FRAG,
      attributeLocations: ATTRIBUTE_LOCATIONS,
    });

    const renderState = RenderState.fromCache({
      depthTest: { enabled: true },
      depthMask: true,
      cull: { enabled: false },
    });

    this.command = new DrawCommand({
      modelMatrix: Matrix4.clone(Matrix4.IDENTITY, new Matrix4()),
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
    // VertexArray.destroy() cascades to its vertex + index buffers.
    this.vertexArray.destroy();
    this.shaderProgram.destroy();
  }
}

/** Build a cube-sphere of ECEF positions on the ellipsoid at SEA_LEVEL_OFFSET. */
function buildCubeSphere(): {
  positions: Float32Array;
  indices: Uint32Array;
} {
  const n = CUBE_FACE_RESOLUTION;
  const faces = FACES.length;
  const positions = new Float32Array(faces * n * n * 3);
  const indices = new Uint32Array(faces * (n - 1) * (n - 1) * 6);
  const scratch = new Cartesian3();

  let p = 0;
  let idx = 0;
  for (let f = 0; f < faces; f++) {
    const { forward, right, up } = FACES[f];
    const base = f * n * n;
    for (let j = 0; j < n; j++) {
      const t = (j / (n - 1)) * 2 - 1;
      for (let i = 0; i < n; i++) {
        const s = (i / (n - 1)) * 2 - 1;
        const dx = forward[0] + s * right[0] + t * up[0];
        const dy = forward[1] + s * right[1] + t * up[1];
        const dz = forward[2] + s * right[2] + t * up[2];
        const len = Math.hypot(dx, dy, dz);
        const nx = dx / len;
        const ny = dy / len;
        const nz = dz / len;
        const lon = Math.atan2(ny, nx);
        const lat = Math.atan2(A_OVER_B_SQ * nz, Math.hypot(nx, ny));
        Cartesian3.fromRadians(lon, lat, SEA_LEVEL_OFFSET, undefined, scratch);
        positions[p++] = scratch.x;
        positions[p++] = scratch.y;
        positions[p++] = scratch.z;
      }
    }
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const a = base + j * n + i;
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
  }
  return { positions, indices };
}
```

- [ ] **Step 5: Create the composable**

Create `src/composables/useGlobalOcean.ts`:

```ts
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
```

- [ ] **Step 6: Mount it in OceanScene**

In `src/components/OceanScene.vue` `<script setup>`:

1. Add the import after the existing composable imports:

```ts
import { useGlobalOcean } from '../composables/useGlobalOcean';
```

2. After the existing `useSunClock(props.viewer);` line, add:

```ts
useGlobalOcean(props.viewer);
```

- [ ] **Step 7: Verify the build**

Run: `npm run build`
Expected: exits 0. If `Matrix4`/`Cartesian3` report unused, re-check imports.

- [ ] **Step 8: Verify in the browser**

Run: `npm run dev`.
Expected: From the orbit/globe view, a solid dark-blue sphere covers the globe surface (it has no mask yet, so it hides land too). The horizon is correct; rotating/zooming the globe keeps the shell anchored as a sphere (not screen-locked). The SF debug patch may be hidden under the shell — expected at this stage. No console errors / shader-compile errors.

- [ ] **Step 9: Commit**

```bash
git add src/cesium/ocean/globalOcean.ts src/cesium/ocean/shaders/globalOcean.vert.ts \
  src/cesium/ocean/shaders/globalOcean.frag.ts src/cesium/ocean/GlobalOcean.ts \
  src/composables/useGlobalOcean.ts src/components/OceanScene.vue
git commit -m "feat(ocean): cube-sphere global ocean shell skeleton

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 2: World-space shading

**Goal:** Shade the shell as lit water — Fresnel sky reflection, deep-ocean colour, and a sun specular highlight driven by the scene light (so it tracks the SP4 time-of-day slider). Still covers land (mask is Task 3).

**Files:**
- Modify: `src/cesium/ocean/shaders/globalOcean.frag.ts`
- Modify: `src/cesium/ocean/GlobalOcean.ts`

**Interfaces:**
- Consumes: automatic uniforms `czm_viewerPositionWC`, `czm_lightDirectionWC`.
- Produces: `GlobalOcean` uniforms `u_oceanColor` (vec3), `u_skyColor` (vec3), `u_exposure` (float).

- [ ] **Step 1: Replace the fragment shader with world-space shading**

Replace the contents of `src/cesium/ocean/shaders/globalOcean.frag.ts`:

```ts
// Global ocean shell fragment shader: world-space Fresnel + sun specular.
export const GLOBAL_OCEAN_FRAG = /* glsl */ `
in vec3 v_worldPos;

uniform vec3 u_oceanColor;
uniform vec3 u_skyColor;
uniform float u_exposure;

void main() {
  vec3 normal = normalize(v_worldPos);                       // sphere normal
  vec3 view = normalize(czm_viewerPositionWC - v_worldPos);
  vec3 sun = normalize(czm_lightDirectionWC);

  float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(normal, view), 0.0), 5.0);
  float ndl = clamp(dot(normal, sun), 0.0, 1.0);
  vec3 h = normalize(view + sun);
  float spec = pow(max(dot(normal, h), 0.0), 200.0) * ndl;

  vec3 color = mix(u_oceanColor * (0.3 + 0.7 * ndl), u_skyColor, fresnel) + vec3(spec);
  color = vec3(1.0) - exp(-color * u_exposure);

  out_FragColor = vec4(color, 1.0);
}
`;
```

- [ ] **Step 2: Add the colour uniforms to GlobalOcean**

In `src/cesium/ocean/GlobalOcean.ts`:

1. Add colour fields to the class (after `private destroyed = false;`):

```ts
  private readonly oceanColor = new Cartesian3(0.0, 0.05, 0.10);
  private readonly skyColor = new Cartesian3(0.4, 0.6, 0.9);
  private readonly exposure = 1.0;
```

2. Replace the empty `uniformMap: {},` in the `DrawCommand` options with:

```ts
      uniformMap: {
        u_oceanColor: () => this.oceanColor,
        u_skyColor: () => this.skyColor,
        u_exposure: () => this.exposure,
      },
```

(`Cartesian3` is already imported.)

- [ ] **Step 3: Verify the build**

Run: `npm run build`
Expected: exits 0.

- [ ] **Step 4: Verify in the browser**

Run: `npm run dev`.
Expected: The shell now reads as shaded water — a darker deep-ocean blue with a brighter Fresnel rim toward the horizon and a specular sun glint. Dragging the SP4 **Time** slider (or checking **Animate sun**) moves the glint across the sphere. Land is still covered (no mask yet). No console errors. If the whole sphere is uniformly flat/black, check `czm_viewerPositionWC`/`czm_lightDirectionWC` usage.

- [ ] **Step 5: Commit**

```bash
git add src/cesium/ocean/shaders/globalOcean.frag.ts src/cesium/ocean/GlobalOcean.ts
git commit -m "feat(ocean): world-space shading for the global ocean shell

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 3: Global coastline mask

**Goal:** Bake `ocean.geojson` into a global equirectangular water mask, load it, and discard the shell over land so the globe's land imagery shows through.

**Files:**
- Create: `scripts/bake-global-ocean-mask.mjs`
- Create: `src/assets/global-ocean-mask.png` (generated, committed)
- Modify: `src/cesium/ocean/shaders/globalOcean.frag.ts`
- Modify: `src/cesium/ocean/GlobalOcean.ts`
- Modify: `src/cesium/README.md`

**Interfaces:**
- Consumes: `MASK_WIDTH`, `MASK_HEIGHT`, `A_OVER_B_SQ` from `globalOcean.ts`.
- Produces: `src/assets/global-ocean-mask.png`; `GlobalOcean` uniform `u_maskMap` (sampler2D).

- [ ] **Step 1: Confirm dev deps**

Run: `npm ls pngjs tsx`
Expected: both `pngjs` and `tsx` are listed (added in subproject 3). If either is missing, run `npm install --save-dev pngjs tsx`.

- [ ] **Step 2: Write the bake script**

Create `scripts/bake-global-ocean-mask.mjs`:

```js
// Offline: rasterize ocean.geojson into a global equirectangular water mask
// (sea = white, land = black). Run: npx tsx scripts/bake-global-ocean-mask.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { MASK_WIDTH, MASK_HEIGHT } from '../src/cesium/ocean/globalOcean.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const GEOJSON_PATH = resolve(__dirname, '../../ocean.geojson');
const OUT_PATH = resolve(__dirname, '../src/assets/global-ocean-mask.png');
const W = MASK_WIDTH;
const H = MASK_HEIGHT;

function toPixel(lon, lat) {
  return [((lon + 180) / 360) * W, ((90 - lat) / 180) * H];
}

// Even-odd scanline fill of one polygon (outer + holes) using per-row buckets,
// so each edge only touches the rows in its y-span (avoids H × allEdges).
function fillPolygon(rings, mask) {
  const buckets = new Array(H);
  for (const ring of rings) {
    for (let k = 0; k < ring.length - 1; k++) {
      let [xa, ya] = ring[k];
      let [xb, yb] = ring[k + 1];
      if (ya === yb) continue;
      if (ya > yb) {
        const tx = xa, ty = ya;
        xa = xb; ya = yb; xb = tx; yb = ty;
      }
      const rowStart = Math.max(0, Math.ceil(ya - 0.5));
      const rowEnd = Math.min(H - 1, Math.floor(yb - 0.5));
      for (let row = rowStart; row <= rowEnd; row++) {
        const yc = row + 0.5;
        const x = xa + ((yc - ya) / (yb - ya)) * (xb - xa);
        (buckets[row] ?? (buckets[row] = [])).push(x);
      }
    }
  }
  for (let row = 0; row < H; row++) {
    const xs = buckets[row];
    if (!xs) continue;
    xs.sort((a, b) => a - b);
    const off = row * W;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xStart = Math.max(0, Math.ceil(xs[i] - 0.5));
      const xEnd = Math.min(W - 1, Math.floor(xs[i + 1] - 0.5));
      for (let x = xStart; x <= xEnd; x++) mask[off + x] = 255;
    }
  }
}

console.log('Reading', GEOJSON_PATH);
const geojson = JSON.parse(readFileSync(GEOJSON_PATH, 'utf8'));
const mask = new Uint8Array(W * H); // 0 = land

let polyCount = 0;
for (const feature of geojson.features) {
  const geom = feature.geometry;
  const polygons =
    geom.type === 'MultiPolygon'
      ? geom.coordinates
      : geom.type === 'Polygon'
        ? [geom.coordinates]
        : [];
  for (const polygon of polygons) {
    const rings = polygon.map((ring) => ring.map(([lon, lat]) => toPixel(lon, lat)));
    fillPolygon(rings, mask);
    polyCount++;
  }
}

let sea = 0;
for (let i = 0; i < mask.length; i++) if (mask[i]) sea++;
const seaPct = (sea / mask.length) * 100;
console.log(`Filled ${polyCount} ocean polygon(s); sea ${seaPct.toFixed(1)}% / land ${(100 - seaPct).toFixed(1)}% (equirect pixel area)`);
if (seaPct < 10 || seaPct > 95) {
  console.error('Mask looks degenerate (near single-colour) — check the mapping.');
  process.exit(1);
}

const png = new PNG({ width: W, height: H });
for (let i = 0; i < W * H; i++) {
  const v = mask[i];
  png.data[i * 4 + 0] = v;
  png.data[i * 4 + 1] = v;
  png.data[i * 4 + 2] = v;
  png.data[i * 4 + 3] = 255;
}
writeFileSync(OUT_PATH, PNG.sync.write(png));
console.log('Wrote', OUT_PATH);
```

- [ ] **Step 3: Run the bake and sanity-check**

Run: `npx tsx scripts/bake-global-ocean-mask.mjs`
Expected: logs `Filled N ocean polygon(s)` with N ≥ 1 and a sea/land split where each side is a non-trivial fraction (sea is typically ~55–75% of equirect pixels), then `Wrote .../src/assets/global-ocean-mask.png`. If it reports degenerate and exits 1, the lon/lat→pixel mapping is wrong — fix before continuing. Optionally open the PNG: it should look like a recognizable world map (white oceans, black continents, north up).

- [ ] **Step 4: Sample the mask in the fragment shader**

In `src/cesium/ocean/shaders/globalOcean.frag.ts`, add the mask uniform and a land discard. Replace the whole file with:

```ts
// Global ocean shell fragment shader: world-space shading + coastline mask.
export const GLOBAL_OCEAN_FRAG = /* glsl */ `
in vec3 v_worldPos;

uniform vec3 u_oceanColor;
uniform vec3 u_skyColor;
uniform float u_exposure;
uniform sampler2D u_maskMap;

const float PI = 3.141592653589793;
const float A_OVER_B_SQ = 1.0067394967422765;

void main() {
  // Discard land via the global equirectangular water mask (geodetic lon/lat).
  float lon = atan(v_worldPos.y, v_worldPos.x);
  float pxy = sqrt(v_worldPos.x * v_worldPos.x + v_worldPos.y * v_worldPos.y);
  float lat = atan(A_OVER_B_SQ * v_worldPos.z, pxy);
  vec2 maskUv = vec2((lon + PI) / (2.0 * PI), (lat + 0.5 * PI) / PI);
  if (texture(u_maskMap, maskUv).r < 0.5) {
    discard;
  }

  vec3 normal = normalize(v_worldPos);
  vec3 view = normalize(czm_viewerPositionWC - v_worldPos);
  vec3 sun = normalize(czm_lightDirectionWC);

  float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(normal, view), 0.0), 5.0);
  float ndl = clamp(dot(normal, sun), 0.0, 1.0);
  vec3 h = normalize(view + sun);
  float spec = pow(max(dot(normal, h), 0.0), 200.0) * ndl;

  vec3 color = mix(u_oceanColor * (0.3 + 0.7 * ndl), u_skyColor, fresnel) + vec3(spec);
  color = vec3(1.0) - exp(-color * u_exposure);

  out_FragColor = vec4(color, 1.0);
}
`;
```

- [ ] **Step 5: Load the mask texture in GlobalOcean**

In `src/cesium/ocean/GlobalOcean.ts`:

1. Extend the `cesium` import with the texture types and add the asset + constants imports:

```ts
import {
  // ...existing imports...
  PixelDatatype,
  PixelFormat,
  Sampler,
  Texture,
  TextureMagnificationFilter,
  TextureMinificationFilter,
  TextureWrap,
} from 'cesium';
import maskUrl from '../../assets/global-ocean-mask.png';
```

and add `MASK_HEIGHT, MASK_WIDTH` to the existing `./globalOcean` import.

2. Add a mutable mask-texture field (after the colour fields):

```ts
  private maskTexture: Texture;
```

3. In the constructor, after creating `this.shaderProgram`, add:

```ts
    this.maskTexture = createPlaceholderMask(context);
    this.loadMask(context);
```

4. Add `u_maskMap` to the `uniformMap`:

```ts
        u_maskMap: () => this.maskTexture,
```

5. In `destroy()`, after `this.shaderProgram.destroy();`, add:

```ts
    this.maskTexture.destroy();
```

6. Add the `loadMask` method to the class (e.g. after `update`):

```ts
  private loadMask(context: object): void {
    const img = new Image();
    img.onload = () => {
      if (this.destroyed) {
        return;
      }
      const w = MASK_WIDTH;
      const h = MASK_HEIGHT;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const top = ctx.getImageData(0, 0, w, h).data; // row 0 = north
      // Flip vertically so GL's bottom-up rows put south at v=0.
      const flipped = new Uint8Array(w * h * 4);
      const rowBytes = w * 4;
      for (let row = 0; row < h; row++) {
        const src = (h - 1 - row) * rowBytes;
        flipped.set(top.subarray(src, src + rowBytes), row * rowBytes);
      }
      const tex = new Texture({
        context,
        width: w,
        height: h,
        pixelFormat: PixelFormat.RGBA,
        pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
        source: { arrayBufferView: flipped, width: w, height: h },
        sampler: new Sampler({
          minificationFilter: TextureMinificationFilter.LINEAR,
          magnificationFilter: TextureMagnificationFilter.LINEAR,
          wrapS: TextureWrap.REPEAT, // longitude wraps
          wrapT: TextureWrap.CLAMP_TO_EDGE,
        }),
      });
      const old = this.maskTexture;
      this.maskTexture = tex;
      old.destroy();
    };
    img.onerror = () => {
      console.error('[GlobalOcean] Failed to load ocean mask:', maskUrl);
    };
    img.src = maskUrl;
  }
```

7. Add the placeholder helper as a module-level function (next to `buildCubeSphere`):

```ts
function createPlaceholderMask(context: object): Texture {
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
```

- [ ] **Step 6: Verify the build**

Run: `npm run build`
Expected: exits 0.

- [ ] **Step 7: Verify in the browser**

Run: `npm run dev`.
Expected: From orbit, the ocean now renders ONLY over water — continents show the globe's land imagery, oceans are the shaded blue shell, and the coastline follows the real world map (not mirrored or rotated; e.g., the Americas, Africa, Australia in the right places). The sun glint still tracks the SP4 Time slider. Zooming to San Francisco still shows the detailed SF wave patch (coexistence). No z-fighting shimmer over open ocean; no console errors. (Briefly at load the whole globe may be sea before the mask swaps in.)

- [ ] **Step 8: Update the subproject README**

In `src/cesium/README.md`, add a subproject 5a entry following the existing convention:

```markdown
## Subproject 5a — Global ocean shell (DONE)
`ocean/GlobalOcean.ts` renders a cube-sphere ocean shell over the whole ellipsoid,
world-space shaded and masked to coastlines by a global equirectangular mask baked
offline (`scripts/bake-global-ocean-mask.mjs`). Coexists with the SF detail patch.
```

- [ ] **Step 9: Commit (including the generated PNG)**

```bash
git add scripts/bake-global-ocean-mask.mjs src/assets/global-ocean-mask.png \
  src/cesium/ocean/shaders/globalOcean.frag.ts src/cesium/ocean/GlobalOcean.ts \
  src/cesium/README.md package.json package-lock.json
git commit -m "feat(ocean): mask the global ocean shell to coastlines

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage** (against `2026-06-26-global-ocean-shell-design.md`):
- Cube-sphere geometry, 6 faces, N=128, ECEF positions at +2 m, 32-bit indices → Task 1 (`buildCubeSphere`).
- World positions + identity model matrix + `czm_modelViewProjection` → Task 1 (vert + DrawCommand).
- Render state OPAQUE / depthTest / depthMask / cull-off → Task 1.
- World-space shading (Fresnel, sun specular, ocean/sky colour, HDR) via `czm_lightDirectionWC`/`czm_viewerPositionWC` → Task 2.
- Global equirect mask bake from `ocean.geojson` (row-bucket scanline, sanity check) → Task 3 Steps 2–3.
- Geodetic-lat mask sampling + v-flip + discard land → Task 3 Steps 4–5.
- Mask async load + placeholder + onerror degrade + REPEAT/CLAMP sampler → Task 3 Step 5.
- Composable mount/lifecycle, OceanScene wiring → Task 1 Steps 5–6.
- Constants single source of truth (shared by script + runtime) → Task 1 Step 1, imported in Task 3.
- README → Task 3 Step 8.
- Verification gates (build + manual preview, no unit tests) → every task.
- File structure matches the spec.

**Placeholder scan:** No TBD / "add error handling" / "similar to Task N". All code shown in full. README wording is given explicitly.

**Type consistency:** `GlobalOcean` constructor `(scene: Scene)` stable across tasks (no arity change — colours and mask are internal). `buildCubeSphere(): { positions: Float32Array; indices: Uint32Array }` and `createPlaceholderMask(context: object): Texture` defined and called consistently. `A_OVER_B_SQ` value `1.0067394967422765` identical in `globalOcean.ts` (TS) and the fragment shader `const`. Mask UV math (`u=(lon+π)/2π`, `v=(lat+π/2)/π`) matches the bake (`px=(lon+180)/360·W`, `py=(90−lat)/180·H`) with the documented load-time vertical flip. `IndexDatatype.UNSIGNED_INT` + `Uint32Array` consistent. Uniform names `u_oceanColor`/`u_skyColor`/`u_exposure`/`u_maskMap` match between shader and `uniformMap`.
