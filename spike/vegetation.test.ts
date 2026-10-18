import { describe, expect, it } from 'vitest';
import { createSpeciesGeometries, visibleCountForDistance } from './vegetation';

describe('vegetation LOD', () => {
  it('keeps all, half, and fifth by distance', () => {
    expect(visibleCountForDistance(1000, 1000)).toBe(1000);
    expect(visibleCountForDistance(1000, 4000)).toBe(500);
    expect(visibleCountForDistance(1000, 9000)).toBe(200);
  });
  it('keeps each procedural species within its triangle budget', () => {
    const geometry = createSpeciesGeometries();
    expect((geometry[0].index?.count ?? geometry[0].getAttribute('position').count) / 3).toBeLessThanOrEqual(40);
    expect((geometry[1].index?.count ?? geometry[1].getAttribute('position').count) / 3).toBeLessThanOrEqual(60);
    expect((geometry[2].index?.count ?? geometry[2].getAttribute('position').count) / 3).toBeLessThanOrEqual(20);
  });
});
