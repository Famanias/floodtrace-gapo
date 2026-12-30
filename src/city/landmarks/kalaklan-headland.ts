/**
 * The rock headland that carries Kalaklan Lighthouse: bare dark stone around the tower, a green ridge that joins the hill
 * behind it, the walkway along the top and the breakwater beside the beach.
 *
 * It shares the lighthouse's frame, but its heights are scene heights, with the sea at 0.
 */
import * as THREE from 'three';
import { circle, hash, rect, type ModelBuilder, type Point, type Vec } from './kit';
import { DULL_STEEL, clamp01, globeLamp, logFence, mix, noise, pick, plain, revolve, sheet, smooth, UP, weathered } from './kalaklan-parts';
import type { LandmarkModel } from './model';
import { foliage, tree } from './props';

/** Height of the top of the rock, where the lighthouse stands. */
export const ROCK_TOP = 8.6;
/** The ridge meets the hill here, that many metres north of the tower. */
const RIDGE_END = 104;
/** The walkway is paved from the lighthouse's pad to the foot of the hill path. */
const WALK = { from: 5.4, fenced: 64, to: 101 };
/** The old round tank beside the walkway. */
const DRUM = { u: 2.15, v: 10.5, r: 2.75, height: 1.55 };
/** The sides of the rock go down to here, under the sea bed and the beach. */
const DEEP = -3;

type Track = (x: number) => number;

/** Smooth curve through knots of [place, value]. */
function track(...knots: Array<[x: number, y: number]>): Track {
  const slope = knots.map((_, i) => {
    const [a, b] = [knots[Math.max(0, i - 1)]!, knots[Math.min(knots.length - 1, i + 1)]!];
    return (b[1] - a[1]) / (b[0] - a[0]);
  });
  return (x) => {
    let i = 0;
    while (i < knots.length - 2 && x > knots[i + 1]![0]) i += 1;
    const [[x0, y0], [x1, y1]] = [knots[i]!, knots[i + 1]!];
    const [t, wide] = [clamp01((x - x0) / (x1 - x0)), x1 - x0];
    const [t2, t3] = [t * t, t * t * t];
    return y0 * (2 * t3 - 3 * t2 + 1) + slope[i]! * wide * (t3 - 2 * t2 + t) + y1 * (3 * t2 - 2 * t3) + slope[i + 1]! * wide * (t3 - t2);
  };
}

/** Height of the ridge, and the edges of the walkway, by the distance north of the tower. */
const ridge = track([0, ROCK_TOP], [6, ROCK_TOP], [14, 8.75], [26, 9.35], [40, 9.8], [60, 9.8], [80, 9.6], [RIDGE_END, 9.8]);
const westEdge = track([0, -3.6], [6, -3.6], [13, -3.8], [20, -5], [30, -7.1], [40, -8.5], [52, -9], [62, -8.4], [69, -7.3], [80, -7.2], [RIDGE_END, -8.6]);
const eastEdge = track([0, -0.9], [8, -0.8], [13, -0.5], [20, 0.2], [30, -0.9], [40, -2.2], [52, -3], [62, -3.9], [69, -5.2], [80, -5.1], [RIDGE_END, -6.5]);
/** The land on top reaches a little farther than the paving. */
const westRim: Track = (v) => mix(-4.4, westEdge(v) - 1, smooth(v / 14));
const eastRim = track([0, 4.4], [6, 5], [10.5, 5.6], [15, 4.6], [22, 2.2], [30, 0.4], [40, -1], [52, -1.8], [62, -2.7], [80, -3.8], [RIDGE_END, -5.2]);

/** Smooth 0..1 noise over an area. */
function noise2(x: number, y: number, seed = 0): number {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [s, t] = [smooth(x - i), smooth(y - j)];
  const at = (a: number, b: number) => hash(a + seed * 13.7, b - seed * 5.1);
  return mix(mix(at(i, j), at(i + 1, j), s), mix(at(i, j + 1), at(i + 1, j + 1), s), t);
}

/** Place on the rim of the top, and how the side falls away from there. */
interface Station {
  rim: Point;
  out: Point;
  top: number;
  /** Distance over which the side falls. */
  run: number;
  /** 1 on bare rock, 0 on the green slopes. */
  rock: number;
  /** Flat shelf of rock at the foot: its height and how far it reaches past the slope. */
  shelf: number;
  reach: number;
}

const westRun = track([0, 9.5], [15, 11.5], [30, 14], [60, 16], [RIDGE_END, 11]);
const eastRun = track([0, 8.5], [15, 9], [30, 12], [60, 15], [RIDGE_END, 13]);
const noseRun = track([180, 9.5], [225, 9.5], [270, 8.5], [315, 7.8], [360, 8.5]);
const noseShelf = track([180, 1.9], [215, 2.7], [250, 2.3], [290, 1.3], [330, 0.4], [360, -1]);
const noseReach = track([180, 7], [215, 14], [250, 12], [290, 9], [330, 5], [360, 3]);

function side(v: number, way: -1 | 1): Station {
  const west = way < 0;
  const near = smooth(1 - v / 14);
  return {
    rim: [west ? westRim(v) : eastRim(v), v], out: [way, 0], top: ridge(v) - 0.05,
    run: (west ? westRun : eastRun)(v),
    // The bare rock ends sooner on the beach side.
    rock: smooth(1 - (v - (west ? 9 : 17)) / 15),
    shelf: west ? mix(-2, 1.9, near) : -1, reach: west ? mix(2, 7, near) : 3,
  };
}

