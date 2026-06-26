# Global Ocean Quadtree LOD (Subproject 5b-1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace SP5a's single fixed cube-sphere ocean mesh with a per-cube-face quadtree that adaptively tessellates by screen-space error, so the (still flat-shaded) ocean stays smooth and crack-free from orbit down to the surface.

**Architecture:** A new `oceanTile.ts` builds one tile's curved ellipsoid grid (+ a skirt) and a conservative bounding sphere / geometric error from its `(face, level, i, j)` address. `GlobalOcean` becomes a quadtree manager: each frame it traverses 6 root tiles, culls (frustum + horizon), refines by screen-space error, lazily builds + caches the geometry of selected leaf tiles, pushes one `DrawCommand` per visible tile, and LRU-evicts beyond a budget. Shading and the global coastline mask are reused unchanged from SP5a. A debug mode tints tiles by LOD level so the otherwise-invisible LOD is verifiable.

**Tech Stack:** Vue 3 + TypeScript + Vite, CesiumJS 1.142 (internal renderer API in `cesium-internal.d.ts`; public `BoundingSphere`/`Occluder`/`CullingVolume`/`Intersect`/`PerspectiveFrustum`/`Camera`), GLSL 3.00 ES.

## Global Constraints

Copied from the design spec (`docs/superpowers/specs/2026-06-26-global-ocean-lod-design.md`). Every task's requirements implicitly include this section.

- **No test framework (scaffold decision).** Each task's gate is `npm run build` exit 0 (`vue-tsc -b && vite build`) plus a manual `npm run dev` observation (or, in Task 1, a one-off `npx tsx` sanity script). No unit tests; subagents have no browser, so visual checks are flagged outstanding for a human.
- **All commands run from `d:/script/waves/cesium-demo`.**
- **No `as any` / `as never` casts.** Only accepted cast: `scene.context as unknown as object`.
- **GLSL style matches existing shaders:** no `#version`; `in`/`out`, `texture(...)`, `out_FragColor`; `czm_` automatic uniforms; positions are ECEF world space, `modelMatrix = identity`.
- **Shared constants live ONLY in `src/cesium/ocean/globalOceanConfig.ts`** and are imported, never re-hard-coded. Exact LOD values: `TILE_RESOLUTION = 32`, `SSE_PIXEL_THRESHOLD = 3.0`, `MAX_LOD_LEVEL = 18`, `TILE_CACHE_BUDGET = 600`, `SKIRT_FRACTION = 0.05`, `OCCLUDER_RADIUS = 6356752.3142`, `EARTH_RADIUS = 6378137`.
- **Reuse SP5a unchanged:** the global equirect mask + its loadMask/placeholder, the world-space `globalOcean.vert`, and the colour uniforms. The tile geometry uses the same cube→geodetic→`Cartesian3.fromRadians(lon,lat,SEA_LEVEL_OFFSET)` mapping so the mask stays aligned.
- **Index buffers are 32-bit** (`IndexDatatype.UNSIGNED_INT`, `Uint32Array`).
- **Cull disabled, `Pass.OPAQUE`, depthTest on, depthMask on** (same render state as SP5a) for every tile.
- **Commit after every task** with the `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>` trailer.

---

## File Structure

**Created:**
- `src/cesium/ocean/oceanTile.ts` — per-tile geometry (curved grid + skirt), conservative bounds, geometric error, cube-face math.

**Modified:**
- `src/cesium/ocean/globalOceanConfig.ts` — add LOD constants.
- `src/cesium/ocean/GlobalOcean.ts` — single mesh → quadtree tile manager.
- `src/cesium/ocean/shaders/globalOcean.frag.ts` — add the LOD-debug tint branch.
- `src/components/OceanScene.vue` — pass the `globalOcean` instance to the debug panel.
- `src/components/OceanDebugView.vue` — LOD-debug checkbox + visible-tile-count readout.
- `src/cesium/README.md` — mark subproject 5b-1 done.

---

## Task 1: Tile geometry module

**Goal:** A pure module that turns a tile address into a curved ellipsoid grid (+ skirt) and a conservative bounding sphere + geometric error — the building block the manager will call.

**Files:**
- Modify: `src/cesium/ocean/globalOceanConfig.ts`
- Create: `src/cesium/ocean/oceanTile.ts`

**Interfaces:**
- Produces:
  - `globalOceanConfig.ts` adds `TILE_RESOLUTION`, `SSE_PIXEL_THRESHOLD`, `MAX_LOD_LEVEL`, `TILE_CACHE_BUDGET`, `SKIRT_FRACTION`, `OCCLUDER_RADIUS`, `EARTH_RADIUS` (all `number`).
  - `tileKey(face: number, level: number, i: number, j: number): string`
  - `buildTileBounds(face, level, i, j): { boundingSphere: BoundingSphere; geometricError: number }`
  - `buildTileGeometry(face, level, i, j): { positions: Float32Array; indices: Uint32Array }`

