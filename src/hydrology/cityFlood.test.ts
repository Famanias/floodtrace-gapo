import { describe, expect, it } from 'vitest';
import { CITY_MODEL, closeEmptyPits, routedRunoff } from './cityFlood';
import { channelWidth } from './network';

/** Cells in a row, the first one beside the sea. */
const row = (count: number) => [0, -1, ...Array.from({ length: count - 1 }, (_, cell) => [cell, cell + 1]).flat()];

describe('hillside pits', () => {
  it('fills an empty pit to its rim', () => {
    const level = Float64Array.of(7, 9, 8, 7.5, 12);
    expect(closeEmptyPits(level, row(5), [], () => false).sort()).toEqual([2, 3]);
    expect(Array.from(level)).toEqual([7, 9, 9, 9, 12]);
  });

  it('leaves a pit where people live, and ground that already drains', () => {
    const level = Float64Array.of(7, 9, 8, 7.5, 12);
    expect(closeEmptyPits(level, row(5), [], (cell) => cell === 3)).toEqual([]);
    expect(closeEmptyPits(Float64Array.of(1, 2, 3, 4, 5), row(5), [], () => false)).toEqual([]);
  });

  it('treats a river beside the pit as its outlet', () => {
    const level = Float64Array.of(7, 9, 8, 7.5, 12);
    expect(closeEmptyPits(level, row(5), [3], () => false)).toEqual([]);
  });

  it('judges a hollow by its rim: deep ones on a hill are filled, coastal fields keep theirs', () => {
    const deep = Float64Array.of(7, 9, 4, 12);
    expect(closeEmptyPits(deep, row(4), [], () => false)).toEqual([2]);
    expect(deep[2]).toBe(9);
    expect(closeEmptyPits(Float64Array.of(1, 3, 2, 5), row(4), [], () => false)).toEqual([]);
  });
});

describe('rain on its way to the river', () => {
  const ticksPerHour = 12;
  const burst = (days: number) => [0, 20, ...Array<number>(days * 24 - 2).fill(0)];
  const total = (flow: Float64Array) => flow.reduce((sum, value) => sum + value, 0) / ticksPerHour;

  it('loses no water between the quick and the slow part', () => {
    expect(total(routedRunoff(burst(30), 2, ticksPerHour))).toBeCloseTo(20, 3);
  });

  it('peaks within hours, then keeps seeping for days', () => {
    const flow = routedRunoff(burst(4), 2, ticksPerHour);
    const peak = flow.indexOf(Math.max(...flow));
    expect(peak / ticksPerHour).toBeLessThan(4);
    const dayLater = flow[peak + 24 * ticksPerHour];
    expect(dayLater).toBeGreaterThan(0);
    expect(dayLater).toBeLessThan(flow[peak] * 0.15);
    expect(total(flow.subarray(0, 12 * ticksPerHour))).toBeLessThan(20 * (1 - CITY_MODEL.slowShare) + 4);
  });

  it('gives the Santa Rita and the Mabayuan their known widths', () => {
    expect(channelWidth(70)).toBeCloseTo(36);
    expect(channelWidth(14.5)).toBeCloseTo(14, 0);
  });
});