function nose(degrees: number): Station {
  const angle = THREE.MathUtils.degToRad(degrees);
  const out: Point = [Math.cos(angle), Math.sin(angle)];
  return { rim: [out[0] * 4.4, out[1] * 4.4], out, top: ROCK_TOP - 0.05, run: noseRun(degrees), rock: 1, shelf: noseShelf(degrees), reach: noseReach(degrees) };
}

/** Point on the side of the headland, d metres out from the rim. */
function slope(place: Station, d: number): Vec {
  const { rim, out, top, run, rock } = place;
  const [u, v] = [rim[0] + out[0] * d, rim[1] + out[1] * d];
  // Bare rock bulges like the back of a whale; earth lies at an even slope.
  const x = d / run;
  const face = top - (top - DEEP) * Math.min(1.4, mix(x ** 1.25, x ** 2.05, rock));
  const flat = place.shelf - (place.shelf - DEEP) * smooth((d - run * 0.6) / (run * 0.4 + place.reach)) ** 1.4;
  const blend = 1.8;
  const over = clamp01(0.5 + (face - flat) / (2 * blend));
  const base = mix(flat, face, over) + blend * over * (1 - over);
  const away = smooth(d / 2.2);
  const lumps = (noise2(u / 5.2, v / 5.2, 1) - 0.5) * 2.3 + (noise2(u / 2.1, v / 2.1, 2) - 0.5) * 0.9 + (noise2(u / 0.9, v / 0.9, 3) - 0.5) * 0.28;
  // Rain has worn shallow gullies down the steep part.
  const round = Math.atan2(v - 2, u) * 7;
  const gully = -0.75 * smooth(1 - Math.abs(noise(round, 4) - 0.5) * 5) * over;
  return [u, v, base + away * (rock * (lumps * mix(0.45, 1, over) + gully) + (1 - rock) * lumps * 0.4)];
}

const ROCK = Object.fromEntries(Object.entries({ dark: '#2c2c2b', mid: '#4a4946', pale: '#7f7c73', wet: '#2a2a29', algae: '#4b5238', straw: '#8d8052', grass: '#5d7038', deep: '#43572c', dirt: '#85745a' }).map(([name, color]) => [name, new THREE.Color(color)])) as Record<'dark' | 'mid' | 'pale' | 'wet' | 'algae' | 'straw' | 'grass' | 'deep' | 'dirt', THREE.Color>;

/** How much grass grows at a place, from 0 to 1. */
function growth([u, v]: Vec, rock: number, d: number): number {
  return clamp01((1 - rock) * 1.9 + (noise2(u / 3.1, v / 3.1, 7) - 0.6) * 1.2 * smooth((1 - rock) * 6) - (d < 1 ? 0.1 : 0));
}

function rockColor([u, v, y]: Vec, steep: number): THREE.Color {
  const patch = noise2(u / 3.7, v / 3.7, 5) * 0.65 + noise2(u / 1.3, v / 1.3, 6) * 0.35;
  const color = ROCK.dark.clone().lerp(ROCK.mid, smooth(patch * 1.5 - 0.25));
  // Level places are bleached, and the steep ones stay black.
  color.lerp(ROCK.pale, clamp01(1 - steep * 1.5) * (0.35 + 0.6 * patch));
  const streak = noise(Math.atan2(v - 2, u) * 19, 8);
  color.lerp(ROCK.pale, steep * smooth((streak - 0.66) * 4) * 0.4);
  color.lerp(ROCK.algae, smooth(1 - Math.abs(y - 0.75) / 0.6) * 0.45);
  return color.lerp(ROCK.wet, smooth((0.7 - y) / 0.6) * 0.85);
}

function grassColor([u, v]: Vec): THREE.Color {
  const patch = noise2(u / 4.3, v / 4.3, 9) * 0.6 + noise2(u / 1.7, v / 1.7, 10) * 0.4;
  return ROCK.deep.clone().lerp(ROCK.grass, smooth(patch * 1.6 - 0.2)).lerp(ROCK.straw, smooth((patch - 0.56) * 4) * 0.7);
}

