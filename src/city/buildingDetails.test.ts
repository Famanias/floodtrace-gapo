import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Footprint } from './buildingData';
import { BuildingDetails, DETAIL_CELL_M, type DetailRange } from './buildingDetails';
import type { MeshWriter } from './buildingMesh';
import { OPEN_SITE, type BuildingPlan } from './buildingPlan';

/** Stands in for the real parts: ten triangles for each building in the far tier and forty in the near one. */
const PIECES = { mid: 10, near: 40 };
const built: string[] = [];
vi.mock('./buildingFacades', () => ({
  addFacade(out: MeshWriter, { id, ring }: BuildingPlan, tier: 'mid' | 'near') {
    built.push(`${tier} ${id}`);
    const [x, z] = ring[0]!;
    for (let i = 0; i < PIECES[tier]; i++) out.face([[x, i, z], [x + 1, i, z], [x, i, z - 1]], []);
  },
}));
vi.mock('./buildingExtras', () => ({ addExtras() {} }));

const RANGE: DetailRange = { midM: 400, nearM: 150, sliceMs: 0, maxTriangles: 1_000_000 };

/** One house in the middle of each square of a row that runs east. The id is the number of the square. */
const street = (squares: number): Footprint[] => Array.from({ length: squares }, (_, i) => {
  const x = (i + 0.5) * DETAIL_CELL_M;
  return { id: i, kind: 'house', heightM: 5, heightSource: 'satellite-estimate', outer: Float32Array.from([x, 40, x + 8, 40, x + 8, 32, x, 32]), holes: [] };
});

function details(squares: number, range: Partial<DetailRange> = {}, hiddenIds?: Set<number>) {
  return new BuildingDetails(street(squares), {
    range: { ...RANGE, ...range }, material: new THREE.MeshBasicMaterial(), ground: () => 0, site: OPEN_SITE, hiddenIds,
  });
}

function cameraAt(x: number, y = 5, lookX = x + 100) {
  const camera = new THREE.PerspectiveCamera(60, 1.5, 0.2, 10_000);
  camera.position.set(x, y, 36);
  camera.lookAt(lookX, y, 36);
  camera.updateMatrixWorld();
  return camera;
}

const names = (layer: BuildingDetails, tier: string) => layer.group.children.filter((mesh) => mesh.name.endsWith(tier));

describe('BuildingDetails', () => {
  beforeEach(() => { built.length = 0; });

  it('builds in small steps, nearest first and what is in view before the rest', () => {
    const layer = details(12);
    const camera = cameraAt(400);
    let frames = 0;
    do layer.update(camera, 0);
    while (!layer.settled && ++frames < 500);
    expect(layer.settled).toBe(true);
    // The first house stands 40 m ahead. Those from 0 to 3 are behind the camera.
    expect(built.slice(0, 6)).toEqual(['mid 5', 'near 5', 'mid 6', 'mid 7', 'mid 8', 'near 6']);
    const order = built.filter((entry) => entry.startsWith('mid')).map((entry) => Number(entry.slice(4)));
    expect(order).toEqual([5, 6, 7, 8, 9, 4, 3, 2, 1, 0]);
    expect(names(layer, 'mid').every((mesh) => mesh.castShadow && mesh.receiveShadow)).toBe(true);
    expect(names(layer, 'near').some((mesh) => mesh.castShadow)).toBe(false);
    expect(layer.shadowsStale).toBe(true);
    // Nothing changes while the camera rests.
    built.length = 0;
    layer.shadowsStale = false;
    for (let i = 0; i < 5; i++) layer.update(camera, 0);
    expect(built).toEqual([]);
    expect(layer.shadowsStale).toBe(false);
  });

  it('frees what falls behind, but only after a margin', () => {
    const layer = details(12);
    layer.update(cameraAt(0), Infinity);
    expect(layer.settled).toBe(true);
    const first = names(layer, 'mid')[0] as THREE.Mesh;
    const freed = vi.fn();
    first.geometry.addEventListener('dispose', freed);
    const before = names(layer, 'mid').length;
    layer.update(cameraAt(500), Infinity);
    expect(freed).not.toHaveBeenCalled();
    expect(names(layer, 'mid').length).toBeGreaterThan(before);
    layer.update(cameraAt(5000), Infinity);
    expect(freed).toHaveBeenCalledOnce();
    expect(layer.group.children).toHaveLength(0);
    expect(layer.triangles).toBe(0);
  });

  it('drops a half-built square when the camera leaves', () => {
    const layer = details(12);
    layer.update(cameraAt(400), 0);
    expect(layer.settled).toBe(false);
    layer.update(cameraAt(50_000), 0);
    expect(layer.settled).toBe(true);
    expect(layer.group.children).toHaveLength(0);
  });

  it('keeps the nearest parts within the triangle limit and then rests', () => {
    const layer = details(40, { midM: 2000, maxTriangles: 100 });
    for (const x of [0, 700, 1500, 3000]) {
      const camera = cameraAt(x);
      let frames = 0;
      do {
        layer.update(camera, 0);
        expect(layer.triangles).toBeLessThanOrEqual(100);
      } while (!layer.settled && ++frames < 2000);
      expect(layer.settled).toBe(true);
      expect(layer.triangles).toBeGreaterThan(50);
      const at = Math.min(...names(layer, 'mid').map((mesh) => Math.abs((mesh as THREE.Mesh).geometry.boundingSphere!.center.x - x)));
      expect(at).toBeLessThan(DETAIL_CELL_M);
    }
  });

  it('does no work far above the city, while hidden, or for buildings that are left out', () => {
    const high = details(12);
    high.update(cameraAt(400, 2000), 0);
    expect(high.settled).toBe(true);

    const hidden = details(12, {}, new Set([5]));
    const layer = new THREE.Group().add(hidden.group);
    layer.visible = false;
    hidden.update(cameraAt(400), Infinity);
    expect(hidden.settled).toBe(true);
    expect(built).toEqual([]);
    layer.visible = true;
    hidden.update(cameraAt(400), Infinity);
    expect(built).toContain('mid 6');
    expect(built).not.toContain('mid 5');
  });

  it('starts again after everything was cleared', () => {
    const layer = details(12);
    const camera = cameraAt(400);
    layer.update(camera, Infinity);
    const { triangles } = layer;
    layer.clear();
    expect(layer.group.children).toHaveLength(0);
    layer.update(camera, Infinity);
    expect(layer.triangles).toBe(triangles);
  });
});
