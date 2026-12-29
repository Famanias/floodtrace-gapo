import { massing } from './facades';
import { circle, rect } from './kit';
import { HEIGHTS, OSM, type LandmarkModel } from './model';

export const SM_DOWNTOWN: LandmarkModel = {
  name: 'SM City Olongapo Downtown',
  height: 36.5,
  source: `Outline, seven storeys at 34 m and the helipad: ${OSM}. Heights of its parts: ${HEIGHTS}.`,
  guessed: 'Facades and colours. The helipad is drawn at the measured 26 m, not the 40 m in OpenStreetMap.',
  build: (m, outline) => {
    massing(m, outline, [
      { box: { u1: 28, v1: -7 }, height: 34, wall: '#f3f1eb', glass: true, units: 11 },
      { box: { u0: 28, v1: -7 }, height: 22, wall: '#e4e1d8', glass: true },
      { box: { u1: -27, v0: -7 }, height: 22.5, wall: '#e4e1d8', units: 10 },
      { box: { u0: -27, u1: -12, v0: -7 }, height: 11, wall: '#d3d0c7', roof: '#8f9090' },
      { box: { u0: -12, u1: 15, v0: -7 }, height: 26, wall: '#eceae3' },
      { box: { u0: 15, v0: -7 }, height: 20, wall: '#dedbd2', units: 11 },
    ], '#1f4e9c');
    m.box(-8, -24, 32.9, 14, 9, 3.6, '#e4e1d8');
    const pad = (radius: number, y: number, color: string) => m.cap('paint', color, circle(radius, 32, 1.5, 11), y);
    pad(9, 25.02, '#4e5355');
    pad(7.4, 25.06, '#f4f4f0');
    pad(6.9, 25.1, '#4e5355');
    for (const [u, v, du, dv] of [[-0.7, 11, 0.7, 6], [3.7, 11, 0.7, 6], [1.5, 11, 3.8, 0.7]] as const) {
      m.cap('paint', '#f4f4f0', rect(u - du / 2, u + du / 2, v - dv / 2, v + dv / 2), 25.14);
    }
  },
};
