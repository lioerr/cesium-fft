# Cesium Scaffold Baseline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Initialize a runnable vite + vue3 + ts + scss + cesium project under `cesium-demo/` that displays an interactive offline globe, with structure prepared for later FFT ocean work.

**Architecture:** Vite builds a Vue 3 (`<script setup>`) app. `vite-plugin-cesium` wires up Cesium's static assets. A `useCesiumViewer` composable owns the `Cesium.Viewer` lifecycle and loads the built-in offline Natural Earth II imagery (no Ion token). A Pinia `ocean` store holds placeholder wave parameters for future use.

**Tech Stack:** Vite 7, Vue 3.5, TypeScript 5.9, Cesium 1.142, vite-plugin-cesium 1.2.23, Pinia 3, Sass, npm.

**Spec:** `docs/superpowers/specs/2026-06-24-cesium-scaffold-design.md`

## Global Constraints

- Work entirely inside `d:/script/waves/cesium-demo/`. The directory is currently empty and is NOT a git repo yet — Task 1 runs `git init`.
- Package manager: **npm**.
- Offline only: do NOT set `Cesium.Ion.defaultAccessToken`; do NOT use online imagery. Use built-in `Assets/Textures/NaturalEarthII`.
- No unit-test framework is added (scaffold). Every task is gated by `npm run build` (which runs `vue-tsc` type-check) and, where noted, a manual `npm run dev` browser check.
- Minimum versions (floors, install with caret ranges): cesium `^1.142.0`, vite-plugin-cesium `^1.2.23`, vue `^3.5.0`, pinia `^3.0.0`, vite `^7.0.0`, @vitejs/plugin-vue `^6.0.0`, typescript `~5.9.0`, vue-tsc `^3.0.0`, sass `^1.77.0`, @types/node `^22.0.0`.
- For Cesium objects in Vue, use `shallowRef` (never `ref`) to avoid Vue deeply proxying engine objects.

---

### Task 1: Project scaffold, build config, minimal running app

**Files:**
- Create: `cesium-demo/package.json`
- Create: `cesium-demo/.gitignore`
- Create: `cesium-demo/index.html`
- Create: `cesium-demo/vite.config.ts`
- Create: `cesium-demo/tsconfig.json`
- Create: `cesium-demo/tsconfig.node.json`
- Create: `cesium-demo/env.d.ts`
- Create: `cesium-demo/src/main.ts`
- Create: `cesium-demo/src/App.vue`
- Create: `cesium-demo/src/styles/variables.scss`
- Create: `cesium-demo/src/styles/index.scss`

**Interfaces:**
- Consumes: nothing (first task).
- Produces: a mounted Vue app at `#app`; `src/styles/index.scss` imported by `main.ts`; build scripts `dev` / `build` / `preview`.

- [ ] **Step 1: Initialize git repo**

Run (from `cesium-demo/`):
```bash
git init
```
Expected: `Initialized empty Git repository`.

- [ ] **Step 2: Create `package.json`**

```json
{
  "name": "cesium-demo",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vue-tsc -b && vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "cesium": "^1.142.0",
    "pinia": "^3.0.0",
    "vue": "^3.5.0"
  },
  "devDependencies": {
    "@types/node": "^22.0.0",
    "@vitejs/plugin-vue": "^6.0.0",
    "sass": "^1.77.0",
    "typescript": "~5.9.0",
    "vite": "^7.0.0",
    "vite-plugin-cesium": "^1.2.23",
    "vue-tsc": "^3.0.0"
  }
}
```

- [ ] **Step 3: Create `.gitignore`**

```gitignore
node_modules
dist
dist-ssr
*.local
.vite
```

- [ ] **Step 4: Create `index.html`**

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Cesium FFT Ocean</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
```

- [ ] **Step 5: Create `vite.config.ts`**

```ts
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import cesium from 'vite-plugin-cesium'