- [ ] **Step 1: Add LOD constants**

Append to `src/cesium/ocean/globalOceanConfig.ts`:

```ts
/** Vertices per quadtree tile edge. */
export const TILE_RESOLUTION = 32;

/** Refine a tile when its geometric error projects to more than this many pixels. */
export const SSE_PIXEL_THRESHOLD = 3.0;

/** Hard cap on quadtree depth (safety; SSE normally stops sooner). */
export const MAX_LOD_LEVEL = 18;

/** Max cached (built) tiles before LRU eviction. */
export const TILE_CACHE_BUDGET = 600;

/** Skirt depth as a fraction of a tile's world edge length (hides LOD cracks). */
export const SKIRT_FRACTION = 0.05;

/** Conservative occluder radius for horizon culling (WGS84 polar radius, m). */
export const OCCLUDER_RADIUS = 6356752.3142;

/** WGS84 equatorial radius (m), for the geometric-error sagitta. */
export const EARTH_RADIUS = 6378137;
```

- [ ] **Step 2: Create the tile geometry module**

Create `src/cesium/ocean/oceanTile.ts`:

```ts
import { BoundingSphere, Cartesian3 } from 'cesium';
import {
  A_OVER_B_SQ,
  EARTH_RADIUS,
  SEA_LEVEL_OFFSET,
  SKIRT_FRACTION,
  TILE_RESOLUTION,
} from './globalOceanConfig';

// Cube faces: vertex direction = normalize(forward + s*right + t*up), s,t in [-1,1].
const FACES = [
  { forward: [1, 0, 0], right: [0, 0, -1], up: [0, 1, 0] }, // +X
  { forward: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] }, // -X
  { forward: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] }, // +Y
  { forward: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] }, // -Y
  { forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] }, // +Z
  { forward: [0, 0, -1], right: [-1, 0, 0], up: [0, 1, 0] }, // -Z
];

export function tileKey(face: number, level: number, i: number, j: number): string {
  return `${face}-${level}-${i}-${j}`;
}

interface STRange {
  s0: number;
  s1: number;
  t0: number;
  t1: number;
}

function tileRange(level: number, i: number, j: number): STRange {
  const tiles = 2 ** level;
  const cell = 2 / tiles;
  return { s0: -1 + i * cell, s1: -1 + (i + 1) * cell, t0: -1 + j * cell, t1: -1 + (j + 1) * cell };
}

/** Cube-face (s,t) -> ECEF position on the ellipsoid at SEA_LEVEL_OFFSET. */
function stToEcef(face: number, s: number, t: number, result: Cartesian3): Cartesian3 {
  const f = FACES[face];
  const dx = f.forward[0] + s * f.right[0] + t * f.up[0];
  const dy = f.forward[1] + s * f.right[1] + t * f.up[1];
  const dz = f.forward[2] + s * f.right[2] + t * f.up[2];
  const len = Math.hypot(dx, dy, dz);
  const nx = dx / len;
  const ny = dy / len;
  const nz = dz / len;
  const lon = Math.atan2(ny, nx);
  const lat = Math.atan2(A_OVER_B_SQ * nz, Math.hypot(nx, ny));
  return Cartesian3.fromRadians(lon, lat, SEA_LEVEL_OFFSET, undefined, result);
}

/** World edge length of the tile (corner to corner along t0). */
function tileEdgeLength(face: number, r: STRange): number {
  const a = stToEcef(face, r.s0, r.t0, new Cartesian3());
  const b = stToEcef(face, r.s1, r.t0, new Cartesian3());
  return Cartesian3.distance(a, b);
}

function geometricErrorFor(edge: number): number {
  const cellArc = edge / (TILE_RESOLUTION - 1);
  return (cellArc * cellArc) / (8 * EARTH_RADIUS);
}

/**
 * Conservative bounds + geometric error WITHOUT building the full mesh.
 * 9 surface samples (corners + edge mids + centre) give the curvature bulge;
 * the radius is padded by the skirt depth so the sphere also covers the skirt.
 */
export function buildTileBounds(
  face: number,
  level: number,
  i: number,
  j: number,
): { boundingSphere: BoundingSphere; geometricError: number } {
  const r = tileRange(level, i, j);
  const sm = (r.s0 + r.s1) / 2;
  const tm = (r.t0 + r.t1) / 2;
  const pts = [
    stToEcef(face, r.s0, r.t0, new Cartesian3()),
    stToEcef(face, r.s1, r.t0, new Cartesian3()),
    stToEcef(face, r.s0, r.t1, new Cartesian3()),
    stToEcef(face, r.s1, r.t1, new Cartesian3()),
    stToEcef(face, sm, r.t0, new Cartesian3()),
    stToEcef(face, sm, r.t1, new Cartesian3()),
    stToEcef(face, r.s0, tm, new Cartesian3()),
    stToEcef(face, r.s1, tm, new Cartesian3()),
    stToEcef(face, sm, tm, new Cartesian3()),
  ];
  const boundingSphere = BoundingSphere.fromPoints(pts);
  const edge = Cartesian3.distance(pts[0], pts[1]);
  boundingSphere.radius += SKIRT_FRACTION * edge + edge * 0.01;
  return { boundingSphere, geometricError: geometricErrorFor(edge) };
}

/** Full tile mesh: N×N curved grid + a skirt ring around the 4 edges. */
export function buildTileGeometry(
  face: number,
  level: number,
  i: number,
  j: number,
): { positions: Float32Array; indices: Uint32Array } {
  const n = TILE_RESOLUTION;
  const r = tileRange(level, i, j);
  const edge = tileEdgeLength(face, r);
  const skirtHeight = SKIRT_FRACTION * edge;

  const mainCount = n * n;
  const skirtCount = 4 * n;
  const positions = new Float32Array((mainCount + skirtCount) * 3);
  const mainTris = (n - 1) * (n - 1) * 2;
  const skirtTris = 4 * (n - 1) * 2;
  const indices = new Uint32Array((mainTris + skirtTris) * 3);

  const scratch = new Cartesian3();

  // Main grid. Vertex (a=s-index, b=t-index) at index b*n + a.
  for (let b = 0; b < n; b++) {
    const t = r.t0 + (b / (n - 1)) * (r.t1 - r.t0);
    for (let a = 0; a < n; a++) {
      const s = r.s0 + (a / (n - 1)) * (r.s1 - r.s0);
      stToEcef(face, s, t, scratch);
      const p = (b * n + a) * 3;
      positions[p] = scratch.x;
      positions[p + 1] = scratch.y;
      positions[p + 2] = scratch.z;
    }
  }

  // Skirt vertices: each edge's main vertices pushed toward the planet centre.
  // Edge order: 0 = bottom (b=0), 1 = top (b=n-1), 2 = left (a=0), 3 = right (a=n-1).
  const edgeMainIndex = (e: number, k: number): number => {
    if (e === 0) return k; // bottom row
    if (e === 1) return (n - 1) * n + k; // top row
    if (e === 2) return k * n; // left column
    return k * n + (n - 1); // right column
  };
  const skirtBase = mainCount;
  for (let e = 0; e < 4; e++) {
    for (let k = 0; k < n; k++) {
      const mi = edgeMainIndex(e, k);
      const mx = positions[mi * 3];
      const my = positions[mi * 3 + 1];
      const mz = positions[mi * 3 + 2];
      const len = Math.hypot(mx, my, mz);
      const si = (skirtBase + e * n + k) * 3;
      positions[si] = mx - (mx / len) * skirtHeight;
      positions[si + 1] = my - (my / len) * skirtHeight;
      positions[si + 2] = mz - (mz / len) * skirtHeight;
    }
  }

  // Main indices.
  let idx = 0;
  for (let b = 0; b < n - 1; b++) {
    for (let a = 0; a < n - 1; a++) {
      const v = b * n + a;
      indices[idx++] = v;
      indices[idx++] = v + n;
      indices[idx++] = v + 1;
      indices[idx++] = v + 1;
      indices[idx++] = v + n;
      indices[idx++] = v + n + 1;
    }
  }

  // Skirt indices (cull is disabled, so winding is irrelevant).
  for (let e = 0; e < 4; e++) {
    for (let k = 0; k < n - 1; k++) {
      const mA = edgeMainIndex(e, k);
      const mB = edgeMainIndex(e, k + 1);
      const sA = skirtBase + e * n + k;
      const sB = skirtBase + e * n + k + 1;
      indices[idx++] = mA;
      indices[idx++] = sA;
      indices[idx++] = mB;
      indices[idx++] = mB;
      indices[idx++] = sA;
      indices[idx++] = sB;
    }
  }

  return { positions, indices };
}
```

