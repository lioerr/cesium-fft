# FFT Ocean Simulator (Subproject 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port waves-master's GPU FFT ocean to Cesium's shared WebGL context using Cesium-native `ComputeCommand`s, producing per-frame displacement + normal float textures, with a debug preview panel and Pinia store-driven controls.

**Architecture:** An `OceanSimulator` Cesium custom primitive (added to `scene.primitives`) builds float textures and a chain of `ComputeCommand`s; its `update(frameState)` pushes them into `frameState.commandList` each frame, so Cesium's ComputeEngine runs the FFT passes before the main render. Output float textures are previewed by tone-mapping into a small 8-bit texture, reading it back via `context.readPixels`, and drawing to a DOM `<canvas>`. Parameters flow one-way from the Pinia `ocean` store.

**Tech Stack:** Vite 7, Vue 3.5, TypeScript 5.9, Cesium 1.142 (`ComputeCommand`, `Texture`, `Framebuffer`, `Sampler`, `context.readPixels`), Pinia 3.

**Spec:** `docs/superpowers/specs/2026-06-24-fft-simulator-design.md`
**Reference impl:** `d:/script/waves/waves-master/simulation.js` (WebGL1) + `shared.js` (constants)

## Global Constraints

- Work inside `d:/script/waves/cesium-demo/`. Package manager: npm. Build/verify gate: `npm run build` (runs `vue-tsc -b` then `vite build`) MUST exit 0, plus a manual `npm run dev` preview check per task. No unit-test framework (scaffold decision) — the debug preview is the behavioral gate.
- Use Cesium-native resources only (`ComputeCommand` / `Texture` / `Framebuffer` / `Sampler`). Do NOT issue raw `gl.*` calls against `scene.context._gl` for the simulation passes (would desync Cesium's state cache). The only sanctioned readback is `context.readPixels(...)`.
- `ComputeCommand` is exported from `cesium` but has NO official `.d.ts` types. Declare a minimal `src/cesium/ocean/cesium-internal.d.ts` (module augmentation). Do NOT use `as any`.
- Fragment shaders use Cesium-modern GLSL: `in vec2 v_textureCoordinates;`, sample with `texture(...)`, write to `out_FragColor` (Cesium auto-declares it and down-translates to WebGL1). Do NOT include a `precision` qualifier — Cesium injects one. `gl_FragCoord` is available.
- `RESOLUTION = 512` (FFT texture size). Physical constants from waves-master: `G = 9.81`, `KM = 370.0`, `CM = 0.23`. Default params from `shared.js`: wind `[10.0, 10.0]`, choppiness `1.5`, size `250`.
- The phase shader keeps the reference behavior of an internal fixed `deltaTime = 1.0/60.0` (it overrides the uniform in the original); preserve it and comment why.
- The original's `tanh` GLSL helper MUST be renamed (e.g. `tanhApprox`) — `tanh` is a built-in in GLSL ES 3.00 and redefining it fails on WebGL2.
- Float capability is required: if `scene.context.floatingPointTexture` or `scene.context.colorBufferFloat` is false, `OceanSimulator` construction throws; the UI shows a degraded message rather than crashing.
- Version floor: `cesium ^1.142.0` (internal APIs may shift across versions — note this at the top of `cesium-internal.d.ts`).
- Lifecycle: `useOceanSimulator` removes the primitive from the scene and destroys all textures on `onBeforeUnmount` (no WebGL leak), mirroring subproject 1's `useCesiumViewer`.

---

### Task 1: Foundations + display walking skeleton

**Goal:** Prove the full display path end-to-end — a `ComputeCommand` writes a gradient to an 8-bit texture, `context.readPixels` reads it, and a Vue `<canvas>` shows it — plus the float-capability guard and primitive lifecycle. No FFT yet.

**Files:**
- Create: `src/cesium/ocean/constants.ts`
- Create: `src/cesium/ocean/cesium-internal.d.ts`
- Create: `src/cesium/ocean/shaders/preview.frag.ts`
- Create: `src/cesium/ocean/OceanSimulator.ts`
- Create: `src/composables/useOceanSimulator.ts`
- Create: `src/components/OceanDebugView.vue`
- Modify: `src/App.vue`

**Interfaces:**
- Produces:
  - `RESOLUTION: number`, `PREVIEW_SIZE: number`, `G/KM/CM: number` (constants.ts)
  - `class OceanSimulator` with: `constructor(scene: Cesium.Scene)` (throws on missing float support); `readonly isSupported: boolean` (always true if constructed — throw path means no instance); `update(frameState): void` (Cesium primitive hook); `renderPreview(): Uint8Array` (returns PREVIEW_SIZE² RGBA bytes, bottom-up); `destroy(): void`; `get isDestroyed(): boolean`.
  - `useOceanSimulator(viewer: Cesium.Viewer): { simulator: ShallowRef<OceanSimulator | null>, error: Ref<string | null> }`
  - `<OceanDebugView />` Vue component.

- [ ] **Step 1: constants.ts**

```ts
// Shared constants for the FFT ocean simulator. Values mirror waves-master.
export const RESOLUTION = 512;        // FFT spectrum/transform texture size
export const PREVIEW_SIZE = 128;      // debug preview readback size
export const GRAVITY = 9.81;          // G
export const KM = 370.0;
export const CM = 0.23;
```

- [ ] **Step 2: cesium-internal.d.ts — minimal types for the untyped internal API**

```ts
// Minimal type declarations for Cesium internal renderer APIs that are exported
// from 'cesium' at runtime but absent from its public .d.ts (verified against
// cesium@1.142). Internal API — re-verify when bumping Cesium.
import type { Texture, Scene } from 'cesium';

declare module 'cesium' {
  // GPGPU command: renders a viewport quad with a fragment shader into outputTexture.
  export class ComputeCommand {
    constructor(options: {
      fragmentShaderSource: string;
      outputTexture: Texture;
      uniformMap?: Record<string, () => unknown>;
      persists?: boolean;
      owner?: object;
      preExecute?: (command: ComputeCommand) => void;
    });
  }

  // Capability flags / readback live on the scene's renderer context.
  interface CesiumContext {
    readonly floatingPointTexture: boolean;
    readonly colorBufferFloat: boolean;
    readPixels(readState: {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      framebuffer?: unknown;
    }): Uint8Array;
  }

  interface Scene {
    readonly context: CesiumContext;
  }
}
```

- [ ] **Step 3: preview.frag.ts — gradient (skeleton) + reusable tone-map shader**

```ts
// Debug preview fragment shader. Samples a source texture and maps it into a
// visible 0..1 RGB range via u_scale / u_bias. For Task 1 there is no source yet,
// so the skeleton variant writes a UV gradient to prove the display path.
export const PREVIEW_GRADIENT_FRAG = `
in vec2 v_textureCoordinates;
void main() {
    out_FragColor = vec4(v_textureCoordinates, 0.0, 1.0);
}
`;

// Used from Task 3 onward to preview real float textures.
export const PREVIEW_TONEMAP_FRAG = `
uniform sampler2D u_source;
uniform vec3 u_scale;
uniform vec3 u_bias;
in vec2 v_textureCoordinates;
void main() {
    vec3 c = texture(u_source, v_textureCoordinates).rgb * u_scale + u_bias;
    out_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;
```

- [ ] **Step 4: OceanSimulator.ts (skeleton)**

```ts
import {
  ComputeCommand,
  Framebuffer,
  PixelDatatype,
  PixelFormat,
  Sampler,
  Texture,
  TextureMagnificationFilter,
  TextureMinificationFilter,
  TextureWrap,
  type Scene,
} from 'cesium';
import { PREVIEW_SIZE } from './constants';
import { PREVIEW_GRADIENT_FRAG } from './shaders/preview.frag';

export class OceanSimulator {
  private readonly scene: Scene;
  private readonly previewTexture: Texture;
  private readonly previewFramebuffer: Framebuffer;
  private readonly previewCommand: ComputeCommand;
  private destroyed = false;

  constructor(scene: Scene) {
    const context = scene.context;
    if (!context.floatingPointTexture || !context.colorBufferFloat) {
      throw new Error(
        'OceanSimulator: float color-buffer rendering is not supported by this device ' +
          '(needs OES_texture_float / EXT_color_buffer_float). Check context.floatingPointTexture / colorBufferFloat.',
      );
    }
    this.scene = scene;

    const nearestClamp = new Sampler({
      wrapS: TextureWrap.CLAMP_TO_EDGE,
      wrapT: TextureWrap.CLAMP_TO_EDGE,
      minificationFilter: TextureMinificationFilter.NEAREST,
      magnificationFilter: TextureMagnificationFilter.NEAREST,
    });

    // 8-bit preview target + framebuffer for readback.
    this.previewTexture = new Texture({
      context: context as unknown as object,
      width: PREVIEW_SIZE,
      height: PREVIEW_SIZE,
      pixelFormat: PixelFormat.RGBA,
      pixelDatatype: PixelDatatype.UNSIGNED_BYTE,
      sampler: nearestClamp,
    } as never);
    this.previewFramebuffer = new Framebuffer({
      context: context as unknown as object,
      colorTextures: [this.previewTexture],
      destroyAttachments: false,
    } as never);

    this.previewCommand = new ComputeCommand({
      fragmentShaderSource: PREVIEW_GRADIENT_FRAG,
      outputTexture: this.previewTexture,
      persists: true,
      owner: this,
    });
  }

  /** Cesium primitive hook: enqueue compute work for this frame. */
  update(frameState: { commandList: unknown[] }): void {
    if (this.destroyed) {
      return;
    }
    frameState.commandList.push(this.previewCommand);
  }

  /** Read the preview target back to CPU (RGBA bytes, bottom-up rows). */
  renderPreview(): Uint8Array {
    return this.scene.context.readPixels({
      framebuffer: this.previewFramebuffer,
      width: PREVIEW_SIZE,
      height: PREVIEW_SIZE,
    });
  }

  get isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.previewFramebuffer.destroy();
    this.previewTexture.destroy();
    this.destroyed = true;
  }
}
```

> Note on `as unknown`/`as never` casts: `Texture` is typed but its constructor's `context` param expects the internal `Context` class, which is not publicly typed. These two structural casts at the Cesium boundary are the minimal price for staying off `as any`; keep them confined to resource construction. If `vue-tsc` reports the `Texture`/`Framebuffer` option types differently in the installed version, adjust the option object to match — do not silence with `as any`.

- [ ] **Step 5: useOceanSimulator.ts**

```ts
import { onBeforeUnmount, ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import type { Viewer } from 'cesium';
import { OceanSimulator } from '../cesium/ocean/OceanSimulator';

export function useOceanSimulator(viewer: Viewer): {
  simulator: ShallowRef<OceanSimulator | null>;
  error: Ref<string | null>;
} {
  const simulator = shallowRef<OceanSimulator | null>(null);
  const error = ref<string | null>(null);

  try {
    const sim = new OceanSimulator(viewer.scene);
    viewer.scene.primitives.add(sim);
    simulator.value = sim;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }

  onBeforeUnmount(() => {
    const sim = simulator.value;
    if (sim) {
      // primitives.remove() calls sim.destroy() (Cesium owns added primitives).
      viewer.scene.primitives.remove(sim);
      simulator.value = null;
    }
  });

  return { simulator, error };
}
```

> `scene.primitives.add(x)` requires `x` to look like a primitive: it needs `update(frameState)`, `isDestroyed()` and `destroy()`. `OceanSimulator` exposes `update` + `destroy` + an `isDestroyed` getter. Cesium calls `isDestroyed()` as a method — add a method form if needed. **In Step 4, change `get isDestroyed()` to a method `isDestroyed(): boolean { return this.destroyed; }`** so it matches Cesium's primitive contract. (Update the `update()` guard to call `this.destroyed` directly, which it already does.)

- [ ] **Step 6: OceanDebugView.vue**

```vue
<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import type { Viewer } from 'cesium';
import { useOceanSimulator } from '../composables/useOceanSimulator';
import { PREVIEW_SIZE } from '../cesium/ocean/constants';

const props = defineProps<{ viewer: Viewer }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const { simulator, error } = useOceanSimulator(props.viewer);

let removeListener: (() => void) | null = null;

onMounted(() => {
  const sim = simulator.value;
  const el = canvas.value;
  if (!sim || !el) {
    return;
  }
  const ctx = el.getContext('2d')!;
  const image = ctx.createImageData(PREVIEW_SIZE, PREVIEW_SIZE);

  // Draw the latest readback after each Cesium render. WebGL rows are bottom-up;
  // flip vertically into the top-down ImageData.
  removeListener = props.viewer.scene.postRender.addEventListener(() => {
    if (!simulator.value || simulator.value.isDestroyed()) {
      return;
    }
    const pixels = simulator.value.renderPreview();
    for (let row = 0; row < PREVIEW_SIZE; row++) {
      const src = (PREVIEW_SIZE - 1 - row) * PREVIEW_SIZE * 4;
      const dst = row * PREVIEW_SIZE * 4;
      image.data.set(pixels.subarray(src, src + PREVIEW_SIZE * 4), dst);
    }
    ctx.putImageData(image, 0, 0);
  });
});

onBeforeUnmount(() => {
  if (removeListener) {
    removeListener();
    removeListener = null;
  }
});
</script>

<template>
  <div class="ocean-debug">
    <p v-if="error" class="ocean-debug__error">{{ error }}</p>
    <canvas
      v-else
      ref="canvas"
      :width="PREVIEW_SIZE"
      :height="PREVIEW_SIZE"
      class="ocean-debug__canvas"
    ></canvas>
  </div>
</template>

<style scoped lang="scss">
.ocean-debug {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 10;
  background: rgba(0, 0, 0, 0.5);
  padding: 6px;
  border-radius: 4px;

  &__canvas {
    display: block;
    image-rendering: pixelated;
  }

  &__error {
    max-width: 200px;
    margin: 0;
    color: #ff8a80;
    font: 12px/1.4 sans-serif;
  }
}
</style>
```

- [ ] **Step 7: Mount the debug view from App.vue**

`CesiumViewer.vue` owns the viewer but doesn't expose it. The simplest wiring: have `CesiumViewer` expose its viewer via `defineExpose`, and render `<OceanDebugView>` as a sibling once the viewer exists. Modify `src/App.vue`:

```vue
<script setup lang="ts">
import { ref } from 'vue';
import type { Viewer } from 'cesium';
import CesiumViewer from './components/CesiumViewer.vue';
import OceanDebugView from './components/OceanDebugView.vue';

const viewer = ref<Viewer | null>(null);
</script>

<template>
  <CesiumViewer @ready="(v: Viewer) => (viewer = v)" />
  <OceanDebugView v-if="viewer" :viewer="viewer" />
</template>
```

And modify `src/components/CesiumViewer.vue` to emit the viewer once ready. Add to its `<script setup>`:

```ts
const emit = defineEmits<{ ready: [viewer: Cesium.Viewer] }>();
```

and in the existing `onMounted(() => init())`, after init, emit the viewer. Change the mount hook to:

```ts
onMounted(() => {
  init();
  if (viewer.value) {
    emit('ready', viewer.value);
  }
});
```

(`useCesiumViewer` already exposes `viewer` as a `ShallowRef`; ensure `CesiumViewer.vue` destructures `viewer` from it. If it currently destructures only `{ init, destroy }`, add `viewer`.)

- [ ] **Step 8: Build**

Run: `npm run build`
Expected: exit 0, no type errors. Confirms the `cesium-internal.d.ts` augmentation, the Cesium resource constructors, and the Vue wiring all type-check.

- [ ] **Step 9: Manual preview check**

Run: `npm run dev`, open `http://localhost:5173/`.
Expected: the globe still renders; a 128×128 panel appears top-right showing a smooth **red→green UV gradient** (red increases left→right, green bottom→top). Console has no red errors and no Cesium state warnings. Editing a file (HMR) and unmounting shows no `Too many active WebGL contexts` / destroy errors.
On a device without float support: the panel shows the degraded error message instead of crashing. (If you can't test that path, note it as controller-verified.)

- [ ] **Step 10: Commit**

```bash
git add -A
git commit -m "feat(ocean): display walking skeleton — ComputeCommand to canvas preview"
```

---

### Task 2: Spectrum chain (initial spectrum, phase, current spectrum)

**Goal:** Build the float textures and the first three passes so a time-varying spectrum exists. Repoint the preview to the spectrum texture and confirm it animates.

**Files:**
- Create: `src/cesium/ocean/shaders/initialSpectrum.frag.ts`
- Create: `src/cesium/ocean/shaders/phase.frag.ts`
- Create: `src/cesium/ocean/shaders/spectrum.frag.ts`
- Modify: `src/cesium/ocean/OceanSimulator.ts`

**Interfaces:**
- Consumes: constants, preview shaders, `cesium-internal.d.ts` from Task 1.
- Produces (on `OceanSimulator`): private float textures `initialSpectrumTexture`, `pingPhaseTexture`, `pongPhaseTexture`, `spectrumTexture`; setters `setWind(x,y)`, `setSize(s)`, `setChoppiness(c)`; per-frame enqueues the spectrum chain. Preview now tone-maps `spectrumTexture`.

- [ ] **Step 1: initialSpectrum.frag.ts** (ported from `INITIAL_SPECTRUM_FRAGMENT_SOURCE`; `tanh` renamed to `tanhApprox`; `v_coordinates`→ uses `gl_FragCoord` only, so no varying needed except none)

```ts
// JONSWAP/Phillips-style ocean spectrum from wind + domain size. Ported from
// waves-master INITIAL_SPECTRUM_FRAGMENT_SOURCE. `tanh` renamed to tanhApprox
// (tanh is a GLSL ES 3.00 built-in and must not be redefined).
export const INITIAL_SPECTRUM_FRAG = `
const float PI = 3.14159265359;
const float G = 9.81;
const float KM = 370.0;
const float CM = 0.23;

uniform vec2 u_wind;
uniform float u_resolution;
uniform float u_size;

float square(float x) { return x * x; }
float omega(float k) { return sqrt(G * k * (1.0 + square(k / KM))); }
float tanhApprox(float x) { return (1.0 - exp(-2.0 * x)) / (1.0 + exp(-2.0 * x)); }

void main() {
    vec2 coordinates = gl_FragCoord.xy - 0.5;
    float n = (coordinates.x < u_resolution * 0.5) ? coordinates.x : coordinates.x - u_resolution;
    float m = (coordinates.y < u_resolution * 0.5) ? coordinates.y : coordinates.y - u_resolution;
    vec2 waveVector = (2.0 * PI * vec2(n, m)) / u_size;
    float k = length(waveVector);

    float U10 = length(u_wind);
    float Omega = 0.84;
    float kp = G * square(Omega / U10);

    float c = omega(k) / k;
    float cp = omega(kp) / kp;

    float Lpm = exp(-1.25 * square(kp / k));
    float gamma = 1.7;
    float sigma = 0.08 * (1.0 + 4.0 * pow(Omega, -3.0));
    float Gamma = exp(-square(sqrt(k / kp) - 1.0) / 2.0 * square(sigma));
    float Jp = pow(gamma, Gamma);
    float Fp = Lpm * Jp * exp(-Omega / sqrt(10.0) * (sqrt(k / kp) - 1.0));
    float alphap = 0.006 * sqrt(Omega);
    float Bl = 0.5 * alphap * cp / c * Fp;

    float z0 = 0.000037 * square(U10) / G * pow(U10 / cp, 0.9);
    float uStar = 0.41 * U10 / log(10.0 / z0);
    float alpham = 0.01 * ((uStar < CM) ? (1.0 + log(uStar / CM)) : (1.0 + 3.0 * log(uStar / CM)));
    float Fm = exp(-0.25 * square(k / KM - 1.0));
    float Bh = 0.5 * alpham * CM / c * Fm * Lpm;

    float a0 = log(2.0) / 4.0;
    float am = 0.13 * uStar / CM;
    float Delta = tanhApprox(a0 + 4.0 * pow(c / cp, 2.5) + am * pow(CM / c, 2.5));

    float cosPhi = dot(normalize(u_wind), normalize(waveVector));
    float S = (1.0 / (2.0 * PI)) * pow(k, -4.0) * (Bl + Bh) * (1.0 + Delta * (2.0 * cosPhi * cosPhi - 1.0));

    float dk = 2.0 * PI / u_size;
    float h = sqrt(S / 2.0) * dk;

    if (waveVector.x == 0.0 && waveVector.y == 0.0) {
        h = 0.0;
    }
    out_FragColor = vec4(h, 0.0, 0.0, 0.0);
}
`;
```

- [ ] **Step 2: phase.frag.ts** (ported from `PHASE_FRAGMENT_SOURCE`; keep internal fixed `deltaTime = 1.0/60.0`)

```ts
// Phase advance (ping-pong). Ported from waves-master PHASE_FRAGMENT_SOURCE.
// NOTE: the reference hardcodes deltaTime = 1/60 internally (it ignores the
// u_deltaTime uniform); preserved for reproducibility.
export const PHASE_FRAG = `
const float PI = 3.14159265359;
const float G = 9.81;
const float KM = 370.0;

in vec2 v_textureCoordinates;

uniform sampler2D u_phases;
uniform float u_deltaTime;
uniform float u_resolution;
uniform float u_size;

float omega(float k) { return sqrt(G * k * (1.0 + k * k / KM * KM)); }

void main() {
    float deltaTime = 1.0 / 60.0;
    vec2 coordinates = gl_FragCoord.xy - 0.5;
    float n = (coordinates.x < u_resolution * 0.5) ? coordinates.x : coordinates.x - u_resolution;
    float m = (coordinates.y < u_resolution * 0.5) ? coordinates.y : coordinates.y - u_resolution;
    vec2 waveVector = (2.0 * PI * vec2(n, m)) / u_size;

    float phase = texture(u_phases, v_textureCoordinates).r;
    float deltaPhase = omega(length(waveVector)) * deltaTime;
    phase = mod(phase + deltaPhase, 2.0 * PI);

    out_FragColor = vec4(phase, 0.0, 0.0, 0.0);
}
`;
```

- [ ] **Step 3: spectrum.frag.ts** (ported from `SPECTRUM_FRAGMENT_SOURCE`)

```ts
// Combine initial spectrum + phase + choppiness into the time-varying complex
// spectrum (packs hX, h, hZ). Ported from waves-master SPECTRUM_FRAGMENT_SOURCE.
export const SPECTRUM_FRAG = `
const float PI = 3.14159265359;
const float G = 9.81;
const float KM = 370.0;

in vec2 v_textureCoordinates;

uniform float u_size;
uniform float u_resolution;
uniform sampler2D u_phases;
uniform sampler2D u_initialSpectrum;
uniform float u_choppiness;

vec2 multiplyComplex(vec2 a, vec2 b) {
    return vec2(a[0] * b[0] - a[1] * b[1], a[1] * b[0] + a[0] * b[1]);
}
vec2 multiplyByI(vec2 z) { return vec2(-z[1], z[0]); }

void main() {
    vec2 coordinates = gl_FragCoord.xy - 0.5;
    float n = (coordinates.x < u_resolution * 0.5) ? coordinates.x : coordinates.x - u_resolution;
    float m = (coordinates.y < u_resolution * 0.5) ? coordinates.y : coordinates.y - u_resolution;
    vec2 waveVector = (2.0 * PI * vec2(n, m)) / u_size;

    float phase = texture(u_phases, v_textureCoordinates).r;
    vec2 phaseVector = vec2(cos(phase), sin(phase));

    vec2 h0 = texture(u_initialSpectrum, v_textureCoordinates).rg;
    vec2 h0Star = texture(u_initialSpectrum, vec2(1.0 - v_textureCoordinates + 1.0 / u_resolution)).rg;
    h0Star.y *= -1.0;

    vec2 h = multiplyComplex(h0, phaseVector) + multiplyComplex(h0Star, vec2(phaseVector.x, -phaseVector.y));

    vec2 hX = -multiplyByI(h * (waveVector.x / length(waveVector))) * u_choppiness;
    vec2 hZ = -multiplyByI(h * (waveVector.y / length(waveVector))) * u_choppiness;

    if (waveVector.x == 0.0 && waveVector.y == 0.0) {
        h = vec2(0.0);
        hX = vec2(0.0);
        hZ = vec2(0.0);
    }
    out_FragColor = vec4(hX + multiplyByI(h), hZ);
}
`;
```

- [ ] **Step 4: Extend OceanSimulator with float textures + spectrum passes**

Add the float textures (in the constructor, after the preview resources). Add private fields and a helper to make an RGBA-FLOAT texture:

```ts
// fields
private windX = 10.0;
private windY = 10.0;
private size = 250;
private choppiness = 1.5;
private spectrumChanged = true;
private pingPhase = true;

private initialSpectrumTexture!: Texture;
private pingPhaseTexture!: Texture;
private pongPhaseTexture!: Texture;
private spectrumTexture!: Texture;

private initialSpectrumCommand!: ComputeCommand;
private phasePingToPong!: ComputeCommand; // input ping → output pong
private phasePongToPing!: ComputeCommand; // input pong → output ping
private spectrumCommand!: ComputeCommand;
```

Float texture helper (add as a private method; `wrap` differs for the initial spectrum):

```ts
private makeFloatTexture(wrap: TextureWrap): Texture {
  return new Texture({
    context: this.scene.context as unknown as object,
    width: RESOLUTION,
    height: RESOLUTION,
    pixelFormat: PixelFormat.RGBA,
    pixelDatatype: PixelDatatype.FLOAT,
    sampler: new Sampler({
      wrapS: wrap,
      wrapT: wrap,
      minificationFilter: TextureMinificationFilter.NEAREST,
      magnificationFilter: TextureMagnificationFilter.NEAREST,
    }),
  } as never);
}
```

In the constructor (import `RESOLUTION` from constants), create textures and seed the phase texture with random phases. Cesium `Texture` accepts a `source: { arrayBufferView, width, height }`. Build the initial phase data:

```ts
this.initialSpectrumTexture = this.makeFloatTexture(TextureWrap.REPEAT);
this.spectrumTexture = this.makeFloatTexture(TextureWrap.CLAMP_TO_EDGE);
this.pongPhaseTexture = this.makeFloatTexture(TextureWrap.CLAMP_TO_EDGE);

const phaseArray = new Float32Array(RESOLUTION * RESOLUTION * 4);
for (let i = 0; i < RESOLUTION * RESOLUTION; i++) {
  phaseArray[i * 4] = Math.random() * 2.0 * Math.PI;
}
this.pingPhaseTexture = new Texture({
  context: this.scene.context as unknown as object,
  width: RESOLUTION,
  height: RESOLUTION,
  pixelFormat: PixelFormat.RGBA,
  pixelDatatype: PixelDatatype.FLOAT,
  source: { arrayBufferView: phaseArray, width: RESOLUTION, height: RESOLUTION },
  sampler: new Sampler({
    wrapS: TextureWrap.CLAMP_TO_EDGE,
    wrapT: TextureWrap.CLAMP_TO_EDGE,
    minificationFilter: TextureMinificationFilter.NEAREST,
    magnificationFilter: TextureMagnificationFilter.NEAREST,
  }),
} as never);
```

Create the three commands (import the three shader sources). `uniformMap` functions read live fields:

```ts
this.initialSpectrumCommand = new ComputeCommand({
  fragmentShaderSource: INITIAL_SPECTRUM_FRAG,
  outputTexture: this.initialSpectrumTexture,
  persists: true,
  owner: this,
  uniformMap: {
    u_wind: () => new Cartesian2(this.windX, this.windY),
    u_resolution: () => RESOLUTION,
    u_size: () => this.size,
  },
});

this.phasePingToPong = this.makePhaseCommand(() => this.pingPhaseTexture, this.pongPhaseTexture);
this.phasePongToPing = this.makePhaseCommand(() => this.pongPhaseTexture, this.pingPhaseTexture);

this.spectrumCommand = new ComputeCommand({
  fragmentShaderSource: SPECTRUM_FRAG,
  outputTexture: this.spectrumTexture,
  persists: true,
  owner: this,
  uniformMap: {
    u_initialSpectrum: () => this.initialSpectrumTexture,
    u_phases: () => (this.pingPhase ? this.pingPhaseTexture : this.pongPhaseTexture),
    u_resolution: () => RESOLUTION,
    u_size: () => this.size,
    u_choppiness: () => this.choppiness,
  },
});
```

Add `import { Cartesian2 } from 'cesium';` and this helper:

```ts
private makePhaseCommand(input: () => Texture, output: Texture): ComputeCommand {
  return new ComputeCommand({
    fragmentShaderSource: PHASE_FRAG,
    outputTexture: output,
    persists: true,
    owner: this,
    uniformMap: {
      u_phases: input,
      u_deltaTime: () => 1.0 / 60.0,
      u_resolution: () => RESOLUTION,
      u_size: () => this.size,
    },
  });
}
```

Replace the body of `update()` so it enqueues the chain (still ending with the preview command, now tone-mapping the spectrum — see Step 5):

```ts
update(frameState: { commandList: unknown[] }): void {
  if (this.destroyed) {
    return;
  }
  const list = frameState.commandList;
  if (this.spectrumChanged) {
    list.push(this.initialSpectrumCommand);
    this.spectrumChanged = false;
  }
  // phase ping-pong: read current, write the other, then flip
  list.push(this.pingPhase ? this.phasePingToPong : this.phasePongToPing);
  this.pingPhase = !this.pingPhase;
  list.push(this.spectrumCommand);
  list.push(this.previewCommand);
}
```

Add setters:

```ts
setWind(x: number, y: number): void { this.windX = x; this.windY = y; this.spectrumChanged = true; }
setSize(s: number): void { this.size = s; this.spectrumChanged = true; }
setChoppiness(c: number): void { this.choppiness = c; }
```

Extend `destroy()` to destroy the four new textures (guard each).

- [ ] **Step 5: Repoint the preview to the spectrum texture**

Switch `previewCommand` to the tone-map shader sampling `spectrumTexture`. In the constructor replace the preview command creation with:

```ts
this.previewCommand = new ComputeCommand({
  fragmentShaderSource: PREVIEW_TONEMAP_FRAG,
  outputTexture: this.previewTexture,
  persists: true,
  owner: this,
  uniformMap: {
    u_source: () => this.spectrumTexture,
    u_scale: () => new Cartesian3(20.0, 20.0, 20.0),
    u_bias: () => new Cartesian3(0.5, 0.5, 0.5),
  },
});
```

Add `import { Cartesian3 } from 'cesium';` and `import { PREVIEW_TONEMAP_FRAG } from './shaders/preview.frag';` (drop the gradient import). Because `previewCommand` now references `spectrumTexture`, create it AFTER the spectrum texture in the constructor.

- [ ] **Step 6: Build**

Run: `npm run build`
Expected: exit 0, no type errors.

- [ ] **Step 7: Manual preview check**

Run: `npm run dev`. Expected: the preview panel now shows a **noisy, structured spectrum pattern that visibly shimmers/animates** over time (phase advancing each frame), centered grayish (bias 0.5). No console errors. If it's a flat 0.5 gray with no motion, the phase ping-pong or spectrum sampling is wrong — debug before committing.

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "feat(ocean): spectrum chain (initial spectrum, phase ping-pong, spectrum)"
```

---

### Task 3: GPU FFT transform → displacement map

**Goal:** Add the 18-pass Stockham FFT (horizontal ×9 → vertical ×9, ping-pong) turning the spectrum into a displacement map. Preview the displacement and see water-like motion.

**Files:**
- Create: `src/cesium/ocean/shaders/subtransform.frag.ts`
- Create: `src/cesium/ocean/fftPasses.ts`
- Modify: `src/cesium/ocean/OceanSimulator.ts`

**Interfaces:**
- Consumes: `spectrumTexture` (Task 2), constants, internal types.
- Produces: `displacementTexture: Texture` (public getter on `OceanSimulator`); `createFftCommands(...)` in fftPasses.ts returning a `ComputeCommand[]` of length 18. Preview now tone-maps `displacementTexture`.

- [ ] **Step 1: subtransform.frag.ts** (ported from `SUBTRANSFORM_FRAGMENT_SOURCE`; `v_coordinates`→`v_textureCoordinates`; the `#ifdef HORIZONTAL` is selected by prepending a define when building the two variants)

```ts
// Stockham FFT sub-transform pass. Ported from waves-master SUBTRANSFORM_FRAGMENT_SOURCE.
// Build two variants by prepending '#define HORIZONTAL\\n' for the horizontal pass.
export const SUBTRANSFORM_FRAG = `
const float PI = 3.14159265359;

uniform sampler2D u_input;
uniform float u_transformSize;
uniform float u_subtransformSize;

in vec2 v_textureCoordinates;

vec2 multiplyComplex(vec2 a, vec2 b) {
    return vec2(a[0] * b[0] - a[1] * b[1], a[1] * b[0] + a[0] * b[1]);
}

void main() {
    #ifdef HORIZONTAL
    float index = v_textureCoordinates.x * u_transformSize - 0.5;
    #else
    float index = v_textureCoordinates.y * u_transformSize - 0.5;
    #endif

    float evenIndex = floor(index / u_subtransformSize) * (u_subtransformSize * 0.5) + mod(index, u_subtransformSize * 0.5);

    #ifdef HORIZONTAL
    vec4 even = texture(u_input, vec2(evenIndex + 0.5, gl_FragCoord.y) / u_transformSize).rgba;
    vec4 odd = texture(u_input, vec2(evenIndex + u_transformSize * 0.5 + 0.5, gl_FragCoord.y) / u_transformSize).rgba;
    #else
    vec4 even = texture(u_input, vec2(gl_FragCoord.x, evenIndex + 0.5) / u_transformSize).rgba;
    vec4 odd = texture(u_input, vec2(gl_FragCoord.x, evenIndex + u_transformSize * 0.5 + 0.5) / u_transformSize).rgba;
    #endif

    float twiddleArgument = -2.0 * PI * (index / u_subtransformSize);
    vec2 twiddle = vec2(cos(twiddleArgument), sin(twiddleArgument));

    vec2 outputA = even.xy + multiplyComplex(twiddle, odd.xy);
    vec2 outputB = even.zw + multiplyComplex(twiddle, odd.zw);

    out_FragColor = vec4(outputA, outputB);
}
`;
```

- [ ] **Step 2: fftPasses.ts** (replicates the original ping-pong scheduling from `simulation.js` lines 581-608, `iterations = log2(512)*2 = 18`)

```ts
import { ComputeCommand, type Texture } from 'cesium';
import { RESOLUTION } from './constants';
import { SUBTRANSFORM_FRAG } from './shaders/subtransform.frag';

const HORIZONTAL_FRAG = '#define HORIZONTAL\n' + SUBTRANSFORM_FRAG;
const VERTICAL_FRAG = SUBTRANSFORM_FRAG;

/**
 * Build the 18 ping-pong FFT sub-transform commands. Output of pass i feeds
 * pass i+1; first reads the spectrum, last writes the displacement texture.
 * Mirrors waves-master's scheduling exactly.
 */
export function createFftCommands(opts: {
  spectrumTexture: Texture;
  pingTexture: Texture;
  pongTexture: Texture;
  displacementTexture: Texture;
  owner: object;
}): ComputeCommand[] {
  const { spectrumTexture, pingTexture, pongTexture, displacementTexture, owner } = opts;
  const iterations = Math.log2(RESOLUTION) * 2; // 18
  const half = iterations / 2; // 9
  const commands: ComputeCommand[] = [];

  for (let i = 0; i < iterations; i++) {
    const horizontal = i < half;
    const subtransformSize = Math.pow(2, (i % half) + 1);

    let inputTexture: Texture;
    let outputTexture: Texture;
    if (i === 0) {
      inputTexture = spectrumTexture;
      outputTexture = pingTexture;
    } else if (i === iterations - 1) {
      inputTexture = iterations % 2 === 0 ? pingTexture : pongTexture;
      outputTexture = displacementTexture;
    } else if (i % 2 === 1) {
      inputTexture = pingTexture;
      outputTexture = pongTexture;
    } else {
      inputTexture = pongTexture;
      outputTexture = pingTexture;
    }

    commands.push(
      new ComputeCommand({
        fragmentShaderSource: horizontal ? HORIZONTAL_FRAG : VERTICAL_FRAG,
        outputTexture,
        persists: true,
        owner,
        uniformMap: {
          u_input: () => inputTexture,
          u_transformSize: () => RESOLUTION,
          u_subtransformSize: () => subtransformSize,
        },
      }),
    );
  }
  return commands;
}
```

- [ ] **Step 3: Wire FFT into OceanSimulator**

Add fields and create the transform textures + commands in the constructor (after the spectrum texture):

```ts
private pingTransformTexture!: Texture;
private pongTransformTexture!: Texture;
private displacementTextureInternal!: Texture;
private fftCommands!: ComputeCommand[];
```

```ts
this.pingTransformTexture = this.makeFloatTexture(TextureWrap.CLAMP_TO_EDGE);
this.pongTransformTexture = this.makeFloatTexture(TextureWrap.CLAMP_TO_EDGE);
// displacement is sampled with LINEAR for smooth geometry later (subproject 3)
this.displacementTextureInternal = new Texture({
  context: this.scene.context as unknown as object,
  width: RESOLUTION,
  height: RESOLUTION,
  pixelFormat: PixelFormat.RGBA,
  pixelDatatype: PixelDatatype.FLOAT,
  sampler: new Sampler({
    wrapS: TextureWrap.CLAMP_TO_EDGE,
    wrapT: TextureWrap.CLAMP_TO_EDGE,
    minificationFilter: TextureMinificationFilter.LINEAR,
    magnificationFilter: TextureMagnificationFilter.LINEAR,
  }),
} as never);

this.fftCommands = createFftCommands({
  spectrumTexture: this.spectrumTexture,
  pingTexture: this.pingTransformTexture,
  pongTexture: this.pongTransformTexture,
  displacementTexture: this.displacementTextureInternal,
  owner: this,
});
```

Add `import { createFftCommands } from './fftPasses';` and a public getter:

```ts
get displacementTexture(): Texture { return this.displacementTextureInternal; }
```

In `update()`, push the FFT commands after the spectrum command and before the preview:

```ts
list.push(this.spectrumCommand);
for (const cmd of this.fftCommands) {
  list.push(cmd);
}
list.push(this.previewCommand);
```

Extend `destroy()` to destroy `pingTransformTexture`, `pongTransformTexture`, `displacementTextureInternal`.

- [ ] **Step 4: Repoint preview to displacement**

In the preview command's uniformMap, sample displacement with a displacement-appropriate scale:

```ts
uniformMap: {
  u_source: () => this.displacementTextureInternal,
  u_scale: () => new Cartesian3(5.0, 5.0, 5.0),
  u_bias: () => new Cartesian3(0.5, 0.5, 0.5),
},
```

(Move the preview command creation to after `displacementTextureInternal` exists.)

- [ ] **Step 5: Build**

Run: `npm run build`
Expected: exit 0, no type errors.

- [ ] **Step 6: Manual preview check**

Run: `npm run dev`. Expected: the preview shows a **flowing water-displacement field** — smooth, organic ripples drifting over time (not noise, not flat gray). This is the core FFT result. If it's pure noise or static, inspect the ping-pong indices / `u_subtransformSize` progression before committing.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(ocean): GPU Stockham FFT 18-pass transform to displacement map"
```

---

### Task 4: Normal map

**Goal:** Compute the normal map from the displacement map and expose it; preview confirms a sane normal field.

**Files:**
- Create: `src/cesium/ocean/shaders/normalMap.frag.ts`
- Modify: `src/cesium/ocean/OceanSimulator.ts`
- Modify: `src/components/OceanDebugView.vue`

**Interfaces:**
- Consumes: `displacementTexture` (Task 3).
- Produces: `normalTexture: Texture` getter; the debug view shows BOTH displacement and normal previews.

- [ ] **Step 1: normalMap.frag.ts** (ported from `NORMAL_MAP_FRAGMENT_SOURCE`)

```ts
// Normal map from the displacement map (horizontal + vertical displacements).
// Ported from waves-master NORMAL_MAP_FRAGMENT_SOURCE.
export const NORMAL_MAP_FRAG = `
in vec2 v_textureCoordinates;

uniform sampler2D u_displacementMap;
uniform float u_resolution;
uniform float u_size;

void main() {
    float texel = 1.0 / u_resolution;
    float texelSize = u_size / u_resolution;

    vec3 center = texture(u_displacementMap, v_textureCoordinates).rgb;
    vec3 right = vec3(texelSize, 0.0, 0.0) + texture(u_displacementMap, v_textureCoordinates + vec2(texel, 0.0)).rgb - center;
    vec3 left = vec3(-texelSize, 0.0, 0.0) + texture(u_displacementMap, v_textureCoordinates + vec2(-texel, 0.0)).rgb - center;
    vec3 top = vec3(0.0, 0.0, -texelSize) + texture(u_displacementMap, v_textureCoordinates + vec2(0.0, -texel)).rgb - center;
    vec3 bottom = vec3(0.0, 0.0, texelSize) + texture(u_displacementMap, v_textureCoordinates + vec2(0.0, texel)).rgb - center;

    vec3 topRight = cross(right, top);
    vec3 topLeft = cross(top, left);
    vec3 bottomLeft = cross(left, bottom);
    vec3 bottomRight = cross(bottom, right);

    out_FragColor = vec4(normalize(topRight + topLeft + bottomLeft + bottomRight), 1.0);
}
`;
```

- [ ] **Step 2: Add normal texture + command + getter to OceanSimulator**

```ts
private normalTextureInternal!: Texture;
private normalCommand!: ComputeCommand;
```

In the constructor (after displacement texture):

```ts
this.normalTextureInternal = new Texture({
  context: this.scene.context as unknown as object,
  width: RESOLUTION,
  height: RESOLUTION,
  pixelFormat: PixelFormat.RGBA,
  pixelDatatype: PixelDatatype.FLOAT,
  sampler: new Sampler({
    wrapS: TextureWrap.CLAMP_TO_EDGE,
    wrapT: TextureWrap.CLAMP_TO_EDGE,
    minificationFilter: TextureMinificationFilter.LINEAR,
    magnificationFilter: TextureMagnificationFilter.LINEAR,
  }),
} as never);

this.normalCommand = new ComputeCommand({
  fragmentShaderSource: NORMAL_MAP_FRAG,
  outputTexture: this.normalTextureInternal,
  persists: true,
  owner: this,
  uniformMap: {
    u_displacementMap: () => this.displacementTextureInternal,
    u_resolution: () => RESOLUTION,
    u_size: () => this.size,
  },
});
```

Add `import { NORMAL_MAP_FRAG } from './shaders/normalMap.frag';` and getter:

```ts
get normalTexture(): Texture { return this.normalTextureInternal; }
```

In `update()`, push `normalCommand` after the FFT loop and before the preview commands. Extend `destroy()` for `normalTextureInternal`.

- [ ] **Step 3: Dual preview (displacement + normal)**

Add a second preview texture/framebuffer/command for the normal map so both can be read back. In OceanSimulator, generalize: rename the single preview to displacement-preview and add a normal-preview mirroring it (normal tone-map uses `u_scale = (0.5,0.5,0.5)`, `u_bias = (0.5,0.5,0.5)`). Expose `renderPreview()` (displacement, unchanged) and add `renderNormalPreview(): Uint8Array`.

```ts
// add alongside the existing preview fields
private normalPreviewTexture!: Texture;
private normalPreviewFramebuffer!: Framebuffer;
private normalPreviewCommand!: ComputeCommand;
```

Construct them like the displacement preview (8-bit, PREVIEW_SIZE, its own framebuffer), with:

```ts
uniformMap: {
  u_source: () => this.normalTextureInternal,
  u_scale: () => new Cartesian3(0.5, 0.5, 0.5),
  u_bias: () => new Cartesian3(0.5, 0.5, 0.5),
},
```

Push `normalPreviewCommand` in `update()` next to the displacement preview command. Add:

```ts
renderNormalPreview(): Uint8Array {
  return this.scene.context.readPixels({
    framebuffer: this.normalPreviewFramebuffer,
    width: PREVIEW_SIZE,
    height: PREVIEW_SIZE,
  });
}
```

Extend `destroy()` for the normal preview texture + framebuffer.

- [ ] **Step 4: OceanDebugView — show both canvases**

Add a second `<canvas ref="normalCanvas">` and, in the `postRender` listener, draw `renderNormalPreview()` into it with the same bottom-up flip. Label the two ("Displacement" / "Normal"). Keep both at `PREVIEW_SIZE`, stacked vertically in the panel.

- [ ] **Step 5: Build**

Run: `npm run build`
Expected: exit 0, no type errors.

- [ ] **Step 6: Manual preview check**

Run: `npm run dev`. Expected: two panels — displacement (flowing, as Task 3) and **normal map (predominantly blue-ish/pastel, shifting with the waves)**. No console errors.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(ocean): normal map pass + dual displacement/normal debug preview"
```

---

### Task 5: Pinia store wiring + interactive sliders

**Goal:** Drive simulation parameters from the `ocean` store; add sliders to the debug view so wind/choppiness/size visibly change the textures live.

**Files:**
- Modify: `src/composables/useOceanSimulator.ts`
- Modify: `src/components/OceanDebugView.vue`
- Update: `src/cesium/README.md`

**Interfaces:**
- Consumes: `useOceanStore` (subproject 1), `OceanSimulator` setters (Task 2).
- Produces: store changes → `simulator.setWind/setSize/setChoppiness`; sliders bound to store.

- [ ] **Step 1: Bridge the ocean store to the simulator in useOceanSimulator**

After the simulator is created, push initial values and watch the store. Full updated body:

```ts
import { onBeforeUnmount, ref, shallowRef, watch, type Ref, type ShallowRef } from 'vue';
import type { Viewer } from 'cesium';
import { OceanSimulator } from '../cesium/ocean/OceanSimulator';
import { useOceanStore } from '../stores/ocean';

export function useOceanSimulator(viewer: Viewer): {
  simulator: ShallowRef<OceanSimulator | null>;
  error: Ref<string | null>;
} {
  const simulator = shallowRef<OceanSimulator | null>(null);
  const error = ref<string | null>(null);
  const store = useOceanStore();

  try {
    const sim = new OceanSimulator(viewer.scene);
    viewer.scene.primitives.add(sim);
    // seed from store
    sim.setWind(store.windX, store.windY);
    sim.setSize(store.size);
    sim.setChoppiness(store.choppiness);
    simulator.value = sim;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  }

  const stop = watch(
    () => [store.windX, store.windY, store.size, store.choppiness] as const,
    ([wx, wy, s, c]) => {
      const sim = simulator.value;
      if (!sim || sim.isDestroyed()) {
        return;
      }
      sim.setWind(wx, wy);
      sim.setSize(s);
      sim.setChoppiness(c);
    },
  );

  onBeforeUnmount(() => {
    stop();
    const sim = simulator.value;
    if (sim) {
      viewer.scene.primitives.remove(sim);
      simulator.value = null;
    }
  });

  return { simulator, error };
}
```

- [ ] **Step 2: Add sliders to OceanDebugView bound to the store**

In `OceanDebugView.vue`, import and use the store; add three range inputs. Wind is two components — expose a single "wind speed" slider that sets both X and Y equally (matches the default `[10,10]`), plus choppiness and size:

```ts
import { useOceanStore } from '../stores/ocean';
import { storeToRefs } from 'pinia';
const store = useOceanStore();
const { windX, windY, choppiness, size } = storeToRefs(store);
function setWind(v: number) { windX.value = v; windY.value = v; }
```

Template (add under the canvases):

```vue
<div class="ocean-debug__controls">
  <label>Wind {{ windX.toFixed(1) }}
    <input type="range" min="5" max="25" step="0.5"
           :value="windX" @input="setWind(+($event.target as HTMLInputElement).value)" />
  </label>
  <label>Chop {{ choppiness.toFixed(1) }}
    <input type="range" min="0" max="2.5" step="0.1" v-model.number="choppiness" />
  </label>
  <label>Size {{ size.toFixed(0) }}
    <input type="range" min="100" max="1000" step="10" v-model.number="size" />
  </label>
</div>
```

Add minimal styles for `&__controls` (white 12px labels, stacked). Slider ranges mirror `shared.js` (`MIN_WIND_SPEED=5`, `MAX=25`; choppiness `0`–`2.5`; size `100`–`1000`).

- [ ] **Step 3: Update src/cesium/README.md**

Mark subproject 2 done and point subproject 3 at the texture getters:

```markdown
# src/cesium/

## Subproject 2 — FFT simulator (DONE)
`ocean/OceanSimulator.ts` runs the GPU FFT via Cesium ComputeCommands and exposes
`displacementTexture` / `normalTexture` (Cesium.Texture). Driven by the Pinia
`ocean` store; previewed by `components/OceanDebugView.vue`.

## Subproject 3 — Cesium ocean primitive (NEXT)
Sample `OceanSimulator.displacementTexture` / `.normalTexture` in an ocean
primitive's shaders; apply the geojson land/ocean mask so waves render only over sea.
```

- [ ] **Step 4: Build**

Run: `npm run build`
Expected: exit 0, no type errors.

- [ ] **Step 5: Manual preview check**

Run: `npm run dev`. Expected:
- Dragging **Wind** changes wave energy/direction in both previews live.
- Dragging **Chop** sharpens/softens the displacement crests live.
- Dragging **Size** changes the apparent wavelength live.
- No console errors; unmount is clean (no WebGL leak).

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(ocean): wire ocean store + debug sliders for live parameter control"
```

---

## Self-Review

**Spec coverage:**
- Cesium-native pipeline via ComputeCommand → Tasks 1-4 ✓
- Displacement + normal float textures exposed as getters → Tasks 3, 4 ✓
- Debug texture preview (display path) → Task 1 (skeleton), Tasks 2-4 (real) ✓
- Pinia store wiring + sliders → Task 5 ✓
- Float capability guard + degraded UI → Task 1 (constructor throw + OceanDebugView error branch) ✓
- Internal Cesium API typing via cesium-internal.d.ts, no `as any` → Task 1 Step 2 ✓
- RESOLUTION=512, physical constants, default params → constants.ts + ported shaders ✓
- Phase Δt=1/60 internal preserved → Task 2 Step 2 ✓
- `tanh`→`tanhApprox` rename → Task 2 Step 1 ✓
- Lifecycle cleanup (remove primitive, destroy textures) → Task 1 Step 5 + destroy() extensions ✓
- Shader files single-responsibility under ocean/shaders → Tasks 1-4 ✓
- fftPasses orchestration separated → Task 3 ✓

**Placeholder scan:** No TBD/TODO. The Task 1 gradient shader is an intentional, clearly-labeled skeleton replaced in Task 2 Step 5. All shader code is fully ported, not summarized.

**Type consistency:** `OceanSimulator` exposes `update`, `destroy`, `isDestroyed()` (method form per Task 1 Step 5 note), `renderPreview`, `renderNormalPreview` (Task 4), `displacementTexture`/`normalTexture` getters, `setWind/setSize/setChoppiness`. `useOceanSimulator` returns `{ simulator, error }` consistently across Tasks 1 and 5. `createFftCommands` option names (`spectrumTexture/pingTexture/pongTexture/displacementTexture/owner`) match the call site in Task 3 Step 3. Preview shaders `u_source/u_scale/u_bias` consistent across tasks.

**Known risk flagged for implementer:** The Cesium resource constructors (`Texture`/`Framebuffer`) take an internal `Context` type; the plan uses structural casts (`as unknown as object` / `as never`) confined to construction. If the installed Cesium's option typings differ, adjust the option object — never fall back to `as any`. The first build (Task 1 Step 8) will surface any mismatch immediately.
