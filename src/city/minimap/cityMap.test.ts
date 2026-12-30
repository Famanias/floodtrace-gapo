import { describe, expect, it } from 'vitest';
import { readLabels, straightMiddle } from './cityMap';

describe('straightMiddle', () => {
  it('finds the middle of a road and keeps its name upright', () => {
    const middle = straightMiddle([[100, 0], [40, 0], [0, 0]], 50);
    expect(middle?.x).toBeCloseTo(50);
    expect(middle?.z).toBeCloseTo(0);
    expect(middle?.angle).toBeCloseTo(0);
  });
  it('gives nothing for a road that is too short or bends too much', () => {
    expect(straightMiddle([[0, 0], [30, 0]], 50)).toBeUndefined();
    expect(straightMiddle([[0, 0], [50, 0], [50, 50]], 80)).toBeUndefined();
  });
});

describe('readLabels', () => {
  it('keeps the kinds the map shows and leaves out places without a name', () => {
    const at = { lngLat: [120.2865, 14.8386] };
    const labels = readLabels([{ kind: 'barangay', name: 'Asinan', ...at }, { kind: 'peak', name: '', ...at }, { kind: 'place', name: 'Purok 1', ...at }]);
    expect(labels.map(({ name }) => name)).toEqual(['Asinan']);
    expect(labels[0]!.x).toBeCloseTo(0);
  });
});