- [ ] **Step 3: Sanity-check the module with a one-off script**

Create a temporary file `scripts/_tile-sanity.mjs`:

```js
import { buildTileBounds, buildTileGeometry } from '../src/cesium/ocean/oceanTile.ts';
import { TILE_RESOLUTION } from '../src/cesium/ocean/globalOceanConfig.ts';

const n = TILE_RESOLUTION;
const geom = buildTileGeometry(0, 0, 0, 0);
const expectedVerts = (n * n + 4 * n) * 3;
console.log('positions len', geom.positions.length, 'expected', expectedVerts, geom.positions.length === expectedVerts ? 'OK' : 'FAIL');
// A vertex magnitude should be ~Earth radius (6.37e6 m).
const mag = Math.hypot(geom.positions[0], geom.positions[1], geom.positions[2]);
console.log('vertex magnitude', mag.toFixed(0), (mag > 6.3e6 && mag < 6.4e6) ? 'OK' : 'FAIL');
const b0 = buildTileBounds(0, 0, 0, 0);
const b3 = buildTileBounds(0, 3, 0, 0);
console.log('geomError level0', b0.geometricError.toExponential(2), 'level3', b3.geometricError.toExponential(2),
  (b0.geometricError > b3.geometricError && b3.geometricError > 0) ? 'OK (decreasing)' : 'FAIL');
console.log('bs radius level0', b0.boundingSphere.radius.toFixed(0), b0.boundingSphere.radius > 0 ? 'OK' : 'FAIL');
```

