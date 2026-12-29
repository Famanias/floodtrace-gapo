import * as THREE from 'three';
import { apoBust, tinted, warrior } from './head';
import { circle, clipRing, FOUNDATION_M, hash, insetRing, ModelBuilder, rect, type Bounds, type Point } from './kit';

export type LandmarkId =
  | 'ulo-ng-apo' | 'kalaklan-lighthouse' | 'marina-lighthouse' | 'spanish-gate' | 'st-joseph-church' | 'st-columban-church'
  | 'city-hall' | 'sm-central' | 'sm-downtown' | 'harbor-point-west' | 'harbor-point-east' | 'convention-center';

export interface LandmarkModel {
  /** Name shown over the model. Empty when another part of the same landmark carries it. */
  name: string;
  /** Height of the tallest point above the ground, in metres. */
  height: number;
  /** Where the size and position come from. */
  source: string;
  /** What is a guess rather than taken from a source. */
  guessed: string;
  build: (m: ModelBuilder, outline: Point[]) => void;
}

const WHITE = '#f1efe8';
const TRIM_RED = '#b3261e';
const CONCRETE = '#bdb7aa';
const FLAT_ROOF = '#a9a69d';
const OSM = 'OpenStreetMap';
const PHOTO = 'Wikimedia Commons';
const HEIGHTS = 'Google Open Buildings 2.5D Temporal (2023)';

function lantern(m: ModelBuilder, y: number, radius: number, glassH: number, dome: string, frame: string, sides: number): number {
  m.block(circle(radius * 1.12, sides), y, y + 0.35, frame);
  m.loft('lamp', '#fff3cf', circle(radius, sides), y + 0.35, circle(radius, sides), y + 0.35 + glassH);
  for (const [u, v] of circle(radius * 1.03, sides)) m.box(u, v, y + 0.35, 0.14, 0.14, glassH, frame);
  const top = y + 0.35 + glassH;
  m.block(circle(radius * 1.2, sides), top, top + 0.22, frame);
  const domeH = radius * 0.95;
  m.turned('roof', dome, [0, 0.35, 0.65, 0.88, 1].map((t): [number, number] => [radius * 1.12 * Math.cos((t * Math.PI) / 2), top + 0.22 + domeH * Math.sin((t * Math.PI) / 2)]), sides);
  m.turned('roof', dome, [[0.16, top + 0.2 + domeH], [0.16, top + 0.5 + domeH], [0, top + 0.75 + domeH]], 8);
  return top + 0.95 + domeH;
}

function tree(m: ModelBuilder, u: number, v: number, height: number): void {
  m.turned('wall', '#6b5a45', [[0.16, 0], [0.12, height * 0.5]], 6, u, v);
  m.turned('wall', '#4f7a3c', [[0.1, height * 0.4], [height * 0.24, height * 0.55], [height * 0.26, height * 0.75], [0, height]], 8, u, v);
}

/** A row of leafy clumps along an arc, in degrees. */
function hedge(m: ModelBuilder, radius: number, from: number, to: number, y: number, size: number): void {
  const step = (size * 1.05 * 180) / (Math.PI * radius);
  for (let angle = from; angle <= to; angle += step) {
    const pick = hash(angle, radius);
    const r = size * (0.8 + pick * 0.45);
    const clump = new THREE.IcosahedronGeometry(r, 1).rotateY(pick * 6).scale(1, 0.95, 1);
    const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
    m.mesh('wall', tinted(clump.translate(cos * radius, y + r * 0.55, -sin * radius), ['#41702f', '#4f8237', '#35622b'][Math.floor(pick * 3)]!));
  }
}

function hedgeClump(m: ModelBuilder, u: number, v: number, y: number, size: number): void {
  m.mesh('wall', tinted(new THREE.IcosahedronGeometry(size * (0.8 + hash(u, v) * 0.5), 1).translate(u, y, -v), '#4f8237'));
}

