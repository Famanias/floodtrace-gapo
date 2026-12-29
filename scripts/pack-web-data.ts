/**
 * Packs the data files that the 3D view reads into dist/web/data, small enough to open on a phone.
 * Run by `npm run build:web`. src/data/fetchData.ts unpacks them again.
 *
 * Everything keeps its values except two things: heights are rounded to 2 cm, and only some trees are kept.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { packHeights, type PackIndex, type PackedFile } from '../src/data/fetchData';
import type { VegetationTile } from '../spike/vegetation';

const IN = 'public/data';
const OUT = process.argv[2] ?? 'dist/web/data';
const HEIGHT_STEP_M = 0.02;
const TREE_STRIDE = 6;

const read = (path: string) => readFileSync(`${IN}/${path}`);
const json = <T>(path: string) => JSON.parse(read(path).toString('utf8')) as T;
const index: PackIndex = {};

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

function write(path: string, bytes: Uint8Array, extra: Partial<PackedFile> = {}): void {
  const file = `${path.replace(/[/.]/g, '-')}.txt`;
  // As text, because some hosts for small pages refuse to serve binary files.
  const packed = Buffer.from(extra.raw ? bytes : gzipSync(bytes, { level: 9 })).toString('base64');
  writeFileSync(`${OUT}/${file}`, packed);
  index[path] = { file, bytes: packed.length, ...extra };
}

function writeHeights(path: string, as: 'u16' | 'f32', width: number): void {
  const bytes = read(path);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer;
  if (as === 'u16') {
    write(path, packHeights(new Uint16Array(buffer), width), { heights: { width, as, scale: 1, offset: 0 } });
    return;
  }
  const heights = new Float32Array(buffer);
  const offset = Math.floor(heights.reduce((low, value) => Math.min(low, value), Infinity));
  const steps = Uint16Array.from(heights, (value) => Math.round((value - offset) / HEIGHT_STEP_M));
  write(path, packHeights(steps, width), { heights: { width, as, scale: HEIGHT_STEP_M, offset } });
}

/** The share of trees kept in a tile. Each tile's trees are in random order, so its first ones are a fair sample. */
function treeShare(tile: VegetationTile): number {
  const distance = Math.hypot((tile.minX + tile.maxX) / 2, (tile.minZ + tile.maxZ) / 2);
  return distance < 3500 ? 0.45 : distance < 7000 ? 0.15 : 0.05;
}

function writeTrees(): number {
  const tiles = json<VegetationTile[]>('vegetation/index.json');
  const bytes = read('vegetation/trees.f32');
  const all = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer);
  const kept: number[] = [];
  const thinned = tiles.map((tile) => {
    const start = kept.length / TREE_STRIDE;
    const count = Math.ceil(tile.count * treeShare(tile));
    for (let i = tile.start * TREE_STRIDE; i < (tile.start + count) * TREE_STRIDE; i++) kept.push(all[i]!);
    return { ...tile, start, count };
  });
  write('vegetation/index.json', Buffer.from(JSON.stringify(thinned)));
  write('vegetation/trees.f32', new Uint8Array(Float32Array.from(kept).buffer));
  return kept.length / TREE_STRIDE;
}

const grid = json<{ width: number }>('grid.json');
const city = json<{ size: number }>('terrain/city.json');
const storms = json<{ id: string }[]>('flood/index.json');

for (const path of [
  'grid.json', 'landmarks.json', 'osm/roads.geojson', 'osm/piers.geojson', 'hydro/streams.geojson', 'hydro/basins.json',
  'terrain/city.json', 'terrain/city-channel.u8', 'terrain/city-water.f32', 'terrain/shore.bin', 'terrain/river-walls.json', 'terrain/landcover.u8', 'terrain/sea.u8',
  'buildings/osm.json', 'buildings/osm.bin', 'buildings/ml.json', 'buildings/ml.bin', 'flood/index.json',
  ...storms.map(({ id }) => `flood/${id}.json`),
]) write(path, read(path));
for (const path of ['flood/cells.bin', ...storms.map(({ id }) => `flood/${id}.bin`)]) write(path, read(path), { raw: true });
writeHeights('terrain/city-height.u16', 'u16', city.size);
writeHeights('terrain/height.f32', 'f32', grid.width);
writeHeights('terrain/ground.f32', 'f32', grid.width);
const trees = writeTrees();
writeFileSync(`${OUT}/index.json`, JSON.stringify(index));

const total = Object.values(index).reduce((sum, { bytes }) => sum + bytes, 0);
console.log(`${Object.keys(index).length} files, ${(total / 1e6).toFixed(1)} MB, ${trees.toLocaleString('en')} trees`);
