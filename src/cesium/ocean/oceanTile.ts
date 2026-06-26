import { BoundingSphere, Cartesian3 } from 'cesium';
import {
  A_OVER_B_SQ,
  EARTH_RADIUS,
  SEA_LEVEL_OFFSET,
  SKIRT_ERROR_FACTOR,
  TILE_RESOLUTION,
} from './globalOceanConfig';

// Cube faces: vertex direction = normalize(forward + s*right + t*up), s,t in [-1,1].
const FACES = [
  { forward: [1, 0, 0], right: [0, 0, -1], up: [0, 1, 0] }, // +X
  { forward: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] }, // -X
  { forward: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] }, // +Y
  { forward: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1] }, // -Y
  { forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] }, // +Z
  { forward: [0, 0, -1], right: [-1, 0, 0], up: [0, 1, 0] }, // -Z
];

export function tileKey(face: number, level: number, i: number, j: number): string {
  return `${face}-${level}-${i}-${j}`;
}

interface STRange {
  s0: number;
  s1: number;
  t0: number;
  t1: number;
}

function tileRange(level: number, i: number, j: number): STRange {
  const tiles = 2 ** level;
  const cell = 2 / tiles;
  return { s0: -1 + i * cell, s1: -1 + (i + 1) * cell, t0: -1 + j * cell, t1: -1 + (j + 1) * cell };
}

/** Cube-face (s,t) -> ECEF position on the ellipsoid at SEA_LEVEL_OFFSET. */
function stToEcef(face: number, s: number, t: number, result: Cartesian3): Cartesian3 {
  const f = FACES[face];
  const dx = f.forward[0] + s * f.right[0] + t * f.up[0];
  const dy = f.forward[1] + s * f.right[1] + t * f.up[1];
  const dz = f.forward[2] + s * f.right[2] + t * f.up[2];
  const len = Math.hypot(dx, dy, dz);
  const nx = dx / len;
  const ny = dy / len;
  const nz = dz / len;
  const lon = Math.atan2(ny, nx);
  const lat = Math.atan2(A_OVER_B_SQ * nz, Math.hypot(nx, ny));
  return Cartesian3.fromRadians(lon, lat, SEA_LEVEL_OFFSET, undefined, result);
}

/** World edge length of the tile (corner to corner along t0). */
function tileEdgeLength(face: number, r: STRange): number {
  const a = stToEcef(face, r.s0, r.t0, new Cartesian3());
  const b = stToEcef(face, r.s1, r.t0, new Cartesian3());
  return Cartesian3.distance(a, b);
}

function geometricErrorFor(edge: number): number {
  const cellArc = edge / (TILE_RESOLUTION - 1);
  return (cellArc * cellArc) / (8 * EARTH_RADIUS);
}

/**
 * Conservative bounds + geometric error WITHOUT building the full mesh.
 * 9 surface samples (corners + edge mids + centre) give the curvature bulge;
 * the radius is padded by the skirt depth so the sphere also covers the skirt.
 */
export function buildTileBounds(
  face: number,
  level: number,
  i: number,
  j: number,
): { boundingSphere: BoundingSphere; geometricError: number } {
  const r = tileRange(level, i, j);
  const sm = (r.s0 + r.s1) / 2;
  const tm = (r.t0 + r.t1) / 2;
  const pts = [
    stToEcef(face, r.s0, r.t0, new Cartesian3()),
    stToEcef(face, r.s1, r.t0, new Cartesian3()),
    stToEcef(face, r.s0, r.t1, new Cartesian3()),
    stToEcef(face, r.s1, r.t1, new Cartesian3()),
    stToEcef(face, sm, r.t0, new Cartesian3()),
    stToEcef(face, sm, r.t1, new Cartesian3()),
    stToEcef(face, r.s0, tm, new Cartesian3()),
    stToEcef(face, r.s1, tm, new Cartesian3()),
    stToEcef(face, sm, tm, new Cartesian3()),
  ];
  const boundingSphere = BoundingSphere.fromPoints(pts);
  const edge = Cartesian3.distance(pts[0], pts[1]);
  const geometricError = geometricErrorFor(edge);
  boundingSphere.radius += SKIRT_ERROR_FACTOR * geometricError + edge * 0.01;
  return { boundingSphere, geometricError };
}

