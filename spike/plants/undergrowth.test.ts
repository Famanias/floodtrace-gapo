import { describe, expect, it } from 'vitest';
import type { Ground } from '../../src/geo/ground';
import { LANDCOVER } from '../groundCover';
import { Site } from './site';
import { growGroundPlants } from './undergrowth';

describe('growGroundPlants', () => {
  it('grows on the bank of a river but not in its bed', () => {
    const grid = { west: 0, north: 60, originE: 0, originN: 60, cellSize: 30, width: 2, height: 2 };
    const channelAt = (x: number) => (x < 20 ? 220 : 100);
    const ground = { grid, sample: () => 2, channelAt, city: { header: { bedMask: 200 } } } as unknown as Ground;
    const plants = growGroundPlants(new Site(ground, new Uint8Array(4).fill(LANDCOVER.grass)), 0, 0, 60);
    expect(plants.count).toBeGreaterThan(100);
    for (let i = 0; i < plants.count; i++) expect(plants.place[i * 4]).toBeGreaterThanOrEqual(20);
  });
});
