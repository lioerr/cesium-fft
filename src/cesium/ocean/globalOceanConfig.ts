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