/** Machinery on a flat roof. */
function rooftopUnits(m: ModelBuilder, ring: Point[], y: number, step: number): void {
  const us = ring.map((p) => p[0]);
  const vs = ring.map((p) => p[1]);
  const [u0, u1, v0, v1] = [Math.min(...us) + 5, Math.max(...us) - 5, Math.min(...vs) + 5, Math.max(...vs) - 5];
  const inside = (u: number, v: number) => insetRing(ring, 3).every((a, i, all) => {
    const b = all[(i + 1) % all.length]!;
    return (b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0]) > 0;
  });
  for (let u = u0; u < u1; u += step) {
    for (let v = v0; v < v1; v += step) {
      const pick = hash(u, v);
      if (pick < 0.5 || !inside(u, v)) continue;
      m.box(u, v, y, 2.2 + pick * 2.4, 1.8 + pick, 1.1 + pick, '#c9cac6', 'roof');
    }
  }
}

interface MallPart { box: Bounds; height: number; wall: string; glass?: boolean; units?: number; roof?: string }

/** A big building made of parts that share one outline but have their own heights. */
function massing(m: ModelBuilder, outline: Point[], parts: MallPart[], band: string): void {
  for (const part of parts) {
    const ring = clipRing(outline, part.box);
    if (ring.length < 3) continue;
    const { height } = part;
    m.building(ring, height, part.wall, part.roof ?? '#c4c5c0', 1.1);
    m.band(ring, height - 2.6, height - 1.3, band);
    m.pilasters(ring, 0, height - 2.6, 12.6, part.wall);
    if (part.glass) m.windows(ring, { from: 0.4, to: Math.min(height - 3, 9.4), floors: 2, bay: 4.2, width: 0.86, height: 0.74 });
    else m.windows(ring, { from: height * 0.45, to: height - 3.2, floors: 1, bay: 9, width: 0.34, height: 0.4, minWall: 18 });
    if (part.units) rooftopUnits(m, ring, height - 1.1, part.units);
  }
}

