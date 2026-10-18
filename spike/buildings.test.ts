import { describe, expect, it } from 'vitest';
import { validateBuildingTiles } from './buildings';

const tile = { file: 'b_0_0.glb', tx: 0, tz: 0, minX: 0, minZ: 0, maxX: 1, maxZ: 1, count: 1, triangles: 12 };

describe('building asset validation', () => {
  it('accepts a complete tile index', () => {
    expect(validateBuildingTiles([tile])).toEqual([tile]);
    expect(validateBuildingTiles([{ ...tile, file: 'b_-8_-11.glb', tx: -8, tz: -11 }])[0]).toMatchObject({ tx: -8, tz: -11 });
  });
  it('rejects empty indexes and unsafe or inverted tiles', () => {
    expect(() => validateBuildingTiles([])).toThrow('empty');
    expect(() => validateBuildingTiles([{ ...tile, file: '../escape.glb' }])).toThrow('unsafe');
    expect(() => validateBuildingTiles([{ ...tile, minX: 2, maxX: 1 }])).toThrow('inverted');
  });
});