Run: `npx tsx scripts/_tile-sanity.mjs`
Expected: every line ends in `OK` — positions length matches `(32²+128)·3 = 3456`, vertex magnitude ~6.37e6, geometric error positive and decreasing with level, bounds radius positive.

- [ ] **Step 4: Delete the sanity script**

Run: `rm scripts/_tile-sanity.mjs`
(It was a throwaway check; not committed.)

- [ ] **Step 5: Verify the build**

Run: `npm run build`
Expected: exits 0.

- [ ] **Step 6: Commit**

```bash
git add src/cesium/ocean/globalOceanConfig.ts src/cesium/ocean/oceanTile.ts
git commit -m "feat(ocean): tile geometry module for quadtree LOD

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 2: Quadtree manager — fixed-level skeleton

**Goal:** Rebuild `GlobalOcean` as a tile manager that renders via per-tile cached geometry + DrawCommands. Selection is a FIXED level for now (proves the tile rendering path reproduces SP5a); the camera-driven quadtree is Task 4.

**Files:**
- Modify (replace): `src/cesium/ocean/GlobalOcean.ts`

**Interfaces:**
- Consumes: `tileKey`, `buildTileBounds`, `buildTileGeometry` (Task 1); SP5a shaders + mask.
- Produces: `class GlobalOcean { constructor(scene); update(frameState); isDestroyed(); destroy(); visibleTileCount: number; }` (tile cache + `ensureTile` + LRU internal).

- [ ] **Step 1: Replace GlobalOcean.ts with the tile manager**

Replace the entire contents of `src/cesium/ocean/GlobalOcean.ts`:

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
  PixelDatatype,
  PixelFormat,
  PrimitiveType,
  RenderState,
  Sampler,
  ShaderProgram,
  Texture,
  TextureMagnificationFilter,
  TextureMinificationFilter,
  TextureWrap,
  VertexArray,
  type Scene,
} from 'cesium';
import maskUrl from '../../assets/global-ocean-mask.png';
import { MASK_HEIGHT, MASK_WIDTH, TILE_CACHE_BUDGET } from './globalOceanConfig';
import { buildTileBounds, buildTileGeometry, tileKey } from './oceanTile';
import { GLOBAL_OCEAN_VERT } from './shaders/globalOcean.vert';
import { GLOBAL_OCEAN_FRAG } from './shaders/globalOcean.frag';

const ATTRIBUTE_LOCATIONS = { a_position: 0 };

// Task 2 only: render every face at this fixed depth (replaced by the
// camera-driven quadtree traversal in Task 4).
const SKELETON_LEVEL = 3;

interface TileResource {
  vertexArray: VertexArray;
  command: DrawCommand;
  lastUsedFrame: number;
}

export class GlobalOcean {
  private readonly scene: Scene;
  private readonly context: object;
  private readonly shaderProgram: ShaderProgram;
  private readonly renderState: object;
  private readonly oceanColor = new Cartesian3(0.0, 0.06, 0.13);
  private readonly skyColor = new Cartesian3(0.45, 0.62, 0.85);
  private readonly exposure = 1.2;
  private readonly tiles = new Map<string, TileResource>();
  private maskTexture: Texture;
  private frameNumber = 0;
  visibleTileCount = 0;
  private destroyed = false;

  constructor(scene: Scene) {
    this.scene = scene;
    this.context = scene.context as unknown as object;

    this.shaderProgram = ShaderProgram.fromCache({
      context: this.context,
      vertexShaderSource: GLOBAL_OCEAN_VERT,
      fragmentShaderSource: GLOBAL_OCEAN_FRAG,
      attributeLocations: ATTRIBUTE_LOCATIONS,
    });

    this.renderState = RenderState.fromCache({
      depthTest: { enabled: true },
      depthMask: true,
      cull: { enabled: false },
    });

    this.maskTexture = createPlaceholderMask(this.context);
    this.loadMask(this.context);
  }

  update(frameState: { commandList: unknown[] }): void {
    if (this.destroyed) {
      return;
    }
    this.frameNumber++;
    this.visibleTileCount = 0;

    const tiles = 2 ** SKELETON_LEVEL;
    for (let face = 0; face < 6; face++) {
      for (let i = 0; i < tiles; i++) {
        for (let j = 0; j < tiles; j++) {
          const res = this.ensureTile(face, SKELETON_LEVEL, i, j);
          res.lastUsedFrame = this.frameNumber;
          this.visibleTileCount++;
          frameState.commandList.push(res.command);
        }
      }
    }

    this.evict();
  }

  private ensureTile(face: number, level: number, i: number, j: number): TileResource {
    const key = tileKey(face, level, i, j);
    const existing = this.tiles.get(key);
    if (existing) {
      return existing;
    }

    const { boundingSphere } = buildTileBounds(face, level, i, j);
    const { positions, indices } = buildTileGeometry(face, level, i, j);

    const vertexBuffer = Buffer.createVertexBuffer({
      context: this.context,
      typedArray: positions,
      usage: BufferUsage.STATIC_DRAW,
    });
    const indexBuffer = Buffer.createIndexBuffer({
      context: this.context,
      typedArray: indices,
      usage: BufferUsage.STATIC_DRAW,
      indexDatatype: IndexDatatype.UNSIGNED_INT,
    });
    const vertexArray = new VertexArray({
      context: this.context,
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

    const command = new DrawCommand({
      modelMatrix: Matrix4.clone(Matrix4.IDENTITY, new Matrix4()),
      vertexArray,
      shaderProgram: this.shaderProgram,
      uniformMap: {
        u_oceanColor: () => this.oceanColor,
        u_skyColor: () => this.skyColor,
        u_exposure: () => this.exposure,
        u_maskMap: () => this.maskTexture,
      },
      renderState: this.renderState,
      pass: Pass.OPAQUE,
      primitiveType: PrimitiveType.TRIANGLES,
      count: indices.length,
      boundingVolume: boundingSphere,
      owner: this,
    });

    const res: TileResource = { vertexArray, command, lastUsedFrame: this.frameNumber };
    this.tiles.set(key, res);
    return res;
  }

  private evict(): void {
    if (this.tiles.size <= TILE_CACHE_BUDGET) {
      return;
    }
    const entries = [...this.tiles.entries()].sort(
      (a, b) => a[1].lastUsedFrame - b[1].lastUsedFrame,
    );
    let removable = this.tiles.size - TILE_CACHE_BUDGET;
    for (const [key, res] of entries) {
      if (removable <= 0 || res.lastUsedFrame === this.frameNumber) {
        break;
      }
      res.vertexArray.destroy();
      this.tiles.delete(key);
      removable--;
    }
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    for (const res of this.tiles.values()) {
      res.vertexArray.destroy();
    }
    this.tiles.clear();
    this.shaderProgram.destroy();
    this.maskTexture.destroy();
  }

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
      // Top-down image (row 0 = north). Texture.flipY defaults to true, so
      // Cesium flips it to GL bottom-up — north lands at v=1. Do NOT pre-flip.
      const data = new Uint8Array(ctx.getImageData(0, 0, w, h).data.buffer);
      const tex = new Texture({
        context,
        width: w,
        height: h,
        pixelFormat: PixelFormat.RGBA,
        pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
        source: { arrayBufferView: data, width: w, height: h },
        sampler: new Sampler({
          minificationFilter: TextureMinificationFilter.LINEAR,
          magnificationFilter: TextureMagnificationFilter.LINEAR,
          wrapS: TextureWrap.REPEAT,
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
}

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

- [ ] **Step 2: Verify the build**

Run: `npm run build`
Expected: exits 0. (`useGlobalOcean` already returns `{ globalOcean }` and constructs `new GlobalOcean(scene)` — its signature is unchanged.)

- [ ] **Step 3: Verify in the browser**

Run: `npm run dev`.
Expected: From orbit the ocean looks the same as SP5a — shaded blue, masked to coastlines, sun glint tracking the Time slider — but it is now built from 6×64 = 384 fixed tiles. There should be NO holes, cracks, or missing patches across the whole globe, and no z-fighting. SF detail patch still coexists. No console errors.

- [ ] **Step 4: Commit**

```bash
git add src/cesium/ocean/GlobalOcean.ts
git commit -m "feat(ocean): render the global ocean from cached tiles (fixed level)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 3: LOD-debug visualization + panel wiring

