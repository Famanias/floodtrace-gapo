import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadReplayAssetsFromDisk } from '../data/assetsNode';
import { buildReplay } from './replay';

describe('replay assembly', () => {
  it.skipIf(
    !existsSync('public/data/events/carina-2024.json')
      || !existsSync('public/data/hydro/hydro.f32')
      || !existsSync('public/data/hydro/tide-constants.json')
      || !existsSync('public/data/hydro/barangay.u8')
      || !existsSync('public/data/overlays/barangays.geojson'),
  )('assembles the real replay within the performance budget', async () => {
    const assets = await loadReplayAssetsFromDisk('public/data', 'carina-2024');
    const start = performance.now();
    const replay = buildReplay(assets);
    expect(replay.steps).toHaveLength(144);
    expect(performance.now() - start).toBeLessThan(3000);
    const largest = [...replay.basins].sort((a, b) => b.areaKm2 - a.areaKm2)[0];
    const largestPeak = Math.max(...replay.steps.map((step) => step.basins[largest.id].stageM));
    expect(largestPeak).toBeCloseTo(3.8, 1);
    expect(replay.steps.some((step) => step.basins[largest.id].alarm === 'critical')).toBe(true);
    for (const basin of replay.basins) {
      if (basin.id !== largest.id) {
        expect(Math.max(...replay.steps.map((step) => step.basins[basin.id].stageM))).toBeCloseTo(3, 1);
      }
      expect(replay.events.some((event) => event.id === `peak-${basin.id}`)).toBe(true);
    }
    expect(Math.max(...replay.stats.floodedAreaKm2)).toBeGreaterThan(0.5);
    expect(Math.max(...replay.stats.floodedAreaKm2)).toBeLessThan(25);
  });
});
