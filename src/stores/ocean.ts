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