/** The sides of the headland as one smooth skin, from the hill down the west side, around the tower and back along the east side. */
function body(m: ModelBuilder): void {
  const fine = m.detailed;
  const stations: Station[] = [];
  const steps = fine ? 40 : 20;
  const along = (i: number) => RIDGE_END * (i / steps) ** 1.45;
  for (let i = steps; i > 0; i -= 1) stations.push(side(along(i), -1));
  const turn = fine ? 40 : 16;
  for (let i = 0; i <= turn; i += 1) stations.push(nose(180 + (i / turn) * 180));
  for (let i = 1; i <= steps; i += 1) stations.push(side(along(i), 1));

  const rows = fine ? 18 : 9;
  const [position, grown]: [number[], number[]] = [[], []];
  for (const place of stations) {
    for (let j = 0; j <= rows; j += 1) {
      const d = (place.run + place.reach) * (j / rows);
      const p = slope(place, d);
      position.push(p[0], p[2], -p[1]);
      grown.push(p[2] < 0.9 ? 0 : growth(p, place.rock, d));
    }
  }
  const index: Record<'rock' | 'grass', number[]> = { rock: [], grass: [] };
  const all: number[] = [];
  for (let i = 0; i < stations.length - 1; i += 1) {
    for (let j = 0; j < rows; j += 1) {
      const a = i * (rows + 1) + j;
      const b = a + rows + 1;
      const share = (grown[a]! + grown[a + 1]! + grown[b]! + grown[b + 1]!) / 4;
      const cell = [a, a + 1, b + 1, a, b + 1, b];
      all.push(...cell);
      index[share > 0.5 ? 'grass' : 'rock'].push(...cell);
    }
  }
  const skin = new THREE.BufferGeometry().setIndex(all);
  skin.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  skin.computeVertexNormals();
  const normal = skin.getAttribute('normal');
  const color: number[] = [];
  for (let i = 0; i < grown.length; i += 1) {
    const p: Vec = [position[i * 3]!, -position[i * 3 + 2]!, position[i * 3 + 1]!];
    const steep = smooth((1 - normal.getY(i)) * 1.9);
    color.push(...rockColor(p, steep).lerp(grassColor(p), smooth(grown[i]! * 1.5 - 0.25)).toArray());
  }
  skin.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  for (const surface of ['rock', 'grass'] as const) m.mesh(surface, skin.setIndex(index[surface]), true);

  // The top, under the paving.
  sheet(m, 'grass', fine ? 5 : 2, fine ? 34 : 16, (s, t) => {
    const v = t * RIDGE_END;
    return [mix(westRim(v), eastRim(v), s), v, ridge(v) - 0.05];
  }, (p) => ROCK.dirt.clone().lerp(grassColor(p), smooth((p[1] - 4) / 16) * (0.35 + 0.65 * noise2(p[0] / 2, p[1] / 2, 11))), true);
  m.cap('rock', '#6d6a63', [...Array.from({ length: 17 }, (_, i) => nose(180 + (i / 16) * 180).rim), [4.4, 0.01], [-4.4, 0.01]], ROCK_TOP - 0.05);
}

/** The walkway: v runs north from the tower, t from its west edge (0) to its east edge (1). */
function onWalk(v: number, t: number, lift = 0): Vec {
  return [mix(westEdge(v), eastEdge(v), t), v, ridge(v) + 0.03 + lift];
}

function walkway(m: ModelBuilder): void {
  const fine = m.detailed;
  const { from, to } = WALK;
  const [base, dirt, moss] = ['#96866f', '#66594a', '#504b3a'].map((c) => new THREE.Color(c)) as [THREE.Color, THREE.Color, THREE.Color];
  sheet(m, 'concrete', fine ? 8 : 2, fine ? 64 : 20, (s, t) => onWalk(mix(from, to, t), s), ([u, v]) => {
    const t = (u - westEdge(v)) / (eastEdge(v) - westEdge(v));
    const edge = smooth(1 - Math.min(t, 1 - t) * 6);
    const patch = noise2(u / 2.4, v / 3.4, 12) * 0.6 + noise2(u, v, 13) * 0.4;
    return base.clone().lerp(dirt, smooth(patch * 1.7 - 0.35) * 0.85).lerp(moss, edge * (0.25 + 0.55 * noise(v * 1.3, 14)));
  }, true);
  for (const t of [0, 1]) {
    const count = fine ? 34 : 14;
    for (let i = 0; i < count; i += 1) {
      const [a, b] = [onWalk(mix(from, to, (i + t) / count), t), onWalk(mix(from, to, (i + 1 - t) / count), t)];
      m.quad('concrete', '#7d7263', [b[0], b[1], b[2] - 0.7], [a[0], a[1], a[2] - 0.7], a, b);
    }
  }

  // From the ridge, a narrower path of shallow steps climbs to the end of the road on the hill.
  const climb = new THREE.CatmullRomCurve3([[-7.55, to], [-8.6, 110], [-13, 122], [-19.5, 133], [-25.2, 141.6]].map(([u, v]) => new THREE.Vector3(u, v, 0)));
  const count = fine ? 84 : 16;
  let last = ridge(to) + 0.03;
  for (let i = 0; i < count; i += 1) {
    const [p, q] = [climb.getPointAt(i / count), climb.getPointAt((i + 1) / count)];
    const ahead = climb.getTangentAt((i + 0.5) / count);
    const [w, l]: [Point, Point] = [[-ahead.y * 0.98, ahead.x * 0.98], [q.x - p.x, q.y - p.y]];
    const ring: Point[] = [[p.x - w[0], p.y - w[1]], [p.x - w[0] + l[0], p.y - w[1] + l[1]], [p.x + w[0] + l[0], p.y + w[1] + l[1]], [p.x + w[0], p.y + w[1]]];
    last = Math.max(last, ...ring.map(([u, v]) => m.ground(u, v) + 0.08));
    m.block(ring, last - 0.8, last, pick(['#93887a', '#9c9182', '#8a7f70'], hash(i, 5)), '#6f6658', 'concrete');
  }
  if (!fine) return;

  // Cracks filled with pale mortar, and patches where the top has come off.
  const mark = (points: Vec[], color: string) => {
    for (let i = 1; i < points.length - 1; i += 1) {
      const [a, b, c] = [points[0]!, points[i]!, points[i + 1]!];
      const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
      m.tri('skin', color, a, ccw ? b : c, ccw ? c : b);
    }
  };
  for (let i = 0; i < 17; i += 1) {
    const across = i % 3 === 0;
    let [v, t] = [mix(7, 62, (i + hash(i, 1)) / 17), across ? 0.04 : 0.15 + 0.7 * hash(i, 2)];
    const color = pick(['#b9ad97', '#ab9f8a', '#c4b9a4'], hash(i, 3));
    let wide = 0.03;
    for (let n = 0; n < (across ? 8 : 5); n += 1) {
      const next: [number, number] = across ? [v + (hash(i, n + 20) - 0.5) * 1.1, t + 0.08 + 0.06 * hash(n, i)] : [v + 0.45 + 0.5 * hash(n, i), clamp01(t + (hash(i, n + 40) - 0.5) * 0.12)];
      if (next[1] > 0.97) break;
      const thin = 0.012 + 0.045 * hash(n, i + 9);
      const [a, b] = [onWalk(v, t, 0.015), onWalk(next[0], next[1], 0.015)];
      const [du, dv] = across ? [0, 1] : [1, 0];
      mark([[a[0] - du * wide, a[1] - dv * wide, a[2]], [b[0] - du * thin, b[1] - dv * thin, b[2]], [b[0] + du * thin, b[1] + dv * thin, b[2]], [a[0] + du * wide, a[1] + dv * wide, a[2]]], color);
      [v, t] = next;
      wide = thin;
    }
  }
  for (let i = 0; i < 12; i += 1) {
    const [v, t, size] = [mix(8, 62, hash(i, 51)), 0.12 + 0.76 * hash(i, 52), 0.22 + 0.5 * hash(i, 53)];
    const [u] = onWalk(v, t);
    mark(Array.from({ length: 9 }, (_, n): Vec => {
      const [angle, r] = [(n / 9) * Math.PI * 2, size * (0.55 + 0.6 * hash(n, i))];
      const [a, b] = [u + Math.cos(angle) * r * 0.8, v + Math.sin(angle) * r * 1.5];
      return [a, b, ridge(b) + 0.043];
    }), pick(['#a89c86', '#7a6e5d', '#b3a893', '#6f6353'], hash(i, 54)));
  }
}

