import * as THREE from 'three';
import { circle, FOUNDATION_M, hash, insetRing, rect, type ModelBuilder, type Point, type Surface, type Vec } from './kit';
import { DIRECTORY, OSM, PHOTO, WHITE, type LandmarkModel } from './model';
import { arc, clump, lampPost, palm, steps } from './props';
import { paint } from './shape';

const TRIM = '#e6e3da';
const RED = '#8a1f22';
const DARK_RED = '#6d191c';
const TAN = '#d3b98f';
const TIMBER = '#4b2c1e';
const IRON = '#33383c';
const STAIN = '#8d8673';

/** One of the eight sides. In its own frame u runs along the wall, -v points out of it and y goes up. */
interface Face { angle: number; from: number; to: number; out: number }
/** Size of the tower at a height, as a share of the mapped outline. */
type Taper = (y: number) => number;

const straight = (scale: number): Taper => () => scale;
/** The shaft narrows from the balcony up to the lower gallery. */
const shaft: Taper = (y) => 0.82 - 0.265 * ((y - 3.95) / 11.05);
const upper: Taper = (y) => 0.462 - 0.034 * ((y - 16.4) / 2.7);

function facesOf(outline: readonly Point[]): Face[] {
  return outline.map((a, i): Face => {
    const b = outline[(i + 1) % outline.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [du, dv] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    return { angle: (Math.atan2(-du, dv) * 180) / Math.PI, from: a[0] * du + a[1] * dv, to: b[0] * du + b[1] * dv, out: a[0] * dv - a[1] * du };
  });
}

const polar = (radius: number, angleDeg: number): Point => arc(radius, angleDeg, angleDeg, 1)[0]!;

const onFace = (m: ModelBuilder, face: Face, draw: () => void): void => m.within(0, 0, 0, face.angle + 90, draw);

/** Wall between two heights with real holes in it. Drawn in the frame of its face. */
function wall(m: ModelBuilder, face: Face, taper: Taper, y0: number, y1: number, color: string, holes: Point[][] = []): void {
  const contour: Point[] = [[face.from * taper(y0), y0], [face.to * taper(y0), y0], [face.to * taper(y1), y1], [face.from * taper(y1), y1]];
  const all = [contour, ...holes].flat();
  const flat = (ring: Point[]) => ring.map(([s, y]) => new THREE.Vector2(s, y));
  const at = ([s, y]: Point): Vec => [s, -face.out * taper(y), y];
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(flat(contour), holes.map(flat)) as Array<[number, number, number]>) {
    const [a, b, c] = [all[i]!, all[j]!, all[k]!];
    const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
    m.tri('wall', color, at(a), at(ccw ? b : c), at(ccw ? c : b));
  }
}

interface Frame { width: number; proud: number; depth: number; color: string }

/** Raised frame around a hole, its deep sides and the pane at the back. Returns how far out the pane is. */
function opening(m: ModelBuilder, face: Face, taper: Taper, hole: Point[], { width, proud, depth, color }: Frame): number {
  const [us, ys] = [hole.map((p) => p[0]), hole.map((p) => p[1])];
  const [u0, u1, y0, y1] = [Math.min(...us), Math.max(...us), Math.min(...ys), Math.max(...ys)];
  // Phones get no hole: there the pane hangs far enough out to clear the leaning wall.
  const pane = face.out * taper((y0 + y1) / 2) - (m.detailed ? depth : -0.13);
  const at = ([s, y]: Point, out: number): Vec => [s, -(face.out * taper(y) + out), y];
  const outer = insetRing(hole, -width);
  hole.forEach((a, i) => {
    const next = (i + 1) % hole.length;
    const [b, c, d] = [hole[next]!, outer[next]!, outer[i]!];
    m.quad('wall', color, at(a, proud), at(d, proud), at(c, proud), at(b, proud));
    if (!m.detailed) return;
    m.quad('wall', color, at(d, proud), at(d, 0), at(c, 0), at(c, proud));
    m.quad('wall', color, at(a, proud), at(b, proud), [b[0], -pane, b[1]], [a[0], -pane, a[1]]);
  });
  // The pane is square: the wall hides what is behind it.
  const over = m.detailed && hole.length > 4 ? 0.06 : 0;
  if (hole.length > 4 && !m.detailed) m.disc((u0 + u1) / 2, -pane, (y0 + y1) / 2, (u1 - u0) / 2, [0, -1], '#26343f', 'glass', 1, 10);
  else m.glass('litGlass', '#2c4458', [u0 - over, -pane, y0 - over], [u1 + over, -pane, y0 - over], [u1 + over, -pane, y1 + over], [u0 - over, -pane, y1 + over]);
  return pane;
}

/** Bar on a pane, from corner to corner, standing out of it. */
function sash(m: ModelBuilder, pane: number, u0: number, u1: number, y0: number, y1: number, color: string, surface: Surface = 'paint', thick = 0.09): void {
  m.box((u0 + u1) / 2, -pane - thick / 2 + 0.01, y0, u1 - u0, thick, y1 - y0, color, surface);
}

