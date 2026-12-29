import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadReplayAssetsFromDisk } from './assetsNode';

describe('bundled replay assets', () => {
  it.skipIf(
    !existsSync('public/data/events/carina-2024.json')
      || !existsSync('public/data/hydro/hydro.f32')
      || !existsSync('public/data/hydro/tide-constants.json')
      || !existsSync('public/data/hydro/barangay.u8')
      || !existsSync('public/data/overlays/barangays.geojson'),
  )('loads the replay asset bundle', async () => {
    const assets = await loadReplayAssetsFromDisk('public/data', 'carina-2024');
    expect(assets.basins.length).toBeGreaterThanOrEqual(3);
    expect(assets.basins.length).toBeLessThanOrEqual(4);
    expect(assets.event.hours).toBe(132);
    expect(assets.raster.hand.length).toBe(assets.grid.width * assets.grid.height);
    expect(assets.barangayNames).toHaveLength(17);
  });
});