**Goal:** Add a debug mode that tints each tile by LOD level, plus a visible-tile-count readout, wired through a panel checkbox — the observability needed to verify the quadtree in Task 4.

**Files:**
- Modify: `src/cesium/ocean/shaders/globalOcean.frag.ts`
- Modify: `src/cesium/ocean/GlobalOcean.ts`
- Modify: `src/components/OceanScene.vue`
- Modify: `src/components/OceanDebugView.vue`

**Interfaces:**
- Produces: `GlobalOcean.setDebugMode(enabled: boolean): void`; `GlobalOcean.visibleTileCount` (already public from Task 2); per-tile `u_tileColor` + shared `u_debugMode` uniforms.

- [ ] **Step 1: Add the debug tint branch to the fragment shader**

In `src/cesium/ocean/shaders/globalOcean.frag.ts`, add two uniforms after `uniform sampler2D u_maskMap;`:

```ts
uniform float u_debugMode;
uniform vec3 u_tileColor;
```

and insert, immediately AFTER the mask `discard` block and BEFORE `vec3 N = normalize(v_worldPos);`:

```ts
  if (u_debugMode > 0.5) {
    out_FragColor = vec4(u_tileColor, 1.0);
    return;
  }
```

- [ ] **Step 2: Add debug state + per-tile colour to GlobalOcean**

