import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { BUILDING_KINDS, HEIGHT_SOURCES, parseFootprints, type Footprint } from './buildingData';
import { BUILDING_SETS, buildBuildings, describeHeights, detailsOf } from './buildings';

const DATA = new URL('../../public/data/buildings/', import.meta.url);

async function published(set: string): Promise<Footprint[]> {
  const meta: unknown = JSON.parse(await readFile(new URL(`${set}.json`, DATA), 'utf8'));
  const file = await readFile(new URL(`${set}.bin`, DATA));
  return parseFootprints(meta, file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
}

function packed(change: (meta: Record<string, unknown>) => void = () => {}) {
  // One triangle: 6 coordinates, then the other columns.
  const buffer = new ArrayBuffer(36);
  new Float32Array(buffer, 0, 6).set([0, 0, 10, 0, 5, -8]);
  new Uint32Array(buffer, 24, 1)[0] = 4_000_000_000;
  new Uint16Array(buffer, 28, 3).set([650, 3, 1]);
  new Uint8Array(buffer, 34, 2).set([1, 2]);
  const meta: Record<string, unknown> = {
    version: 1,
    byteLength: 36,
    kinds: [...BUILDING_KINDS],
    heightSources: Object.fromEntries(HEIGHT_SOURCES.map((name) => [name, 0])),
    columns: {
      points: { offset: 0, type: 'f4', length: 6 },
      id: { offset: 24, type: 'u4', length: 1 },
      heightCm: { offset: 28, type: 'u2', length: 1 },
      ringLength: { offset: 30, type: 'u2', length: 1 },
      ringCount: { offset: 32, type: 'u2', length: 1 },
      kind: { offset: 34, type: 'u1', length: 1 },
      heightSource: { offset: 35, type: 'u1', length: 1 },
    },
  };
  change(meta);
  return { meta, buffer };
}

describe('building footprints', () => {
  it('reads a packed record', () => {
    const { meta, buffer } = packed();
    const [footprint] = parseFootprints(meta, buffer);
    expect(footprint).toMatchObject({ id: 4_000_000_000, kind: 'house', heightM: 6.5, heightSource: 'satellite-estimate' });
    expect([...footprint!.outer]).toEqual([0, 0, 10, 0, 5, -8]);
  });

  it('rejects files that do not match their description', () => {
    const cut = packed((meta) => { meta.byteLength = 40; });
    expect(() => parseFootprints(cut.meta, cut.buffer)).toThrow('expected 40 bytes');
    const long = packed((meta) => { (meta.columns as Record<string, { length: number }>).points!.length = 60; });
    expect(() => parseFootprints(long.meta, long.buffer)).toThrow('cut off');
    const kinds = packed((meta) => { meta.kinds = ['house']; });
    expect(() => parseFootprints(kinds.meta, kinds.buffer)).toThrow('kinds');
    expect(() => parseFootprints(null, new ArrayBuffer(0))).toThrow('malformed');
  });

  it('hides buildings on request and tells mapped heights from estimates', async () => {
    const footprints = await published('osm');
    expect(footprints.length).toBeGreaterThan(58_000);
    const hidden = footprints[0]!.id;
    const group = await buildBuildings(footprints, { ground: () => 0, hiddenIds: new Set([hidden]), simple: true });
    expect(describeHeights(group)).toMatch(/^1\d\d mapped, 57,\d{3} estimated$/);
    expect(detailsOf(group)).toBeUndefined();
  }, 30_000);

  it('keeps the walls and roofs of the whole city within what graphics chips can draw', async () => {
    const footprints = (await Promise.all(BUILDING_SETS.map(published))).flat();
    for (const [simple, limit] of [[false, 1_350_000], [true, 1_100_000]] as const) {
      const group = await buildBuildings(footprints, { ground: () => 0, simple });
      let triangles = 0;
      for (const mesh of group.children) {
        const { geometry } = mesh as import('three').Mesh;
        triangles += geometry.getIndex()!.count / 3;
        expect(Number.isFinite(geometry.boundingSphere!.radius)).toBe(true);
      }
      expect(triangles).toBeLessThan(limit);
    }
  }, 60_000);
});
