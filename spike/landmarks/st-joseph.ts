import { circle, insetRing, rect, type Point } from './kit';
import { FLAT_ROOF, OSM, type LandmarkModel } from './model';

export const ST_JOSEPH: LandmarkModel = {
  name: 'St. Joseph Parish Church',
  height: 18.4,
  source: `Outline, 5 to 7 m aisles, 10 m nave, 12 m front and two 15 m bell towers: ${OSM}.`,
  guessed: 'Doors, windows, colours, spires above the 15 m towers and the crosses.',
  build: (m, outline) => {
    const [wall, trim, roof] = ['#ece2cb', '#fbf6ea', '#8c4a35'];
    m.building(outline, 5, wall, FLAT_ROOF, 0.4);
    const aisle = rect(-20.5, 26.6, -9.3, 9.1);
    m.block(aisle, 5, 7, wall, roof);
    const nave = rect(-20.5, 26.6, -6, 5.8);
    m.block(nave, 7, 9.2, wall);
    m.gable(-19.4, 26.7, -6, 5.8, 9.2, 10.6, roof, wall, 0.5);
    m.windows(nave, { from: 7.1, to: 9.1, floors: 1, bay: 3.6, width: 0.4, height: 0.6, minWall: 20 });
    for (let u = -16; u < 25; u += 4.5) for (const s of [-1, 1]) m.pane(u, s < 0 ? -10.9 : 11.05, 1.1, 1.3, 2.9, [0, s], true);
    const front = rect(-26.2, -19.2, -6, 5.8);
    m.block(front, -1, 11, wall);
    m.gable(-26.2, -19.2, -6, 5.8, 11, 13, roof, wall, 0.35);
    const face = -26.2;
    m.pane(face, -0.1, 0, 2.6, 4.2, [-1, 0], true, 'glass', '#5b3a22');
    for (const v of [-3.9, 3.7]) m.pane(face, v, 0, 1.5, 3, [-1, 0], true, 'glass', '#5b3a22');
    m.block(rect(face - 0.3, face, -6, 5.8), 5.3, 5.7, trim);
    m.block(rect(face - 0.3, face, -6, 5.8), 10.6, 11, trim);
    // Round window.
    for (const [radius, color, out] of [[1.55, trim, 0.1], [1.2, '#32506b', 0.2]] as const) {
      const ring = circle(radius, 24, -0.1, 8.1);
      ring.forEach(([v, y], i) => {
        const [w, z] = ring[(i + 1) % 24]!;
        m.tri(color === trim ? 'wall' : 'litGlass', color, [face - out, -0.1, 8.1], [face - out, w, z], [face - out, v, y]);
      });
    }
    for (const v of [-8.75, 8.25]) {
      const u = -23.55;
      const ring = rect(u - 2.75, u + 2.75, v - 2.8, v + 2.8);
      m.block(ring, -1, 15, wall);
      for (const y of [5.3, 10.6, 14.6]) m.band(ring, y, y + 0.4, trim, 0.25);
      for (const n of [[1, 0], [-1, 0], [0, 1], [0, -1]] as Point[]) {
        m.pane(u + n[0] * 2.75, v + n[1] * 2.8, 11.4, 2.1, 2.9, n, true, 'glass', '#1d2226');
        m.pane(u + n[0] * 2.75, v + n[1] * 2.8, 6.9, 1, 2.5, n, true);
      }
      m.loft('sheet', roof, insetRing(ring, -0.35), 15, rect(u - 0.05, u + 0.05, v - 0.05, v + 0.05), 17.6);
      m.box(u, v, 17.4, 0.12, 0.12, 1, trim);
      m.box(u, v, 17.95, 0.12, 0.6, 0.12, trim);
    }
    m.box(-26.1, -0.1, 12.9, 0.16, 0.16, 1.9, trim);
    m.box(-26.1, -0.1, 14, 0.16, 1.1, 0.16, trim);
  },
};
