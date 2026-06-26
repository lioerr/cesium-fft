// Single source of truth for the global ocean shell + mask raster.
// Imported by BOTH the runtime (GlobalOcean) and the bake script
// (scripts/bake-global-ocean-mask.mjs).

/** Vertices per cube-face edge (6 faces, each N×N). */
export const CUBE_FACE_RESOLUTION = 128;

/** Equirectangular mask texture size. */
export const MASK_WIDTH = 8192;
export const MASK_HEIGHT = 4096;

/** Shell height above the ellipsoid (m); avoids z-fighting with globe imagery. */
export const SEA_LEVEL_OFFSET = 2.0;

/** WGS84 (a/b)^2 = (6378137 / 6356752.314245)^2, for geodetic latitude from ECEF. */
export const A_OVER_B_SQ = 1.0067394967422765;

/** Vertices per quadtree tile edge. */
export const TILE_RESOLUTION = 32;

/** Refine a tile when its geometric error projects to more than this many pixels. */
export const SSE_PIXEL_THRESHOLD = 3.0;

/** Hard cap on quadtree depth (safety; SSE normally stops sooner). */
export const MAX_LOD_LEVEL = 18;

/** Max cached (built) tiles before LRU eviction. */
export const TILE_CACHE_BUDGET = 600;

/** Skirt depth as a fraction of a tile's world edge length (hides LOD cracks). */
export const SKIRT_FRACTION = 0.05;

/** Conservative occluder radius for horizon culling (WGS84 polar radius, m). */
export const OCCLUDER_RADIUS = 6356752.3142;

/** WGS84 equatorial radius (m), for the geometric-error sagitta. */
export const EARTH_RADIUS = 6378137;
