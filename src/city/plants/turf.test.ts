import { describe, expect, it } from 'vitest';
import type { Ground } from '../../geo/ground';
import { RoadIndex } from '../roadNetwork';
import { Site } from './site';
import { plantSquare } from './turf';

const grid = { west: 0, north: 60, originE: 0, originN: 60, cellSize: 30, width: 2, height: 2 };
const groundOf = (sample: (x: number, z: number) => number, channelAt: (x: number) => number = () => 0) =>
  ({ grid, sample, channelAt, city: { header: { bedMask: 200 } } }) as unknown as Ground;

describe('plantSquare', () => {
  it('spreads tufts evenly, also when only the first ones are drawn', () => {
    const { place, count } = plantSquare(new Site(groundOf(() => 5)), 16, 8, 8, 900);
    expect(count).toBe(900);
    const quarters = [0, 0, 0, 0];
    for (let i = 0; i < 200; i++) quarters[(place[i * 4]! < 20 ? 0 : 1) + (place[i * 4 + 2]! < 12 ? 0 : 2)]++;
    for (const share of quarters) expect(share).toBeGreaterThan(30);
  });

  it('stands on the ground and knows its slope', () => {
    const { place, slope, count } = plantSquare(new Site(groundOf((x, z) => 10 + x * 0.25 - z * 0.5)), 0, 0, 8, 100);
    for (let i = 0; i < count; i++) {
      expect(place[i * 4 + 1]).toBeCloseTo(10 + place[i * 4]! * 0.25 - place[i * 4 + 2]! * 0.5, 4);
      expect(slope[i * 2]).toBeCloseTo(0.25, 4);
      expect(slope[i * 2 + 1]).toBeCloseTo(-0.5, 4);
    }
  });

  it('leaves out the sea, cliffs and river beds', () => {
    expect(plantSquare(new Site(groundOf(() => 0)), 0, 0, 8, 50).count).toBe(0);
    expect(plantSquare(new Site(groundOf((x) => 5 + x * 3)), 0, 0, 8, 50).count).toBe(0);
    const { place, count } = plantSquare(new Site(groundOf(() => 5, (x) => (x < 4 ? 255 : 0))), 0, 0, 8, 400);
    expect(count).toBeGreaterThan(100);
    for (let i = 0; i < count; i++) expect(place[i * 4]).toBeGreaterThanOrEqual(4);
  });

  it('stays off the road, and off the pavement of a larger one', () => {
    const reach = (roadClass: 'local' | 'minor') => {
      const roads = new RoadIndex([{ roadClass, halfWidth: 2, points: [[0, -50], [0, 50]] }]);
      const { place, count } = plantSquare(new Site(groundOf(() => 5), undefined, undefined, roads), 0, 0, 8, 900);
      return Math.min(...Array.from({ length: count }, (_, i) => place[i * 4]!));
    };
    expect(reach('local')).toBeGreaterThan(2);
    expect(reach('local')).toBeLessThan(2.5);
    expect(reach('minor')).toBeGreaterThan(3.6);
  });
});
