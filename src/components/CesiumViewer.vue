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