/** Ledge that runs all the way round. Each step of its profile is [distance out from the wall, height]. */
function ledge(m: ModelBuilder, ring: readonly Point[], profile: ReadonlyArray<readonly [out: number, y: number]>, color: string, surface: Surface = 'wall'): void {
  for (let i = 0; i < profile.length - 1; i += 1) {
    const [a, b] = [profile[i]!, profile[i + 1]!];
    m.loft(surface, color, insetRing(ring, -a[0]), a[1], insetRing(ring, -b[0]), b[1]);
  }
}

/** Dark run of rain below a ledge. It fades into the wall on all sides but the top. */
function rainStreak(m: ModelBuilder, face: Face, taper: Taper, s: number, top: number, width: number, length: number, color: string): void {
  const at = (side: number, y: number): number[] => [s + side * width * 0.5, y, face.out * taper(y) + 0.03];
  const [a, b, c, d, e, f] = [at(-1, top - length), at(0, top - length), at(1, top - length), at(-1, top), at(0, top), at(1, top)] as [number[], number[], number[], number[], number[], number[]];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([a, b, e, a, e, d, b, c, f, b, f, e].flat(), 3));
  geometry.computeVertexNormals();
  const [clean, dirty] = [new THREE.Color(color), new THREE.Color(color).lerp(new THREE.Color(STAIN), 0.4 + 0.4 * hash(s, top))];
  m.mesh('wall', paint(geometry, (x, y) => (Math.abs(x - s) < 1e-3 && y > top - 1e-3 ? dirty : clean)));
}

/** Crisp strip folded around each corner. */
function corners(m: ModelBuilder, outline: readonly Point[], taper: Taper, levels: readonly number[], color: string, width: number, proud: number): void {
  const count = outline.length;
  const strip = (i: number, y: number): Vec[] => {
    const ring = outline.map(([u, v]): Point => [u * taper(y), v * taper(y)]);
    const outer = insetRing(ring, -proud);
    const towards = (from: Point, to: Point): Point => {
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      return [from[0] + ((to[0] - from[0]) / length) * width, from[1] + ((to[1] - from[1]) / length) * width];
    };
    const [before, after] = [(i + count - 1) % count, (i + 1) % count];
    return [towards(ring[i]!, ring[before]!), towards(outer[i]!, outer[before]!), outer[i]!, towards(outer[i]!, outer[after]!), towards(ring[i]!, ring[after]!)].map((p): Vec => [...p, y]);
  };
  for (let i = 0; i < count; i += 1) {
    for (let n = 0; n < levels.length - 1; n += 1) {
      const [low, high] = [strip(i, levels[n]!), strip(i, levels[n + 1]!)];
      for (let k = m.detailed ? 0 : 1; k < (m.detailed ? 4 : 3); k += 1) m.quad('wall', color, low[k]!, low[k + 1]!, high[k + 1]!, high[k]!);
    }
  }
}

/** Iron railing: strong posts on the corners, two rails and close upright bars. */
function railing(m: ModelBuilder, ring: readonly Point[], y: number, height: number, color: string, gap: number): void {
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const at = (t: number, h: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, y + h];
    m.bar('paint', color, at(0, 0), at(0, height + 0.06), 0.045, 0.045, m.detailed ? 6 : 3);
    m.bar('paint', color, at(0, height), at(1, height), 0.04, 0.04, m.detailed ? 6 : 3);
    m.bar('paint', color, at(0, m.detailed ? 0.12 : height * 0.5), at(1, m.detailed ? 0.12 : height * 0.5), 0.022, 0.022, m.detailed ? 4 : 3);
    if (!m.detailed) return;
    m.turned('paint', color, [[0.07, y + height + 0.05], [0, y + height + 0.17]], 6, a[0], a[1]);
    m.bar('paint', color, at(0, height - 0.13), at(1, height - 0.13), 0.018, 0.018, 4);
    const count = Math.round(length / gap);
    for (let n = 1; n < count; n += 1) m.bar('paint', color, at(n / count, 0.12), at(n / count, height - 0.13), 0.013, 0.013, 3);
  });
}

/** Scrolled bracket that carries a gallery. It is drawn in the plane that points out of the wall. */
const BRACKET: Point[] = [[-0.1, -0.52], [0.06, -0.52], [0.1, -0.4], [0.09, -0.26], [0.2, -0.16], [0.34, -0.1], [0.34, 0], [-0.1, 0]];

function brackets(m: ModelBuilder, face: Face, scale: number, y: number, count: number): void {
  const [from, to] = [face.from * scale + 0.24, face.to * scale - 0.24];
  for (let n = 0; n < count; n += 1) {
    const s = from + ((to - from) * n) / (count - 1);
    m.within(s, -face.out * scale, y, -90, () => m.extrude('wall', TRIM, BRACKET, -0.065, 0.065));
  }
}