export const MODELS: Record<LandmarkId, LandmarkModel> = {
  'ulo-ng-apo': {
    name: 'Ulo ng Apo',
    height: 8.6,
    source: `Position and island size: the "Apo Rotonda" roundabout in ${OSM}. Shape and colours: photos from 2025 and earlier on ${PHOTO}.`,
    guessed: 'The direction it looks, and the back of the statues. Heights are estimated from a photo.',
    build: (m) => {
      const ring = 48;
      m.block(circle(6.6, ring), -FOUNDATION_M, 0.16, '#d9a63a');
      m.turned('wall', '#4d8a3c', [[6.45, 0.16], [6.35, 0.34]], ring);
      m.turned('wall', '#8cc152', [[6.35, 0.34], [6.1, 0.5], [5.35, 1.3]], ring);
      m.block(circle(5.35, ring), 1.3, 1.42, '#e4e6df', '#5b4a37');
      m.railing(circle(5.15, 24), 1.42, 0.95, '#eceee9');
      // Dark granite plinth with a red line, under a wide pale disc.
      m.turned('roof', '#454b52', [[2.75, 1.3], [2.33, 3.7]], 16);
      m.turned('roof', '#7a3a30', [[2.35, 3.7], [2.31, 3.88]], 16);
      m.turned('roof', '#454b52', [[2.31, 3.88], [2.16, 4.75]], 16);
      m.turned('roof', '#a9aba8', [[2.16, 4.75], [2.95, 5.12]], ring);
      m.turned('roof', '#dcdcd6', [[2.95, 5.12], [3, 5.24], [2.5, 5.5], [0, 5.5]], ring);
      const turn = 225; // Looks south-west, at traffic coming up Rizal Avenue.
      const place = (parts: THREE.BufferGeometry[], angle: number, radius: number, y: number) => {
        const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
        for (const part of parts) m.mesh('roof', part.rotateY((angle * Math.PI) / 180).translate(cos * radius, y, -sin * radius));
      };
      place(apoBust(2), turn, 0, 5.48);
      for (const offset of [45, 135, 225, 315]) {
        const angle = turn + offset;
        m.block(circle(0.55, 4, Math.cos((angle * Math.PI) / 180) * 3.7, Math.sin((angle * Math.PI) / 180) * 3.7, ((angle + 45) * Math.PI) / 180), 1.4, 2.05, '#c9c8c0');
        place(warrior(2.45), angle, 3.7, 2.05);
        hedge(m, 4.45, angle + 11, angle + 79, 1.42, 0.52);
        hedge(m, 3.7, angle + 16, angle + 74, 1.42, 0.6);
      }
    },
  },

  'kalaklan-lighthouse': {
    name: 'Kalaklan Lighthouse',
    height: 15,
    source: 'Position, 15 m concrete post, one-storey shelter, large lantern, all white: Lighthouse Directory (ibiblio.org/lighthouse/phlnw.htm).',
    guessed: 'Proportions of the shelter, gallery and lantern.',
    build: (m) => {
      const base = rect(-3, 3, -2.6, 2.6);
      m.building(base, 3.7, WHITE, FLAT_ROOF, 0.5);
      m.windows(base, { from: 0.7, to: 3.1, floors: 1, bay: 2.6, width: 0.4, height: 0.5, wall: (_a, _b, n) => n[0] < 0.5 });
      m.pane(3, 0, 0, 1.1, 2.2, [1, 0], false, 'glass', '#5a4632');
      m.loft('wall', WHITE, rect(-1.05, 1.05, -1.05, 1.05), 3.2, rect(-0.8, 0.8, -0.8, 0.8), 10.2);
      for (const y of [5.2, 7.6]) m.pane(0.93 - (y - 5) * 0.03, 0, y, 0.45, 0.9, [1, 0]);
      m.loft('wall', WHITE, circle(0.95, 12), 9.6, circle(2.2, 12), 10.4);
      m.block(circle(2.2, 12), 10.4, 10.65, WHITE);
      m.railing(circle(2.1, 12), 10.65, 1, WHITE);
      lantern(m, 10.65, 1.35, 2, WHITE, WHITE, 10);
    },
  },

  'marina-lighthouse': {
    name: 'Subic Bay Marina Lighthouse',
    height: 27,
    source: `Outline: ${OSM}. 27 m, octagonal: Lighthouse Directory (ibiblio.org/lighthouse/phlnw.htm). Tiers and colours: a photo on ${PHOTO}.`,
    guessed: 'Door position and small details. The photo was taken from far away.',
    build: (m, outline) => {
      const red = '#7d1f22';
      const at = (scale: number): Point[] => outline.map(([u, v]) => [u * scale, v * scale]);
      const tier = (color: string, s0: number, y0: number, s1: number, y1: number, surface: 'wall' | 'roof' = 'wall') => m.loft(surface, color, at(s0), y0, at(s1), y1);
      m.loft('wall', WHITE, outline, -FOUNDATION_M, outline, 0);
      tier(WHITE, 1, 0, 0.7, 12.3);
      tier(red, 0.72, 12.3, 0.72, 12.75);
      // Two white galleries, then the red drum and the open lantern.
      m.block(at(0.8), 12.75, 13.35, WHITE);
      tier(WHITE, 0.62, 13.35, 0.6, 15.6);
      m.railing(at(0.77), 13.35, 1.1, '#5b5f63');
      m.block(at(0.72), 15.6, 15.95, WHITE);
      tier(WHITE, 0.55, 15.95, 0.52, 18.2);
      tier(red, 0.54, 18.2, 0.54, 18.6);
      m.block(at(0.68), 18.6, 19.1, WHITE);
      m.railing(at(0.65), 19.1, 1, red);
      tier(red, 0.45, 19.1, 0.42, 22.2);
      m.block(at(0.5), 22.2, 22.5, red);
      for (const [u, v] of at(0.36)) m.box(u, v, 22.5, 0.2, 0.2, 2.3, WHITE);
      m.turned('lamp', '#fff3cf', [[0.55, 22.5], [0.6, 23.4], [0.3, 24.2], [0, 24.3]], 10);
      m.block(at(0.47), 24.8, 25, red);
      m.turned('roof', red, [[1.95, 25], [0.85, 25.7], [0.5, 25.8], [0.45, 26.2], [0, 26.5]], 16);
      m.turned('roof', red, [[0.07, 26.4], [0.05, 27]], 6);
      // Round windows on alternate faces, in two rows.
      for (const [y, scale] of [[4.4, 0.893], [10, 0.756]] as const) {
        const ring = at(scale);
        ring.forEach((a, i) => {
          if (i % 2) return;
          const b = ring[(i + 1) % ring.length]!;
          const n = new THREE.Vector2(b[1] - a[1], a[0] - b[0]).normalize();
          for (const [radius, color, out] of [[0.75, '#c9c9c2', 0.1], [0.55, '#26343f', 0.16]] as const) {
            m.disc((a[0] + b[0]) / 2 + n.x * out, (a[1] + b[1]) / 2 + n.y * out, y, radius, [n.x, n.y], color, color === '#26343f' ? 'litGlass' : 'wall');
          }
        });
      }
      m.pane((outline[0]![0] + outline[7]![0]) / 2, 0, 0, 1.4, 2.6, [-1, 0], true, 'glass', '#6b1d17');
    },
  },

  'spanish-gate': {
    name: 'Spanish Gate',
    height: 7.7,
    source: `Outline: ${OSM}. West gate of the 1885 arsenal with an archway, guardrooms and gun ports: Historical Marker Database (hmdb.org/m.asp?m=68100). Turrets, broken rear wall, stone and cannon: a side photo on ${PHOTO}.`,
    guessed: 'Heights, arch size and the middle of the front, which the photo does not show.',
    build: (m, outline) => {
      const [u0, u1] = [outline[0]![0], outline[2]![0]];
      const half = outline[0]![1];
      const [stone, light] = ['#7b7573', '#8d8683'];
      const [arch, spring, height] = [1.9, 2.3, 5.2];
      const rear = u0 + 3.7; // Behind this line the walls are broken off lower down.
      const curve = Array.from({ length: 17 }, (_, i): Point => {
        const angle = Math.PI - (i / 16) * Math.PI;
        return [Math.cos(angle) * arch, spring + Math.sin(angle) * arch];
      });
      for (const side of [-1, 1]) {
        const part = (a: number, b: number) => (side < 0 ? rect(a, b, -half, -arch) : rect(a, b, arch, half));
        m.block(part(u0, rear), -FOUNDATION_M, height, stone, stone, 'stone');
        m.block(part(rear, u1), -FOUNDATION_M, 3.7, stone, stone, 'stone');
        for (let i = 0; i < 5; i += 1) m.box(rear + 0.25 + hash(i, side) * 0.7, side * (arch + 0.7 + i * 0.95), 3.7, 0.55 + hash(i) * 0.6, 0.95, 0.2 + hash(side, i) * 1.1, stone, 'stone');
        // Ledges at floor height and under the parapet.
        const ledge = side < 0 ? rect(u0 - 0.14, u1 + 0.14, -half - 0.14, -arch - 0.02) : rect(u0 - 0.14, u1 + 0.14, arch + 0.02, half + 0.14);
        m.block(ledge, 1.95, 2.15, light, light, 'stone');
        m.block(side < 0 ? rect(u0 - 0.16, rear + 0.05, -half - 0.16, -arch) : rect(u0 - 0.16, rear + 0.05, arch, half + 0.16), height - 0.35, height - 0.12, light, light, 'stone');
        for (let i = 0; i < 3; i += 1) m.pane(u0 + 0.9 + i * 1.05, side * half, 4.05, 0.5, 0.26, [0, side], false, 'glass', '#1b1a18');
        m.pane(u0 + 2.6, side * half, 0.7, 0.7, 0.8, [0, side], false, 'glass', '#1b1a18');
        // Parapet along the side walls.
        for (let u = u0 + 1.5; u < rear; u += 1) m.box(u, side * (half - 0.25), height, 0.6, 0.5, 0.35 + hash(u, side) * 0.55, stone, 'stone');
      }
      for (let i = 0; i < curve.length - 1; i += 1) {
        const [[v0, y0], [v1, y1]] = [curve[i]!, curve[i + 1]!];
        m.quad('stone', stone, [rear, v0, y0], [rear, v1, y1], [rear, v1, height], [rear, v0, height]);
        m.quad('stone', stone, [u0, v1, y1], [u0, v0, y0], [u0, v0, height], [u0, v1, height]);
        m.quad('stone', stone, [u0, v0, y0], [u0, v1, y1], [rear, v1, y1], [rear, v0, y0]);
        // Ring of wedge stones around the arch.
        const grow = (v: number, y: number): Point => [v * 1.24, spring + (y - spring) * 1.24];
        const [p, q] = [grow(v0, y0), grow(v1, y1)];
        m.quad('stone', light, [rear + 0.12, v0, y0], [rear + 0.12, v1, y1], [rear + 0.12, ...q], [rear + 0.12, ...p]);
        m.quad('stone', light, [u0 - 0.12, v1, y1], [u0 - 0.12, v0, y0], [u0 - 0.12, ...p], [u0 - 0.12, ...q]);
      }
      m.cap('stone', light, rect(u0, rear, -arch, arch), height);
      for (let v = -half + 2; v <= half - 1.9; v += 1.2) m.box(u0 + 0.25, v, height, 0.5, 0.65, 0.75, stone, 'stone');
      for (const s of [-1, 1]) {
        // Corner turret: a square pier, a round shaft and a flared top with battlements.
        const [u, v] = [u0 + 0.35, s * (half - 0.35)];
        m.block(rect(u - 1.15, u + 1.15, v - 1.15, v + 1.15), -FOUNDATION_M, 3.5, stone, light, 'stone');
        m.block(rect(u - 1.28, u + 1.28, v - 1.28, v + 1.28), 3.5, 3.72, light, light, 'stone');
        m.turned('stone', stone, [[1, 3.72], [0.94, 6.1], [1.18, 6.45]], 16, u, v);
        m.block(circle(1.2, 16, u, v), 6.45, 6.95, stone, stone, 'stone');
        for (let i = 0; i < 6; i += 1) {
          const angle = (i / 6) * Math.PI * 2;
          const corner = (radius: number, turn: number): Point => [u + Math.cos(angle + turn) * radius, v + Math.sin(angle + turn) * radius];
          m.block([corner(0.85, -0.3), corner(1.2, -0.3), corner(1.2, 0.3), corner(0.85, 0.3)], 6.95, 7.65, stone, stone, 'stone');
        }
        m.pane(u - 1.15, v, 1.4, 0.3, 1.2, [-1, 0], false, 'glass', '#1b1a18');
        // An old cannon on a concrete rest, outside each side wall.
        const gun = s * (half + 3);
        m.block(rect(u0 + 0.4, u0 + 1.1, gun - 0.5, gun + 0.5), -1, 0.55, '#8f8d86', '#8f8d86', 'wall');
        const barrel = new THREE.CylinderGeometry(0.17, 0.27, 3.1, 14).rotateZ(Math.PI / 2 - 0.12).translate(u0 + 0.3, 0.78, -gun);
        m.mesh('roof', tinted(barrel, '#2a2d38'));
        const muzzle = new THREE.TorusGeometry(0.17, 0.045, 8, 16).rotateY(Math.PI / 2).translate(u0 - 1.24, 0.965, -gun);
        m.mesh('roof', tinted(muzzle, '#2a2d38'));
      }
    },
  },

  'st-joseph-church': {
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
        m.loft('roof', roof, insetRing(ring, -0.35), 15, rect(u - 0.05, u + 0.05, v - 0.05, v + 0.05), 17.6);
        m.box(u, v, 17.4, 0.12, 0.12, 1, trim);
        m.box(u, v, 17.95, 0.12, 0.6, 0.12, trim);
      }
      m.box(-26.1, -0.1, 12.9, 0.16, 0.16, 1.9, trim);
      m.box(-26.1, -0.1, 14, 0.16, 1.1, 0.16, trim);
    },
  },

  'st-columban-church': {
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
        m.quad('roof', roof, [...a, 5.2], [...b, 5.2], ridge(b), ridge(a));
      });
      m.cap('wall', wall, eaves, 5.2, false);
      const front: Point = [-0.106, -0.994];
      m.pane(3.4, -20.57, 0, 3, 3.8, front, true, 'glass', '#5b3a22');
      for (const s of [-5.2, 5.2]) m.pane(3.4 + s * 0.994, -20.57 - s * 0.106, 1.2, 1.5, 3, front, true);
      m.box(-0.5, -11, 9, 0.2, 0.2, 3.2, WHITE);
      m.box(-0.5, -11, 11, 1.7, 0.2, 0.2, WHITE);
    },
  },

  'city-hall': {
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
      m.quad('roof', '#b9ad8a', [left - 0.4, back, eaves], [left - 0.4, face - 0.3, eaves], [mid, face - 0.3, ridge + 0.12], [mid, back, ridge + 0.12]);
      m.quad('roof', '#b9ad8a', [right + 0.4, face - 0.3, eaves], [right + 0.4, back, eaves], [mid, back, ridge + 0.12], [mid, face - 0.3, ridge + 0.12]);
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
      for (let u = -2.6; u < 9; u += 2.2) hedgeClump(m, u, -19.3, 5, 0.5);
      rooftopUnits(m, rect(-16, 22, 6, 20), 12, 6);
      m.turned('roof', '#d8dadb', [[0.09, 0], [0.05, 14.9], [0, 15]], 8, -13, -25);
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
  },

  'sm-central': {
    name: 'SM City Olongapo Central',
    height: 31,
    source: `Outline: ${OSM}. Heights of its parts: ${HEIGHTS}.`,
    guessed: 'Facades, colours, and which part is the car park.',
    build: (m, outline) => {
      // The east wing is turned against the rest, so cut it off along its own wall.
      const wing: Point[] = [[52, -32.5], [67.8, -60.3], [134, -33.2], [121, 1.3]];
      massing(m, outline, [
        { box: { u1: -42 }, height: 26, wall: '#e8e6df', units: 11 },
        { box: { u0: -42, v0: 5 }, height: 30.5, wall: '#f1efe9', glass: true, units: 12 },
        { box: { u0: -42, u1: 16, v1: 5 }, height: 25, wall: '#e2dfd6', units: 13 },
      ], '#1f4e9c');
      const deck = clipRing(outline, { u0: 16, u1: 78, v1: 5 });
      m.building(deck, 20.5, '#d3d0c7', '#8f9090', 1.1);
      m.windows(deck, { from: 1, to: 19, floors: 6, bay: 7, width: 0.93, height: 0.42 });
      m.building(wing, 29, '#1d4a3f', '#f0f0ec', 1.1);
      m.band(wing, 26.4, 27.6, '#e9ece8');
      m.windows(wing, { from: 1, to: 25, floors: 6, bay: 4, width: 0.8, height: 0.5 });
      rooftopUnits(m, wing, 27.9, 12);
    },
  },

  'sm-downtown': {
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
      const pad = (radius: number, y: number, color: string) => m.cap('roof', color, circle(radius, 32, 1.5, 11), y);
      pad(9, 25.02, '#4e5355');
      pad(7.4, 25.06, '#f4f4f0');
      pad(6.9, 25.1, '#4e5355');
      for (const [u, v, du, dv] of [[-0.7, 11, 0.7, 6], [3.7, 11, 0.7, 6], [1.5, 11, 3.8, 0.7]] as const) {
        m.cap('roof', '#f4f4f0', rect(u - du / 2, u + du / 2, v - dv / 2, v + dv / 2), 25.14);
      }
    },
  },

  'harbor-point-west': {
    name: 'Harbor Point',
    height: 18.5,
    source: `Outline: ${OSM}. Heights of its parts: ${HEIGHTS}.`,
    guessed: 'Facades, colours and the skylight. The stone entrance, sign and canopy follow a photo on Wikimedia Commons, but which entrance it shows is a guess.',
    build: (m, outline) => {
      const [stone, wood] = ['#e6dfd0', '#a77a4f'];
      massing(m, outline, [
        { box: { u0: -51, u1: 76 }, height: 12, wall: stone, glass: true, units: 13 },
        { box: { u0: 76 }, height: 12.5, wall: '#d9d0bd', glass: true },
        { box: { u1: -51, v1: 14 }, height: 12.5, wall: '#d9d0bd', glass: true, units: 12 },
        { box: { u1: -51, v0: 14 }, height: 14, wall: stone, glass: true },
      ], wood);
      // Raised roof over the atrium, with a long skylight.
      const atrium = rect(-30, 58, -25, 37);
      m.block(atrium, 10.5, 16.8, '#efeae0', '#d4d5d0');
      m.windows(atrium, { from: 12.6, to: 16.4, floors: 1, bay: 5, width: 0.88, height: 0.6 });
      for (let u = -22; u < 50; u += 9) {
        m.quad('litGlass', '#4d6a78', [u, 1, 16.9], [u + 7.6, 1, 16.9], [u + 7.6, 6, 18.4], [u, 6, 18.4]);
        m.quad('litGlass', '#4d6a78', [u + 7.6, 11, 16.9], [u, 11, 16.9], [u, 6, 18.4], [u + 7.6, 6, 18.4]);
      }
      m.box(-70, 7, 11, 26, 13, 4.2, wood);
      // Entrance tower of brown stone with the lit name and a steel canopy.
      m.block(rect(-0.4, 16, -54.4, -46), -1, 15.5, '#8a6a45', '#8a6a45', 'stone');
      m.sign('HARBOR POINT', 7.8, -54.4, 9.2, 1.15, [0, -1], '#2f7fd6', 'litGlass');
      m.block(rect(2.8, 12.8, -58.4, -54.4), 5.2, 5.6, '#3a332c');
      m.pane(7.8, -54.4, 0, 6.6, 4.8, [0, -1]);
      rooftopUnits(m, rect(20, 56, -24, -2), 16.8, 9);
    },
  },

  'harbor-point-east': {
    name: '',
    height: 12.5,
    source: `Outline: ${OSM}. Heights of its parts: ${HEIGHTS}.`,
    guessed: 'Facades and colours.',
    build: (m, outline) => {
      massing(m, outline, [
        { box: { u1: -17 }, height: 12, wall: '#e6dfd0', glass: true, units: 12 },
        { box: { u0: -17, u1: 61 }, height: 9.8, wall: '#d9d0bd', glass: true, units: 13 },
      ], '#a77a4f');
      m.block(rect(60, 125, -14, -8.6), 3.4, 3.8, '#efeae0', '#e2e2dc');
      for (let u = 64; u < 125; u += 7.5) for (const v of [-13.4, -9.2]) m.box(u, v, -1, 0.3, 0.3, 4.4, '#a77a4f');
    },
  },

  'convention-center': {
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
            m.quad('roof', '#c3cbce', [u - 0.2, a, rise(a)], [u + 0.2, a, rise(a)], [u + 0.2, b, rise(b)], [u - 0.2, b, rise(b)]);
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
  },
};
