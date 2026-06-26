<script setup lang="ts">
import { ref } from 'vue';
import type { Viewer } from 'cesium';
import CesiumViewer from './components/CesiumViewer.vue';
import OceanScene from './components/OceanScene.vue';

const viewer = ref<Viewer | null>(null);
</script>

<template>
  <CesiumViewer @ready="(v: Viewer) => (viewer = v)" />
  <OceanScene v-if="viewer" :viewer="viewer" />
</template>
