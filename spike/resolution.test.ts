import { describe, expect, it } from 'vitest';
import { ResolutionGovernor } from './resolution';

const run = (governor: ResolutionGovernor, ms: number, frames: number) =>
  Array.from({ length: frames }, () => governor.frame(ms)).filter((value) => value !== undefined);

describe('resolution on slow devices', () => {
  it('stays put while frames are quick, even with a hiccup', () => {
    const governor = new ResolutionGovernor(1.5);
    governor.frame(900);
    expect(run(governor, 30, 100)).toEqual([]);
  });
  it('steps down while frames are slow and stops at the lowest', () => {
    expect(run(new ResolutionGovernor(1.5), 80, 200)).toEqual([1.25, 1, 0.75]);
  });
});
