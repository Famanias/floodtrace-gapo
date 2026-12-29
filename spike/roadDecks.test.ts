import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sceneToLngLat } from '../src/geo/projection';
import type { GridInfo } from '../src/geo/grid';
import { createGround, decodeCityHeights, parseCityHeader } from '../src/geo/ground';
import { findRoadHeights } from './roadDecks';
import { roadStations, toRoadLines, validateRoadGeoJson } from './roadNetwork';

const bytes = (name: string) => new Uint8Array(readFileSync(`public/data/${name}`));
const json = (name: string): unknown => JSON.parse(readFileSync(`public/data/${name}`, 'utf8'));

describe('the roads of the whole city', () => {
  it('have one height wherever their ends meet another road', () => {
    const header = parseCityHeader(json('terrain/city.json'));
    const city = { header, heights: decodeCityHeights(header, bytes('terrain/city-height.u16').buffer), channel: bytes('terrain/city-channel.u8') };
    const ground = createGround(json('grid.json') as GridInfo, new Float32Array(bytes('terrain/ground.f32').buffer), city);
    const lines = toRoadLines(validateRoadGeoJson(json('osm/roads.geojson')));
    const heights = findRoadHeights(lines, ground);
    const joints = new Map<string, { at: [number, number]; ys: number[]; end: boolean }>();
    lines.forEach((line, id) => {
      const stations = roadStations(line, ground, heights[id]);
      line.points.forEach(([x, z], i) => {
        const station = stations.find((p) => Math.hypot(p.x - x, p.z - z) < 0.05);
        if (!station) return;
        const key = `${Math.round(x * 10)},${Math.round(z * 10)}`;
        const joint = joints.get(key) ?? { at: [x, z] as [number, number], ys: [], end: false };
        joint.ys.push(station.center);
        joint.end ||= i === 0 || i === line.points.length - 1;
        joints.set(key, joint);
      });
    });
    const shared = [...joints.values()].filter(({ ys, end }) => end && ys.length > 1);
    const steps = shared.map(({ at, ys }) => ({ at: sceneToLngLat(...at).map((v) => v.toFixed(5)).join(','), step: Math.max(...ys) - Math.min(...ys) }));
    expect(shared.length).toBeGreaterThan(3000);
    expect(steps.filter(({ step }) => step > 0.15)).toEqual([]);
  }, 60_000);
});
