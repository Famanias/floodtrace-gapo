import type { GridInfo } from '../src/geo/grid';
import { parseGrid } from '../src/geo/grid';
import type { CityGround, CityHeader, Ground } from '../src/geo/ground';
import { fetchData } from '../src/data/fetchData';
import { applyShore, CITY_WATER_STRIDE, createGround, decodeCityHeights, parseCityHeader } from '../src/geo/ground';

export async function loadOptional<T>(path: string, read: (r: Response) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    const response = await fetchData(path);
    if (!response.ok) return { ok: false, error: `${response.status} ${path}` };
    return { ok: true, value: await read(response) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function rasterCount(grid: GridInfo): number {
  const width = Math.floor(grid.width);
  const height = Math.floor(grid.height);
  if (width <= 0 || height <= 0 || width !== grid.width || height !== grid.height) {
    throw new Error('grid dimensions must be positive integers');
  }
  return width * height;
}

async function readExactRasterBytes(response: Response, expected: number, label: string): Promise<Uint8Array> {
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== expected) throw new Error(`${label} length ${bytes.byteLength} does not match grid ${expected}`);
  return bytes;
}

async function readExactRasterFloats(response: Response, expected: number, label: string): Promise<Float32Array> {
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength !== expected * Float32Array.BYTES_PER_ELEMENT) {
    throw new Error(`${label} length ${buffer.byteLength} does not match grid ${expected * Float32Array.BYTES_PER_ELEMENT} bytes`);
  }
  const values = new Float32Array(buffer);
  if (!values.every(Number.isFinite)) throw new Error(`${label} contains non-finite values`);
  return values;
}

async function readSeaMask(response: Response, expected: number): Promise<Uint8Array> {
  const bytes = await readExactRasterBytes(response, expected, 'sea mask');
  for (const value of bytes) if (value !== 0 && value !== 1) throw new Error('sea mask contains values other than 0 or 1');
  return bytes;
}

async function required<T>(result: Promise<{ ok: true; value: T } | { ok: false; error: string }>): Promise<T> {
  const loaded = await result;
  if (!loaded.ok) throw new Error(loaded.error);
  return loaded.value;
}

/** The fine ground square near the city, with its low-water surface. */
async function loadCityGround(): Promise<{ city: CityGround; water: Float32Array }> {
  const header: CityHeader = await required(loadOptional('terrain/city.json', (r) => r.json().then(parseCityHeader)));
  const count = header.size * header.size;
  const [heights, channel, water] = await Promise.all([
    required(loadOptional('terrain/city-height.u16', async (r) => decodeCityHeights(header, await r.arrayBuffer()))),
    required(loadOptional('terrain/city-channel.u8', (r) => readExactRasterBytes(r, count, 'river channel raster'))),
    required(loadOptional('terrain/city-water.f32', (r) => readExactRasterFloats(r, header.waterVertices * CITY_WATER_STRIDE, 'river water'))),
  ]);
  return { city: { header, heights, channel }, water };
}

interface DrawnGround {
  ground: Ground;
  water?: Float32Array;
  /** The sea mask with the mapped shore in it: 1 for the sea and 2 for river mouths, which stand at sea level but have no beaches. */
  drawnSea?: Uint8Array;
  groundError?: string;
}

/**
 * The ground to draw. Without the bare-ground file it falls back to the elevation model as downloaded, and
 * without the fine city files to the 30 m ground everywhere.
 */
async function loadGround(grid: GridInfo, height: Float32Array, sea?: Uint8Array): Promise<DrawnGround> {
  const bare = await loadOptional('terrain/ground.f32', (r) => readExactRasterFloats(r, height.length, 'ground raster'));
  if (!bare.ok) return { ground: createGround(grid, height), groundError: bare.error };
  try {
    // The fine square meets the 30 m ground along the corrected shore, so the two files belong together.
    const [{ city, water }, shore] = await Promise.all([
      loadCityGround(),
      required(loadOptional('terrain/shore.bin', (r) => r.arrayBuffer())),
    ]);
    const drawn = applyShore(shore, bare.value, sea);
    return { ground: createGround(grid, drawn.heights, city), water, drawnSea: drawn.sea };
  } catch (error) {
    return { ground: createGround(grid, bare.value), groundError: error instanceof Error ? error.message : String(error) };
  }
}

export async function loadSpikeData() {
  const gridResult = await loadOptional('grid.json', (r) => r.json().then(parseGrid));
  if (!gridResult.ok) throw new Error(gridResult.error);
  const expected = rasterCount(gridResult.value);
  const [height, landcover, sea] = await Promise.all([
    loadOptional('terrain/height.f32', (r) => readExactRasterFloats(r, expected, 'height raster')),
    loadOptional('terrain/landcover.u8', (r) => readExactRasterBytes(r, expected, 'landcover raster')),
    loadOptional('terrain/sea.u8', (r) => readSeaMask(r, expected)),
  ]);
  if (!height.ok) throw new Error(height.error);
  const { drawnSea, ...ground } = await loadGround(gridResult.value, height.value, sea.ok ? sea.value : undefined);
  const shown = drawnSea ? { ok: true as const, value: drawnSea } : sea;
  return { grid: gridResult.value as GridInfo, height: height.value, landcover, sea: shown, ...ground };
}

export { rasterCount, readExactRasterBytes, readExactRasterFloats, readSeaMask };
