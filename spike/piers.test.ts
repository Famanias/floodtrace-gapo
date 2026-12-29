import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { GridInfo } from '../src/geo/grid';
import { createGround, decodeCityHeights, parseCityHeader } from '../src/geo/ground';
import { lngLatToScene } from '../src/geo/projection';
import { pierGeometry, toPierShapes } from './piers';
import { findRoadHeights } from './roadDecks';
import { roadStations, toRoadLines, validateRoadGeoJson } from './roadNetwork';

const bytes = (name: string) => new Uint8Array(readFileSync(`public/data/${name}`));
const json = (name: string): any => JSON.parse(readFileSync(`public/data/${name}`, 'utf8'));
const header = parseCityHeader(json('terrain/city.json'));
const city = { header, heights: decodeCityHeights(header, bytes('terrain/city-height.u16').buffer), channel: bytes('terrain/city-channel.u8') };
const ground = createGround(json('grid.json') as GridInfo, new Float32Array(bytes('terrain/ground.f32').buffer), city);
const shapes = toPierShapes(json('osm/piers.geojson'));

const lines = toRoadLines(validateRoadGeoJson(json('osm/roads.geojson')));
const mesh = new THREE.Mesh(pierGeometry(shapes, ground, lines), new THREE.MeshBasicMaterial());

function deckAt(x: number, z: number): number | undefined {
  return new THREE.Raycaster(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0)).intersectObject(mesh)[0]?.point.y;
}

describe('piers', () => {
  it('reach from the Barretto beach to the house that stands off it', () => {
    const [x, , z] = lngLatToScene([120.26572, 14.84777]);
    expect(ground.sample(x, z)).toBeLessThan(0);
    expect(deckAt(x, z)).toBeGreaterThanOrEqual(1.6);
    expect(deckAt(x, z)).toBeLessThan(2.7);
  });

  it('lie under the roads that run along them', () => {
    const heights = findRoadHeights(lines, ground);
    const [px, , pz] = lngLatToScene([120.29386, 14.81745]);
    let compared = 0;
    lines.forEach((line, id) => {
      if (!line.points.some(([x, z]) => Math.hypot(x - px, z - pz) < 250)) return;
      for (const station of roadStations(line, ground, heights[id])) {
        const deck = deckAt(station.x, station.z);
        if (deck === undefined) continue;
        compared++;
        expect(station.center).toBeGreaterThanOrEqual(deck - 1e-3);
      }
    });
    expect(compared).toBeGreaterThan(3);
  });
});
