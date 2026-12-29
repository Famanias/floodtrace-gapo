import { clipRing, FOUNDATION_M, rect, type Bounds } from './kit';
import { FLAT_ROOF, HEIGHTS, OSM, type LandmarkModel } from './model';

export const CONVENTION_CENTER: LandmarkModel = {
  name: 'Subic Bay Exhibition and Convention Center',
  height: 16.2,
  source: `Outline: ${OSM}. Two long halls, 13 to 16 m high, with lower strips: ${HEIGHTS}. Hall ceilings of 8 m: the Subic Bay tourism site (visit.mysubicbay.com.ph/sbecc).`,
  guessed: 'Curved roof profile, glazing and colours.',
  build: (m, outline) => {
    const [wall, roof, blue] = ['#eceae4', '#dfe3e4', '#2b6a94'];
    const hall = (box: Bounds, u0: number, u1: number, v0: number, v1: number, eaves: number, crown: number) => {
      const ring = clipRing(outline, box);
      m.loft('wall', wall, ring, -FOUNDATION_M, ring, eaves);
      m.windows(ring, { from: 5.5, to: eaves - 1, floors: 1, bay: 6, width: 0.7, height: 0.4, minWall: 12 });
      m.band(ring, eaves - 0.9, eaves, blue, 0.4);
      m.vault(u0 - 0.8, u1 + 0.8, v0 - 0.8, v1 + 0.8, eaves, crown, roof, wall);
      for (let u = u0; u <= u1; u += 9.2) {
        for (let i = 0; i < 8; i += 1) {
          const rise = (v: number) => eaves + (crown - eaves) * (1 - ((2 * (v - v0)) / (v1 - v0) - 1) ** 2) + 0.14;
          const [a, b] = [v0 + ((v1 - v0) * i) / 8, v0 + ((v1 - v0) * (i + 1)) / 8];
          m.quad('sheet', '#c3cbce', [u - 0.2, a, rise(a)], [u + 0.2, a, rise(a)], [u + 0.2, b, rise(b)], [u - 0.2, b, rise(b)]);
        }
      }
    };
    hall({ v0: 5.5, v1: 34.9 }, -68.2, 90.4, 5.5, 34.9, 11.8, 16);
    hall({ u0: -68.2, v0: -28.6, v1: 5.5 }, -68.2, 56.7, -28.6, 5.5, 10.8, 14);
    m.building(clipRing(outline, { v0: 34.9 }), 6.5, wall, FLAT_ROOF, 0.6);
    // Glazed lobby along the south front, under a deep canopy.
    const lobby = clipRing(outline, { v1: -28.6 });
    m.building(lobby, 8.6, wall, FLAT_ROOF, 0.6);
    m.windows(lobby, { from: 0.3, to: 7.4, floors: 2, bay: 3.4, width: 0.9, height: 0.84 });
    m.block(rect(-34, 18, -50, -42.3), 6.2, 6.9, blue, '#d4d9db');
    for (let u = -32; u <= 16; u += 8) m.turned('wall', wall, [[0.35, -1], [0.35, 6.2]], 12, u, -49);
  },
};