/** The old round tank, black with damp, that narrows the walkway in front of the tower. */
function drum(m: ModelBuilder): void {
  const { u, v, r } = DRUM;
  const [sides, foot] = [m.detailed ? 40 : 16, ridge(v) - 0.6];
  const top = ridge(v) + DRUM.height;
  const damp = weathered('#7d7569', top - 0.1, 1.6, foot, 0.25);
  const black = new THREE.Color('#2b2723');
  revolve(m, 'concrete', (p) => {
    const round = Math.atan2(p[1] - v, p[0] - u);
    return damp(p).lerp(black, 0.08 + 0.55 * noise2(round * 5, p[2] * 1.4, 15));
  }, [u, v, 0], UP, [[r, foot], [r, foot + 0.7], [r, foot + 1.1], [r, top - 0.65], [r, top - 0.35], [r, top - 0.12]], sides);
  revolve(m, 'concrete', ([a, b]) => new THREE.Color('#958a79').lerp(black, 0.4 * noise2(a, b, 16)), [u, v, 0], UP, [[r, top - 0.12], [r + 0.06, top - 0.1], [r + 0.06, top - 0.02], [r, top]], sides);
  sheet(m, 'concrete', m.detailed ? 40 : 14, 3, (s, t) => {
    const angle = s * Math.PI * 2;
    return [u + Math.cos(angle) * r * (1 - t), v + Math.sin(angle) * r * (1 - t), top];
  }, ([a, b]) => new THREE.Color('#968a78').lerp(black, 0.15 + 0.5 * noise2(a * 0.9, b * 0.9, 16)), true);
}

