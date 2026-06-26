// Offline: rasterize the SF coastline from ocean.geojson into a patch-aligned
// mask PNG (sea = white, land = black). Run: node scripts/bake-ocean-mask.mjs
// Imports the SAME patch constants the runtime uses, so the mask aligns exactly.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { PNG } from 'pngjs';
import {
  ORIGIN_LON,
  ORIGIN_LAT,
  PATCH_SIZE,
  MASK_RESOLUTION,
  EARTH_RADIUS,
} from '../src/cesium/ocean/oceanPatch.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const GEOJSON_PATH = resolve(__dirname, '../../ocean.geojson');
const OUT_PATH = resolve(__dirname, '../src/assets/sf-ocean-mask.png');

const N = MASK_RESOLUTION;
const DEG2RAD = Math.PI / 180;
const cosLat = Math.cos(ORIGIN_LAT * DEG2RAD);

// Patch lon/lat bbox (with margin) for cheap polygon culling.
const half = PATCH_SIZE / 2;
const dLat = half / EARTH_RADIUS / DEG2RAD;
const dLon = half / (EARTH_RADIUS * cosLat) / DEG2RAD;
const margin = 1.3;
const lonMin = ORIGIN_LON - dLon * margin;
const lonMax = ORIGIN_LON + dLon * margin;
const latMin = ORIGIN_LAT - dLat * margin;
const latMax = ORIGIN_LAT + dLat * margin;

function toPixel(lon, lat) {
  const east = (lon - ORIGIN_LON) * cosLat * DEG2RAD * EARTH_RADIUS;
  const north = (lat - ORIGIN_LAT) * DEG2RAD * EARTH_RADIUS;
  const u = east / PATCH_SIZE + 0.5;
  const v = north / PATCH_SIZE + 0.5;
  // North-up image: row 0 = top = max north.
  return [u * N, (1 - v) * N];
}

// Even-odd scanline fill of one polygon (outer ring + hole rings) into mask.
function fillPolygon(rings, mask) {
  for (let y = 0; y < N; y++) {
    const yc = y + 0.5;
    const xs = [];
    for (const ring of rings) {
      for (let k = 0; k < ring.length - 1; k++) {
        const [x1, y1] = ring[k];
        const [x2, y2] = ring[k + 1];
        if (y1 === y2) continue;
        if ((yc >= y1 && yc < y2) || (yc >= y2 && yc < y1)) {
          xs.push(x1 + ((yc - y1) / (y2 - y1)) * (x2 - x1));
        }
      }
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xStart = Math.max(0, Math.ceil(xs[i] - 0.5));
      const xEnd = Math.min(N - 1, Math.floor(xs[i + 1] - 0.5));
      for (let x = xStart; x <= xEnd; x++) mask[y * N + x] = 255;
    }
  }
}

function ringBboxIntersects(ring) {
  let loMin = Infinity, loMax = -Infinity, laMin = Infinity, laMax = -Infinity;
  for (const [lon, lat] of ring) {
    if (lon < loMin) loMin = lon;
    if (lon > loMax) loMax = lon;
    if (lat < laMin) laMin = lat;
    if (lat > laMax) laMax = lat;
  }
  return loMax >= lonMin && loMin <= lonMax && laMax >= latMin && laMin <= latMax;
}

console.log('Reading', GEOJSON_PATH);
const geojson = JSON.parse(readFileSync(GEOJSON_PATH, 'utf8'));
const mask = new Uint8Array(N * N); // 0 = land

let filled = 0;
for (const feature of geojson.features) {
  const geom = feature.geometry;
  const polygons =
    geom.type === 'MultiPolygon'
      ? geom.coordinates
      : geom.type === 'Polygon'
        ? [geom.coordinates]
        : [];
  for (const polygon of polygons) {
    const outer = polygon[0];
    if (!ringBboxIntersects(outer)) continue;
    const rings = polygon.map((ring) => ring.map(([lon, lat]) => toPixel(lon, lat)));
    fillPolygon(rings, mask);
    filled++;
  }
}
console.log('Rasterized', filled, 'ocean polygon(s) intersecting the patch.');

const png = new PNG({ width: N, height: N });
for (let i = 0; i < N * N; i++) {
  const v = mask[i];
  png.data[i * 4 + 0] = v;
  png.data[i * 4 + 1] = v;
  png.data[i * 4 + 2] = v;
  png.data[i * 4 + 3] = 255;
}
writeFileSync(OUT_PATH, PNG.sync.write(png));
console.log('Wrote', OUT_PATH);
