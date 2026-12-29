import { describe, expect, it } from 'vitest';
import { spreadLabels } from './charts';

describe('line labels', () => {
  it('keeps labels in order and apart', () => {
    expect(spreadLabels([50, 20, 22], 12, 100)).toEqual([50, 20, 32]);
  });

  it('moves the stack up when it would run off the bottom', () => {
    expect(spreadLabels([95, 96, 97], 12, 100)).toEqual([76, 88, 100]);
  });
});
