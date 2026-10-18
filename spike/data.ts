import type { GridInfo } from '../src/geo/grid';
import { parseGrid } from '../src/geo/grid';

export async function loadOptional<T>(url: string, read: (r: Response) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    const response = await fetch(url);
    if (!response.ok) return { ok: false, error: `${response.status} ${url}` };
    return { ok: true, value: await read(response) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function loadSpikeData() {
  const gridResult = await loadOptional('/data/grid.json', (r) => r.json().then(parseGrid));
  if (!gridResult.ok) throw new Error(gridResult.error);
  const [height, landcover, sea] = await Promise.all([
    loadOptional('/data/terrain/height.f32', async (r) => new Float32Array(await r.arrayBuffer())),
    loadOptional('/data/terrain/landcover.u8', async (r) => new Uint8Array(await r.arrayBuffer())),
    loadOptional('/data/terrain/sea.u8', async (r) => new Uint8Array(await r.arrayBuffer())),
  ]);
  if (!height.ok) throw new Error(height.error);
  return { grid: gridResult.value as GridInfo, height: height.value, landcover, sea };
}
