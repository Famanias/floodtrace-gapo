import { describe, expect, it } from 'vitest';
import { pickQuality } from './quality';

describe('drawing quality', () => {
  it('is light on phones and full on computers', () => {
    expect(pickQuality(null, { touch: true, shortSide: 390 }).id).toBe('light');
    expect(pickQuality(null, { touch: false, shortSide: 1080 }).id).toBe('full');
    expect(pickQuality(null, { touch: true, shortSide: 1024 }).id).toBe('full');
  });
  it('follows the address when it asks for one', () => {
    expect(pickQuality('full', { touch: true, shortSide: 390 }).id).toBe('full');
    expect(pickQuality('light', { touch: false, shortSide: 1080 }).id).toBe('light');
  });
});