/** White lantern on the wall that lights the wall and the floor in front of it. */
function wallLamp(m: ModelBuilder, s: number, out: number, y: number): void {
  m.light(s, -out - 0.5, y, 3.6, 0.5);
  m.box(s, -out - 0.05, y - 0.1, 0.1, 0.1, 0.34, IRON, 'paint');
  m.loft('lamp', '#ffdf9e', circle(0.06, 6, s, -out - 0.17), y - 0.14, circle(0.1, 6, s, -out - 0.17), y + 0.12);
  m.loft('paint', IRON, circle(0.14, 6, s, -out - 0.17), y + 0.12, circle(0.02, 6, s, -out - 0.17), y + 0.24);
}

/** Ground floor in the colors of the hotel, with the balcony on top. */
function podium(m: ModelBuilder, outline: Point[], faces: Face[]): void {
  const scaled = (scale: number): Point[] => outline.map(([u, v]) => [u * scale, v * scale]);
  const [base, floor, top] = [scaled(0.93), 0.45, 3.4];
  const taper = straight(0.93);
  m.loft('stone', '#a99c88', insetRing(base, -0.1), -FOUNDATION_M, insetRing(base, -0.1), floor - 0.1);
  ledge(m, base, [[0.1, floor - 0.1], [0.16, floor - 0.1], [0.16, floor - 0.02], [0.08, floor + 0.04], [0, floor + 0.04]], TRIM, 'concrete');
  faces.forEach((face, i) => {
    onFace(m, face, () => {
      const middle = ((face.from + face.to) / 2) * 0.93;
      const out = face.out * 0.93;
      const door = i === 0 || i === 1 || i === 2 || i === 5;
      const [half, sill, head] = door ? [i === 1 ? 0.95 : 0.8, floor + 0.04, 2.82] : [0.72, 1.25, 2.82];
      const hole = rect(middle - half, middle + half, sill, head);
      wall(m, face, taper, floor, top, TAN, m.detailed ? [hole] : []);
      const pane = opening(m, face, taper, hole, { width: 0.16, proud: 0.07, depth: 0.3, color: TRIM });
      if (!m.detailed) return;
      // Two leaves with stiles and glazing bars: dark timber doors, white windows.
      const [color, surface] = door ? ([TIMBER, 'wood'] as const) : (['#eceae3', 'paint'] as const);
      for (const [a, b] of [[middle - half, middle], [middle, middle + half]] as const) {
        const stile = door ? 0.11 : 0.07;
        sash(m, pane, a, a + stile, sill, head, color, surface);
        sash(m, pane, b - stile, b, sill, head, color, surface);
        for (const y of [sill + (door ? 0.62 : 0), head - stile]) sash(m, pane, a + stile, b - stile, y, y + stile, color, surface, 0.08);
        if (door) sash(m, pane, a + stile, b - stile, sill, sill + 0.62, '#5a3725', surface, 0.05);
        for (const t of [0.36, 0.68]) sash(m, pane, a + stile, b - stile, sill + 0.35 + (head - sill - 0.35) * t, sill + 0.39 + (head - sill - 0.35) * t, color, surface, 0.05);
      }
      if (door) for (const s of [-1, 1]) m.bar('bronze', '#c9a24e', [middle + s * 0.13, -pane - 0.14, 1.35], [middle + s * 0.13, -pane - 0.14, 1.7], 0.022, 0.022, 5);
      else m.box(middle, -out - 0.12, sill - 0.24, half * 2 + 0.5, 0.26, 0.1, TRIM, 'concrete');
      if (door && i !== 1) steps(m, middle - half - 0.3, middle + half + 0.3, -out - 0.8, 0.72, floor, 2, '#cfc6b4');
      // Key course over the opening.
      m.box(middle, -out - 0.1, head + 0.16, half * 2 + 0.56, 0.22, 0.1, TRIM);
      if (door) for (const s of [-1, 1]) wallLamp(m, middle + s * (half + 0.36), out, 2.15);
      for (let n = 0; n < 5; n += 1) rainStreak(m, face, taper, face.from * 0.93 + 0.5 + n * 0.56, top, 0.3, 0.3 + 0.3 * hash(n, i), TAN);
    });
  });
  corners(m, outline, taper, [floor, top], TRIM, 0.24, 0.06);

  // Steps to the front door, with low cheek walls and planted urns.
  onFace(m, faces[1]!, () => {
    const [middle, out] = [((faces[1]!.from + faces[1]!.to) / 2) * 0.93, faces[1]!.out * 0.93];
    steps(m, middle - 1.35, middle + 1.35, -out - 1.35, 1.35, floor + 0.02, 3, '#cfc6b4', 'concrete');
    for (const s of [-1, 1]) {
      m.block(rect(middle + s * 1.53 - 0.17, middle + s * 1.53 + 0.17, -out - 1.4, -out - 0.12), -1.5, 0.62, TRIM, TRIM, 'concrete');
      if (!m.detailed) continue;
      m.block(rect(middle + s * 1.53 - 0.22, middle + s * 1.53 + 0.22, -out - 1.45, -out - 0.12), 0.62, 0.69, TRIM, TRIM, 'concrete');
      m.turned('concrete', '#c0693f', [[0.13, 0.69], [0.12, 0.76], [0.22, 0.98], [0.24, 1.08], [0.18, 1.09]], 10, middle + s * 1.53, -out - 1.18);
      clump(m, middle + s * 1.53, -out - 1.18, 1.02, 0.27, '#4d8033', 1);
    }
  });

  // White pergola over the steps, hung from the balcony.
  if (m.detailed) {
    onFace(m, faces[1]!, () => {
      const [middle, out] = [((faces[1]!.from + faces[1]!.to) / 2) * 0.93, faces[1]!.out * 0.93];
      for (const s of [-1.53, 1.53]) {
        m.bar('paint', TRIM, [middle + s, -out - 1.72, 0], [middle + s, -out - 1.72, 3.12], 0.06, 0.05, 8);
        m.box(middle + s, -out - 0.98, 3.12, 0.1, 1.9, 0.15, TRIM, 'paint');
        m.bar('paint', TRIM, [middle + s, -out - 1.7, 2.55], [middle + s, -out - 1.2, 3.14], 0.03, 0.03, 5);
      }
      for (let n = 0; n < 6; n += 1) m.box(middle, -out - 0.42 - n * 0.28, 3.27, 3.6, 0.06, 0.1, TRIM, 'paint');
    });
  }

  // Balcony: joists that stick out below a thick white edge.
  ledge(m, base, [[0, top], [0.12, top], [0.12, top + 0.14], [0.02, top + 0.2]], TRIM);
  if (m.detailed) {
    for (const face of faces) {
      onFace(m, face, () => {
        const count = 6;
        for (let n = 0; n < count; n += 1) m.box(face.from * 0.93 + 0.12 + ((face.to - face.from) * 0.93 - 0.24) * (n / (count - 1)), -face.out * 0.93 - 0.32, top + 0.03, 0.09, 0.68, 0.17, TRIM);
      });
    }
  }
  const edge = scaled(1.02);
  ledge(m, edge, [[-3, top + 0.2], [0.1, top + 0.2], [0.1, top + 0.3], [0.16, top + 0.36], [0.16, top + 0.5], [0, top + 0.55]], WHITE);
  m.cap('pave', '#c9a98a', edge, top + 0.55);
  railing(m, insetRing(edge, 0.12), top + 0.55, 1.02, IRON, 0.2);
}