export default defineConfig({
  plugins: [vue(), cesium()],
})
```

- [ ] **Step 6: Create `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "useDefineForClassFields": true,
    "module": "ESNext",
    "lib": ["ES2020", "DOM", "DOM.Iterable"],
    "skipLibCheck": true,
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "noEmit": true,
    "jsx": "preserve",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true
  },
  "include": ["src/**/*.ts", "src/**/*.d.ts", "src/**/*.vue", "env.d.ts"],
  "references": [{ "path": "./tsconfig.node.json" }]
}
```

- [ ] **Step 7: Create `tsconfig.node.json`**

```json
{
  "compilerOptions": {
    "composite": true,
    "skipLibCheck": true,
    "module": "ESNext",
    "moduleResolution": "bundler",
    "allowSyntheticDefaultImports": true,
    "types": ["node"],
    "noEmit": true
  },
  "include": ["vite.config.ts"]
}
```

- [ ] **Step 8: Create `env.d.ts`**

```ts
/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, never>, Record<string, never>, unknown>
  export default component
}
```

- [ ] **Step 9: Create `src/styles/variables.scss`**

```scss
// SCSS variables shared across the app. Expanded in later subprojects.
$bg-color: #000000;
```

- [ ] **Step 10: Create `src/styles/index.scss`**

```scss
@use './variables' as v;

html,
body,
#app {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: v.$bg-color;
}
```

- [ ] **Step 11: Create `src/App.vue` (minimal placeholder — replaced in Task 3)**

```vue
<script setup lang="ts">
// Placeholder root. Task 3 swaps this for <CesiumViewer />.
</script>

<template>
  <div class="app-root">cesium-demo scaffold OK</div>
</template>
```

- [ ] **Step 12: Create `src/main.ts`**

```ts
import { createApp } from 'vue'
import App from './App.vue'
import './styles/index.scss'

createApp(App).mount('#app')
```

- [ ] **Step 13: Install dependencies**

Run: `npm install`
Expected: completes with no error; `node_modules/` and `package-lock.json` created.

- [ ] **Step 14: Verify type-check + production build pass**

Run: `npm run build`
Expected: `vue-tsc -b` reports no type errors and `vite build` writes `dist/` with exit code 0.

- [ ] **Step 15: Verify dev server starts**

Run: `npm run dev`
Expected: Vite prints a `Local: http://localhost:5173/` URL with no errors. Opening it shows the text `cesium-demo scaffold OK`. Stop the server (Ctrl+C) after confirming.

- [ ] **Step 16: Commit**

```bash
git add -A
git commit -m "feat: scaffold vite+vue3+ts+scss project, minimal running app"
```

---

### Task 2: Pinia + ocean placeholder store

**Files:**
- Create: `cesium-demo/src/stores/ocean.ts`
- Modify: `cesium-demo/src/main.ts`

**Interfaces:**
- Consumes: the mounted app from Task 1.
- Produces: `useOceanStore()` returning reactive refs `windX: Ref<number>`, `windY: Ref<number>`, `choppiness: Ref<number>`, `size: Ref<number>`; Pinia installed on the app so any component/composable can call `useOceanStore()`.

- [ ] **Step 1: Create `src/stores/ocean.ts`**

Defaults copied verbatim from `waves-master/shared.js` (`INITIAL_WIND = [10.0, 10.0]`, `INITIAL_CHOPPINESS = 1.5`, `INITIAL_SIZE = 250`).

```ts
import { defineStore } from 'pinia'
import { ref } from 'vue'

// Placeholder wave parameters for the future FFT ocean subproject.
// Defaults mirror waves-master/shared.js initial values.
export const useOceanStore = defineStore('ocean', () => {
  const windX = ref(10.0)
  const windY = ref(10.0)
  const choppiness = ref(1.5)
  const size = ref(250)

  return { windX, windY, choppiness, size }
})
```

- [ ] **Step 2: Install Pinia onto the app in `src/main.ts`**

Replace the file contents with:

```ts
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import './styles/index.scss'

createApp(App).use(createPinia()).mount('#app')
```

- [ ] **Step 3: Verify type-check + build pass**

Run: `npm run build`
Expected: exit code 0, no type errors. (This confirms `defineStore`, the Vue ref types, and the Pinia install all type-check.)

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "feat: add pinia and placeholder ocean store"
```

---

### Task 3: useCesiumViewer composable + CesiumViewer component (offline globe)

**Files:**
- Create: `cesium-demo/src/composables/useCesiumViewer.ts`
- Create: `cesium-demo/src/components/CesiumViewer.vue`
- Create: `cesium-demo/src/cesium/README.md`
- Modify: `cesium-demo/src/App.vue`

**Interfaces:**
- Consumes: nothing from Task 2 directly (store wiring is deferred to a later subproject).
- Produces: `useCesiumViewer(container: Ref<HTMLElement | null>)` returning `{ viewer: ShallowRef<Cesium.Viewer | null>, init(): void, destroy(): void }`. `init()` throws if `container.value` is null. `<CesiumViewer />` renders a full-size globe.

- [ ] **Step 1: Create `src/composables/useCesiumViewer.ts`**

```ts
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
```

- [ ] **Step 2: Create `src/components/CesiumViewer.vue`**

```vue
<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { useCesiumViewer } from '../composables/useCesiumViewer'

