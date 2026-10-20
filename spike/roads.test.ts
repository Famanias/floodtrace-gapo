import { describe, expect, it } from 'vitest';
import { validateRoadGeoJson } from './roads';

describe('road asset validation', () => {
  it('accepts a LineString with finite coordinates', () => {
    expect(validateRoadGeoJson({ features: [{ geometry: { type: 'LineString', coordinates: [[120.2, 14.8], [120.3, 14.9]] } }] })).toHaveLength(1);
  });
  it('rejects empty, truncated, or malformed road data', () => {
    expect(() => validateRoadGeoJson({ features: [] })).toThrow('empty');
    expect(() => validateRoadGeoJson({ features: [{ geometry: { type: 'LineString', coordinates: [[120.2, 14.8]] } }] })).toThrow('invalid');
    expect(() => validateRoadGeoJson({})).toThrow('malformed');
  });
});
