/**
 * Ground textures made in code. Nothing here is a photo: every texel comes from the noise functions below.
 * All patterns repeat seamlessly, so one small texture can cover the whole city.
 */

export const DETAIL_SIZE = 512;

/** Channels of the canopy texture. */
export interface CanopyTexel {
  height: number;
  slopeX: number;
  slopeZ: number;
  tint: number;
}

function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}

function wrap(value: number, period: number): number {
  return ((value % period) + period) % period;
}

/** Value noise that repeats every `period` lattice cells. */
export function tileNoise(x: number, y: number, period: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const x0 = wrap(ix, period);
  const x1 = wrap(ix + 1, period);
  const y0 = wrap(iy, period);
  const y1 = wrap(iy + 1, period);
  const top = hash(x0, y0, seed) * (1 - ux) + hash(x1, y0, seed) * ux;
  const bottom = hash(x0, y1, seed) * (1 - ux) + hash(x1, y1, seed) * ux;
  return top * (1 - uy) + bottom * uy;
}

/** Several octaves of tileNoise. u and v run from 0 to 1 across one repeat. */
export function tileFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let weight = 0;
  let amplitude = 1;
  let period = basePeriod;
  for (let octave = 0; octave < octaves; octave++) {
    sum += tileNoise(u * period, v * period, period, seed + octave * 17) * amplitude;
    weight += amplitude;
    amplitude *= 0.5;
    period *= 2;
  }
  return sum / weight;
}

/** Distances to the two nearest jittered points, and the id of the nearest. Repeats every `period` cells. */
export function tileCells(x: number, y: number, period: number, seed: number): { f1: number; f2: number; id: number } {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let f1 = Infinity;
  let f2 = Infinity;
  let id = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = wrap(ix + dx, period);
      const cy = wrap(iy + dy, period);
      const px = ix + dx + 0.1 + 0.8 * hash(cx, cy, seed);
      const py = iy + dy + 0.1 + 0.8 * hash(cx, cy, seed + 1);
      const d = Math.hypot(px - x, py - y);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = hash(cx, cy, seed + 2);
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return { f1, f2, id };
}

function toByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value * 255)));
}

/** Stretch a channel so that its 1st to 99th percentile fills 0..1, which keeps the shader thresholds meaningful. */
export function normalizeChannel(values: Float32Array): Float32Array {
  const sorted = Float32Array.from(values).sort();
  const low = sorted[Math.floor(sorted.length * 0.01)] ?? 0;
  const high = sorted[Math.floor(sorted.length * 0.99)] ?? 1;
  const span = high - low || 1;
  return values.map((value) => Math.max(0, Math.min(1, (value - low) / span)));
}

const CROWNS_PER_TILE = 15;

/**
 * Tree crowns seen from above: R crown height, G and B its slope (0.5 is flat), A a random tint per crown.
 * Crowns differ in size and have lumpy leaves, so forest far from the 3D trees still reads as forest.
 */
export function buildCanopyTexture(size = DETAIL_SIZE): Uint8Array {
  const heights = new Float32Array(size * size);
  const tints = new Float32Array(size * size);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const u = col / size;
      const v = row / size;
      const wobbleX = (tileFbm(u, v, 24, 2, 31) - 0.5) * 0.7;
      const wobbleY = (tileFbm(u, v, 24, 2, 57) - 0.5) * 0.7;
      const cell = tileCells(u * CROWNS_PER_TILE + wobbleX, v * CROWNS_PER_TILE + wobbleY, CROWNS_PER_TILE, 5);
      const radius = 0.55 + cell.id * 0.4;
      const dome = Math.sqrt(Math.max(0, 1 - (cell.f1 / radius) ** 2));
      const leaves = tileFbm(u, v, 48, 3, 91);
      const i = row * size + col;
      heights[i] = Math.min(1, dome * (0.55 + 0.35 * cell.id) + leaves * 0.28);
      tints[i] = cell.id;
    }
  }
  const out = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const at = (r: number, c: number) => heights[wrap(r, size) * size + wrap(c, size)] ?? 0;
      const i = row * size + col;
      out[i * 4] = toByte(heights[i] ?? 0);
      out[i * 4 + 1] = toByte(0.5 + (at(row, col - 1) - at(row, col + 1)) * 1.6);
      out[i * 4 + 2] = toByte(0.5 + (at(row - 1, col) - at(row + 1, col)) * 1.6);
      out[i * 4 + 3] = toByte(tints[i] ?? 0);
    }
  }
  return out;
}

const SLABS_PER_TILE = 8;
const CRACK_CELLS = 7;

/** R soft clouds, G fine grain, B concrete (dark joints and cracks), A grass tufts and pebbles. */
export function buildDetailTexture(size = DETAIL_SIZE): Uint8Array {
  const count = size * size;
  const clouds = new Float32Array(count);
  const grain = new Float32Array(count);
  const concrete = new Float32Array(count);
  const tufts = new Float32Array(count);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const u = col / size;
      const v = row / size;
      const i = row * size + col;
      clouds[i] = tileFbm(u, v, 4, 5, 11);
      grain[i] = tileFbm(u, v, 64, 3, 23);

      const slabX = wrap(u * SLABS_PER_TILE, 1);
      const slabY = wrap(v * SLABS_PER_TILE, 1);
      const joint = Math.min(slabX, 1 - slabX, slabY, 1 - slabY);
      const jointLine = 1 - Math.min(1, joint / 0.02);
      const wobble = (tileFbm(u, v, 16, 3, 71) - 0.5) * 0.9;
      const crackCell = tileCells(u * CRACK_CELLS + wobble, v * CRACK_CELLS - wobble, CRACK_CELLS, 83);
      const cracked = Math.max(0, Math.min(1, (tileFbm(u, v, 5, 2, 97) - 0.5) * 6));
      const crackLine = (1 - Math.min(1, (crackCell.f2 - crackCell.f1) / 0.035)) * cracked;
      const slabTone = hash(Math.floor(u * SLABS_PER_TILE), Math.floor(v * SLABS_PER_TILE), 101);
      concrete[i] = 0.62 + slabTone * 0.3 - jointLine * 0.4 - crackLine * 0.45;

      const tuft = tileCells(u * 44, v * 44, 44, 131);
      tufts[i] = Math.max(0, 1 - tuft.f1 * 1.25) * (0.5 + 0.5 * tuft.id);
    }
  }
  const r = normalizeChannel(clouds);
  const g = normalizeChannel(grain);
  const a = normalizeChannel(tufts);
  const out = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    out[i * 4] = toByte(r[i] ?? 0);
    out[i * 4 + 1] = toByte(g[i] ?? 0);
    out[i * 4 + 2] = toByte(concrete[i] ?? 0);
    out[i * 4 + 3] = toByte(a[i] ?? 0);
  }
  return out;
}