In `src/cesium/ocean/GlobalOcean.ts`:

1. Add the `Cartesian3` level palette as a module-level constant (after the imports, before the class) and a lookup:

```ts
const LEVEL_COLORS = [
  new Cartesian3(0.90, 0.10, 0.10),
  new Cartesian3(0.90, 0.55, 0.10),
  new Cartesian3(0.90, 0.90, 0.10),
  new Cartesian3(0.20, 0.85, 0.20),
  new Cartesian3(0.10, 0.85, 0.85),
  new Cartesian3(0.20, 0.45, 0.95),
  new Cartesian3(0.65, 0.20, 0.95),
  new Cartesian3(0.95, 0.20, 0.75),
];

function levelColor(level: number): Cartesian3 {
  return LEVEL_COLORS[level % LEVEL_COLORS.length];
}
```

2. Add a `debugMode` field (after `visibleTileCount = 0;`):

```ts
  private debugMode = false;
```

3. In `ensureTile`, capture the tile colour before building the command and add the two debug uniforms to the `uniformMap`. Change the start of the command construction:

```ts
    const tileColor = levelColor(level);
    const command = new DrawCommand({
```

and extend the `uniformMap` with:

```ts
        u_maskMap: () => this.maskTexture,
        u_debugMode: () => (this.debugMode ? 1.0 : 0.0),
        u_tileColor: () => tileColor,
```

4. Add the setter method (e.g. after `destroy`):

```ts
  setDebugMode(enabled: boolean): void {
    this.debugMode = enabled;
  }
```

- [ ] **Step 3: Pass the globalOcean instance to the debug panel**

In `src/components/OceanScene.vue`:

1. Capture the instance — change the `useGlobalOcean` call:

```ts
const { globalOcean } = useGlobalOcean(props.viewer);
```

2. Pass it to `OceanDebugView` in the template (add the prop):

```html
  <OceanDebugView
    v-if="showDebug"
    :viewer="viewer"
    :simulator="simulator"
    :error="error"
    :global-ocean="globalOcean"
  />
```

- [ ] **Step 4: Add the LOD-debug control + tile-count readout**

In `src/components/OceanDebugView.vue`:

1. Add the import and prop. Add to `<script setup>` imports:

```ts
import { ref } from 'vue';
import type { GlobalOcean } from '../cesium/ocean/GlobalOcean';
```

(merge `ref` into the existing `vue` import if one exists). Extend the `defineProps` with `globalOcean`:

```ts
const props = defineProps<{
  viewer: Viewer;
  simulator: OceanSimulator | null;
  error: string | null;
  globalOcean: GlobalOcean | null;
}>();
```

2. Add the reactive debug state + tile count (after the store setup):

```ts
const lodDebug = ref(false);
const tileCount = ref(0);
function toggleLodDebug() {
  props.globalOcean?.setDebugMode(lodDebug.value);
}
```

3. In the existing `postRender` listener callback (inside `onMounted`), append a line to read the count:

```ts
    tileCount.value = props.globalOcean ? props.globalOcean.visibleTileCount : 0;
```

4. In the template `<div class="ocean-debug__controls">`, after the "Animate sun" label, add:

