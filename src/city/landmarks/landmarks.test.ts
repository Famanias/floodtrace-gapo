import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildLandmarks, LANDMARK_OSM_IDS, landmarkGrounds, siteToScene, validateLandmarkSites } from './index';
import { clipRing, insetRing, ModelBuilder, rect, type Point } from './kit';
import { MODELS, type LandmarkId } from './models';
import { pickLabels } from './names';

const raw: unknown = JSON.parse(readFileSync(new URL('../../../public/data/landmarks.json', import.meta.url), 'utf8'));
const sites = validateLandmarkSites(raw);

describe('landmark shape kit', () => {
  it('clips an L-shaped outline to a box and keeps it counter-clockwise', () => {
    const outline: Point[] = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]];
    const ring = clipRing(outline, { u1: 4 });
    const area = ring.reduce((sum, [u, v], i) => sum + u * ring[(i + 1) % ring.length]![1] - ring[(i + 1) % ring.length]![0] * v, 0) / 2;
    expect(area).toBeCloseTo(40);
    expect(clipRing(outline, { u0: 20 })).toHaveLength(0);
  });

  it('moves walls inwards by the requested distance', () => {
    const inner = insetRing(rect(0, 10, 0, 6), 1);
    [[1, 1], [9, 1], [9, 5], [1, 5]].forEach((p, i) => {
      expect(inner[i]![0]).toBeCloseTo(p[0]!);
      expect(inner[i]![1]).toBeCloseTo(p[1]!);
    });
  });

  it('faces every side of a block outwards', () => {
    const builder = new ModelBuilder();
    builder.block(rect(-1, 1, -2, 2), 1, 4, '#ffffff');
    const geometry = builder.build().get('solid')!;
    const [position, normal] = [geometry.getAttribute('position'), geometry.getAttribute('normal')];
    const centre = new THREE.Vector3(0, 2.5, 0);
    for (let i = 0; i < position.count; i += 1) {
      const outwards = new THREE.Vector3().fromBufferAttribute(position, i).sub(centre);
      expect(outwards.dot(new THREE.Vector3().fromBufferAttribute(normal, i))).toBeGreaterThan(0);
    }
  });
});

describe('landmark placement', () => {
  it('has one site for every model and hides exactly the buildings the models replace', () => {
    expect(sites.map((site) => site.id).sort()).toEqual((Object.keys(MODELS) as LandmarkId[]).sort());
    expect(new Set(sites.flatMap((site) => site.replacesOsmIds))).toEqual(LANDMARK_OSM_IDS);
  });

  it('turns the own frame from east towards north', () => {
    const [x, z] = siteToScene({ id: 'city-hall', x: 100, z: 50, angleDeg: 90, outline: [], replacesOsmIds: [] }, [10, 0]);
    expect(x).toBeCloseTo(100);
    expect(z).toBeCloseTo(40); // North is -z.
  });

  it('rejects unknown landmarks and broken outlines', () => {
    expect(() => validateLandmarkSites([])).toThrow('empty');
    expect(() => validateLandmarkSites([{ ...sites[0], id: 'toString' }])).toThrow('no model');
    expect(() => validateLandmarkSites([{ ...sites[0], x: Number.NaN }])).toThrow('position');
    expect(() => validateLandmarkSites([{ ...sites[0], outline: [[0, 0], [1, 1]] }])).toThrow('outline');
  });

  it('knows the land each landmark fills', () => {
    for (const site of sites) expect(site.grounds, site.id).toHaveLength(4);
    const [box] = landmarkGrounds({ id: 'ulo-ng-apo', x: 100, z: 50, angleDeg: 0, outline: [], replacesOsmIds: [], grounds: [-1, 2, -3, 4] });
    expect(box!.outline).toEqual([99, 53, 102, 53, 102, 46, 99, 46]);
  });

  it.each(sites.map((site) => [site.id, site] as const))('builds %s at its stated height and inside its outline', (id, site) => {
    const { models } = buildLandmarks([site], () => 7);
    const bounds = new THREE.Box3().setFromObject(models, true);
    const top = bounds.max.y - (MODELS[id].level ?? 7);
    expect(top).toBeGreaterThan(MODELS[id].height * 0.95);
    expect(top).toBeLessThan(MODELS[id].height * 1.05);
    const reach = Math.max(30, ...site.outline.map(([u, v]) => Math.hypot(u, v)));
    expect(Math.max(site.x - bounds.min.x, bounds.max.x - site.x, site.z - bounds.min.z, bounds.max.z - site.z)).toBeLessThan(reach + 30);
    models.traverse((object) => {
      const position = (object as THREE.Mesh).geometry?.getAttribute('position');
      if (position) expect((position.array as Float32Array).every(Number.isFinite)).toBe(true);
    });
  }, 30_000);

  it.each([[true, 660_000], [false, 175_000]] as const)('stays inside the triangle budget with detailed %s', (detailed, budget) => {
    const { models } = buildLandmarks(sites, () => 0, detailed);
    const triangles = (models.children as THREE.Mesh[]).reduce((sum, mesh) => sum + mesh.geometry.getAttribute('position').count / 3, 0);
    expect(models.children.length).toBeLessThanOrEqual(3);
    expect(triangles).toBeLessThan(budget);
  }, 30_000);
});

describe('landmark names', () => {
  it('keeps the nearest of two names that would cover each other', () => {
    const near = { x: 100, y: 50, width: 80, distance: 10 };
    expect(pickLabels([{ ...near, distance: 900 }, near, { ...near, x: 300 }, { ...near, y: 90 }])).toEqual(new Set([1, 2, 3]));
  });
});
