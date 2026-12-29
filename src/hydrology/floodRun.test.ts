import { describe, expect, it } from 'vitest';
import { decodeCells, decodeFrames, encodeCells, encodeFrames, gaugeStatus, keyMoments, type FloodRun } from './floodRun';

describe('saved flood runs', () => {
  it('returns every depth unchanged, river levels below the bank included', () => {
    const frames = [Int16Array.of(0, -250, 12), Int16Array.of(30, 140, 12), Int16Array.of(0, -90, 32000), Int16Array.of(-32000, 0, -5)];
    const bytes = encodeFrames(frames);
    expect(decodeFrames(bytes, 3, 4)).toEqual(frames);
    expect(() => decodeFrames(bytes, 3, 5)).toThrow('expected 30');
  });

  it('returns cells unchanged', () => {
    const cells = { cell: Int32Array.of(5, 400000), ground: Float32Array.of(1.5, -1.5), kind: Uint8Array.of(0, 2) };
    expect(decodeCells(encodeCells(cells))).toEqual(cells);
  });

  it('names gauge levels the way the city does', () => {
    expect([2.4, 2.5, 3.2, 4].map(gaugeStatus)).toEqual(['Normal', 'Critical', 'Evacuation', 'Spilling']);
  });

  it('lists turning points in time order', () => {
    const run: FloodRun = {
      id: 'x', name: 'X', start: '2026-08-28T00:00+08:00', frameMinutes: 30, frames: 5,
      rainfallMm: [2, 30], windKph: [10, 10], windDirDeg: [90, 90], tideM: [0, 0, 0, 0, 0], floodedKm2: [0, 0, 1, 2, 1],
      gauges: [{ id: 'a', name: 'A Bridge', lngLat: [0, 0], levelM: [1, 2, 3.1, 4.2, 3.5], reported: [] }],
      barangays: [{ name: 'Santa Rita', floodCentre: null, buildings: 1000, inWater: [0, 0, 30, 200, 100] }], assumptions: [], sources: [],
    };
    expect(keyMoments(run).map((moment) => [moment.frame, moment.text])).toEqual([
      [2, 'Heavy rain starts, 30 mm in one hour'],
      [2, 'A Bridge reaches 3.0 m (evacuation)'],
      [2, 'Santa Rita floods'],
      [3, 'A Bridge reaches 4.0 m (spilling)'],
      [3, 'Flood peaks with about 200 mapped buildings in water'],
    ]);
  });
});
