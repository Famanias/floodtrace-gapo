import { decodeCells, decodeFrames, type FloodCells, type FloodRun } from '../../hydrology/floodRun';
import { fetchData } from '../../data/fetchData';

const ROOT = 'flood';

/** `preset` holds the rain in a few words, for the quick presets only. */
export interface StormChoice { id: string; name: string; preset?: string }
export interface LoadedRun { run: FloodRun; frames: Int16Array[] }

async function get(path: string): Promise<Response> {
  const response = await fetchData(`${ROOT}/${path}`);
  if (!response.ok) throw new Error(`${response.status} ${ROOT}/${path}`);
  return response;
}

/** Read a gzip file. Some servers unpack it on the way, so check for the gzip signature first. */
async function getUnzipped(path: string): Promise<Uint8Array> {
  const packed = new Uint8Array(await (await get(path)).arrayBuffer());
  if (packed[0] !== 0x1f || packed[1] !== 0x8b) return packed;
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const loadStormChoices = async (): Promise<StormChoice[]> => (await get('index.json')).json() as Promise<StormChoice[]>;

export const loadFloodCells = async (): Promise<FloodCells> => decodeCells(await getUnzipped('cells.bin'));

/** For each 30 m cell of the whole grid, its number of mapped buildings and the barangay it lies in. */
export const loadHomes = () => Promise.all(['building-count.u8', 'barangay.u8'].map(async (file) => {
  const response = await fetchData(`hydro/${file}`);
  if (!response.ok) throw new Error(`${response.status} ${file}`);
  return new Uint8Array(await response.arrayBuffer());
}));

export async function loadRun(id: string, cellCount: number): Promise<LoadedRun> {
  const [run, packed] = await Promise.all([
    get(`${id}.json`).then((response) => response.json() as Promise<FloodRun>), getUnzipped(`${id}.bin`),
  ]);
  return { run, frames: decodeFrames(packed, cellCount, run.frames) };
}