/** Fence of steel pipe across the walkway, with barbed wire on slanted arms and an open gate. */
function gate(m: ModelBuilder): void {
  const fine = m.detailed;
  const v = 7.1;
  const posts = [1.5, -0.35, -1.9, -3.5];
  const y = ridge(v) + 0.03;
  const steel = '#9fa5a5';
  for (const u of posts) {
    m.bar('paint', steel, [u, v, y - 0.3], [u, v, y + 2.35], 0.045, 0.045, fine ? 7 : 4);
    m.bar('paint', steel, [u, v, y + 2.32], [u, v + 0.5, y + 2.78], 0.026, 0.02, 4);
  }
  // The gap between the second and third post is the gate, which stands open.
  for (const [a, b] of [[0, 1], [2, 3]] as const) {
    for (const h of [0.15, 1.15, 2.25]) m.bar('paint', steel, [posts[a]!, v, y + h], [posts[b]!, v, y + h], 0.026, 0.026, fine ? 5 : 3);
  }
  m.bar('paint', steel, [posts[1]!, v, y + 2.25], [posts[2]!, v, y + 2.25], 0.026, 0.026, fine ? 5 : 3);
  if (!fine) return;
  for (let k = 1; k <= 4; k += 1) m.bar('paint', DULL_STEEL, [posts[0]!, v + 0.12 * k, y + 2.32 + 0.11 * k], [posts[3]!, v + 0.12 * k, y + 2.32 + 0.11 * k], 0.009, 0.009, 3);
  const mesh = (from: Point, to: Point) => {
    const wide = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const at = (x: number, h: number): Vec => [mix(from[0], to[0], x / wide), mix(from[1], to[1], x / wide), y + 0.15 + h];
    const tall = 2.1;
    for (let x = -tall; x < wide; x += 0.21) {
      const [a, b] = [Math.max(0, -x), Math.min(tall, wide - x)];
      if (b - a < 0.05) continue;
      m.bar('paint', '#a3aaaa', at(x + a, a), at(x + b, b), 0.006, 0.006, 3);
      m.bar('paint', '#a3aaaa', at(wide - x - a, a), at(wide - x - b, b), 0.006, 0.006, 3);
    }
  };
  mesh([posts[0]!, v], [posts[1]!, v]);
  mesh([posts[2]!, v], [posts[3]!, v]);
  const leaf: Point = [posts[2]! + 0.25, v - 1.45];
  for (const h of [0.15, 1.15, 2.1]) m.bar('paint', steel, [posts[2]!, v, y + h], [...leaf, y + h], 0.024, 0.024, 5);
  m.bar('paint', steel, [...leaf, y + 0.15], [...leaf, y + 2.1], 0.024, 0.024, 5);
  mesh([posts[2]!, v], leaf);
}

function fences(m: ModelBuilder): void {
  const fine = m.detailed;
  for (const t of [0, 1]) {
    const run: Vec[] = [];
    // The tank closes the gap beside the tower on the east side.
    for (let v = t ? DRUM.v + DRUM.r + 0.1 : 5.9, i = 0; v < WALK.fenced; v += (fine ? 2.15 : 2.8) + 0.7 * hash(i, t + 40), i += 1) {
      run.push(onWalk(v, t ? 1 - 0.18 / (eastEdge(v) - westEdge(v)) : 0.18 / (eastEdge(v) - westEdge(v)), -0.02));
    }
    logFence(m, run, t ? 1 : -1);
  }
  globeLamp(m, [-0.75, 6.4, ROCK_TOP], 4);
  for (const [v, t] of [[25.5, 0.95], [45, 0.05], [61.5, 0.93], [84, 0.1]] as const) globeLamp(m, onWalk(v, t));
}

const ROCKS = ['#6f6c65', '#5f5d58', '#7d7a72', '#68655e', '#878378'].map((c) => new THREE.Color(c));
const WET = new THREE.Color('#3a3833');

/** Rock of tilted layers with rough edges, that reaches well into the ground. */
function ledgeRock(m: ModelBuilder, u: number, v: number, y: number, size: number, wet: number, deep = 2.4, most = 9): void {
  const seed = hash(u * 5.3, v * 3.1) * 50;
  const sides = m.detailed ? (size < 0.45 ? 5 : 6 + Math.floor(hash(seed, 1) * 2.5)) : 5;
  const layers = most === 1 ? 1 : m.detailed ? (size < 0.45 ? 1 : 2 + Math.floor(hash(seed, 2) * 2.6)) : size < 0.9 ? 1 : 2;
  const turn = hash(seed, 3) * 6;
  const [slopeU, slopeV] = [(hash(seed, 4) - 0.5) * 0.7, (hash(seed, 5) - 0.5) * 0.7];
  const long = 1 + hash(seed, 6) * 0.7;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const tall = size * (0.7 + 0.5 * hash(seed, 7));
  // Each layer is a rough polygon that is smaller than the one below and slides a little to one side.
  const ring = (layer: number, h: number, spread: number): Vec[] => Array.from({ length: sides }, (_, i): Vec => {
    const angle = ((i + 0.55 * (hash(seed + i, 8) - 0.5)) / sides) * Math.PI * 2;
    const shrink = (1 - layer * 0.17) * (0.76 + 0.42 * hash(seed + i, 9 + layer * 0.35)) * spread;
    const [a, b] = [Math.cos(angle) * size * long * shrink + layer * size * 0.1, Math.sin(angle) * size * 0.85 * shrink];
    const rough = (hash(seed + i * 1.7, layer + 30) - 0.5) * size * 0.1;
    return [u + a * cos - b * sin, v + a * sin + b * cos, y + h + a * slopeU + b * slopeV + (h > 0 ? rough : 0)];
  });
  const shade = (i: number, layer: number, top: boolean): string => {
    const tone = pick(ROCKS, hash(seed + i * 2.3, layer + (top ? 60 : 50))).clone().multiplyScalar(top ? 1.12 : 0.95);
    return `#${tone.lerp(WET, clamp01(wet * 1.25 - layer * 0.4 - (top ? 0.15 : 0))).getHexString()}`;
  };
  let foot = ring(0, -deep, 1.25);
  for (let layer = 0; layer < layers; layer += 1) {
    const head = ring(layer, tall * ((layer + 0.75 + 0.25 * hash(seed, layer)) / layers), 1);
    const next = layer < layers - 1 ? ring(layer + 1, tall * ((layer + 0.86) / layers), 1.02) : null;
    const mid = head.reduce((sum, p) => [sum[0] + p[0] / sides, sum[1] + p[1] / sides, sum[2] + p[2] / sides] as Vec, [0, 0, 0] as Vec);
    for (let i = 0; i < sides; i += 1) {
      const n = (i + 1) % sides;
      m.quad('rock', shade(i, layer, false), foot[i]!, foot[n]!, head[n]!, head[i]!);
      if (next) m.quad('rock', shade(i, layer, true), head[i]!, head[n]!, next[n]!, next[i]!);
      else m.tri('rock', shade(i, layer, true), head[i]!, head[n]!, mid);
    }
    foot = next ?? foot;
  }
}

