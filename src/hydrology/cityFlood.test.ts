import { describe, expect, it } from 'vitest';
import { closeEmptyPits } from './cityFlood';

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
