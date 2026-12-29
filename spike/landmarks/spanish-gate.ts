import * as THREE from 'three';
import { circle, FOUNDATION_M, hash, rect, type ModelBuilder, type Point } from './kit';
import { HMDB, OSM, PHOTO, type LandmarkModel } from './model';
import { clump, hedge, lampPost, palm, tree } from './props';
import { tinted } from './shape';

const STONE = '#7d7367';
const EDGE = '#8a8074';
const DARK = '#0f0e0d';

/** Stepped, pointed battlement on the low walls. */
const STEPPED: Point[] = [[-0.36, 0], [0.36, 0], [0.36, 0.14], [0.26, 0.17], [0.26, 0.29], [0.16, 0.32], [0.16, 0.43], [0.06, 0.5], [0, 0.6], [-0.06, 0.5], [-0.16, 0.43], [-0.16, 0.32], [-0.26, 0.29], [-0.26, 0.17], [-0.36, 0.14]];
/** Rounded battlement above the arch. */
const ROUNDED: Point[] = [[-0.27, 0], [0.27, 0], [0.21, 0.22], [0.25, 0.36], [0.14, 0.56], [0, 0.64], [-0.14, 0.56], [-0.25, 0.36], [-0.21, 0.22]];

const shifted = (outline: Point[], x: number, y: number, scale = 1): Point[] => outline.map(([a, b]) => [x + a * scale, y + b * scale]);