function tower(m: ModelBuilder, outline: Point[], faces: Face[]): void {
  const scaled = (scale: number): Point[] => outline.map(([u, v]) => [u * scale, v * scale]);
  // Short bands, so that the uplights have corners to fall on.
  const levels = m.detailed ? [3.95, 6.45, 7.3, 9.3, 10.5, 11.8, 13.8, 15] : [3.95, 7.3, 11, 15];
  const round = (s: number, y: number, radius: number): Point[] => circle(radius, m.detailed ? 20 : 12, s, y);
  faces.forEach((face, i) => {
    onFace(m, face, () => {
      const middle = (face.from + face.to) / 2;
      const windows: Point[][] = [rect(middle * 0.8 - 0.78, middle * 0.8 + 0.78, 4.08, 6.05)];
      // Round windows sit on every other side, one above the other.
      if (i % 2 === 0) windows.push(round(middle * shaft(8.3), 8.3, 0.56), round(middle * shaft(12.8), 12.8, 0.56));
      for (let n = 0; n < levels.length - 1; n += 1) {
        const [y0, y1] = [levels[n]!, levels[n + 1]!];
        wall(m, face, shaft, y0, y1, WHITE, m.detailed ? windows.filter((hole) => hole[0]![1] > y0 && hole[0]![1] < y1) : []);
      }
      windows.forEach((hole, n) => {
        const pane = opening(m, face, shaft, hole, n ? { width: 0.17, proud: 0.08, depth: 0.3, color: TRIM } : { width: 0.13, proud: 0.06, depth: 0.28, color: TRIM });
        if (n === 0) {
          for (const u of m.detailed ? [hole[0]![0] + 0.04, middle * 0.8, hole[1]![0] - 0.04] : []) sash(m, pane, u - 0.04, u + 0.04, 4.08, 6.05, '#f2f1ec');
          if (m.detailed) for (const y of [4.08, 5.42, 5.97]) sash(m, pane, hole[0]![0], hole[1]![0], y, y + 0.07, '#f2f1ec', 'paint', 0.07);
          return;
        }
        const [s, y] = [middle * shaft(hole[0]![1]), hole[0]![1]];
        sash(m, pane, s - 0.035, s + 0.035, y - 0.56, y + 0.56, '#f2f1ec', 'paint', 0.08);
        sash(m, pane, s - 0.56, s + 0.56, y - 0.035, y + 0.035, '#f2f1ec', 'paint', 0.07);
        // Small drip ledge under the frame, and the streaks that run from it.
        if (!m.detailed) return;
        m.box(s, -face.out * shaft(y - 0.8) - 0.07, y - 0.84, 0.62, 0.16, 0.08, TRIM);
        for (const side of [-0.17, 0.2]) rainStreak(m, face, shaft, s + side, y - 0.84, 0.26 + 0.1 * hash(y, side), 0.4 + 1.1 * hash(side, i + y), '#eae7df');
      });
      wall(m, face, straight(0.555), 15.28, 16.02, WHITE);
      for (const [y0, y1] of m.detailed ? [[16.4, 17.7], [17.7, 19]] as const : [[16.4, 19]] as const) wall(m, face, upper, y0, y1, WHITE);
      wall(m, face, straight(0.428), 19.18, 19.72, WHITE);
      if (!m.detailed) return;
      brackets(m, face, 0.555, 16.04, 3);
      brackets(m, face, 0.428, 19.74, 3);
      for (const [taper, y, reach] of [[shaft, 14.98, 1.7], [upper, 18.98, 1.1], [shaft, 6.9, 0]] as const) {
        const [from, to] = [face.from * taper(y) + 0.3, face.to * taper(y) - 0.3];
        for (let n = 0; n < 4 && reach; n += 1) rainStreak(m, face, taper, from + (to - from) * ((n + hash(n, i + y)) / 4), y, 0.14 + 0.2 * hash(i, n + y), reach * (0.4 + 0.8 * hash(n + y, i)), WHITE);
      }
    });
  });
  corners(m, outline, shaft, levels, TRIM, 0.2, 0.055);
  corners(m, outline, upper, [16.4, 17.7, 19], TRIM, 0.13, 0.045);
  ledge(m, scaled(shaft(6.6)), [[-0.02, 6.5], [0.1, 6.5], [0.13, 6.56], [0.13, 6.66], [-0.02, 6.74]], TRIM);
  ledge(m, scaled(shaft(10.5)), [[-0.02, 10.42], [0.08, 10.42], [0.1, 10.47], [0.1, 10.55], [-0.02, 10.61]], TRIM);

  // Red band, bracketed cornice and gallery, twice.
  const band = (scale: number, y: number) => ledge(m, scaled(scale), [[-0.05, y], [0.09, y], [0.12, y + 0.05], [0.12, y + 0.23], [0.09, y + 0.28], [-0.05, y + 0.28]], RED, 'paint');
  const cornice = (scale: number, y: number, reach: number) => {
    ledge(m, scaled(scale), [[0, y], [reach * 0.8, y], [reach * 0.8, y + 0.1], [reach * 0.92, y + 0.16], [reach, y + 0.2], [reach, y + 0.35], [reach - 0.08, y + 0.4]], WHITE);
    m.cap('deck', '#b9b4a8', insetRing(scaled(scale), 0.08 - reach), y + 0.4);
  };
  band(0.555, 15);
  cornice(0.555, 16, 0.46);
  railing(m, insetRing(scaled(0.555), -0.32), 16.4, 1.02, DARK_RED, 0.17);
  band(0.428, 18.96);
  cornice(0.428, 19.7, 0.42);
  railing(m, insetRing(scaled(0.428), -0.28), 20.1, 1, DARK_RED, 0.17);

  // Door to the lower gallery at the back, a white rain pipe and lamps that shine up the walls.
  onFace(m, faces[5]!, () => {
    const out = faces[5]!.out * upper(17.4);
    m.box(0, -out - 0.02, 16.42, 0.86, 0.16, 1.98, TRIM);
    m.box(0, -out - 0.08, 16.42, 0.66, 0.1, 1.86, DARK_RED, 'paint');
  });
  if (m.detailed) {
    onFace(m, faces[7]!, () => {
      const side = (y: number): Vec => [faces[7]!.from * shaft(y) + 0.42, -faces[7]!.out * shaft(y) - 0.13, y];
      m.bar('paint', '#dfddd5', side(3.95), side(14.9), 0.06, 0.06, 7);
      for (const y of [5, 7.4, 9.6, 11.8, 14]) m.box(side(y)[0], side(y)[1] + 0.03, y, 0.2, 0.16, 0.06, '#c9c6bd', 'paint');
    });
  }
  outline.forEach(([u, v], i) => {
    m.light(u * 1.12, v * 1.12, 4.6, 11, 0.42);
    m.light(u * 0.72, v * 0.72, 16.5, 4, 0.5);
    if (!m.detailed) return;
    const angle = Math.atan2(v, u);
    const [x, z] = [Math.cos(angle) * 4.02, Math.sin(angle) * 4.02];
    m.bar('paint', IRON, [x, z, 3.95], [x * 0.965, z * 0.965, 4.17], 0.08, 0.1, 8);
    m.cap('lamp', '#ffe2a8', circle(0.085, 8, x * 0.965, z * 0.965), 4.18);
    if (i % 2) m.box(u * 0.5, v * 0.5, 16.41, 0.14, 0.14, 0.12, IRON, 'paint');
  });
}

