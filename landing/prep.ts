/** Packs the part of public/data that the landing page draws into one gzip file. Run by build.ts. */
import { parseFootprints, type Footprint } from '../src/city/buildingData';
import { LANDMARK_OSM_IDS } from '../src/city/landmarks/index';
import { buildWaterMesh, waterLevels } from '../src/city/flood/surface';
import { applyShore, createGround, decodeCityHeights, parseCityHeader } from '../src/geo/ground';
import { parseGrid, sceneToGrid } from '../src/geo/grid';
import { lngLatToScene } from '../src/geo/projection';
import { decodeCells, decodeFrames, type FloodRun } from '../src/hydrology/floodRun';
import { BLOCK, FINE, FINE_STEP, FLOOD_CELLS, HEIGHT_OFFSET, HEIGHT_SCALE, SANTA_RITA, type PackHeader, type StormFacts } from './src/block';

const DATA = new URL('../public/data/', import.meta.url).pathname;
const file = (path: string) => Bun.file(DATA + path);
const inside = (x: number, z: number, margin = 0) =>
  x > BLOCK.x0 + margin && x < BLOCK.x0 + BLOCK.size - margin && z > BLOCK.z0 + margin && z < BLOCK.z0 + BLOCK.size - margin;

const STORMS: Array<[id: string, name: string, when: string]> = [
  ['pedring-2011', 'Pedring', 'September 2011'],
  ['monsoon-2013', 'Habagat', 'September 2013'],
  ['carina-2024', 'Carina', 'July 2024'],
  ['cloudburst-2025', 'Cloudburst', '17 June 2025'],
  ['monsoon-2026-08-17', 'Habagat', '17 August 2026'],
  ['monsoon-2026-08-28', 'Habagat', '28 August 2026'],
];
/** Frames of the 28 August run that scrolling moves through: half hours 22 to 58, one every hour. */
const RIVER_FRAMES = Array.from({ length: 19 }, (_, i) => 20 + i * 2);

type Typed = Uint8Array | Int8Array | Uint16Array | Int16Array;
const TYPE = (a: Typed) => (a instanceof Uint8Array ? 'u8' : a instanceof Int8Array ? 'i8' : a instanceof Uint16Array ? 'u16' : 'i16');

