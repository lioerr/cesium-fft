import { defineStore } from 'pinia'
import { ref } from 'vue'

// Lighting/time environment, distinct from the wave-sim parameters in the
// ocean store. Drives the Cesium clock via useSunClock.
export const useEnvironmentStore = defineStore('environment', () => {
  const timeOfDayHours = ref(14) // 0–24, local solar time at the patch
  const sunAnimating = ref(false)

  return { timeOfDayHours, sunAnimating }
})
