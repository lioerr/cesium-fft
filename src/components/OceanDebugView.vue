<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import type { Viewer } from 'cesium';
import { useOceanSimulator } from '../composables/useOceanSimulator';
import { PREVIEW_SIZE } from '../cesium/ocean/constants';

const props = defineProps<{ viewer: Viewer }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const normalCanvas = ref<HTMLCanvasElement | null>(null);
const { simulator, error } = useOceanSimulator(props.viewer);

let removeListener: (() => void) | null = null;

onMounted(() => {
  const sim = simulator.value;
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

    const normalPixels = simulator.value.renderNormalPreview();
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
    <p v-if="error" class="ocean-debug__error">{{ error }}</p>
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
}
</style>