function gate(m: ModelBuilder): void {
  // x runs to the right for someone who stands in front, z backwards. The arch is part of a circle.
  const [half, spring, crown] = [1.76, 2.8, 3.8];
  const radius = (half ** 2 + (crown - spring) ** 2) / (2 * (crown - spring));
  const middle = crown - radius;
  const open = Math.asin(half / radius);
  const steps = m.detailed ? 18 : 9;
  const arch = (r: number, back = false): Point[] => Array.from({ length: steps + 1 }, (_, i): Point => {
    const angle = -open + ((back ? steps - i : i) / steps) * 2 * open;
    return [Math.sin(angle) * r, middle + Math.cos(angle) * r];
  });
  const [front, rear] = [-2.35, -0.55];
  m.extrude('stone', STONE, [[-3.12, -FOUNDATION_M], [-half, -FOUNDATION_M], ...arch(radius), [half, -FOUNDATION_M], [3.12, -FOUNDATION_M], [3.12, 5.02], [-3.12, 5.02]], front, rear);
  for (const [z0, z1] of [[front - 0.13, front], [rear, rear + 0.13]] as const) m.extrude('stone', EDGE, [...arch(radius + 0.02), ...arch(radius + 0.4, true)], z0, z1);
  m.block(rect(-3.24, 3.24, front - 0.13, rear + 0.13), 4.72, 4.86, EDGE, EDGE, 'stone');
  m.block(rect(-3.3, 3.3, front - 0.2, rear + 0.2), 4.86, 5.06, EDGE, EDGE, 'stone');
  for (const x of [-2.2, -1.62, -1.04, 1.04, 1.62, 2.2]) for (const z of [front + 0.16, rear - 0.16]) m.extrude('stone', STONE, shifted(ROUNDED, x, 5.04, 0.92), z - 0.17, z + 0.17);
  // Corner turrets that widen towards their notched tops.
  for (const s of [-1, 1]) {
    const x = s * 2.88;
    const z = (front + rear) / 2;
    m.loft('stone', STONE, rect(x - 0.36, x + 0.36, front - 0.12, rear + 0.12), 4.2, rect(x - 0.44, x + 0.44, front - 0.26, rear + 0.26), 5.5);
    m.block(rect(x - 0.47, x + 0.47, front - 0.3, rear + 0.3), 5.5, 5.64, EDGE, EDGE, 'stone');
    for (const dx of [-0.32, 0.32]) for (const dz of [-1.02, -0.34, 0.34, 1.02]) m.block(rect(x + dx - 0.14, x + dx + 0.14, z + dz - 0.17, z + dz + 0.17), 5.6, 5.95, STONE, STONE, 'stone');
  }
  // The small cup-shaped turret in the middle.
  const cup = (front + rear) / 2;
  m.block(rect(-0.85, 0.85, cup - 0.6, cup + 0.6), 5, 5.3, STONE, STONE, 'stone');
  m.block(rect(-0.55, 0.55, cup - 0.48, cup + 0.48), 5.3, 5.55, STONE, STONE, 'stone');
  m.turned('stone', STONE, [[0.42, 5.55], [0.33, 5.8], [0.36, 5.98], [0.56, 6.2], [0.58, 6.34]], 16, 0, cup);
  m.cap('stone', STONE, circle(0.58, 16, 0, cup), 6.34);
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI * 2 + 0.5;
    const corner = (r: number, turn: number): Point => [Math.cos(angle + turn) * r, cup + Math.sin(angle + turn) * r];
    m.block([corner(0.36, -0.36), corner(0.58, -0.3), corner(0.58, 0.3), corner(0.36, 0.36)], 6.34, 6.68, STONE, STONE, 'stone');
  }

  for (const s of [-1, 1]) {
    const span = (a: number, b: number, z0: number, z1: number) => rect(Math.min(s * a, s * b), Math.max(s * a, s * b), z0, z1);
    // Buttress beside the arch, with a sloping cap and a slit.
    m.loft('stone', STONE, span(1.72, 3.52, -3.02, -2.2), -FOUNDATION_M, span(1.76, 3.36, -2.84, -2.2), 2.72);
    m.loft('stone', EDGE, span(1.7, 3.44, -2.92, -2.2), 2.72, span(1.62, 3.52, -3, -2.2), 2.86);
    m.block(span(1.62, 3.52, -3, -2.2), 2.86, 3, EDGE, EDGE, 'stone');
    m.loft('stone', EDGE, span(1.62, 3.52, -3, -2.2), 3, span(1.76, 3.3, -2.4, -2.2), 3.16);
    m.pane(s * 2.58, -2.9, 1.28, 0.13, 0.66, [0, -1], false, 'paint', DARK);
    m.pane(s * 2.58, -2.88, 1.52, 0.34, 0.1, [0, -1], false, 'paint', DARK);

    // Low wing with a thicker foot, gun slits and a row of pointed battlements.
    const [near, far] = [3.1, 6.86];
    m.block(span(near, far, -2, -1.2), -FOUNDATION_M, 3.56, STONE, STONE, 'stone');
    m.loft('stone', STONE, span(near, far + 0.16, -2.2, -1.9), -FOUNDATION_M, span(near, far + 0.12, -2.14, -1.9), 1.42);
    m.loft('stone', EDGE, span(near, far + 0.14, -2.16, -1.9), 1.42, span(near, far, -2, -1.9), 1.56);
    m.block(span(near, far + 0.1, -2.12, -1.1), 3.42, 3.58, EDGE, EDGE, 'stone');
    for (let i = 0; i < 5; i += 1) m.extrude('stone', STONE, shifted(STEPPED, s * (near + 0.62 + i * 0.7), 3.56, s > 0 ? 0.98 : 0.8), -1.8, -1.42);
    for (let i = 0; i < 4; i += 1) m.pane(s * (near + 0.85 + i * 0.82), -2, 3.1, 0.36, 0.1, [0, -1], false, 'paint', '#9fb0b8');
    for (const x of [1.1, 2.9]) m.pane(s * (near + x), -2.17, 0.62, 0.34, 0.09, [0, -1], false, 'paint', DARK);

    // Guardroom behind it: the walls that are left are broken off unevenly.
    m.block(span(6.1, far, -1.2, 0.3), -FOUNDATION_M, 3.5, STONE, STONE, 'stone');
    const broken: Array<[a: number, b: number, z0: number, z1: number]> = [[6.1, far, 0.3, 1.1], [6.1, far, 1.1, 1.8], [6.1, far, 1.8, 2.48], [5.3, 6.1, 1.8, 2.48], [4.4, 5.3, 1.8, 2.48], [3.7, 4.4, 1.8, 2.48], [3.1, 3.7, 0.6, 2.48], [3.1, 3.7, -0.6, 0.6]];
    broken.forEach(([a, b, z0, z1], i) => m.block(span(a, b, z0, z1), -FOUNDATION_M, 2.9 - i * 0.12 + hash(i, s * 3) * 0.7, STONE, STONE, 'stone'));
    m.drape('grass', '#5f6b34', span(3.7, 6.1, -1.2, 1.8), 0.2, 4);

    // Front lawn with a low stone kerb, then a pavement and the yellow road edge.
    const lawn = span(2, 12.5, -8.2, -2.2);
    m.drape('grass', '#74783c', lawn, 0.22, 5);
    m.kerb([[s * 2, -2.8], [s * 2, -8.2], [s * 12.5, -8.2], [s * 12.5, -2.2]], 0.28, 0.42, '#6e665c', 'stone');
    m.drape('pave', '#a8a093', span(1.9, 13.5, -10.2, -8.3), 0.16, 5);
    m.kerb([[s * 2.4, -10.3], [s * 13.5, -10.3]], 0.24, 0.24, '#dba92b', 'paint');
    clump(m, s * 2.9, -3.7, m.ground(s * 2.9, -3.7) + 0.15, 0.55, '#6a7c43');
    clump(m, s * 2.3, -3.5, m.ground(s * 2.3, -3.5) + 0.15, 0.36, '#7c8a4c');
    // Yellow crotons along the drive, green shrubs behind them.
    hedge(m, [[s * 2.5, 3.2], [s * 2.5, 8.5]], m.ground(s * 2.5, 6) + 0.05, 0.62, '#c9a11f');
    hedge(m, [[s * 3.6, 3.4], [s * 3.6, 9]], m.ground(s * 3.6, 6) + 0.05, 0.7);
    lampPost(m, s * 2.1, 9.4, 3.6);
    lampPost(m, s * 9.4, -1, 3.8);
  }
  m.drape('asphalt', '#6b6a68', rect(-1.9, 1.9, -10.4, 11), 0.17, 5);
  palm(m, -9.6, -4.6, 7.5);
  tree(m, -5.2, 9.5, 6.2);
  tree(m, 6.4, 10, 5.6);

  // Old naval gun on a concrete cradle.
  m.within(-6.6, -5.4, m.ground(-6.6, -5.4) + 0.2, 98, () => {
    for (const u of [-0.75, 0.55]) m.block(rect(u - 0.2, u + 0.2, -0.42, 0.42), -0.5, 0.52, '#a29d93', '#a29d93', 'concrete');
    const profile = [[0.1, -1.72], [0.16, -1.62], [0.1, -1.5], [0.29, -1.42], [0.33, -1.2], [0.3, -0.5], [0.26, -0.45], [0.24, 0.3], [0.21, 0.35], [0.16, 1.5], [0.21, 1.62], [0.21, 1.7], [0.12, 1.72], [0.1, 1.4]] as const;
    const barrel = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), m.detailed ? 20 : 8).rotateZ(-Math.PI / 2 + 0.07).translate(0, 0.78, 0);
    m.mesh('paint', tinted(barrel, '#1b1d20'));
  });
}

export const SPANISH_GATE: LandmarkModel = {
  name: 'Spanish Gate',
  height: 6.7,
  lookAt: 2.6,
  source: `Outline: ${OSM}. West gate of the 1885 arsenal: ${HMDB} (hmdb.org/m.asp?m=68100). The front, its arch, buttresses, battlements, slits and the gun follow front and side photos on that page and on ${PHOTO}.`,
  guessed: 'The guardrooms behind the front, exact heights and the plants.',
  // The front faces the road on the west.
  build: (m) => m.within(0, 0, 0, -90, () => gate(m)),
};
