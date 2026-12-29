import * as THREE from 'three';
import { circle, hash, type ModelBuilder, type Point } from './kit';
import { DIRECTORY, OSM, PHOTO, WHITE, type LandmarkModel } from './model';
import { arc, clump, lampPost, metalRail, palm } from './props';

function marina(m: ModelBuilder, outline: Point[]): void {
  const red = '#8e2426';
  const trim = '#dedcd3';
  const at = (scale: number): Point[] => outline.map(([u, v]) => [u * scale, v * scale]);
  const tier = (color: string, s0: number, y0: number, s1: number, y1: number, surface: 'wall' | 'paint' = 'wall') => m.loft(surface, color, at(s0), y0, at(s1), y1);
  m.loft('wall', WHITE, at(1.04), -4, at(1.04), 0.5);
  m.block(at(1.04), 0.5, 0.62, trim, trim, 'concrete');
  tier(WHITE, 1, 0.6, 0.7, 12.3);
  // Raised ribs on the eight corners.
  const [foot, head] = [at(1), at(0.7)];
  foot.forEach((p, i) => {
    const q = head[i]!;
    m.bar('wall', trim, [p[0], p[1], 0.5], [q[0], q[1], 12.3], 0.17, 0.13, m.detailed ? 8 : 4);
  });
  for (const [y, s] of [[4.1, 0.913], [8.1, 0.81]] as const) m.block(at(s), y, y + 0.22, trim, trim);
  tier(red, 0.72, 12.3, 0.72, 12.75, 'paint');
  // Two white galleries, then the red drum and the open lantern.
  m.block(at(0.74), 12.75, 13, trim);
  m.block(at(0.82), 13, 13.35, WHITE);
  tier(WHITE, 0.62, 13.35, 0.6, 15.6);
  metalRail(m, at(0.79), 13.35, 1.1, '#4d5357', 3, true);
  m.block(at(0.66), 15.45, 15.65, trim);
  m.block(at(0.74), 15.65, 15.95, WHITE);
  metalRail(m, at(0.71), 15.95, 1, '#4d5357', 3, true);
  tier(WHITE, 0.55, 15.95, 0.52, 18.2);
  tier(red, 0.54, 18.2, 0.54, 18.6, 'paint');
  m.block(at(0.68), 18.6, 19.1, WHITE);
  metalRail(m, at(0.65), 19.1, 1, red, 3, true);
  tier(red, 0.45, 19.1, 0.42, 22.2, 'paint');
  m.block(at(0.5), 22.2, 22.5, red, red, 'paint');
  for (const [u, v] of at(0.38)) m.bar('paint', WHITE, [u, v, 22.4], [u, v, 24.8], 0.11, 0.11, 6);
  m.turned('paint', '#d6d9d9', [[0.5, 22.5], [0.5, 22.8], [0.3, 22.9]], 12);
  m.turned('lamp', '#fff1c4', [[0.45, 22.9], [0.6, 23.5], [0.45, 24.1], [0.1, 24.3]], 14);
  m.block(at(0.47), 24.8, 25, red, red, 'paint');
  m.turned('paint', red, [[1.95, 25], [1.5, 25.4], [0.85, 25.7], [0.5, 25.8], [0.45, 26.2], [0, 26.5]], 24);
  m.bar('paint', red, [0, 0, 26.4], [0, 0, 27], 0.07, 0.04, 6);
  // Round windows on alternate faces, in two rows, and slim ones in the upper tiers.
  for (const [y, scale] of [[6.1, 0.858], [10.2, 0.752]] as const) {
    const ring = at(scale);
    ring.forEach((a, i) => {
      if (i % 2) return;
      const b = ring[(i + 1) % ring.length]!;
      const n = new THREE.Vector2(b[1] - a[1], a[0] - b[0]).normalize();
      for (const [radius, color, out, surface] of [[0.78, trim, 0.1, 'wall'], [0.55, '#26343f', 0.16, 'litGlass']] as const) {
        m.disc((a[0] + b[0]) / 2 + n.x * out, (a[1] + b[1]) / 2 + n.y * out, y, radius, [n.x, n.y], color, surface, 1, m.detailed ? 24 : 12);
      }
    });
  }
  m.windows(at(0.61), { from: 13.6, to: 15.4, floors: 1, bay: 1.7, width: 0.42, height: 0.82, minWall: 1 });
  m.windows(at(0.54), { from: 16.1, to: 18, floors: 1, bay: 1.7, width: 0.4, height: 0.8, minWall: 1 });
  const door = (outline[0]![0] + outline[7]![0]) / 2;
  m.pane(door + 0.02, 0, 0.62, 1.5, 2.7, [-1, 0], true, 'paint', trim);
  m.pane(door - 0.06, 0, 0.62, 1.2, 2.45, [-1, 0], true, 'glass', '#5d1a16');

  // Paved round terrace with palms, a clipped hedge and lamps.
  m.drape('pave', '#cdbfa8', circle(9.6, 28), 0.16, 5);
  m.kerb(circle(9.7, 28), 0.3, 0.3, '#d9d4c7', 'concrete', true);
  for (const [from, to] of [[-150, -100], [-80, -30], [30, 80], [100, 150]] as const) {
    for (const p of arc(7.6, from, to, 5)) clump(m, p[0], p[1], m.ground(p[0], p[1]) + 0.15, 0.62);
  }
  for (const angle of [-125, -55, 55, 125, 0]) {
    const [u, v] = [Math.cos((angle * Math.PI) / 180) * 8, Math.sin((angle * Math.PI) / 180) * 8];
    palm(m, u, v, 7 + hash(angle, 1) * 2.5);
  }
  for (const angle of [160, 200, -20, 20]) lampPost(m, Math.cos((angle * Math.PI) / 180) * 8.8, Math.sin((angle * Math.PI) / 180) * 8.8);
}

export const MARINA: LandmarkModel = {
  name: 'Subic Bay Marina Lighthouse',
  height: 27,
  source: `Outline: ${OSM}. 27 m, octagonal: ${DIRECTORY}. Tiers and colours: photos on ${PHOTO} and the web.`,
  guessed: 'The door, small details and the garden. The photos were taken from far away.',
  build: marina,
};