const container = ref<HTMLElement | null>(null)
const { init, destroy } = useCesiumViewer(container)

onMounted(() => init())
onBeforeUnmount(() => destroy())
</script>

<template>
  <div ref="container" class="cesium-viewer"></div>
</template>

<style scoped lang="scss">
.cesium-viewer {
  width: 100%;
  height: 100%;
}
</style>
```

- [ ] **Step 3: Replace `src/App.vue` to render the viewer**

```vue
<script setup lang="ts">
import CesiumViewer from './components/CesiumViewer.vue'
</script>

<template>
  <CesiumViewer />
</template>
```

- [ ] **Step 4: Create `src/cesium/README.md` (marks future FFT落点)**

```markdown
# src/cesium/

Reserved for the FFT ocean subprojects.

- **Subproject 2 (FFT simulator port):** TS rewrite of waves-master's GPU FFT,
  producing displacement / normal map textures in the shared WebGL context.
- **Subproject 3 (Cesium ocean primitive):** consumes those textures + the
  geojson land/ocean masks to render local-area waves.

The Viewer / scene / WebGL context is obtained from
`src/composables/useCesiumViewer.ts`.
```

- [ ] **Step 5: Verify type-check + build pass**

Run: `npm run build`
Expected: exit code 0, no type errors. Confirms the Cesium API calls (`ImageryLayer.fromProviderAsync`, `TileMapServiceImageryProvider.fromUrl`, `buildModuleUrl`) type-check against the installed Cesium 1.142.

- [ ] **Step 6: Verify the globe renders (manual browser check)**

Run: `npm run dev`, open the printed `http://localhost:5173/` URL.
Expected:
- A 3D globe with the Natural Earth II (low-res) basemap fills the window.
- The globe can be rotated (drag) and zoomed (scroll).
- The browser console shows NO red errors and NO Cesium Ion token warning.
- No base-layer-picker / geocoder / timeline / animation widgets are visible.
Stop the server after confirming.

- [ ] **Step 7: Verify no WebGL leak on HMR**

With `npm run dev` running, edit `src/App.vue` (e.g. add a space) and save to trigger HMR.
Expected: the globe reloads cleanly; console shows no `Too many active WebGL contexts` or `destroy` errors (confirms `onBeforeUnmount` → `destroy()` works). Stop the server after confirming.

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "feat: render offline Cesium globe via useCesiumViewer composable"
```

---

## Self-Review

**Spec coverage:**
- vite+vue3+ts+scss+cesium scaffold → Task 1 ✓
- vite-plugin-cesium integration → Task 1 (vite.config.ts) ✓
- Offline Natural Earth II, no Ion → Task 3 Step 1 ✓
- Disabled Ion-dependent widgets → Task 3 Step 1 ✓
- Pinia + ocean store with waves-master defaults → Task 2 ✓
- Directory structure (styles/components/composables/stores/cesium) → Tasks 1–3 ✓
- `src/cesium/README.md` marking FFT落点 → Task 3 Step 4 ✓
- useCesiumViewer single-responsibility lifecycle, destroy on unmount → Task 3 ✓
- Verification criteria (install, dev, build, globe, no leak) → Task 1 Step 14-15, Task 3 Step 5-7 ✓
- Composable throws on null container → Task 3 Step 1 ✓

**Placeholder scan:** No TBD/TODO/"add error handling" left. `App.vue` placeholder in Task 1 is intentional and explicitly replaced in Task 3 Step 3. `src/cesium/README.md` content is a deliberate marker file, fully written.

**Type consistency:** `useCesiumViewer` returns `{ viewer, init, destroy }` in Task 3 Step 1; consumed as `{ init, destroy }` in Step 2 — names match. `useOceanStore` ref names (`windX/windY/choppiness/size`) defined once in Task 2. `shallowRef` used per Global Constraints. Build scripts (`dev/build/preview`) defined in Task 1 and referenced consistently in later verification steps.
