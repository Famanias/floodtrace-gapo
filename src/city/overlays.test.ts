import { describe, expect, it } from 'vitest';
import { validateBasins, validateStreamGeoJson } from './overlays';

describe('overlay asset validation', () => {
  it('accepts streams and basin outlets with finite coordinates', () => {
    expect(validateStreamGeoJson({ features: [{ geometry: { type: 'LineString', coordinates: [[120.2, 14.8], [120.3, 14.9]] } }] })).toHaveLength(1);
    expect(validateBasins([{ name: 'Test River', outletLngLat: [120.2, 14.8] }])).toHaveLength(1);
  });
  it('rejects empty or malformed stream and basin manifests', () => {
    expect(() => validateStreamGeoJson({ features: [] })).toThrow('empty');
    expect(() => validateStreamGeoJson({ features: [{ geometry: { type: 'LineString', coordinates: [[120.2, 14.8]] } }] })).toThrow('invalid');
    expect(() => validateBasins([])).toThrow('empty');
    expect(() => validateBasins([{ name: '', outletLngLat: [120.2, 14.8] }])).toThrow('invalid');
  });
});