/** Round red drum, the open lantern with its lens, and the cap with a small cupola. */
function lantern(m: ModelBuilder): void {
  const red = '#84201f';
  m.turned('paint', red, [[1.3, 20.1], [1.3, 20.25], [1.2, 20.32], [1.17, 21.2], [1.17, 22.62], [1.25, 22.68], [1.36, 22.74], [1.36, 22.88], [1.1, 22.94]], 24);
  m.turned('paint', '#e3dfd6', [[1.14, 22.9], [1.14, 23.12], [0.98, 23.16], [0, 23.16]], 24);
  const ring = (radius: number, y: number, thick: number, color: string) => m.turned('paint', color, [[radius - thick, y - thick], [radius + thick, y - thick], [radius + thick, y + thick], [radius - thick, y + thick]], 16);
  if (m.detailed) {
    // Plates of the drum: upright seams and rows of bolts.
    for (let i = 0; i < 8; i += 1) {
      const angle = (i / 8) * Math.PI * 2 + 0.2;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      m.bar('paint', DARK_RED, [cos * 1.185, sin * 1.185, 20.3], [cos * 1.165, sin * 1.165, 22.64], 0.032, 0.032, 4);
      for (const turn of [0.26, 0.52]) m.box(Math.cos(angle + turn) * 1.2, Math.sin(angle + turn) * 1.2, 22.44, 0.05, 0.05, 0.05, DARK_RED, 'paint');
    }
    ring(1.18, 21.46, 0.03, DARK_RED);
    m.within(0, 0, 0, 90, () => {
      m.box(1.17, 0, 20.12, 0.12, 0.74, 1.8, DARK_RED, 'paint');
      m.box(1.2, 0, 20.2, 0.12, 0.58, 1.62, red, 'paint');
    });
  }
  // Lantern posts, glazing bars and a stepped glass lens around the lamp.
  const posts = 8;
  for (let i = 0; i < posts; i += 1) {
    const angle = ((i + 0.5) / posts) * Math.PI * 2;
    const at = (turn: number, y: number): Vec => [Math.cos(angle + turn) * 1.03, Math.sin(angle + turn) * 1.03, y];
    m.bar('paint', DARK_RED, at(0, 23.1), at(0, 24.9), 0.05, 0.05, m.detailed ? 8 : 4);
    if (m.detailed) m.bar('paint', DARK_RED, at(Math.PI / posts, 23.1), at(Math.PI / posts, 24.9), 0.02, 0.02, 4);
  }
  if (m.detailed) for (const y of [23.72, 24.3]) ring(1.03, y, 0.018, DARK_RED);
  m.turned('bronze', '#b08a45', [[0.34, 23.16], [0.34, 23.26], [0.2, 23.32], [0.2, 23.42], [0.5, 23.46]], 12);
  const lens: Array<[number, number]> = m.detailed
    ? [[0.4, 23.46], [0.46, 23.56], [0.42, 23.58], [0.53, 23.7], [0.49, 23.72], [0.58, 23.86], [0.6, 24], [0.58, 24.14], [0.49, 24.28], [0.53, 24.3], [0.42, 24.42], [0.46, 24.44], [0.36, 24.54]]
    : [[0.42, 23.46], [0.6, 24], [0.38, 24.54]];
  m.turned('lamp', '#ffd68a', lens, 16);
  m.turned('bronze', '#b08a45', [[0.42, 24.54], [0.42, 24.6], [0.1, 24.72], [0.08, 24.95]], 12);
  m.light(0, 0, 24, 3.6, 1);
  for (let i = 0; i < 4; i += 1) m.light(Math.cos(i * 1.571) * 2.1, Math.sin(i * 1.571) * 2.1, 20.3, 4, 0.7);

  m.turned('paint', red, [[0.9, 24.86], [1.12, 24.86], [1.28, 24.94], [1.3, 25.04], [1.24, 25.08], [0.92, 25.27], [0.5, 25.42], [0.46, 25.5], [0, 25.5]], 24);
  if (m.detailed) {
    for (let i = 0; i < 12; i += 1) {
      const angle = (i / 12) * Math.PI * 2;
      const at = (r: number, y: number): Vec => [Math.cos(angle) * r, Math.sin(angle) * r, y];
      m.bar('paint', DARK_RED, at(1.25, 25.09), at(0.92, 25.28), 0.022, 0.022, 4);
      m.bar('paint', DARK_RED, at(0.92, 25.28), at(0.5, 25.43), 0.022, 0.022, 4);
    }
  }
  for (let i = 0; i < 6; i += 1) {
    const [u, v] = [Math.cos(i * 1.0472) * 0.38, Math.sin(i * 1.0472) * 0.38];
    m.bar('paint', DARK_RED, [u, v, 25.48], [u, v, 26.08], 0.035, 0.035, m.detailed ? 6 : 3);
  }
  m.turned('paint', '#3a1516', [[0.16, 25.5], [0.16, 26.08]], 8);
  m.turned('paint', red, [[0.3, 26.04], [0.52, 26.06], [0.53, 26.12], [0.32, 26.28], [0.16, 26.48], [0.07, 26.64], [0.05, 26.7], [0.1, 26.76], [0.05, 26.84], [0.025, 26.86], [0, 27]], 16);
}

