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