export async function pack(): Promise<Uint8Array> {
  const grid = parseGrid(await file('grid.json').json());
  const header = parseCityHeader(await file('terrain/city.json').json());
  const f32 = async (path: string) => new Float32Array(await file(path).arrayBuffer());
  const u8 = async (path: string) => new Uint8Array(await file(path).arrayBuffer());
  const heights = decodeCityHeights(header, await file('terrain/city-height.u16').arrayBuffer());
  const channel = await u8('terrain/city-channel.u8');
  const shore = applyShore(await file('terrain/shore.bin').arrayBuffer(), await f32('terrain/ground.f32'), await u8('terrain/sea.u8'));
  const ground = createGround(grid, shore.heights, { header, heights, channel });
  const landcover = await u8('terrain/landcover.u8');
  const arrays: Record<string, Typed> = {};

  // Heights, the river mask and the sea.
  const cityX = header.west - grid.originE;
  const cityZ = grid.originN - header.north;
  const riverLevel = new Map<number, number>();
  const water = await f32('terrain/city-water.f32');
  for (let i = 0; i < water.length; i += 7) riverLevel.set(water[i + 1]! * 4096 + water[i]!, water[i + 2]!);
  const fine = new Uint16Array(FINE * FINE);
  const mask = new Uint8Array(FINE * FINE);
  const river = new Uint16Array(FINE * FINE);
  for (let r = 0; r < FINE; r++) for (let c = 0; c < FINE; c++) {
    const x = BLOCK.x0 + c * FINE_STEP;
    const z = BLOCK.z0 + r * FINE_STEP;
    const i = r * FINE + c;
    // Hills keep steps of 16 cm, which no one can see. The flat city keeps every centimetre, because water does.
    const step = ground.sample(x, z) > 24 ? 16 : 1;
    fine[i] = Math.round((ground.sample(x, z) + HEIGHT_OFFSET) / HEIGHT_SCALE / step) * step;
    const cell = sceneToGrid(grid, x, z);
    const isSea = shore.sea![Math.round(cell.row) * grid.width + Math.round(cell.col)]! > 0 && ground.sample(x, z) < 0;
    const near = ground.channelAt(x, z);
    mask[i] = isSea ? 255 : near >= 190 ? 200 : near > 0 ? 100 : 0;
    const col = Math.round((x - cityX) / header.cellSize);
    const row = Math.round((z - cityZ) / header.cellSize);
    let level: number | undefined;
    for (const [dr, dc] of [[0, 0], [0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const) level ??= riverLevel.get((row + dr) * 4096 + col + dc);
    if (level !== undefined && near >= 190) river[i] = Math.round((level + HEIGHT_OFFSET) / HEIGHT_SCALE);
  }
  // Every value as the change from the one before it, which packs far better.
  const rows = (a: Uint16Array) => a.map((v, i) => (i % FINE === 0 ? v - (i ? a[i - FINE]! : 0) : v - a[i - 1]!) & 0xffff);
  arrays.height = rows(fine);
  arrays.mask = mask;
  arrays.river = rows(river);

  const cover = new Uint8Array(FLOOD_CELLS * FLOOD_CELLS);
  const col0 = Math.floor(sceneToGrid(grid, BLOCK.x0, BLOCK.z0).col);
  const row0 = Math.floor(sceneToGrid(grid, BLOCK.x0, BLOCK.z0).row);
  const barangay = await u8('hydro/barangay.u8');
  const where = new Uint8Array(FLOOD_CELLS * FLOOD_CELLS);
  for (let r = 0; r < FLOOD_CELLS; r++) for (let c = 0; c < FLOOD_CELLS; c++) {
    cover[r * FLOOD_CELLS + c] = landcover[(row0 + r) * grid.width + col0 + c]!;
    where[r * FLOOD_CELLS + c] = barangay[(row0 + r) * grid.width + col0 + c]!;
  }
  arrays.cover = cover;
  arrays.barangay = where;
  const floodOrigin: [number, number] = [grid.west + (col0 + 0.5) * 30 - grid.originE, grid.originN - (grid.north - (row0 + 0.5) * 30)];

  // Buildings that the landmarks do not replace.
  const prints: Footprint[] = [];
  for (const set of ['osm', 'ml']) {
    for (const print of parseFootprints(await file(`buildings/${set}.json`).json(), await file(`buildings/${set}.bin`).arrayBuffer())) {
      if (LANDMARK_OSM_IDS.has(print.id)) continue;
      let ok = true;
      for (let i = 0; i < print.outer.length; i += 2) ok &&= inside(print.outer[i]!, print.outer[i + 1]!, 4);
      if (ok) prints.push(print);
    }
  }
  // Neighbours in the list are neighbours in the city, so that the list can be cut into squares.
  const square = (p: Footprint) => Math.floor((p.outer[1]! - BLOCK.z0) / 250) * 100 + Math.floor((p.outer[0]! - BLOCK.x0) / 250);
  prints.sort((a, b) => square(a) - square(b));
  const start: number[] = [];
  const shape: number[] = [];
  const about: number[] = [];
  const tall: number[] = [];
  for (const { outer, kind, heightM } of prints) {
    const flat = Array.from(outer);
    start.push(Math.round((flat[0]! - BLOCK.x0) * 10), Math.round((flat[1]! - BLOCK.z0) * 10));
    about.push(flat.length / 2, ['other', 'house', 'commercial', 'industrial', 'school', 'church', 'canopy', 'tank', 'civic', 'apartments'].indexOf(kind));
    tall.push(Math.round(heightM * 10));
    let [px, pz] = [Math.round(flat[0]! * 10), Math.round(flat[1]! * 10)];
    for (let i = 2; i < flat.length; i += 2) {
      const [x, z] = [Math.round(flat[i]! * 10), Math.round(flat[i + 1]! * 10)];
      shape.push(x - px, z - pz);
      [px, pz] = [x, z];
    }
  }
  arrays.buildingStart = Uint16Array.from(start);
  arrays.buildingShape = Int16Array.from(shape);
  arrays.buildingAbout = Uint8Array.from(about);
  arrays.buildingTall = Uint16Array.from(tall);

  // Roads, and the stretches of them that cross water.
  const wet = (x: number, z: number) => ground.channelAt(x, z) >= 185 || ground.sample(x, z) < 0.1;
  const roads = await file('osm/roads.geojson').json() as { features: Array<{ properties: { road_class: string; width?: number }; geometry: { coordinates: Array<[number, number]> } }> };
  const roadAbout: number[] = [];
  const roadPoints: number[] = [];
  const bridges: number[] = [];
  for (const { properties, geometry } of roads.features) {
    const kind = ['major', 'minor', 'local'].indexOf(properties.road_class);
    const width = properties.width ?? [9.5, 6.5, 4.5][kind]!;
    const line = geometry.coordinates.map((p) => lngLatToScene(p));
    let run: number[] = [];
    const flush = () => {
      if (run.length >= 4) { roadAbout.push(run.length / 2, kind, Math.round(width * 10)); roadPoints.push(...run); }
      run = [];
    };
    for (const [x, , z] of line) {
      if (inside(x, z)) run.push(Math.round((x - BLOCK.x0) * 10), Math.round((z - BLOCK.z0) * 10));
      else flush();
    }
    flush();
    // Walk along it to find the crossings.
    const at: Array<[number, number]> = [];
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, b] = [line[i]!, line[i + 1]!];
      const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 3));
      for (let k = 0; k < n; k++) at.push([a[0] + ((b[0] - a[0]) * k) / n, a[2] + ((b[2] - a[2]) * k) / n]);
    }
    for (let i = 0; i < at.length; i++) {
      if (!wet(...at[i]!) || !inside(...at[i]!, 30)) continue;
      let end = i;
      while (end + 1 < at.length && wet(...at[end + 1]!)) end++;
      const [from, to] = [at[Math.max(0, i - 4)]!, at[Math.min(at.length - 1, end + 4)]!];
      const span = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (span > 16 && span < 260 && end - i > 2) bridges.push(...[from[0] - BLOCK.x0, from[1] - BLOCK.z0, to[0] - BLOCK.x0, to[1] - BLOCK.z0].map((v) => Math.round(v * 10)), Math.round(width * 10));
      i = end;
    }
  }
  arrays.roadAbout = Uint8Array.from(roadAbout);
  arrays.roadPoints = Uint16Array.from(roadPoints);
  arrays.bridges = Uint16Array.from(bridges);

  const trees = await f32('vegetation/trees.f32');
  const kept: number[] = [];
  for (let i = 0; i < trees.length; i += 6) {
    const [x, z] = [trees[i]!, trees[i + 2]!];
    if (inside(x, z, 6) && !wet(x, z)) kept.push(Math.round((x - BLOCK.x0) * 2) * 2 + (trees[i + 5]! > 0.5 ? 1 : 0), Math.round((z - BLOCK.z0) * 10));
  }
  arrays.trees = Uint16Array.from(kept);

  // Flood water levels from the app's own runs, on its own 30 m cells.
  const cells = decodeCells(Bun.gunzipSync(await u8('flood/cells.bin')));
  const mesh = buildWaterMesh(cells, grid, shore.heights, shore.sea);
  const vertexAt = new Int32Array(FLOOD_CELLS * FLOOD_CELLS).fill(-1);
  for (let v = 0; v < mesh.count; v++) {
    const { col, row } = sceneToGrid(grid, mesh.xz[v * 2]!, mesh.xz[v * 2 + 1]!);
    const [c, r] = [Math.round(col) - col0, Math.round(row) - row0];
    if (c >= 0 && r >= 0 && c < FLOOD_CELLS && r < FLOOD_CELLS) vertexAt[r * FLOOD_CELLS + c] = v;
  }
  const levels = (frame: Int16Array, tide: number) => {
    const level = waterLevels(mesh, cells, frame, tide);
    return Int16Array.from(vertexAt, (v, i) => {
      const h = shore.heights[(row0 + Math.floor(i / FLOOD_CELLS)) * grid.width + col0 + (i % FLOOD_CELLS)]!;
      return Math.round((v < 0 ? h - 4 : Math.max(h - 6, level[v]!)) * 50);
    });
  };
  const load = async (id: string) => {
    const run = await file(`flood/${id}.json`).json() as FloodRun;
    return { run, frames: decodeFrames(Bun.gunzipSync(await u8(`flood/${id}.bin`)), cells.cell.length, run.frames) };
  };
  const saved: Int16Array[] = [];
  const main = await load('monsoon-2026-08-28');
  for (const f of RIVER_FRAMES) saved.push(levels(main.frames[f]!, main.run.tideM[f]!));
  const storms: StormFacts[] = [];
  for (const [id, name, when] of STORMS) {
    const { run, frames } = id === 'monsoon-2026-08-28' ? main : await load(id);
    const total = run.tideM.map((_, f) => run.barangays.reduce((sum, b) => sum + b.inWater[f]!, 0));
    const deepest = new Int16Array(cells.cell.length).fill(-32768);
    for (const frame of frames) frame.forEach((v, i) => { if (v > deepest[i]!) deepest[i] = v; });
    saved.push(levels(deepest, 0));
    storms.push({ id, name, when, rain: run.rainfallMm, totalMm: Math.round(run.rainfallMm.reduce((a, b) => a + b, 0)), hours: run.rainfallMm.length, buildings: Math.max(...total) });
  }
  const packed = new Int16Array(saved.length * FLOOD_CELLS ** 2);
  saved.forEach((level, k) => level.forEach((v, i) => { packed[k * FLOOD_CELLS ** 2 + i] = v - (k ? saved[k - 1]![i]! : i ? level[i - 1]! : 0); }));
  arrays.flood = packed;

  const gauge = main.run.gauges.find((g) => g.id === 'del-rosario')!;
  const santaRita = main.run.barangays.find((b) => b.name === 'Santa Rita')!;
  const names = (await file('overlays/labels.json').json() as Array<{ kind: string; name: string; lngLat: [number, number] }>).filter((l) => l.kind === 'barangay');
  const shapes = await file('overlays/barangays.geojson').json() as { features: Array<{ properties: { index: number; name: string } }> };
  const head: PackHeader = {
    arrays: {},
    floodOrigin,
    storms,
    river: {
      start: main.run.start, minutes: RIVER_FRAMES.map((f) => f * main.run.frameMinutes), levelM: RIVER_FRAMES.map((f) => gauge.levelM[f]!),
      santaRita: RIVER_FRAMES.map((f) => santaRita.inWater[f]!), peakName: gauge.name,
    },
    barangays: shapes.features.sort((a, b) => a.properties.index - b.properties.index).map(({ properties: { name } }) => {
      const label = names.find((n) => n.name === name)!;
      const [x, , z] = lngLatToScene(label.lngLat);
      return { name, x: Math.round(x), z: Math.round(z) };
    }),
    landmarks: (await file('landmarks.json').json() as Array<{ x: number; z: number }>).filter((l) => inside(l.x, l.z)),
    kinds: 10,
  };
  let offset = 0;
  for (const [name, a] of Object.entries(arrays)) {
    head.arrays[name] = { type: TYPE(a), offset, length: a.length };
    offset += Math.ceil(a.byteLength / 4) * 4;
  }
  const json = new TextEncoder().encode(JSON.stringify(head));
  const base = 4 + Math.ceil(json.length / 4) * 4;
  const out = new Uint8Array(base + offset);
  new DataView(out.buffer).setUint32(0, json.length, true);
  out.set(json, 4);
  for (const [name, a] of Object.entries(arrays)) out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), base + head.arrays[name]!.offset);
  for (const [name, a] of Object.entries(arrays)) console.log(name.padEnd(16), String(a.length).padStart(8), `${Math.round(Bun.gzipSync(new Uint8Array(a.buffer as ArrayBuffer, a.byteOffset, a.byteLength), { level: 9 }).length / 1024)} KB`);
  console.log(`${prints.length} buildings, ${roadAbout.length / 3} roads, ${bridges.length / 5} bridges, ${kept.length / 2} trees; Santa Rita view ${SANTA_RITA.x}, ${SANTA_RITA.z}`);
  return Bun.gzipSync(out, { level: 9 });
}
if (import.meta.main) console.log(`${Math.round((await pack()).length / 1024)} KB`);