/** Full tile mesh: N×N curved grid + a skirt ring around the 4 edges. */
export function buildTileGeometry(
  face: number,
  level: number,
  i: number,
  j: number,
): { positions: Float32Array; indices: Uint32Array } {
  const n = TILE_RESOLUTION;
  const r = tileRange(level, i, j);
  const edge = tileEdgeLength(face, r);
  const skirtHeight = SKIRT_ERROR_FACTOR * geometricErrorFor(edge);

  const mainCount = n * n;
  const skirtCount = 4 * n;
  const positions = new Float32Array((mainCount + skirtCount) * 3);
  const mainTris = (n - 1) * (n - 1) * 2;
  const skirtTris = 4 * (n - 1) * 2;
  const indices = new Uint32Array((mainTris + skirtTris) * 3);

  const scratch = new Cartesian3();

  // Main grid. Vertex (a=s-index, b=t-index) at index b*n + a.
  for (let b = 0; b < n; b++) {
    const t = r.t0 + (b / (n - 1)) * (r.t1 - r.t0);
    for (let a = 0; a < n; a++) {
      const s = r.s0 + (a / (n - 1)) * (r.s1 - r.s0);
      stToEcef(face, s, t, scratch);
      const p = (b * n + a) * 3;
      positions[p] = scratch.x;
      positions[p + 1] = scratch.y;
      positions[p + 2] = scratch.z;
    }
  }

  // Skirt vertices: each edge's main vertices pushed toward the planet centre.
  // Edge order: 0 = bottom (b=0), 1 = top (b=n-1), 2 = left (a=0), 3 = right (a=n-1).
  const edgeMainIndex = (e: number, k: number): number => {
    if (e === 0) return k; // bottom row
    if (e === 1) return (n - 1) * n + k; // top row
    if (e === 2) return k * n; // left column
    return k * n + (n - 1); // right column
  };
  const skirtBase = mainCount;
  for (let e = 0; e < 4; e++) {
    for (let k = 0; k < n; k++) {
      const mi = edgeMainIndex(e, k);
      const mx = positions[mi * 3];
      const my = positions[mi * 3 + 1];
      const mz = positions[mi * 3 + 2];
      const len = Math.hypot(mx, my, mz);
      const si = (skirtBase + e * n + k) * 3;
      positions[si] = mx - (mx / len) * skirtHeight;
      positions[si + 1] = my - (my / len) * skirtHeight;
      positions[si + 2] = mz - (mz / len) * skirtHeight;
    }
  }

  // Main indices.
  let idx = 0;
  for (let b = 0; b < n - 1; b++) {
    for (let a = 0; a < n - 1; a++) {
      const v = b * n + a;
      indices[idx++] = v;
      indices[idx++] = v + n;
      indices[idx++] = v + 1;
      indices[idx++] = v + 1;
      indices[idx++] = v + n;
      indices[idx++] = v + n + 1;
    }
  }

  // Skirt indices (cull is disabled, so winding is irrelevant).
  for (let e = 0; e < 4; e++) {
    for (let k = 0; k < n - 1; k++) {
      const mA = edgeMainIndex(e, k);
      const mB = edgeMainIndex(e, k + 1);
      const sA = skirtBase + e * n + k;
      const sB = skirtBase + e * n + k + 1;
      indices[idx++] = mA;
      indices[idx++] = sA;
      indices[idx++] = mB;
      indices[idx++] = mB;
      indices[idx++] = sA;
      indices[idx++] = sB;
    }
  }

  return { positions, indices };
}