```html
        <label class="ocean-debug__check">
          <input type="checkbox" v-model="lodDebug" @change="toggleLodDebug" /> LOD debug
        </label>
        <p class="ocean-debug__label">Tiles: {{ tileCount }}</p>
```

- [ ] **Step 5: Verify the build**

Run: `npm run build`
Expected: exits 0.

- [ ] **Step 6: Verify in the browser**

Run: `npm run dev`.
Expected: A "LOD debug" checkbox and a "Tiles: N" readout appear in the panel. With Task 2's fixed level, "Tiles" reads 384. Toggling **LOD debug** ON paints the ocean as flat per-tile colours (a uniform grid of same-colour tiles, since all are the same level) instead of shaded water; toggling OFF restores shaded water. No console errors.

- [ ] **Step 7: Commit**

```bash
git add src/cesium/ocean/shaders/globalOcean.frag.ts src/cesium/ocean/GlobalOcean.ts \
  src/components/OceanScene.vue src/components/OceanDebugView.vue
git commit -m "feat(ocean): LOD-debug tile visualization and tile-count readout

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 4: Quadtree LOD selection

**Goal:** Replace the fixed-level loop with the real camera-driven quadtree: traverse 6 roots, cull (frustum + horizon), refine by screen-space error, render selected leaves. Now zooming adapts tessellation, verifiable via the Task 3 debug view.

**Files:**
- Modify: `src/cesium/ocean/GlobalOcean.ts`
- Modify: `src/cesium/README.md`

**Interfaces:**
- Consumes: `buildTileBounds` (Task 1); `Occluder`, `CullingVolume`, `Intersect`, `PerspectiveFrustum`, `Camera` (Cesium public).

- [ ] **Step 1: Add the culling/SSE imports and constants**

In `src/cesium/ocean/GlobalOcean.ts`:

1. Add to the `cesium` import list: `BoundingSphere`, `Intersect`, `Occluder`, and `type CullingVolume`.
2. Add to the `./globalOceanConfig` import: `MAX_LOD_LEVEL`, `OCCLUDER_RADIUS`, `SSE_PIXEL_THRESHOLD`.
3. Remove the now-unused `SKELETON_LEVEL` constant.

- [ ] **Step 2: Add the per-frame culling fields and Earth occluder**

Add fields to the class (after `private debugMode = false;`):

```ts
  private readonly earthOccluderSphere = new BoundingSphere(new Cartesian3(0, 0, 0), OCCLUDER_RADIUS);
  private cullingVolume: CullingVolume | null = null;
  private occluder: Occluder | null = null;
  private fovy = 1.0;
  private viewportHeight = 1.0;
  private readonly cameraPosition = new Cartesian3();
```

(`OCCLUDER_RADIUS` is imported in Step 1; `BoundingSphere`/`Cartesian3`/`Occluder`/`CullingVolume` too.)

- [ ] **Step 3: Replace `update` with the quadtree traversal**

Replace the entire `update` method with:

```ts
  update(frameState: { commandList: unknown[] }): void {
    if (this.destroyed) {
      return;
    }
    this.frameNumber++;
    this.visibleTileCount = 0;

    const camera = this.scene.camera;
    Cartesian3.clone(camera.positionWC, this.cameraPosition);
    this.cullingVolume = camera.frustum.computeCullingVolume(
      camera.positionWC,
      camera.directionWC,
      camera.upWC,
    );
    this.fovy = camera.frustum.fovy ?? 1.0;
    this.viewportHeight = this.scene.drawingBufferHeight;
    this.occluder = new Occluder(this.earthOccluderSphere, this.cameraPosition);

    for (let face = 0; face < 6; face++) {
      this.selectTile(frameState, face, 0, 0, 0);
    }

    this.evict();
  }

  private selectTile(
    frameState: { commandList: unknown[] },
    face: number,
    level: number,
    i: number,
    j: number,
  ): void {
    const { boundingSphere, geometricError } = buildTileBounds(face, level, i, j);

    // Cull: outside the view frustum, or below the horizon.
    if (this.cullingVolume!.computeVisibility(boundingSphere) === Intersect.OUTSIDE) {
      return;
    }
    if (!this.occluder!.isBoundingSphereVisible(boundingSphere)) {
      return;
    }

    const dist = Math.max(
      0,
      Cartesian3.distance(this.cameraPosition, boundingSphere.center) - boundingSphere.radius,
    );
    const errorPx =
      dist > 0
        ? (geometricError * this.viewportHeight) / (2 * dist * Math.tan(this.fovy * 0.5))
        : Number.POSITIVE_INFINITY;

    if (errorPx <= SSE_PIXEL_THRESHOLD || level >= MAX_LOD_LEVEL) {
      const res = this.ensureTile(face, level, i, j);
      res.lastUsedFrame = this.frameNumber;
      this.visibleTileCount++;
      frameState.commandList.push(res.command);
      return;
    }

    const i2 = i * 2;
    const j2 = j * 2;
    this.selectTile(frameState, face, level + 1, i2, j2);
    this.selectTile(frameState, face, level + 1, i2 + 1, j2);
    this.selectTile(frameState, face, level + 1, i2, j2 + 1);
    this.selectTile(frameState, face, level + 1, i2 + 1, j2 + 1);
  }
