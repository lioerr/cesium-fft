// Offline: rasterize ocean.geojson into a global equirectangular water mask
// (sea = white, land = black). Run: npx tsx scripts/bake-global-ocean-mask.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { MASK_WIDTH, MASK_HEIGHT } from '../src/cesium/ocean/globalOceanConfig.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const GEOJSON_PATH = resolve(__dirname, '../../ocean.geojson');
const OUT_PATH = resolve(__dirname, '../src/assets/global-ocean-mask.png');
const W = MASK_WIDTH;
const H = MASK_HEIGHT;

function toPixel(lon, lat) {
  return [((lon + 180) / 360) * W, ((90 - lat) / 180) * H];
}

// Even-odd scanline fill of one polygon (outer + holes) using per-row buckets,
// so each edge only touches the rows in its y-span (avoids H × allEdges).
function fillPolygon(rings, mask) {
  const buckets = new Array(H);
  for (const ring of rings) {
    for (let k = 0; k < ring.length - 1; k++) {
      let [xa, ya] = ring[k];
      let [xb, yb] = ring[k + 1];
      if (ya === yb) continue;
      if (ya > yb) {
        const tx = xa, ty = ya;
        xa = xb; ya = yb; xb = tx; yb = ty;
      }
      const rowStart = Math.max(0, Math.ceil(ya - 0.5));
      const rowEnd = Math.min(H - 1, Math.floor(yb - 0.5));
      for (let row = rowStart; row <= rowEnd; row++) {
        const yc = row + 0.5;
        const x = xa + ((yc - ya) / (yb - ya)) * (xb - xa);
        (buckets[row] ?? (buckets[row] = [])).push(x);
      }
    }
  }
  for (let row = 0; row < H; row++) {
    const xs = buckets[row];
    if (!xs) continue;
    xs.sort((a, b) => a - b);
    const off = row * W;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xStart = Math.max(0, Math.ceil(xs[i] - 0.5));
      const xEnd = Math.min(W - 1, Math.floor(xs[i + 1] - 0.5));
      for (let x = xStart; x <= xEnd; x++) mask[off + x] = 255;
    }
  }
}

console.log('Reading', GEOJSON_PATH);
const geojson = JSON.parse(readFileSync(GEOJSON_PATH, 'utf8'));
const mask = new Uint8Array(W * H); // 0 = land

let polyCount = 0;
for (const feature of geojson.features) {
  const geom = feature.geometry;
  const polygons =
    geom.type === 'MultiPolygon'
      ? geom.coordinates
      : geom.type === 'Polygon'
        ? [geom.coordinates]
        : [];
  for (const polygon of polygons) {
    const rings = polygon.map((ring) => ring.map(([lon, lat]) => toPixel(lon, lat)));
    fillPolygon(rings, mask);
    polyCount++;
  }
}

let sea = 0;
for (let i = 0; i < mask.length; i++) if (mask[i]) sea++;
const seaPct = (sea / mask.length) * 100;
console.log(`Filled ${polyCount} ocean polygon(s); sea ${seaPct.toFixed(1)}% / land ${(100 - seaPct).toFixed(1)}% (equirect pixel area)`);
if (seaPct < 10 || seaPct > 95) {
  console.error('Mask looks degenerate (near single-colour) — check the mapping.');
  process.exit(1);
}

const png = new PNG({ width: W, height: H });
for (let i = 0; i < W * H; i++) {
  const v = mask[i];
  png.data[i * 4 + 0] = v;
  png.data[i * 4 + 1] = v;
  png.data[i * 4 + 2] = v;
  png.data[i * 4 + 3] = 255;
}
writeFileSync(OUT_PATH, PNG.sync.write(png));
console.log('Wrote', OUT_PATH);