/** Outline of a flower bed: a piece of a ring, counter-clockwise. */
const sector = (r0: number, r1: number, a0: number, a1: number, parts: number): Point[] => [...arc(r1, a0, a1, parts), ...arc(r0, a1, a0, parts)];

/** The hotel's wall: its distance from the middle of the tower, less a gap, and the direction it lies in. */
const HOTEL = { distance: 6.55, angle: 49.2 };

/** A place in the garden, pulled in where the hotel's wall would be in the way. */
function clear(radius: number, angle: number): Point {
  const towards = Math.cos(((angle - HOTEL.angle) * Math.PI) / 180);
  return polar(towards > 0 && angle < 97 ? Math.min(radius, HOTEL.distance / towards) : radius, angle);
}

/** Piece of a ring-shaped floor that follows the ground. */
function ringFloor(m: ModelBuilder, surface: Surface, color: string, r0: number, r1: number, a0: number, a1: number, lift: number): void {
  const parts = Math.max(1, Math.round((a1 - a0) / (m.detailed ? 11.25 : 22.5)));
  const [inner, outer] = [r0, r1].map((radius) => Array.from({ length: parts + 1 }, (_, i) => clear(radius, a0 + ((a1 - a0) * i) / parts))) as [Point[], Point[]];
  const at = (p: Point): Vec => [p[0], p[1], m.ground(p[0], p[1]) + lift];
  for (let i = 0; i < parts; i += 1) {
    // Nothing is left of a strip that lies behind the hotel's wall.
    if (Math.hypot(outer[i]![0] - inner[i]![0], outer[i]![1] - inner[i]![1]) < 0.02 && Math.hypot(outer[i + 1]![0] - inner[i + 1]![0], outer[i + 1]![1] - inner[i + 1]![1]) < 0.02) continue;
    m.quad(surface, color, at(inner[i]!), at(outer[i]!), at(outer[i + 1]!), at(inner[i + 1]!));
  }
}

