// Single source of truth for the ocean patch geometry and mask raster.
// Imported by BOTH the runtime (OceanSurface) and the offline bake script
// (scripts/bake-ocean-mask.mjs). Do not duplicate these values elsewhere.

/** Patch centre longitude (degrees), off the San Francisco coast. */
export const ORIGIN_LON = -122.5;

/** Patch centre latitude (degrees). */
export const ORIGIN_LAT = 37.8;

/** Side length of the square patch, in metres. */
export const PATCH_SIZE = 6000;

/** Number of grid vertices per side (so PATCH_SIZE / (N-1) metres apart). */
export const GEOMETRY_RESOLUTION = 512;

/** Pixel resolution of the baked coastline mask (square). */
export const MASK_RESOLUTION = 2048;

/** WGS84 equatorial radius (m), used for the flat-earth lon/lat <-> metre map. */
export const EARTH_RADIUS = 6378137;