/** Ipil-ipil, the thin seaside shrub of the photo: bare stems and feather leaves, some with brown pods. */
function ipil(m: ModelBuilder, u: number, v: number, height: number, y: number): void {
  const fine = m.detailed;
  const seed = hash(u * 1.9, v * 2.3);
  const stems = fine ? 3 + Math.round(seed) : 2;
  const leaves = fine ? 7 : 4;
  for (let i = 0; i < stems; i += 1) {
    const angle = seed * 6 + (i / stems) * Math.PI * 2;
    const reach = height * (0.2 + 0.28 * hash(i, seed));
    const tall = height * (0.7 + 0.35 * hash(seed, i));
    const along = (t: number): Vec => [u + Math.cos(angle) * reach * t ** 1.4, v + Math.sin(angle) * reach * t ** 1.4, y + tall * t];
    m.bar('skin', '#7a6a55', [u, v, y - 0.4], along(0.5), 0.022 + height * 0.006, 0.02, 4);
    m.bar('skin', '#7a6a55', along(0.5), along(1), 0.02, 0.01, 3);
    for (let n = 0; n < leaves; n += 1) {
      const from = along(0.28 + (0.72 * (n + 1)) / leaves);
      const way = angle + n * 2.4 + seed;
      const length = (0.32 + 0.09 * height) * (0.75 + 0.5 * hash(n, i + seed));
      const dry = hash(n * 3 + i, seed * 5) > 0.93;
      const color = dry ? '#6b5040' : pick(['#46602e', '#546e35', '#3b5428', '#697d41'], hash(n, seed + i));
      const [cos, sin] = [Math.cos(way), Math.sin(way)];
      const droop = dry ? -0.7 : 0.28 - 0.35 * hash(i, n);
      const tip: Vec = [from[0] + cos * length, from[1] + sin * length, from[2] + length * droop];
      const wide = length * 0.3;
      const wing = (s: number, back: Vec, k: number): Vec => [back[0] - sin * wide * s * k, back[1] + cos * wide * s * k, back[2] - wide * 0.25 * k];
      for (const s of [-1, 1]) m.frond(color, from, tip, wing(s, tip, 0.45), wing(s, from, 1), 0, length * 3.2);
    }
  }
}

/** Low seaside bush of broad arching leaves. */
function bush(m: ModelBuilder, u: number, v: number, y: number, size: number): void {
  const seed = hash(u * 2.9, v * 1.1);
  for (let i = 0; i < 9; i += 1) {
    const angle = seed * 6 + i * 2.4;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const [reach, rise] = [size * (0.6 + 0.6 * hash(i, seed)), size * (0.45 + 0.75 * hash(seed, i))];
    const point = (d: number, side: number, h: number): Vec => [u + cos * d * reach - sin * side, v + sin * d * reach + cos * side, y + h];
    const color = pick(['#3f5a2b', '#4d6b33', '#5e773b', '#6f7c45'], hash(i, seed + 4));
    for (const s of [-1, 1]) m.frond(color, point(0, 0, -0.05), point(1, 0, rise), point(0.95, s * size * 0.2, rise - 0.12), point(0.15, s * size * 0.34, rise * 0.35), 0, size * 2);
  }
}

/** Tuft of stiff coastal grass. */
function grass(m: ModelBuilder, u: number, v: number, y: number, size: number): void {
  const seed = hash(u * 4.1, v * 6.7);
  for (let i = 0; i < 7; i += 1) {
    const angle = seed * 6 + i * 2.4;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const lean = size * (0.25 + 0.6 * hash(i, seed));
    const tip: Vec = [u + cos * lean, v + sin * lean, y + size * (0.7 + 0.5 * hash(seed, i))];
    const [a, b]: [Vec, Vec] = [[u - sin * 0.035, v + cos * 0.035, y - 0.1], [u + sin * 0.035, v - cos * 0.035, y - 0.1]];
    const color = pick(['#7d8a45', '#96904f', '#66793a', '#a89a5c'], hash(i, seed + 2));
    m.tri('paint', color, a, b, tip);
    m.tri('paint', color, b, a, tip);
  }
}

