import { describe, expect, it } from 'vitest';
import { applyShore, createGround, decodeCityHeights, parseCityHeader } from './ground';

const grid = { crs: 'EPSG:32651', cellSize: 30, width: 5, height: 5, west: 0, north: 150, originE: 75, originN: 75 };
const header = parseCityHeader({
  size: 5, cellSize: 15, west: 45, north: 105, row0: 1, col0: 1, cells: 2,
  heightScale: 0.5, heightOffset: -10, bedMask: 200, waterVertices: 0,
});

describe('city ground header', () => {
  it('rejects sizes the mesh cannot split and missing fields', () => {
    expect(() => parseCityHeader({ ...header, size: 6 })).toThrow('power of two');
    expect(() => parseCityHeader({ ...header, cells: 3 })).toThrow('divide evenly');
    expect(() => parseCityHeader({ ...header, heightScale: undefined })).toThrow('heightScale');
  });
  it('decodes heights and checks their length', () => {
    expect(decodeCityHeights(header, new Uint16Array(25).fill(40).buffer)[7]).toBe(10);
    expect(() => decodeCityHeights(header, new Uint16Array(24).buffer)).toThrow('expected 50');
  });
});

describe('applyShore', () => {
  it('changes the listed cells only and leaves the originals alone', () => {
    const file = new ArrayBuffer(18);
    new Uint32Array(file, 0, 2).set([1, 3]);
    new Float32Array(file, 8, 2).set([-0.5, 2]);
    new Uint8Array(file, 16, 2).set([2, 0]);
    const heights = new Float32Array([5, 5, -3, -3]);
    const sea = new Uint8Array([0, 0, 1, 1]);
    const drawn = applyShore(file, heights, sea);
    expect([...drawn.heights]).toEqual([5, -0.5, -3, 2]);
    expect([...drawn.sea!]).toEqual([0, 2, 1, 0]);
    expect([...heights, ...sea]).toEqual([5, 5, -3, -3, 0, 0, 1, 1]);
  });
  it('rejects a cut file and cells outside the grid', () => {
    expect(() => applyShore(new ArrayBuffer(10), new Float32Array(4))).toThrow('multiple of 9');
    const file = new ArrayBuffer(9);
    new Uint32Array(file, 0, 1)[0] = 4;
    expect(() => applyShore(file, new Float32Array(4))).toThrow('invalid cell');
  });
});

describe('createGround', () => {
  it('follows the drawn triangles of the 30 m mesh, not a bilinear patch', () => {
    const heights = new Float32Array(25);
    heights[0] = 12; // north-west corner of the first cell
    const ground = createGround(grid, heights);
    // Cell centres start at scene (-60, -60). The far triangle of the cell does not touch the raised corner.
    expect(ground.sample(-60, -60)).toBeCloseTo(12);
    expect(ground.sample(-45, -45)).toBeCloseTo(0);
    expect(ground.sample(-35, -35)).toBeCloseTo(0);
    expect(ground.sample(-1000, -1000)).toBeCloseTo(12);
  });
  it('uses the fine square inside it and the 30 m ground outside', () => {
    const fine = new Float32Array(25).fill(3);
    const channel = new Uint8Array(25);
    fine[12] = -1;
    channel[12] = 255;
    const ground = createGround(grid, new Float32Array(25).fill(7), { header, heights: fine, channel });
    expect(ground.sample(0, 0)).toBeCloseTo(-1);
    expect(ground.channelAt(0, 0)).toBe(255);
    expect(ground.sample(20, 0)).toBeCloseTo(3);
    expect(ground.sample(45, 0)).toBeCloseTo(7);
    expect(ground.channelAt(45, 0)).toBe(0);
  });
});