/** Clipped hedge along an arc, with a slightly rounded top. */
function clippedHedge(m: ModelBuilder, radius: number, a0: number, a1: number, height: number, color: string): void {
  const parts = Math.max(2, Math.round((a1 - a0) / (m.detailed ? 7 : 12)));
  const profile: Point[] = [[0.27, 0], [0.31, height * 0.55], [0.24, height * 0.93], [0.1, height], [-0.1, height], [-0.24, height * 0.93], [-0.31, height * 0.55], [-0.27, 0]];
  const row = (i: number): Vec[] => {
    const wave = 1 + 0.05 * Math.sin(i * 2.1 + a0);
    return profile.map(([out, y]): Vec => {
      const [u, v] = polar(radius + out * wave, a0 + ((a1 - a0) * i) / parts);
      return [u, v, m.ground(u, v) + 0.12 + y * wave];
    });
  };
  for (let i = 0; i < parts; i += 1) {
    const [a, b] = [row(i), row(i + 1)];
    for (let k = 0; k < profile.length - 1; k += 1) m.quad('leaf', color, a[k]!, b[k]!, b[k + 1]!, a[k + 1]!);
  }
  for (const [end, flip] of [[row(0), false], [row(parts), true]] as const) for (let k = 1; k < end.length - 1; k += 1) m.tri('leaf', color, end[0]!, end[flip ? k : k + 1]!, end[flip ? k + 1 : k]!);
}

function bench(m: ModelBuilder, radius: number, angle: number): void {
  const [u, v] = polar(radius, angle);
  m.within(u, v, m.ground(u, v) + 0.16, angle + 90, () => {
    // The seat looks back at the tower, so its back rest is on the outer side.
    for (const s of [-0.68, 0.68]) m.box(s, 0, -0.1, 0.12, 0.46, 0.5, '#d3cdbf', 'concrete');
    if (!m.detailed) {
      m.box(0, 0, 0.4, 1.7, 0.46, 0.07, '#8a5a35', 'wood');
      return;
    }
    for (const t of [-0.17, 0, 0.17]) m.box(0, t, 0.4, 1.7, 0.14, 0.05, '#8a5a35', 'wood');
    for (const s of [-0.68, 0.68]) m.bar('paint', IRON, [s, -0.2, 0.4], [s, -0.3, 0.88], 0.022, 0.022, 5);
    for (const y of [0.56, 0.74]) m.box(0, -0.27, y, 1.7, 0.045, 0.12, '#8a5a35', 'wood');
  });
}

/** Low round post with a red collar and a glowing slot. */
function bollard(m: ModelBuilder, radius: number, angle: number): void {
  const [u, v] = polar(radius, angle);
  const y = m.ground(u, v) + 0.14;
  const sides = m.detailed ? 10 : 5;
  m.turned('paint', '#eceae4', [[0.13, y - 0.4], [0.13, y + 0.06], [0.1, y + 0.1], [0.1, y + 0.6]], sides, u, v);
  m.turned('lamp', '#ffe2a8', [[0.085, y + 0.6], [0.085, y + 0.7]], sides, u, v);
  m.turned('paint', RED, [[0.12, y + 0.7], [0.13, y + 0.74], [0.1, y + 0.82], [0, y + 0.86]], sides, u, v);
  m.light(u, v, y + 0.9, 2.6, 0.6);
}

const PATHS = [270, 0, 90, 180];
/** The bed between these two paths would lie inside the hotel, so the paving runs up to its wall there. */
const HOTEL_SIDE = 1;

