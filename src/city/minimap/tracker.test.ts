import { describe, expect, it } from 'vitest';
import { viewToCamera } from '../../geo/view';
import { minimapSpan, trackerSpot, viewAt } from './tracker';

const spotOf = (view: ReturnType<typeof viewAt>) => {
  const { position, target } = viewToCamera(view, 0);
  return trackerSpot({ x: position[0], z: position[2] }, { x: target[0], z: target[2] }, view.distance);
};

describe('trackerSpot', () => {
  const camera = { x: 0, z: 0 };
  const target = { x: 100, z: -40 };
  it('is the camera on a street and the place looked at from the air', () => {
    expect(trackerSpot(camera, target, 55)).toEqual(camera);
    expect(trackerSpot(camera, target, 7_000)).toEqual(target);
  });
  it('slides between the two without a jump', () => {
    const xs = [150, 400, 700, 1_000].map((distance) => trackerSpot(camera, target, distance).x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(xs[1]).toBeGreaterThan(0);
    expect(xs[2]).toBeLessThan(100);
  });
});

describe('minimapSpan', () => {
  it('shows more from higher up, within limits', () => {
    expect([10, 2_000, 60_000].map(minimapSpan)).toEqual([500, 2_600, 9_000]);
  });
});

describe('viewAt', () => {
  it('puts the marker on the chosen spot from any height and heading', () => {
    for (const distance of [55, 500, 7_000]) {
      for (const heading of [0, 1.2, -2.5]) {
        const spot = spotOf(viewAt({ x: 420, z: -300 }, heading, distance, 70));
        expect(spot.x).toBeCloseTo(420, 1);
        expect(spot.z).toBeCloseTo(-300, 1);
      }
    }
  });
  it('comes closer when far away, and keeps a close distance', () => {
    expect(viewAt({ x: 0, z: 0 }, 0, 7_000, 60).distance).toBe(1_500);
    expect(viewAt({ x: 0, z: 0 }, 0, 55, 82).distance).toBe(55);
  });
});
