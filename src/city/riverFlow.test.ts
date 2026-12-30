import { describe, expect, it } from 'vitest';
import { MAX_SPEED_MPS, MIN_SPEED_MPS, riverCurrents, type RiverCurrents } from './riverFlow';

const CELL = 3.75;
type Vertex = [col: number, row: number, level: number, depth: number, flowX: number, flowZ: number, bay: number];

const rows = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
/** A river running towards larger rows, whose surface falls by `fall` metres per metre. */
const reach = (cols: number[], length: number[], fall: number, bay = 0): Vertex[] =>
  length.flatMap((row) => cols.map((col): Vertex => [col, row, 50 - row * CELL * fall, 1.5, 0, 1, bay]));
const flow = (vertices: Vertex[]): RiverCurrents => riverCurrents(new Float32Array(vertices.flat()), CELL);
const speeds = (current: RiverCurrents) => Array.from({ length: current.trust.length }, (_, v) => Math.hypot(current.velocity[v * 2], current.velocity[v * 2 + 1]));
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

describe('river currents', () => {
  it('runs downstream, faster where the river falls more steeply', () => {
    const slow = flow(reach(rows(0, 8), rows(0, 80), 0.0004));
    const fast = flow(reach(rows(0, 8), rows(0, 80), 0.0015));
    expect(slow.velocity.every((value, i) => (i % 2 ? value > 0 : Math.abs(value) < 1e-6))).toBe(true);
    expect(mean(speeds(fast))).toBeGreaterThan(1.3 * mean(speeds(slow)));
    for (const speed of [...speeds(slow), ...speeds(fast)]) {
      expect(speed).toBeGreaterThanOrEqual(MIN_SPEED_MPS - 1e-6);
      expect(speed).toBeLessThanOrEqual(MAX_SPEED_MPS + 1e-6);
    }
  });

  it('hurries through narrows and slows down in the bay', () => {
    const vertices = [...reach(rows(0, 24), rows(0, 48), 0.0006), ...reach(rows(8, 16), rows(48, 96), 0.0006), ...reach(rows(0, 24), rows(96, 144), 0.0006)];
    const speed = speeds(flow(vertices));
    const between = (from: number, to: number) => mean(speed.filter((_, v) => vertices[v][1] >= from && vertices[v][1] < to));
    expect(between(64, 80)).toBeGreaterThan(1.2 * between(16, 32));
    expect(mean(speeds(flow(reach(rows(0, 8), rows(0, 80), 0.0015, 1))))).toBeLessThan(0.5 * mean(speeds(flow(reach(rows(0, 8), rows(0, 80), 0.0015)))));
  });

  it('counts the seconds down the river and the metres across it', () => {
    const vertices = reach(rows(0, 8), rows(0, 80), 0.001);
    const { velocity, stream, trust } = flow(vertices);
    const at = (col: number, row: number) => row * 8 + col;
    const seconds = stream[at(4, 60) * 2] - stream[at(4, 20) * 2];
    expect(seconds * velocity[at(4, 40) * 2 + 1]).toBeCloseTo(40 * CELL, -1);
    expect(Math.abs(stream[at(7, 40) * 2 + 1] - stream[at(0, 40) * 2 + 1])).toBeCloseTo(7 * CELL, 0);
    expect(Math.min(...trust)).toBe(1);
  });

  it('keeps ponds still', () => {
    const pond = rows(0, 10).flatMap((row) => rows(20, 30).map((col): Vertex => [col, row, 3, 1.5, 0, 0, 0]));
    const { velocity, stream } = flow([...reach(rows(0, 8), rows(0, 40), 0.001), ...pond]);
    expect(velocity.slice(8 * 40 * 2).every((value) => value === 0)).toBe(true);
    expect(stream.slice(8 * 40 * 2).every((value) => value === 0)).toBe(true);
  });

  it('never turns the pattern around where a river splits and joins again', () => {
    // The left arm goes straight down and the right one takes a long way round, so their travel times differ.
    const wide = 6;
    const vertices: Vertex[] = [];
    const add = (cols: number[], length: number[], flowX: number, flowZ: number) => {
      for (const row of length) for (const col of cols) vertices.push([col, row, 5, 1.5, flowX, flowZ, 0]);
    };
    add(rows(0, wide), rows(0, 90), 0, 1);
    add(rows(wide, 70), rows(0, wide), 1, 0);
    add(rows(70, 70 + wide), rows(0, 90), 0, 1);
    add(rows(wide, 70), rows(90 - wide, 90), -1, 0);
    const { velocity, stream } = flow(vertices);
    const index = new Map(vertices.map(([col, row], v) => [`${col},${row}`, v]));
    let right = 0;
    let checked = 0;
    vertices.forEach(([col, row, , , flowX, flowZ], v) => {
      const next = index.get(`${col + flowX},${row + flowZ}`);
      if (next === undefined) return;
      const seconds = CELL / Math.hypot(velocity[v * 2], velocity[v * 2 + 1]);
      const step = stream[next * 2] - stream[v * 2];
      checked += 1;
      if (step > 0.5 * seconds && step < 2 * seconds) right += 1;
    });
    expect(checked).toBeGreaterThan(1500);
    expect(right / checked).toBeGreaterThan(0.95);
  });

  it('works without any water', () => {
    expect(riverCurrents(new Float32Array(0), CELL).velocity).toHaveLength(0);
  });
});
