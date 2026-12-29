import { clipRing, rect } from './kit';
import { FLAT_ROOF, HEIGHTS, OSM, PHOTO, type LandmarkModel } from './model';
import { roofMachines, clump, tree } from './props';

export const CITY_HALL: LandmarkModel = {
  name: 'Olongapo City Hall',
  height: 15.6,
  source: `Outline: ${OSM}. Main block 13 to 14.5 m high with a low front strip: ${HEIGHTS}. Gable, columns, balcony, sign and colour: a photo on ${PHOTO}.`,
  guessed: 'Sides and back, and that the front faces the low strip on the south-east.',
  build: (m, outline) => {
    const [wall, trim, dark] = ['#e6d9ae', '#efe4c0', '#3a342c'];
    const main = clipRing(outline, { u0: -18, v0: -14 });
    m.building(main, 13, wall, FLAT_ROOF, 1);
    m.building(clipRing(outline, { u1: -18, v0: -14 }), 10.5, wall, FLAT_ROOF, 0.8);
    m.windows(main, { from: 0.4, to: 10.6, floors: 3, bay: 4, width: 0.62, height: 0.42, minWall: 6, wall: (_a, _b, n) => n[1] > -0.5 });
    for (const y of [3.4, 6.8, 10.7]) m.band(main, y, y + 0.4, trim, 0.3);
    const front = -14;
    const [left, right, mid] = [-13.4, 19.4, 3];
    // Short wings on both sides of the gable.
    for (const u of [-15.7, 21.6]) for (const y of [1, 4.4, 7.8]) m.pane(u, front, y, 2.6, 1.5, [0, -1]);
    // Three open floors behind the columns, with balconies.
    m.box((left + right) / 2, front - 0.02, 0, right - left - 1, 0.12, 10.4, '#6d6655');
    for (let u = left + 2.2; u < right - 1.5; u += 3.6) for (const y of [0.3, 4.3, 7.7]) m.pane(u, front - 0.05, y, 2.2, 2, [0, -1]);
    for (const y of [3.3, 6.7]) m.box(mid, front - 0.75, y, right - left - 0.6, 1.4, 1.15, wall);
    const face = front - 2.7;
    for (const u of [-11.8, -1.6, 7.6, 17.8]) {
      m.turned('wall', trim, [[0.62, -1], [0.62, 9.7]], 18, u, face + 0.75);
      for (const y of [0, 9.55]) m.box(u, face + 0.75, y, 1.6, 1.4, 0.4, trim);
    }
    // The wide gable they carry.
    const [eaves, ridge, back] = [11.1, 15.5, 4];
    m.block(rect(left, right, face, front), 9.9, eaves, wall);
    m.tri('wall', wall, [left, face, eaves], [right, face, eaves], [mid, face, ridge]);
    m.tri('wall', wall, [right, back, eaves], [left, back, eaves], [mid, back, ridge]);
    m.quad('sheet', '#b9ad8a', [left - 0.4, back, eaves], [left - 0.4, face - 0.3, eaves], [mid, face - 0.3, ridge + 0.12], [mid, back, ridge + 0.12]);
    m.quad('sheet', '#b9ad8a', [right + 0.4, face - 0.3, eaves], [right + 0.4, back, eaves], [mid, back, ridge + 0.12], [mid, face - 0.3, ridge + 0.12]);
    m.block(rect(left - 0.3, right + 0.3, face - 0.25, face), eaves - 0.35, eaves, trim);
    m.disc(mid, face - 0.06, eaves + 0.05, 2.9, [0, -1], '#e3c377', 'wall', 0.5);
    m.box(mid, face - 0.1, eaves + 0.05, 1.9, 0.1, 1.9, trim);
    // Entrance: a wide balcony with the name, and a glazed arch above it.
    m.disc(mid, front - 1.5, 4.9, 2.7, [0, -1], '#8fa1a6', 'litGlass', 0.5);
    const porch = rect(-4.4, 10.4, -20.2, front);
    m.block(porch, 3, 3.5, trim, '#b9ad8a');
    for (const edge of [rect(-4.4, 10.4, -20.2, -19.95), rect(-4.4, -4.15, -19.95, front), rect(10.15, 10.4, -19.95, front)]) m.block(edge, 3.3, 5.1, wall);
    m.sign('OLONGAPO CITY HALL', mid, -20.2, 3.6, 0.62, [0, -1], dark);
    m.disc(mid, -20.24, 4.72, 0.33, [0, -1], '#2c5aa0');
    for (const u of [-3.6, 9.6]) m.turned('wall', trim, [[0.34, -1], [0.34, 3]], 14, u, -19.4);
    m.box(mid, front - 0.2, 0, 7, 0.3, 2.9, '#2a3036', 'litGlass');
    m.block(rect(-13, 19, -17.6, front), -1, 0.16, '#b08b78');
    for (let u = -2.6; u < 9; u += 2.2) clump(m, u, -19.3, 5, 0.5);
    roofMachines(m, rect(-16, 22, 6, 20), 12, 6);
    m.turned('paint', '#d8dadb', [[0.09, 0], [0.05, 14.9], [0, 15]], 8, -13, -25);
    const flag = (u: number, y: number): [number, number, number] => [-12.95 + u, -25 + Math.sin(u * 1.9) * 0.18, y];
    for (let i = 0; i < 8; i += 1) {
      const [a, b] = [i * 0.45, (i + 1) * 0.45];
      for (const [y0, y1, color] of [[13.6, 14.5, '#0038a8'], [12.7, 13.6, '#ce1126']] as const) {
        m.quad('wall', color, flag(a, y0), flag(b, y0), flag(b, y1), flag(a, y1));
        m.quad('wall', color, flag(b, y0), flag(a, y0), flag(a, y1), flag(b, y1));
      }
    }
    for (const s of [-0.03, 0.03]) {
      const corners = [flag(0, 12.7), flag(1.5, 13.6), flag(0, 14.5)].map(([u, v, y]): [number, number, number] => [u, v + s, y]);
      if (s < 0) m.tri('wall', '#ffffff', corners[0]!, corners[1]!, corners[2]!);
      else m.tri('wall', '#ffffff', corners[2]!, corners[1]!, corners[0]!);
    }
    for (const u of [-16, 20]) tree(m, u, -24, 5);
  },
};