/** Long dry grass that hangs over the edge of the rock. */
function straw(m: ModelBuilder, [u, v, y]: Vec, size: number, lean: Point): void {
  const seed = hash(u * 2.3, v * 5.9);
  for (let i = 0; i < 13; i += 1) {
    const angle = seed * 6 + i * 2.4;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const long = size * (0.65 + 0.6 * hash(i, seed));
    const root: Vec = [u + cos * 0.16, v + sin * 0.16, y - 0.15];
    const mid: Vec = [root[0] + (lean[0] * 0.25 + cos * 0.16) * long, root[1] + (lean[1] * 0.25 + sin * 0.16) * long, y + long * 0.62];
    const tip: Vec = [mid[0] + (lean[0] * 0.42 + cos * 0.2) * long, mid[1] + (lean[1] * 0.42 + sin * 0.2) * long, y + long * (0.82 + 0.22 * hash(seed, i))];
    const color = pick(['#b08a4a', '#a37b3f', '#c09c5c', '#8f8145'], hash(i, seed + 3));
    const w: Point = [-sin * 0.028, cos * 0.028];
    for (const s of [1, -1]) {
      const [a, b]: [Vec, Vec] = [[root[0] + w[0] * s, root[1] + w[1] * s, root[2]], [root[0] - w[0] * s, root[1] - w[1] * s, root[2]]];
      const [c, d]: [Vec, Vec] = [[mid[0] - w[0] * s, mid[1] - w[1] * s, mid[2]], [mid[0] + w[0] * s, mid[1] + w[1] * s, mid[2]]];
      m.quad('paint', color, a, b, c, d);
      m.tri('paint', color, d, c, tip);
    }
  }
}

function plants(m: ModelBuilder): void {
  const fine = m.detailed;
  // Bushes and thin trees cover the green slopes and leave the rock bare.
  const count = fine ? 64 : 26;
  for (let i = 0; i < count; i += 1) {
    const way = i % 2 ? 1 : -1;
    const v = mix(15, 98, (i + hash(i, 61)) / count);
    const place = side(v, way);
    const d = 0.6 + place.run * 0.62 * hash(i, 62);
    if (hash(i, 63) < place.rock) continue;
    const [u, w, y] = slope(place, d);
    if (y < m.ground(u, w) + 0.1) continue;
    if (!fine) {
      bush(m, u, w, y, 1.1 + hash(i, 64));
      continue;
    }
    if (i % 5 < 2) ipil(m, u, w, 1.6 + 1.8 * hash(i, 64), y);
    else bush(m, u, w, y, 0.9 + 0.8 * hash(i, 64));
    const [a, b, h] = slope(place, d + 1.3);
    bush(m, a, b, h, 0.7 + 0.5 * hash(i, 65));
  }
  // Thick shrubs, most of them on the side of the beach.
  const shrubs = fine ? 40 : 14;
  for (let i = 0; i < shrubs; i += 1) {
    const way = i % 5 < 3 ? -1 : 1;
    const place = side(mix(24, 97, (i + hash(i, 67)) / shrubs), way);
    const [u, v, y] = slope(place, mix(2, place.run * 0.66, hash(i, 68)));
    const size = 0.7 + 0.9 * hash(i, 69);
    foliage(m, u, v, Math.max(y, m.ground(u, v)) + size * 0.25, size, pick(['#4a6830', '#5b7a3a', '#3f5c2b', '#6c7f3f'], hash(i, 70)), 0.7);
  }
  const trees: Array<[v: number, way: -1 | 1, d: number, height: number]> = [[27, -1, 5, 4.6], [33, -1, 9.5, 5.6], [44, -1, 7, 5.2], [57, -1, 10, 6.2], [71, -1, 5.5, 5.4], [40, 1, 7.5, 5], [54, 1, 6, 5.6], [72, 1, 7.5, 6], [86, 1, 6, 5.2]];
  trees.forEach(([v, way, d, height], i) => {
    if (!fine && i % 2) return;
    const [u, w, y] = slope(side(v, way), d);
    tree(m, u, w, height, pick(['#4d6b33', '#5a7a3c', '#456030'], hash(i, 66)), Math.max(y, m.ground(u, w)));
  });
  // Where the breakwater leaves the beach.
  for (const [u, v, height] of [[-43.5, -9.5, 4.8], [-46, 1.2, 4.2], [-41, 3.5, 3.4]] as const) tree(m, u, v, height, '#55763a');
  if (!fine) return;
  for (let i = 0; i < 90; i += 1) {
    const [v, t] = [mix(12, 100, hash(i, 71)), i % 2];
    const [u, , y] = onWalk(v, t);
    grass(m, u + (t ? 1 : -1) * (0.25 + 0.7 * hash(i, 72)), v, y - 0.05, 0.3 + 0.4 * hash(i, 73));
  }
  // Dry grass grows in a few thick stands where earth has caught in the rock.
  const stands: Array<[place: Station, d: number, count: number]> = [[side(13, 1), 3.6, 8], [side(20, 1), 2.4, 8], [side(6, 1), 5.4, 5], [nose(338), 4.6, 5], [side(13, -1), 2.2, 6], [nose(196), 1.6, 4]];
  stands.forEach(([place, d, count], n) => {
    for (let i = 0; i < count; i += 1) {
      const near: Station = { ...place, rim: [place.rim[0], place.rim[1] + (hash(i, n + 81) - 0.5) * 3.2] };
      straw(m, slope(near, d + (hash(i, n + 91) - 0.5) * 2.4), 0.75 + 0.85 * hash(i, n + 83), place.out);
    }
  });
}

