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
