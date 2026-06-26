# Environment Controls (Subproject 4) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add adjustable wind direction+speed and a clock-driven, time-adjustable sun (with Cesium globe day/night lighting) to the existing single-patch ocean.

**Architecture:** Wind becomes a user-facing `(speed, directionDeg)` pair in the `ocean` store, converted to the simulator's `(x, y)` vector at the wiring boundary. The sun is driven by Cesium's clock: a new `environment` store holds time-of-day + an animate flag, a `useSunClock` composable maps that to `viewer.clock` and enables globe lighting, and the ocean fragment shader reads the scene's `czm_lightDirectionWC` automatic uniform transformed into the patch's local ENU frame by a constant `u_worldToEnu` rotation.

**Tech Stack:** Vue 3 + TypeScript + Vite, Pinia, CesiumJS 1.142 (`Clock`/`JulianDate`/`ClockRange`, `Matrix3`/`Matrix4`, automatic uniform `czm_lightDirectionWC`), GLSL 3.00 ES (Cesium ShaderSource style).

## Global Constraints

Copied from the design spec (`docs/superpowers/specs/2026-06-26-environment-controls-design.md`). Every task's requirements implicitly include this section.

- **No test framework in this project (scaffold decision).** Each task's verification gate is: (1) `npm run build` exits 0 (`vue-tsc -b && vite build` — type-check + bundle), and (2) a manual `npm run dev` preview observation described per-task. No unit tests are written. This matches subprojects 1–3.
- **All commands run from the project root `d:/script/waves/cesium-demo`.**
- **No `as any` / `as never` casts.** The only accepted cast in this codebase is `scene.context as unknown as object` (renderer Context); this subproject should not need it.
- **GLSL style matches the existing shaders:** GLSL 3.00 ES with no explicit `#version` line (Cesium's `ShaderSource` injects it); use `in`/`out`, `texture(...)`, write fragment output to `out_FragColor`; reference Cesium automatic uniforms by `czm_` name. Pass a `Matrix3` to a `mat3` uniform.
- **Use `czm_lightDirectionWC`** (the scene light direction, shared with the globe once `enableLighting` is on) — NOT `czm_sunDirectionWC`. It points toward the light, suitable for `dot(normal, light)`.
- **`worldToEnu` is the transpose of the model rotation:** `eastNorthUpToFixedFrame` is orthonormal (no scale), so `world→ENU = transpose(getMatrix3(modelMatrix))`. Compute it once in the constructor; the patch is fixed.
- **Patch constants live ONLY in `src/cesium/ocean/oceanPatch.ts`** (e.g. `ORIGIN_LON`) and are imported, never re-hard-coded.
- **Sun time mapping:** local solar hours at the patch relate to UTC by `utcHours = timeOfDayHours - ORIGIN_LON / 15` (and the inverse `localHours = utcHours + ORIGIN_LON / 15`). Base date is the fixed constant `2026-06-21T00:00:00Z`.
- **Clock-readback feedback guard:** the store→clock watch MUST use `{ flush: 'sync' }` so the `syncingFromClock` flag (set synchronously around the readback write) is observed; otherwise Vue's async watcher misses the flag and the slider/clock fight.
- **Commit after every task** with a `feat(ocean):` / `feat(env):` style message ending with the repo's `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>` trailer.

---

## File Structure

**Created:**
- `src/stores/environment.ts` — Pinia store: `timeOfDayHours`, `sunAnimating`.
- `src/composables/useSunClock.ts` — enables globe lighting; two-way sync between the `environment` store and `viewer.clock`.

**Modified:**
- `src/stores/ocean.ts` — replace `windX`/`windY` with `windSpeed`/`windDirectionDeg`.
- `src/composables/useOceanSimulator.ts` — convert `(speed, dir)` → `setWind(x, y)`.
- `src/cesium/ocean/OceanSurface.ts` — drop the fixed `sunDirection`; add the constant `worldToEnu` Matrix3 + `u_worldToEnu` uniform.
- `src/cesium/ocean/shaders/oceanSurface.frag.ts` — derive `sunENU` from `czm_lightDirectionWC * u_worldToEnu`.
- `src/components/OceanDebugView.vue` — wind direction+speed sliders; time-of-day slider; animate-sun toggle.
- `src/components/OceanScene.vue` — mount `useSunClock(viewer)`.
- `src/cesium/README.md` — mark subproject 4 done.

---

## Task 1: Wind direction + speed

**Goal:** Replace the locked-45° single wind slider with independent direction and speed controls, converting to the simulator's wind vector at the wiring boundary.

**Files:**
- Modify: `src/stores/ocean.ts`
- Modify: `src/composables/useOceanSimulator.ts`
- Modify: `src/components/OceanDebugView.vue`

**Interfaces:**
- Consumes: `OceanSimulator.setWind(x: number, y: number)`, `.setSize(s)`, `.setChoppiness(c)`, `.isDestroyed()` (existing).
- Produces: `ocean` store exports `windSpeed: Ref<number>`, `windDirectionDeg: Ref<number>`, `choppiness: Ref<number>`, `size: Ref<number>` (no more `windX`/`windY`).

- [ ] **Step 1: Update the ocean store**

Replace the body of `src/stores/ocean.ts` with:

```ts
import { defineStore } from 'pinia'
import { ref } from 'vue'

// Wave parameters consumed by the FFT simulator (subproject 2).
export const useOceanStore = defineStore('ocean', () => {
  // User-facing wind as (speed, direction); converted to the simulator's
  // (x, y) vector at the wiring boundary. Defaults equal the previous
  // windX = windY = 10 (speed = sqrt(200) ≈ 14.142, direction = 45°).
  const windSpeed = ref(14.142)
  const windDirectionDeg = ref(45)
  const choppiness = ref(1.5)
  const size = ref(250)

  return { windSpeed, windDirectionDeg, choppiness, size }
})
```

- [ ] **Step 2: Convert (speed, direction) → setWind in the simulator composable**

In `src/composables/useOceanSimulator.ts`:

1. Add a module-level helper above `export function useOceanSimulator`:

```ts
function windVector(speed: number, dirDeg: number): [number, number] {
  const rad = (dirDeg * Math.PI) / 180
  return [speed * Math.cos(rad), speed * Math.sin(rad)]
}
```

2. Replace the seed block (currently `sim.setWind(store.windX, store.windY)`):

```ts
    const [wx, wy] = windVector(store.windSpeed, store.windDirectionDeg)
    sim.setWind(wx, wy)
    sim.setSize(store.size)
    sim.setChoppiness(store.choppiness)
```

3. Replace the `watch` (currently keyed on `[store.windX, store.windY, store.size, store.choppiness]`) with:

```ts
  const stop = watch(
    () => [store.windSpeed, store.windDirectionDeg, store.size, store.choppiness] as const,
    ([speed, dir, s, c]) => {
      const sim = simulator.value
      if (!sim || sim.isDestroyed()) {
        return
      }
      const [wx, wy] = windVector(speed, dir)
      sim.setWind(wx, wy)
      sim.setSize(s)
      sim.setChoppiness(c)
    },
  )
```

(Leave the rest of the composable — creation, `scene.primitives.add`, `onBeforeUnmount` cleanup — unchanged.)

- [ ] **Step 3: Replace the wind slider in the control panel**

In `src/components/OceanDebugView.vue`:

1. Change the `storeToRefs` destructure and delete the `setWind` helper:

```ts
const store = useOceanStore();
const { windSpeed, windDirectionDeg, choppiness, size } = storeToRefs(store);
```

(Remove the line `function setWind(v: number) { windX.value = v; windY.value = v; }`.)

2. In the template `<div class="ocean-debug__controls">`, replace the single `Wind` label with two labels:

```html
        <label>Wind dir {{ windDirectionDeg.toFixed(0) }}°
          <input type="range" min="0" max="360" step="5" v-model.number="windDirectionDeg" />
        </label>
        <label>Wind speed {{ windSpeed.toFixed(1) }}
          <input type="range" min="0" max="30" step="0.5" v-model.number="windSpeed" />
        </label>
```

(Leave the `Chop` and `Size` labels and everything else unchanged.)

- [ ] **Step 4: Verify the build**

Run: `npm run build`
Expected: exits 0. Watch for any leftover `windX`/`windY` reference (would be a TS error).

- [ ] **Step 5: Verify in the browser**

Run: `npm run dev`.
Expected: The control panel now shows "Wind dir" and "Wind speed" sliders. Dragging **Wind dir** visibly rotates the direction the waves travel; dragging **Wind speed** changes the wave scale/steepness. Chop and Size still work. No console errors.

- [ ] **Step 6: Commit**

```bash
git add src/stores/ocean.ts src/composables/useOceanSimulator.ts src/components/OceanDebugView.vue
git commit -m "feat(ocean): adjustable wind direction and speed

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 2: Sun from scene light direction (shader plumbing)

**Goal:** Replace the ocean's fixed sun uniform with the scene's real light direction (`czm_lightDirectionWC`) transformed into the patch ENU frame by a constant rotation. After this task the ocean glint follows the actual scene sun; the time UI that moves it arrives in Task 3.

**Files:**
- Modify: `src/cesium/ocean/OceanSurface.ts`
- Modify: `src/cesium/ocean/shaders/oceanSurface.frag.ts`

**Interfaces:**
- Consumes: `this.modelMatrix: Matrix4` (existing, set in the constructor).
- Produces: `OceanSurface` uniform `u_worldToEnu` (a `Matrix3`); the fragment shader consumes `czm_lightDirectionWC` (automatic) + `u_worldToEnu`.

- [ ] **Step 1: Add the worldToEnu rotation to OceanSurface**

In `src/cesium/ocean/OceanSurface.ts`:

1. Add `Matrix3` to the `cesium` import list (alphabetically near `Matrix4`):

```ts
  Matrix3,
  Matrix4,
```

2. Replace the field declaration `private readonly sunDirection = new Cartesian3(0.2, -0.4, 0.9);` with:

```ts
  private readonly worldToEnu: Matrix3;
```

3. In the constructor, immediately after `this.inverseModelMatrix = Matrix4.inverse(this.modelMatrix, new Matrix4());`, add:

```ts
    // world→ENU rotation (transpose of the orthonormal ENU→world rotation),
    // used to express the scene light direction in the patch-local frame.
    this.worldToEnu = Matrix3.transpose(
      Matrix4.getMatrix3(this.modelMatrix, new Matrix3()),
      new Matrix3(),
    );
```

4. In the `uniformMap`, remove the line `u_sunDirectionENU: () => this.sunDirection,` and add:

```ts
        u_worldToEnu: () => this.worldToEnu,
```

- [ ] **Step 2: Use the light direction in the fragment shader**

In `src/cesium/ocean/shaders/oceanSurface.frag.ts`:

1. Remove the uniform declaration `uniform vec3 u_sunDirectionENU;` and add in its place:

```ts
uniform mat3 u_worldToEnu;
```

2. Replace the diffuse line (currently `float diffuse = clamp(dot(normal, normalize(u_sunDirectionENU)), 0.0, 1.0);`) with:

```ts
  vec3 sunENU = normalize(u_worldToEnu * czm_lightDirectionWC);
  float diffuse = clamp(dot(normal, sunENU), 0.0, 1.0);
```

(Everything else in `main()` — normal sampling, Fresnel, sky/water mix, HDR, mask — stays unchanged.)

- [ ] **Step 3: Verify the build**

Run: `npm run build`
Expected: exits 0. If `Matrix3` is reported unused or missing, re-check Step 1. If the shader fails to compile at runtime it will surface in Step 4, not the build.

- [ ] **Step 4: Verify in the browser**

Run: `npm run dev`.
Expected: The ocean still renders as lit water (no black/flat surface, no WebGL shader-compile error in the console). The specular glint now sits according to the scene's real sun direction rather than the old fixed angle — it may look different from before, which is expected. (Full sun-motion verification happens in Task 3 once the time slider exists.)

- [ ] **Step 5: Commit**

```bash
git add src/cesium/ocean/OceanSurface.ts src/cesium/ocean/shaders/oceanSurface.frag.ts
git commit -m "feat(ocean): light the surface from scene sun direction (czm_lightDirectionWC)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Task 3: Time-of-day control + globe lighting

**Goal:** Add a time-of-day slider and an animate-sun toggle that drive Cesium's clock (and the now-light-driven ocean), with `enableLighting` so the globe shares the sun. Animation plays sunrise→sunset on a loop and the slider tracks it.

**Files:**
- Create: `src/stores/environment.ts`
- Create: `src/composables/useSunClock.ts`
- Modify: `src/components/OceanDebugView.vue`
- Modify: `src/components/OceanScene.vue`
- Modify: `src/cesium/README.md`

**Interfaces:**
- Consumes: `ORIGIN_LON` from `src/cesium/ocean/oceanPatch.ts`; `viewer.clock`, `viewer.scene.globe.enableLighting`.
- Produces: `useEnvironmentStore()` with `timeOfDayHours: Ref<number>`, `sunAnimating: Ref<boolean>`; `useSunClock(viewer: Viewer): void`.

- [ ] **Step 1: Create the environment store**

Create `src/stores/environment.ts`:

```ts
import { defineStore } from 'pinia'
import { ref } from 'vue'

// Lighting/time environment, distinct from the wave-sim parameters in the
// ocean store. Drives the Cesium clock via useSunClock.
export const useEnvironmentStore = defineStore('environment', () => {
  const timeOfDayHours = ref(14) // 0–24, local solar time at the patch
  const sunAnimating = ref(false)

  return { timeOfDayHours, sunAnimating }
})
```

- [ ] **Step 2: Create the sun-clock composable**

Create `src/composables/useSunClock.ts`:

```ts
import { onBeforeUnmount, watch } from 'vue';
import { ClockRange, JulianDate, type Viewer } from 'cesium';
import { useEnvironmentStore } from '../stores/environment';
import { ORIGIN_LON } from '../cesium/ocean/oceanPatch';

// Fixed base day (summer solstice) at 00:00 UTC; the sun arc is pronounced.
const BASE_DATE = JulianDate.fromIso8601('2026-06-21T00:00:00Z');
// Local solar time relates to UTC by the patch longitude: localHours = utc + ORIGIN_LON/15.
const LON_OFFSET_HOURS = ORIGIN_LON / 15;
const DAY_LENGTH_SECONDS = 86400;

export function useSunClock(viewer: Viewer): void {
  const env = useEnvironmentStore();
  const clock = viewer.clock;

  // Globe day/night lighting, so terrain shares the sun with the ocean.
  viewer.scene.globe.enableLighting = true;

  // Frame the clock over the base day so animation loops.
  clock.startTime = JulianDate.clone(BASE_DATE);
  clock.stopTime = JulianDate.addSeconds(BASE_DATE, DAY_LENGTH_SECONDS, new JulianDate());
  clock.clockRange = ClockRange.LOOP_STOP;
  clock.multiplier = 600; // 1 real second ≈ 10 simulated minutes (~144 s/day)

  let syncingFromClock = false;

  function timeToClock(hours: number): void {
    const utcHours = hours - LON_OFFSET_HOURS;
    clock.currentTime = JulianDate.addHours(BASE_DATE, utcHours, new JulianDate());
  }

  // Seed the clock from the store's initial time.
  timeToClock(env.timeOfDayHours);

  // Store → clock. flush:'sync' so the syncingFromClock guard (set
  // synchronously around the readback write below) is actually observed —
  // a default async watcher would miss it and the slider/clock would fight.
  const stopTime = watch(
    () => env.timeOfDayHours,
    (hours) => {
      if (syncingFromClock) {
        return;
      }
      timeToClock(hours);
    },
    { flush: 'sync' },
  );

  // Store → animation toggle.
  const stopAnim = watch(
    () => env.sunAnimating,
    (animating) => {
      clock.shouldAnimate = animating;
    },
    { immediate: true },
  );

  // Clock → store while animating, so the slider tracks the moving sun.
  const removeTick = clock.onTick.addEventListener(() => {
    if (!env.sunAnimating) {
      return;
    }
    const utcHours = JulianDate.secondsDifference(clock.currentTime, BASE_DATE) / 3600;
    let local = (utcHours + LON_OFFSET_HOURS) % 24;
    if (local < 0) {
      local += 24;
    }
    syncingFromClock = true;
    env.timeOfDayHours = local;
    syncingFromClock = false;
  });

  onBeforeUnmount(() => {
    stopTime();
    stopAnim();
    removeTick();
    clock.shouldAnimate = false;
  });
}
```

- [ ] **Step 3: Add time + animate controls to the panel**

In `src/components/OceanDebugView.vue`:

1. Add the environment store import and refs in `<script setup>` (after the existing `useOceanStore` usage):

```ts
import { useEnvironmentStore } from '../stores/environment';
// ...
const envStore = useEnvironmentStore();
const { timeOfDayHours, sunAnimating } = storeToRefs(envStore);
```

2. In the template `<div class="ocean-debug__controls">`, after the `Size` label, add:

```html
        <label>Time {{ timeOfDayHours.toFixed(1) }}h
          <input type="range" min="0" max="24" step="0.1" v-model.number="timeOfDayHours" />
        </label>
        <label class="ocean-debug__check">
          <input type="checkbox" v-model="sunAnimating" /> Animate sun
        </label>
```

(The `.ocean-debug__check` class needs no new style — it inherits the `label` rule; the checkbox renders inline with its text. No SCSS change required.)

- [ ] **Step 4: Mount useSunClock in OceanScene**

In `src/components/OceanScene.vue` `<script setup>`:

1. Add the import:

```ts
import { useSunClock } from '../composables/useSunClock';
```

2. After the existing `useOceanSimulator` / `useOceanSurface` calls (they are independent), add:

```ts
useSunClock(props.viewer);
```

- [ ] **Step 5: Verify the build**

Run: `npm run build`
Expected: exits 0.

- [ ] **Step 6: Verify in the browser**

Run: `npm run dev`.
Expected:
  - A "Time" slider and an "Animate sun" checkbox appear in the panel.
  - Dragging **Time** moves the sun: the ocean specular highlight shifts, and the globe's day/night terminator moves across the surface (globe lighting on). Around low hours the patch is on the night side (dark); around midday it's bright.
  - Checking **Animate sun** plays time forward (sunrise→sunset, looping over the day), and the Time slider tracks the moving sun smoothly — no jitter or fighting between slider and clock.
  - Unchecking stops the animation; the slider then sets the time directly again.
  - No console errors. Wind/chop/size still work.

- [ ] **Step 7: Update the subproject README**

In `src/cesium/README.md`, mark subproject 4 done following the file's existing subproject-list convention (read it first; match how subprojects 1–3 are marked). Add a one-line summary, e.g.:

```markdown
- [x] **Subproject 4 — Environment controls**: adjustable wind direction+speed,
  and a Cesium-clock-driven sun (time-of-day slider + animate) with globe
  `enableLighting`; ocean lit from `czm_lightDirectionWC`.
```

- [ ] **Step 8: Commit**

```bash
git add src/stores/environment.ts src/composables/useSunClock.ts \
  src/components/OceanDebugView.vue src/components/OceanScene.vue src/cesium/README.md
git commit -m "feat(env): clock-driven sun with time-of-day control and globe lighting

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Self-Review

**Spec coverage** (against `2026-06-26-environment-controls-design.md`):
- `ocean` store windX/windY → windSpeed + windDirectionDeg → Task 1 Step 1.
- New `environment` store (timeOfDayHours, sunAnimating) → Task 3 Step 1.
- `useSunClock`: enableLighting, base date, longitude offset, time↔clock watches, animation multiplier+LOOP_STOP, onTick readback with feedback guard, lifecycle cleanup → Task 3 Step 2.
- `OceanSurface` worldToEnu (transpose) + u_worldToEnu, drop fixed sun → Task 2 Step 1.
- Fragment shader sunENU from czm_lightDirectionWC × u_worldToEnu → Task 2 Step 2.
- `useOceanSimulator` (speed,dir)→setWind(x,y) → Task 1 Step 2.
- UI: wind dir+speed, time slider, animate toggle → Task 1 Step 3 + Task 3 Step 3.
- `OceanScene` mounts useSunClock → Task 3 Step 4.
- README → Task 3 Step 7.
- Verification gates (build + manual preview, no unit tests) → every task.
- File structure matches the spec's listed files.

**Placeholder scan:** No TBD/"add error handling"/"similar to Task N". All edits show concrete code. The only judgement step (README wording) shows an explicit example and says to match the existing convention.

**Type consistency:** `windVector(speed, dir): [number, number]` defined and used consistently in Task 1. `worldToEnu: Matrix3` defined in Task 2 Step 1, consumed by `u_worldToEnu` in the same task's uniformMap and shader. `useEnvironmentStore` exposes `timeOfDayHours`/`sunAnimating`, consumed by both `useSunClock` (Task 3 Step 2) and the panel (Task 3 Step 3) with matching names. `BASE_DATE`/`LON_OFFSET_HOURS` used consistently in both directions (`timeToClock` and the onTick readback). `czm_lightDirectionWC` (not `czm_sunDirectionWC`) used per the global constraint. The store→clock watch uses `{ flush: 'sync' }` matching the feedback-guard constraint.