/** Loose stones where the rock goes into the sea. */
function stones(m: ModelBuilder): void {
  const count = m.detailed ? 34 : 14;
  for (let i = 0; i < count; i += 1) {
    const place = nose(mix(190, 350, (i + hash(i, 91)) / count));
    const d = place.run + place.reach * (0.1 + 0.5 * hash(i, 92));
    const [u, v, y] = slope(place, d);
    if (y < -1.3 || y > 1.6) continue;
    ledgeRock(m, u, v, y - 0.1, mix(0.25, 0.85, hash(i, 93) ** 2), 0.9, 1);
  }
}

/** The straight breakwater of heaped stone beside the beach, with a flat concrete top. */
function breakwater(m: ModelBuilder): void {
  const fine = m.detailed;
  const [length, crown] = [39, 2];
  m.within(-46, -4, 0, 189, () => {
    m.block(rect(-2, length, -1.5, 1.5), crown - 0.8, crown, '#a19c90', '#8f8a7e', 'concrete');
    m.block(rect(length - 3.4, length + 0.4, -1.9, 1.9), crown - 0.4, crown + 0.28, '#a7a296', '#8f8a7e', 'concrete');
    const [top, foot] = [rect(0, length + 0.6, -2, 2), rect(-3, length + 6, -6, 6)];
    m.loft('rock', '#4c4a45', foot, -2.8, top, crown - 0.35);
    const [step, rows] = fine ? [1.45, 3] : [2.7, 2];
    for (let row = 0; row < rows; row += 1) {
      const t = (row + 0.4) / rows;
      for (const s of [-1, 1]) {
        for (let u = 0.4, i = 0; u < length + 1; u += step * (0.8 + 0.4 * hash(i, row + 5)), i += 1) {
          const [size, off, up] = [mix(0.5, 1.15, hash(i, row * 2 + s)) * (fine ? 1 : 1.4), (hash(row, i + s) - 0.5) * 1.1, (hash(i + s, row + 3) - 0.6) * 0.7];
          ledgeRock(m, u, s * (mix(2.1, 6, t) + off), mix(crown - 0.55, -2.2, t) + up, size, clamp01(t * 2 - 0.3), 0.8, 1);
        }
      }
      for (let i = 0; i < 7; i += 1) {
        const angle = THREE.MathUtils.degToRad(mix(-80, 80, (i + 0.5 * hash(i, row)) / 6));
        const r = mix(1.6, 5.6, t);
        ledgeRock(m, length + 0.4 + Math.cos(angle) * r, Math.sin(angle) * r, mix(crown - 0.6, -2.2, t), mix(0.6, 1, hash(i, row + 9)), clamp01(t * 2 - 0.3), 0.8, 1);
      }
    }
  });
}

/** Worn path from the foot of the ridge to the breakwater, and a tent for bathers. */
function beach(m: ModelBuilder): void {
  const line = new THREE.CatmullRomCurve3([[-27, 66], [-30, 48], [-27.5, 30], [-29, 14], [-37, 2], [-45, -3.6]].map(([u, v]) => new THREE.Vector3(u, v, 0)));
  const count = m.detailed ? 44 : 18;
  sheet(m, 'skin', 2, count, (s, t) => {
    const [p, ahead] = [line.getPointAt(t), line.getTangentAt(t)];
    const half = (0.55 + 0.25 * noise(t * 30, 17)) * (2 * s - 1);
    const [u, v] = [p.x + ahead.y * half, p.y - ahead.x * half];
    return [u, v, m.ground(u, v) + 0.09 - 0.05 * Math.abs(2 * s - 1)];
  }, ([u, v]) => new THREE.Color('#b8a785').lerp(new THREE.Color('#8f8259'), 0.7 * noise2(u, v, 18)));

  const [u, v] = [-41, 17];
  const y = m.ground(u, v);
  const corners = rect(u - 2, u + 2, v - 1.6, v + 1.6);
  for (const [a, b] of corners) m.bar('paint', '#d9dbd6', [a, b, y - 0.3], [a, b, y + 2.25], 0.03, 0.03, 4);
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % 4]!;
    const color = i % 2 ? '#e9ece6' : '#2f9a6b';
    m.tri('sheet', color, [...a, y + 2.2], [...b, y + 2.2], [u, v, y + 3.2]);
    m.tri('sheet', color, [...b, y + 2.2], [...a, y + 2.2], [u, v, y + 3.2]);
    m.quad('sheet', '#e9ece6', [...a, y + 1.95], [...b, y + 1.95], [...b, y + 2.2], [...a, y + 2.2]);
    m.quad('sheet', '#e9ece6', [...b, y + 1.95], [...a, y + 1.95], [...a, y + 2.2], [...b, y + 2.2]);
  });
  m.box(u, v, y, 1.6, 0.7, 0.72, '#8d6b48', 'wood');
}

export const KALAKLAN_HEADLAND: LandmarkModel = {
  name: '',
  height: 14.4,
  level: 0,
  source: "Shape of the rock, walkway, fences, tank, gate, lamps, beach and breakwater: three photos from the project's owner. Their view from the hill road fits the mapped hill and gives the place of the breakwater.",
  guessed: 'The height of the rock, the course of the walkway up to the hill, the length of the breakwater, and every stone and plant.',
  build: (m) => {
    body(m);
    walkway(m);
    drum(m);
    gate(m);
    fences(m);
    stones(m);
    plants(m);
    breakwater(m);
    beach(m);
  },
};
