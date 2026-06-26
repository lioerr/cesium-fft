<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import type { Viewer } from 'cesium';
import { storeToRefs } from 'pinia';
import type { OceanSimulator } from '../cesium/ocean/OceanSimulator';
import type { GlobalOcean } from '../cesium/ocean/GlobalOcean';
import { useOceanStore } from '../stores/ocean';
import { useEnvironmentStore } from '../stores/environment';
import { PREVIEW_SIZE } from '../cesium/ocean/constants';

const props = defineProps<{
  viewer: Viewer;
  simulator: OceanSimulator | null;
  error: string | null;
  globalOcean: GlobalOcean | null;
}>();
const canvas = ref<HTMLCanvasElement | null>(null);
const normalCanvas = ref<HTMLCanvasElement | null>(null);

const store = useOceanStore();
const { windSpeed, windDirectionDeg, choppiness, size } = storeToRefs(store);

const envStore = useEnvironmentStore();
const { timeOfDayHours, sunAnimating } = storeToRefs(envStore);

const lodDebug = ref(false);
const tileCount = ref(0);
function toggleLodDebug() {
  props.globalOcean?.setDebugMode(lodDebug.value);
}

let removeListener: (() => void) | null = null;

onMounted(() => {
  const sim = props.simulator;
  const el = canvas.value;
  const normalEl = normalCanvas.value;
  if (!sim || !el || !normalEl) {
    return;
  }
  const ctx = el.getContext('2d')!;
  const image = ctx.createImageData(PREVIEW_SIZE, PREVIEW_SIZE);

  const normalCtx = normalEl.getContext('2d')!;
  const normalImage = normalCtx.createImageData(PREVIEW_SIZE, PREVIEW_SIZE);

  // Draw the latest readback after each Cesium render. WebGL rows are bottom-up;
  // flip vertically into the top-down ImageData.
  removeListener = props.viewer.scene.postRender.addEventListener(() => {
    tileCount.value = props.globalOcean ? props.globalOcean.visibleTileCount : 0;
    if (!props.simulator || props.simulator.isDestroyed()) {
      return;
    }
    const pixels = props.simulator.renderPreview();
    for (let row = 0; row < PREVIEW_SIZE; row++) {
      const src = (PREVIEW_SIZE - 1 - row) * PREVIEW_SIZE * 4;
      const dst = row * PREVIEW_SIZE * 4;
      image.data.set(pixels.subarray(src, src + PREVIEW_SIZE * 4), dst);
    }
    ctx.putImageData(image, 0, 0);

    const normalPixels = props.simulator.renderNormalPreview();
    for (let row = 0; row < PREVIEW_SIZE; row++) {
      const src = (PREVIEW_SIZE - 1 - row) * PREVIEW_SIZE * 4;
      const dst = row * PREVIEW_SIZE * 4;
      normalImage.data.set(normalPixels.subarray(src, src + PREVIEW_SIZE * 4), dst);
    }
    normalCtx.putImageData(normalImage, 0, 0);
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
    <p v-if="props.error" class="ocean-debug__error">{{ props.error }}</p>
    <template v-else>
      <p class="ocean-debug__label">Displacement</p>
      <canvas
        ref="canvas"
        :width="PREVIEW_SIZE"
        :height="PREVIEW_SIZE"
        class="ocean-debug__canvas"
      ></canvas>
      <p class="ocean-debug__label">Normal</p>
      <canvas
        ref="normalCanvas"
        :width="PREVIEW_SIZE"
        :height="PREVIEW_SIZE"
        class="ocean-debug__canvas"
      ></canvas>
      <div class="ocean-debug__controls">
        <label>Wind dir {{ windDirectionDeg.toFixed(0) }}°
          <input type="range" min="0" max="360" step="5" v-model.number="windDirectionDeg" />
        </label>
        <label>Wind speed {{ windSpeed.toFixed(1) }}
          <input type="range" min="0" max="30" step="0.5" v-model.number="windSpeed" />
        </label>
        <label>Chop {{ choppiness.toFixed(1) }}
          <input type="range" min="0" max="2.5" step="0.1" v-model.number="choppiness" />
        </label>
        <label>Size {{ size.toFixed(0) }}
          <input type="range" min="100" max="1000" step="10" v-model.number="size" />
        </label>
        <label>Time {{ timeOfDayHours.toFixed(1) }}h
          <input type="range" min="0" max="24" step="0.1" v-model.number="timeOfDayHours" />
        </label>
        <label class="ocean-debug__check">
          <input type="checkbox" v-model="sunAnimating" /> Animate sun
        </label>
        <label class="ocean-debug__check">
          <input type="checkbox" v-model="lodDebug" @change="toggleLodDebug" /> LOD debug
        </label>
        <p class="ocean-debug__label">Tiles: {{ tileCount }}</p>
      </div>
    </template>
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

  &__label {
    margin: 4px 0 2px;
    color: #fff;
    font: 11px/1 sans-serif;
    text-align: center;
  }

  &__error {
    max-width: 200px;
    margin: 0;
    color: #ff8a80;
    font: 12px/1.4 sans-serif;
  }

  &__controls {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 6px;

    label {
      color: #fff;
      font: 12px/1 sans-serif;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
  }
}
</style>
