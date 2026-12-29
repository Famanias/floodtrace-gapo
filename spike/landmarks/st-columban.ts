import * as THREE from 'three';
import { FOUNDATION_M, insetRing, type Point } from './kit';
import { HEIGHTS, OSM, WHITE, type LandmarkModel } from './model';

export const ST_COLUMBAN: LandmarkModel = {
  name: 'St. Columban Church',
  height: 12.2,
  source: `Fan-shaped outline: ${OSM}. About 8.5 m high: ${HEIGHTS}.`,
  guessed: 'Roof form, colours, windows and the cross.',
  build: (m, outline) => {
    const [wall, roof] = ['#efe6d3', '#7d3b2b'];
    m.loft('wall', wall, outline, -FOUNDATION_M, outline, 5.4);
    m.windows(outline, { from: 0.8, to: 5, floors: 1, bay: 4.4, width: 0.42, height: 0.72, minWall: 8, wall: (a, b) => (a[1] + b[1]) / 2 > -20 });
    const eaves = insetRing(outline, -0.8);
    // The ridge runs from the wide end to the narrow one.
    const ridge = ([, v]: Point): [number, number, number] => {
      const t = THREE.MathUtils.clamp((v + 11) / 33, 0, 1);
      return [-0.5 + t * 6.5, -11 + t * 33, 9.2 - t * 1.5];
    };
    eaves.forEach((a, i) => {
      const b = eaves[(i + 1) % eaves.length]!;
      m.quad('sheet', roof, [...a, 5.2], [...b, 5.2], ridge(b), ridge(a));
    });
    m.cap('wall', wall, eaves, 5.2, false);
    const front: Point = [-0.106, -0.994];
    m.pane(3.4, -20.57, 0, 3, 3.8, front, true, 'glass', '#5b3a22');
    for (const s of [-5.2, 5.2]) m.pane(3.4 + s * 0.994, -20.57 - s * 0.106, 1.2, 1.5, 3, front, true);
    m.box(-0.5, -11, 9, 0.2, 0.2, 3.2, WHITE);
    m.box(-0.5, -11, 11, 1.7, 0.2, 0.2, WHITE);
  },
};