```

- [ ] **Step 4: Verify the build**

Run: `npm run build`
Expected: exits 0. If `SKELETON_LEVEL` is reported unused, confirm it was removed in Step 1; if `buildTileGeometry` import is reported unused, it is still used by `ensureTile` — leave it.

- [ ] **Step 5: Verify in the browser**

Run: `npm run dev`.
Expected:
  - From orbit, the ocean looks like SP5a (a few coarse tiles cover the globe). Turn **LOD debug** ON: you see large, few coloured tiles from far away.
  - Zoom toward any coast: tiles **refine** — the "Tiles: N" count rises, and with LOD debug on you see smaller, more numerous, differently-coloured tiles near the camera while distant ocean stays coarse. Zoom back out: count drops, tiles coarsen.
  - With LOD debug OFF the ocean stays smooth (no big flat facets) all the way down to the surface; no cracks/holes between LOD levels (skirts fill them); framerate stays smooth.
  - The far side of the globe / below-horizon ocean is not rendered (horizon + frustum culling); panning keeps coverage correct.
  - SF detail patch still coexists; no console errors; HMR reload does not leak WebGL contexts.

- [ ] **Step 6: Update the README**

In `src/cesium/README.md`, update the subproject 5a entry to note the LOD, or add a 5b-1 line following the existing convention, e.g.:

```markdown
## Subproject 5b-1 — Global ocean quadtree LOD (DONE)
`ocean/GlobalOcean.ts` now refines the global ocean as a per-cube-face quadtree by
screen-space error (`ocean/oceanTile.ts` builds each tile's curved grid + skirt),
with frustum/horizon culling and an LRU tile cache. Flat-shaded; waves are SP5b-2.
A "LOD debug" panel toggle tints tiles by level.
```

- [ ] **Step 7: Commit**

```bash
git add src/cesium/ocean/GlobalOcean.ts src/cesium/README.md
git commit -m "feat(ocean): camera-driven quadtree LOD selection and culling

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage** (against `2026-06-26-global-ocean-lod-design.md`):
- LOD constants in config → Task 1 Step 1.
- `oceanTile.ts`: tileKey, cube math, tileRange, curved grid + skirt, conservative 9-sample bounds + skirt padding, geometric-error sagitta → Task 1 Step 2.
- `GlobalOcean` tile manager: cache Map, ensureTile (VAO + command), LRU evict, destroy-all → Task 2.
- Reuse SP5a mask (placeholder + flipY-correct load) + shaders + colours → Task 2 (carried in the replacement).
- Debug tint branch + per-tile colour + setDebugMode + visibleTileCount + panel checkbox + tile count + OceanScene wiring → Task 3.
- Quadtree traversal, frustum cull (`CullingVolume`/`Intersect.OUTSIDE`), horizon cull (`Occluder`), SSE formula with `fovy`/`drawingBufferHeight`, refine to `MAX_LOD_LEVEL`, lazy build on emit → Task 4.
- README → Task 4 Step 6.
- Verification: build + manual preview; Task 1 adds a tsx geometry sanity check; no unit tests.
- File structure matches the spec (the spec's `buildTileGeometry` returning bounds was simplified to: `buildTileBounds` owns bounds+error, `buildTileGeometry` owns positions+indices — cleaner separation, noted here).

**Placeholder scan:** No TBD / vague steps; all code shown in full. The one-off sanity script is created, run, then deleted (Task 1 Steps 3–4).

**Type consistency:** `buildTileBounds(face,level,i,j): { boundingSphere, geometricError }` and `buildTileGeometry(face,level,i,j): { positions, indices }` defined in Task 1 and consumed with matching shapes in Tasks 2/4. `tileKey` signature consistent. `TileResource { vertexArray, command, lastUsedFrame }` defined Task 2, used in evict/destroy/ensureTile. `visibleTileCount` (public field) set in `update`, read by the panel (Task 3). `setDebugMode(boolean)` defined Task 3, no other caller. `u_debugMode`/`u_tileColor` added to both the shader and the uniformMap in the same task (Task 3). `SKELETON_LEVEL` introduced Task 2, removed Task 4. Imports added in Task 4 (`BoundingSphere`, `Intersect`, `Occluder`, `CullingVolume`, the three config constants) match their uses.
