import { describe, expect, it } from 'vitest';
import { ORIGIN_LNGLAT } from './bounds';
import { cameraToView, viewToCamera } from './view';

describe('viewToCamera', () => {
  it('puts a north-facing horizon camera south of the target', () => {
    const { position } = viewToCamera({ target: ORIGIN_LNGLAT, distance: 100, pitchDeg: 90, bearingDeg: 0 }, 0);
    expect(position[0]).toBeCloseTo(0, 6); expect(position[1]).toBeCloseTo(0, 6); expect(position[2]).toBeCloseTo(100, 6);
  });
  it('puts an east-facing camera west of the target and lifts it by cos(pitch)', () => {
    const { position } = viewToCamera({ target: ORIGIN_LNGLAT, distance: 100, pitchDeg: 60, bearingDeg: 90 }, 10);
    expect(position[0]).toBeCloseTo(-100 * Math.sin(Math.PI / 3), 6);
    expect(position[1]).toBeCloseTo(10 + 50, 6);
    expect(position[2]).toBeCloseTo(0, 6);
  });
  it('round-trips through cameraToView', () => {
    const v = { target: [120.29, 14.84] as [number, number], distance: 2500, pitchDeg: 62, bearingDeg: 45 };
    const c = viewToCamera(v, 20); const back = cameraToView(c.position, c.target);
    expect(back.distance).toBeCloseTo(2500, 6); expect(back.pitchDeg).toBeCloseTo(62, 6); expect(back.bearingDeg).toBeCloseTo(45, 6);
    expect(back.target[0]).toBeCloseTo(120.29, 9); expect(back.target[1]).toBeCloseTo(14.84, 9);
  });
});
