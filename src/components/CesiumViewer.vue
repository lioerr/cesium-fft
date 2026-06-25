<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import * as Cesium from 'cesium'
import { useCesiumViewer } from '../composables/useCesiumViewer'

const container = ref<HTMLElement | null>(null)
const { viewer, init, destroy } = useCesiumViewer(container)

const emit = defineEmits<{ ready: [viewer: Cesium.Viewer] }>()

onMounted(() => {
  init()
  if (viewer.value) {
    emit('ready', viewer.value)
  }
})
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