function garden(m: ModelBuilder): void {
  // Paving: a pale apron, brick bands and a compass star that points away from the tower.
  ringFloor(m, 'pave', '#d6c8ae', 3.4, 5.75, 0, 360, 0.16);
  ringFloor(m, 'pave', '#93503b', 5.75, 6, 0, 360, 0.16);
  const floor = ([u, v]: Point): Vec => [u, v, m.ground(u, v) + 0.16];
  for (let i = 0; i < 16; i += 1) {
    const [a0, a1] = [i * 22.5 - 11.25, i * 22.5 + 11.25];
    const [a, b, c, d, tip] = [clear(6, a0), clear(6, a1), clear(7.2, a1), clear(7.2, a0), clear(7.2, i * 22.5)].map(floor) as [Vec, Vec, Vec, Vec, Vec];
    m.tri('pave', i % 2 ? '#b99a78' : '#a8604a', a, tip, b);
    m.tri('pave', '#dfd4bd', a, d, tip);
    m.tri('pave', '#dfd4bd', b, tip, c);
  }
  ringFloor(m, 'pave', '#93503b', 7.2, 7.45, 0, 360, 0.16);

  const flowers = ['#c2347a', '#d98a1f', '#c2347a', '#d9c13a'];
  PATHS.forEach((path, i) => {
    const width = i ? 9 : 14;
    const next = PATHS[(i + 1) % 4]! + (i ? 0 : 360);
    ringFloor(m, 'pave', '#d6c8ae', 7.45, 9.6, path - width, path + width, 0.16);
    if (i === HOTEL_SIDE + 1) m.kerb([clear(9.7, 97), polar(9.7, 99)], 0.24, 0.2, '#93503b', 'concrete');
    else m.kerb(arc(9.7, path - width, path + width, 2), 0.24, 0.2, '#93503b', 'concrete');
    if (i === HOTEL_SIDE) {
      // A low hedge in tubs along the wall, with a gap for the hotel's door.
      for (const angle of [16, 26, 72, 82]) {
        const [u, v] = clear(6.35, angle);
        m.within(u, v, m.ground(u, v) + 0.16, HOTEL.angle, () => {
          m.box(0, 0, 0, 0.5, 1, 0.42, TRIM, 'concrete');
          clump(m, 0, 0, 0.34, 0.42, angle % 4 ? '#c2347a' : '#4f7d33');
        });
      }
      bollard(m, 9.35, path - width + 2.5);
      return;
    }
    const [a0, a1] = [path + width, next - 9 - (next === 270 ? 5 : 0)];
    const middle = (a0 + a1) / 2;
    ringFloor(m, 'grass', '#55702f', 7.5, 9.6, a0, a1, 0.3);
    m.kerb(sector(7.52, 9.7, a0, a1, m.detailed ? 8 : 4), 0.18, 0.4, '#d9d3c5', 'concrete', true);
    clippedHedge(m, 9.2, a0 + 3, a1 - 3, 0.95, '#3d6a2b');
    clippedHedge(m, 7.95, a0 + 4, middle - 11, 0.5, '#4f7d33');
    clippedHedge(m, 7.95, middle + 11, a1 - 4, 0.5, '#4f7d33');
    // Flowering shrubs in the gap of the low hedge, behind a bench.
    for (const turn of m.detailed ? [-6, 1, 7] : [-4, 5]) {
      const [u, v] = polar(8.15 + 0.25 * hash(turn, i), middle + turn);
      clump(m, u, v, m.ground(u, v) + 0.25, m.detailed ? 0.4 : 0.55, turn % 2 ? flowers[i]! : '#5c8a38');
    }
    bench(m, 6.95, middle);
    // The bed that faces the usual view and the one behind it get one palm, so that the tower stays in sight.
    for (const [turn, height] of i % 2 ? ([[-24, 8.6]] as const) : ([[-19, 8.6], [17, 7.2]] as const)) {
      const [u, v] = polar(8.5, middle + turn);
      palm(m, u, v, height + 1.6 * hash(turn, i));
    }
    const [u, v] = polar(8.6, a0 + 2.5);
    lampPost(m, u, v, 3.7);
    for (const side of i === HOTEL_SIDE + 1 ? [1] : [-1, 1]) bollard(m, 9.35, path + side * (width - 2.5));
  });
}

function marina(m: ModelBuilder, outline: Point[]): void {
  const faces = facesOf(outline);
  podium(m, outline, faces);
  tower(m, outline, faces);
  lantern(m);
  garden(m);
}

export const MARINA: LandmarkModel = {
  name: 'Subic Bay Marina Lighthouse',
  height: 27,
  source: `Outline: ${OSM}. 27 m, octagonal: ${DIRECTORY}. Tiers, colors, the balcony over the ground floor, the round windows with a white cross, the red bands, galleries, drum and lantern: photos on ${PHOTO} and the web, with heights measured against the 27 m.`,
  guessed: 'The sides that no photo shows, the doors and steps, small details, all lamps except the main one, and the whole garden. The photos were taken from far away and trees hide the ground floor.',
  build: marina,
};
