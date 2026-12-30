/** Vehicles of Philippine streets, modelled in code. Metres, wheels on y = 0, front towards +z. */
import * as THREE from 'three';

export type VehicleKind = 'jeepney' | 'tricycle' | 'car' | 'suv' | 'van' | 'truck' | 'motorbike';
export type VehicleDetail = 'near' | 'far';

const CAR_PAINTS = [
  '#f1f1ee', '#eceded', '#e4e5e4', '#bfc3c6', '#a9adb1', '#8b9095', '#4c5054', '#1b1c1e', '#101113', '#232629',
  '#7d1418', '#a31c1f', '#1d3557', '#27476e', '#5a4632',
];

/**
 * Outer sizes include mirrors, racks and bumpers. The route colours are deeper than real paint
 * because the scene's tone mapping washes out strong yellows and greens.
 */
export const VEHICLES: Record<VehicleKind, { length: number; width: number; height: number; paints: string[] }> = {
  jeepney: { length: 6.6, width: 2.4, height: 2.38, paints: ['#e89c00', '#f0ab00', '#c00d12', '#9a0a14', '#0d3a9c', '#0757b5', '#006b30', '#0a8440', '#e05208', '#e9e7df'] },
  tricycle: { length: 2.25, width: 1.9, height: 1.75, paints: ['#e99f00', '#f2b000', '#c50c12', '#d01f16', '#0b3ea0', '#0c62bd', '#006e32', '#108a42', '#e35a06', '#eceae2'] },
  car: { length: 4.42, width: 1.95, height: 1.48, paints: CAR_PAINTS },
  suv: { length: 4.8, width: 2.1, height: 1.88, paints: CAR_PAINTS },
  van: { length: 5.1, width: 2.15, height: 2.1, paints: ['#f3f3f0', '#eeeeeb', '#e6e7e6', '#f0efe8', '#c3c7ca', '#a4a9ad', '#54585c', '#17181a'] },
  truck: { length: 6.15, width: 2.3, height: 2.93, paints: ['#f0f0ec', '#e8e9e8', '#f2f1ea', '#1f55a5', '#2868b0', '#c3201f', '#e0a90f', '#2f7d46'] },
  motorbike: { length: 1.87, width: 0.72, height: 1.12, paints: ['#141416', '#1c1d20', '#b3161b', '#c92020', '#1a49a0', '#d8d9d8', '#7d8287', '#e07a14'] },
};

// ---------------------------------------------------------------------------------------------
// Shape kit

type Vec = readonly [x: number, y: number, z: number];
interface Style { color: readonly [number, number, number]; paint: number; gloss: number }

function style(hex: string, gloss: number): Style {
  const c = new THREE.Color(hex);
  return { color: [c.r, c.g, c.b], paint: 0, gloss };
}

const PAINT: Style = { color: [1, 1, 1], paint: 1, gloss: 0.72 };
const RUBBER = style('#1a1a1b', 0.08);
const PLASTIC = style('#1d1e20', 0.35);
const UNDERSIDE = style('#0c0c0d', 0.05);
const GLASS = style('#0d1418', 0.95);
const CHROME = style('#dfe3e6', 1);
const STEEL = style('#aeb3b7', 0.82);
const ALLOY = style('#9a9ea2', 0.75);
const DARK_RIM = style('#2a2c2e', 0.4);
const LAMP = style('#f1f4f5', 0.9);
/** Smoky lens of a car headlamp, dark enough to show on white paint. */
const LENS = style('#5d6b76', 0.93);
const TAIL_LAMP = style('#a80d10', 0.85);
const AMBER = style('#e57a08', 0.85);
const PLATE = style('#e9ebe6', 0.4);
const BOX_WHITE = style('#dcdedc', 0.5);
const SEAT = style('#3a1d18', 0.3);
const WHITE = style('#f2f1ec', 0.65);
const RED = style('#c3151b', 0.65);
const YELLOW = style('#f0bd10', 0.65);
const BLUE = style('#123f92', 0.65);
const SHIRT = style('#8d949c', 0.1);
const JEANS = style('#262d3b', 0.1);
const SKIN = style('#7b4f35', 0.2);

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec, b: Vec, k = 1): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mix = (a: Vec, b: Vec, t: number): Vec => add(a, sub(b, a), t);
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

interface Triangle { p: [Vec, Vec, Vec]; style: Style }

/**
 * Collects parts. Every part is either a closed shape, which is turned the right way out by its
 * signed volume, or a flat piece with a stated facing. So shapes can be mirrored and written in
 * any point order without holes appearing.
 */
class Shape {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colors: number[] = [];
  readonly paints: number[] = [];
  readonly glosses: number[] = [];

  /** Add one part. Edges sharper than `crease` degrees stay sharp, others are rounded by the normals. */
  part(triangles: Triangle[], crease = 38, facing?: Vec): void {
    const solid = triangles.filter(({ p }) => Math.hypot(...cross(sub(p[1], p[0]), sub(p[2], p[0]))) > 1e-8);
    const corners = solid.length * 3;
    let centre: Vec = [0, 0, 0];
    for (const { p } of solid) for (const v of p) centre = add(centre, v, 1 / corners);
    let outward = 0;
    for (const { p: [a, b, c] } of solid) {
      outward += facing ? dot(cross(sub(b, a), sub(c, a)), facing) : dot(sub(a, centre), cross(sub(b, centre), sub(c, centre)));
    }
    if (outward < 0) for (const t of solid) t.p = [t.p[0], t.p[2], t.p[1]];

    const key = (v: Vec) => v.map((x) => Math.round(x * 2e4)).join();
    const flat = solid.map(({ p: [a, b, c] }) => cross(sub(b, a), sub(c, a)));
    const touching = new Map<string, number[]>();
    solid.forEach(({ p }, i) => p.forEach((v) => {
      const list = touching.get(key(v));
      if (list) list.push(i);
      else touching.set(key(v), [i]);
    }));
    const limit = Math.cos(THREE.MathUtils.degToRad(crease));
    solid.forEach(({ p, style: s }, i) => {
      const own = unit(flat[i]!);
      for (const v of p) {
        let sum: Vec = [0, 0, 0];
        for (const j of touching.get(key(v))!) if (dot(own, unit(flat[j]!)) >= limit) sum = add(sum, flat[j]!);
        this.positions.push(...v);
        this.normals.push(...unit(sum));
        this.colors.push(...s.color);
        this.paints.push(s.paint);
        this.glosses.push(s.gloss);
      }
    });
  }

  /**
   * Skin over a row of equally long rings. Ends are closed with strips, so rings
   * must be convex or mirror-symmetric; `caps: null` leaves ends open where other parts hide them.
   */
  loft(rings: Vec[][], look: Style | ((station: number, side: number) => Style), options: { caps?: Style | ((row: number, end: 0 | 1) => Style) | null; crease?: number } = {}): void {
    const pick = typeof look === 'function' ? look : () => look;
    const n = rings[0]!.length;
    const out: Triangle[] = [];
    for (let i = 0; i + 1 < rings.length; i++) {
      for (let j = 0; j < n; j++) {
        const k = (j + 1) % n;
        quad(out, rings[i]![j]!, rings[i]![k]!, rings[i + 1]![k]!, rings[i + 1]![j]!, pick(i, j));
      }
    }
    const caps = options.caps === undefined ? pick(0, 0) : options.caps;
    if (caps) ([0, 1] as const).forEach((end) => {
      const ring = end ? rings[rings.length - 1]! : [...rings[0]!].reverse();
      for (let j = 0; j < Math.floor(n / 2); j++) {
        const row = end ? j : Math.floor(n / 2) - 1 - j;
        const s = typeof caps === 'function' ? caps(end ? row : j, end) : caps;
        quad(out, ring[j]!, ring[j + 1]!, ring[(2 * n - 2 - j) % n]!, ring[n - 1 - j]!, s);
      }
    });
    this.part(out, options.crease);
  }

  /** A panel with thickness: `outer` and `inner` are equally sized grids of points. */
  slab(outer: Vec[][], inner: Vec[][], look: Style | ((row: number) => Style), back: Style, crease?: number): void {
    const pick = typeof look === 'function' ? look : () => look;
    const out: Triangle[] = [];
    const rows = outer.length - 1;
    const cols = outer[0]!.length - 1;
    for (let i = 0; i < rows; i++) {
      const face = pick(i);
      for (let j = 0; j < cols; j++) {
        quad(out, outer[i]![j]!, outer[i]![j + 1]!, outer[i + 1]![j + 1]!, outer[i + 1]![j]!, face);
        quad(out, inner[i]![j]!, inner[i + 1]![j]!, inner[i + 1]![j + 1]!, inner[i]![j + 1]!, back);
      }
      quad(out, outer[i + 1]![0]!, inner[i + 1]![0]!, inner[i]![0]!, outer[i]![0]!, face);
      quad(out, outer[i]![cols]!, inner[i]![cols]!, inner[i + 1]![cols]!, outer[i + 1]![cols]!, face);
    }
    for (let j = 0; j < cols; j++) {
      quad(out, outer[0]![j + 1]!, outer[0]![j]!, inner[0]![j]!, inner[0]![j + 1]!, pick(0));
      quad(out, outer[rows]![j]!, outer[rows]![j + 1]!, inner[rows]![j + 1]!, inner[rows]![j]!, pick(rows - 1));
    }
    this.part(out, crease);
  }

  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, s: Style): void {
    this.loft([-0.5, 0.5].map((k) => rectangle(sx, sy).map(([u, v]): Vec => [x + u, y + v, z + k * sz])), s);
  }

  /** A box with its four edges along z cut off. */
  softBox(x: number, y: number, z: number, sx: number, sy: number, sz: number, r: number, s: Style): void {
    this.loft([-sz / 2, sz / 2].map((dz) => octagon(sx, sy, r).map(([u, v]): Vec => [x + u, y + v, z + dz])), s, { crease: 50 });
  }

  /** Round bar along a path. */
  tube(path: Vec[], radius: number | number[], s: Style, sides = 4): void {
    const directions = path.map((_, i) => unit(sub(path[Math.min(i + 1, path.length - 1)]!, path[Math.max(i - 1, 0)]!)));
    // One reference axis for the whole path, the one it runs along least, so the bar never twists.
    const share = [0, 1, 2].map((axis) => Math.max(...directions.map((d) => Math.abs(d[axis]!))));
    const reference = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const)[share.indexOf(Math.min(...share))]!;
    const rings = path.map((p, i) => {
      const along = directions[i]!;
      const u = unit(cross(along, reference));
      const v = cross(along, u);
      const r = typeof radius === 'number' ? radius : radius[i]!;
      return turn(sides).map(([c, w]) => add(add(p, u, c * r), v, w * r));
    });
    this.loft(rings, s, { crease: sides > 4 ? 65 : 95 });
  }

  /** Straight bar whose ends are buried in other parts. */
  bar(from: Vec, to: Vec, radius: number, s: Style, sides = 3): void {
    const along = unit(sub(to, from));
    const u = unit(cross(along, Math.abs(along[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]));
    const v = cross(along, u);
    this.loft([from, to].map((p) => turn(sides).map(([c, w]) => add(add(p, u, c * radius), v, w * radius))), s, { caps: null, crease: 95 });
  }

  /** Flat sticker just in front of a surface. */
  decal(points: Vec[], facing: Vec, s: Style): void {
    const out: Triangle[] = [];
    for (let i = 1; i + 1 < points.length; i++) out.push({ p: [points[0]!, points[i]!, points[i + 1]!], style: s });
    this.part(out, 38, facing);
  }

  /** Solid of revolution about the x axis: [x, radius] pairs from the inner to the outer face. */
  lathe(x: number, y: number, z: number, profile: Array<[number, number]>, sides: number, look: (step: number, side: number) => Style, crease = 40): void {
    const out: Triangle[] = [];
    const ring = turn(sides);
    const at = ([dx, r]: [number, number], j: number): Vec => [x + dx, y + ring[j % sides]![1] * r, z + ring[j % sides]![0] * r];
    for (let i = 0; i + 1 < profile.length; i++) {
      for (let j = 0; j < sides; j++) {
        quad(out, at(profile[i]!, j), at(profile[i]!, j + 1), at(profile[i + 1]!, j + 1), at(profile[i + 1]!, j), look(i, j));
      }
    }
    this.part(out, crease);
  }

  /** Put `middle` at x = z = 0, join equal corners, and pack. */
  build(middle: readonly [x: number, z: number]): THREE.BufferGeometry {
    const index: number[] = [];
    const seen = new Map<string, number>();
    const data = { position: [] as number[], normal: [] as number[], color: [] as number[], aPaint: [] as number[], aGloss: [] as number[] };
    for (let i = 0; i < this.paints.length; i++) {
      const p = this.positions.slice(i * 3, i * 3 + 3);
      const n = this.normals.slice(i * 3, i * 3 + 3);
      const c = this.colors.slice(i * 3, i * 3 + 3);
      const key = [...p.map((v) => Math.round(v * 2e4)), ...n.map((v) => Math.round(v * 500)), ...c, this.paints[i], this.glosses[i]].join();
      let at = seen.get(key);
      if (at === undefined) {
        at = data.aPaint.length;
        seen.set(key, at);
        data.position.push(...p);
        data.normal.push(...n);
        data.color.push(...c);
        data.aPaint.push(this.paints[i]!);
        data.aGloss.push(this.glosses[i]!);
      }
      index.push(at);
    }
    const geometry = new THREE.BufferGeometry();
    for (const [name, values] of Object.entries(data)) {
      geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(values), values.length / data.aPaint.length));
    }
    geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(index), 1));
    geometry.translate(-middle[0], 0, -middle[1]);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function quad(out: Triangle[], a: Vec, b: Vec, c: Vec, d: Vec, s: Style): void {
  out.push({ p: [a, b, c], style: s }, { p: [a, c, d], style: s });
}

function rectangle(w: number, h: number): Array<[number, number]> {
  return [[w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2], [-w / 2, -h / 2]];
}

function octagon(w: number, h: number, r: number): Array<[number, number]> {
  const [x, y] = [w / 2, h / 2];
  return [[x - r, -y], [x, r - y], [x, y - r], [x - r, y], [r - x, y], [-x, y - r], [-x, r - y], [r - x, -y]];
}

/** Points on the unit circle, with a flat side down. */
function turn(sides: number): Array<[number, number]> {
  return Array.from({ length: sides }, (_, i) => {
    const a = ((i + 0.5) / sides) * Math.PI * 2 - Math.PI / 2;
    return [Math.cos(a), Math.sin(a)];
  });
}

type Table = ReadonlyArray<readonly [z: number, value: number]>;

/** Read a table of [z, value], sorted by z, with straight lines between its points. */
function read(table: Table, z: number): number {
  if (z <= table[0]![0]) return table[0]![1];
  for (let i = 1; i < table.length; i++) {
    const [z1, v1] = table[i]!;
    const [z0, v0] = table[i - 1]!;
    if (z <= z1) return v0 + ((z - z0) / (z1 - z0)) * (v1 - v0);
  }
  return table[table.length - 1]![1];
}

// ---------------------------------------------------------------------------------------------
// Parts shared by several vehicles

/** Tyre with a sunken rim; every other wedge of the rim is dark, which reads as spokes. */
function wheel(shape: Shape, x: number, z: number, r: number, width: number, out: 1 | -1, rim = ALLOY, sides = 12): void {
  const w = (width / 2) * out;
  shape.lathe(x, r * Math.cos(Math.PI / sides), z, [[-w, 0], [-w, r * 0.96], [w * 0.7, r], [w, r * 0.9], [w * 0.9, r * 0.64], [w * 0.55, 0]], sides,
    (step, side) => (step < 4 ? RUBBER : side % 2 ? DARK_RIM : rim));
}

function lowerEdge(z: number, floor: number, arches: readonly number[], hub: number, r: number): number {
  let y = floor;
  for (const c of arches) if (Math.abs(z - c) < r) y = Math.max(y, hub + Math.sqrt(r * r - (z - c) ** 2));
  return y;
}

/** Places along the body where the wheel arch needs a corner. */
function archStations(floor: number, arches: readonly number[], hub: number, r: number, steps = 7): number[] {
  const from = Math.asin(THREE.MathUtils.clamp((floor - hub) / r, -1, 1));
  return arches.flatMap((c) => Array.from({ length: steps + 1 }, (_, i) => c + r * Math.cos(from + ((Math.PI - 2 * from) * i) / steps)));
}

interface WindowFrame { left?: number; right?: number; bottom?: number; top?: number }

/** One bay of a cabin: a pane set back a little inside a painted frame. Corners run a, b along the bottom, then c, d along the top. */
function windowBay(out: Triangle[], [a, b, c, d]: [Vec, Vec, Vec, Vec], frame: WindowFrame, face: Style, glass: Style = GLASS): void {
  const wide = Math.max(0.05, Math.hypot(...sub(b, a)));
  const wideTop = Math.max(0.05, Math.hypot(...sub(c, d)));
  const tall = Math.hypot(...sub(d, a));
  const at = (u0: number, u1: number, v: number, right: boolean): Vec =>
    right ? mix(mix(a, b, 1 - u0), mix(d, c, 1 - u1), v) : mix(mix(a, b, u0), mix(d, c, u1), v);
  const { left = 0, right = 0, bottom = 0.03, top = 0.05 } = frame;
  const [v0, v1] = [bottom / tall, 1 - top / tall];
  const hole: Vec[] = [at(left / wide, left / wideTop, v0, false), at(right / wide, right / wideTop, v0, true), at(right / wide, right / wideTop, v1, true), at(left / wide, left / wideTop, v1, false)];
  const inward = unit(cross(sub(b, a), sub(d, a)));
  const pane = hole.map((p) => add(p, inward, -0.02));
  const corners = [a, b, c, d];
  for (let i = 0; i < 4; i++) {
    const k = (i + 1) % 4;
    quad(out, corners[i]!, corners[k]!, hole[k]!, hole[i]!, face);
    if ([bottom, right, top, left][i]! > 0) quad(out, hole[i]!, hole[k]!, pane[k]!, pane[i]!, PLASTIC);
  }
  quad(out, pane[0]!, pane[1]!, pane[2]!, pane[3]!, glass);
}

interface Bay { base: number; roof: number; solid?: boolean; frame?: WindowFrame }

interface BodyPlan {
  front: number;
  rear: number;
  floor: number;
  /** Height of the upper edge (bonnet, window line, boot) along the body. */
  top: Table;
  /** Half width along the body. */
  half: Table;
  stations: number[];
  arches: number[];
  wheel: { r: number; width: number; rim?: Style; track: number };
  /** Heights where the side changes direction: end of the lower trim, and the widest line. */
  levels: [number, number];
  lampFrom: number;
  tailFrom: number;
  /** The lowest band of the side in black plastic. */
  cladding?: boolean;
  cabin: {
    halfBase: number;
    halfRoof: number;
    roof: number;
    bow: number;
    /** Window bays along the side from front to rear; the first entry is the front edge only. */
    bays: Bay[];
    rearGlass: WindowFrame | null;
  };
}

function sidePoint(plan: BodyPlan, z: number, level: 0 | 1 | 2 | 3 | 4 | 5): Vec {
  const r = plan.wheel.r + 0.055;
  const low = lowerEdge(z, plan.floor, plan.arches, plan.wheel.r, r);
  const top = read(plan.top, z);
  const half = read(plan.half, z);
  if (level === 0) return [half - 0.035, low, z];
  if (level === 1) return [half - 0.005, Math.max(low + 0.012, Math.min(plan.levels[0], top - 0.2)), z];
  if (level === 2) return [half, Math.max(low + 0.03, Math.min(plan.levels[1], top - 0.16)), z];
  if (level === 3) return [half - 0.025, top - 0.05, z];
  if (level === 4) return [half - 0.1, top, z];
  return [0, top + 0.025, z];
}

/** The painted shell of a car, van or truck cab, with its glass, wheels and lamps. */
function carBody(shape: Shape, plan: BodyPlan): void {
  const r = plan.wheel.r + 0.055;
  const stations = [...new Set([...plan.stations, plan.front, plan.rear, ...archStations(plan.floor, plan.arches, plan.wheel.r, r)].map((z) => Math.round(z * 1e3) / 1e3))].sort((a, b) => a - b);
  const levels = [0, 1, 2, 3, 4] as const;
  const rings = stations.map((z) => {
    const right = levels.map((l) => sidePoint(plan, z, l));
    return [...right, sidePoint(plan, z, 5), ...right.map(([x, y, w]): Vec => [-x, y, w]).reverse()];
  });
  // Sides of the ring: 0..3 up the right, 4 and 5 over the top, 6..9 down the left, 10 underneath.
  const trim = plan.cladding ? PLASTIC : PAINT;
  shape.loft(rings, (i, side) => {
    if (side === 10) return UNDERSIDE;
    const row = side < 5 ? side : 9 - side;
    if (row === 0) return trim;
    if (row === 2 && stations[i]! >= plan.lampFrom - 1e-3) return LENS;
    if (row === 2 && stations[i + 1]! <= plan.tailFrom + 1e-3) return TAIL_LAMP;
    return PAINT;
  }, {
    caps: (row, end) => (row === 0 ? PLASTIC : row === 2 ? (end ? PLASTIC : PAINT) : PAINT),
    crease: 42,
  });
  cabin(shape, plan);
  // Bright bulbs behind the smoky lenses.
  const bulb = plan.stations[plan.stations.length - 1]!;
  for (const s of [1, -1]) shape.box(s * (read(plan.half, bulb) - 0.08), sidePoint(plan, bulb, 3)[1] - 0.05, bulb, 0.12, 0.07, 0.12, LAMP);
  for (const z of plan.arches) for (const s of [1, -1] as const) wheel(shape, s * (plan.wheel.track - plan.wheel.width / 2), z, plan.wheel.r, plan.wheel.width, s, plan.wheel.rim);
}

function cabin(shape: Shape, plan: BodyPlan): void {
  const { halfBase, halfRoof, roof, bow, bays, rearGlass } = plan.cabin;
  const first = bays[0]!;
  const last = bays[bays.length - 1]!;
  const base = (x: number, z: number): Vec => [x, read(plan.top, z) - 0.015, z];
  const eave = (x: number, z: number): Vec => [x, roof - 0.075, z];
  const middle = 0.55;
  const out: Triangle[] = [];
  const front = [halfBase, halfBase * middle, -halfBase * middle, -halfBase];
  const lower: Vec[] = front.map((x, i) => base(x, first.base + (i % 3 ? bow : 0)));
  const upper: Vec[] = front.map((x, i) => eave((x / halfBase) * halfRoof, first.roof + (i % 3 ? bow * 0.7 : 0)));
  for (let i = 0; i < 3; i++) {
    windowBay(out, [lower[i + 1]!, lower[i]!, upper[i]!, upper[i + 1]!], { left: i === 2 ? 0.05 : 0, right: i === 0 ? 0.05 : 0, bottom: 0.02, top: 0.03 }, PAINT);
  }
  for (const s of [1, -1]) {
    for (let i = 1; i < bays.length; i++) {
      const [p, q] = [bays[i - 1]!, bays[i]!];
      const corners: [Vec, Vec, Vec, Vec] = [base(s * halfBase, p.base), base(s * halfBase, q.base), eave(s * halfRoof, q.roof), eave(s * halfRoof, p.roof)];
      if (q.solid) quad(out, ...(s > 0 ? corners : [corners[1], corners[0], corners[3], corners[2]] as typeof corners), PAINT);
      else {
        const frame = { left: 0.035, right: 0.035, ...q.frame };
        // On the other side the same bay runs right to left.
        if (s > 0) windowBay(out, corners, frame, PAINT);
        else windowBay(out, [corners[1], corners[0], corners[3], corners[2]], { ...frame, left: frame.right, right: frame.left }, PAINT);
      }
    }
  }
  const back: [Vec, Vec, Vec, Vec] = [base(halfBase, last.base), base(-halfBase, last.base), eave(-halfRoof, last.roof), eave(halfRoof, last.roof)];
  if (rearGlass) windowBay(out, back, rearGlass, PAINT);
  else quad(out, ...back, PAINT);

  // The roof rounds inwards from the tops of the windows.
  const rim: Vec[] = [...upper, ...bays.slice(1).map((b) => eave(-halfRoof, b.roof)), ...bays.slice(1).map((b) => eave(halfRoof, b.roof)).reverse()];
  const midZ = (first.roof + last.roof) / 2;
  const lift = (p: Vec, k: number, y: number): Vec => [p[0] * k, y, midZ + (p[2] - midZ) * (1 - (1 - k) * 0.55)];
  const inner = rim.map((p) => lift(p, 0.86, roof - 0.02));
  for (let i = 0; i < rim.length; i++) {
    const k = (i + 1) % rim.length;
    quad(out, rim[k]!, rim[i]!, inner[i]!, inner[k]!, PAINT);
    out.push({ p: [inner[k]!, inner[i]!, [0, roof, midZ]], style: PAINT });
  }
  shape.part(out, 42);
}

/** Dark seams between doors, following the side of the body. */
function doorSeams(shape: Shape, plan: BodyPlan, zs: number[]): void {
  for (const s of [1, -1]) {
    for (const z of zs) {
      const line = ([1, 2, 3] as const).map((l) => sidePoint(plan, z, l));
      for (let i = 0; i < 2; i++) {
        const [p, q] = [line[i]!, line[i + 1]!];
        const at = (v: Vec, dz: number): Vec => [s * (v[0] + 0.004), v[1], z + dz];
        shape.decal([at(p, -0.009), at(p, 0.009), at(q, 0.009), at(q, -0.009)], [s, 0, 0], UNDERSIDE);
      }
    }
  }
}

function doorHandles(shape: Shape, plan: BodyPlan, zs: number[], s: Style): void {
  for (const side of [1, -1]) for (const z of zs) shape.box(side * read(plan.half, z), read(plan.top, z) - 0.13, z, 0.03, 0.028, 0.15, s);
}

function mirrors(shape: Shape, x: number, y: number, z: number, s: Style, tall = 0.13): void {
  for (const side of [1, -1]) {
    const ring = (w: number, h: number, dz: number) => octagon(w, h, 0.03).map(([u, v]): Vec => [side * x + u, y + v, z + dz]);
    shape.loft([ring(0.17, tall, -0.045), ring(0.17, tall, 0), ring(0.1, tall * 0.6, 0.06)], s, { caps: (_, end) => (end ? s : GLASS), crease: 50 });
    shape.box(side * (x - 0.1), y - tall * 0.3, z, 0.1, 0.03, 0.04, PLASTIC);
  }
}

/** Two wipers resting on a tall, steep windscreen whose foot is at y, z. */
function wipers(shape: Shape, y: number, z: number, span: number): void {
  for (const x of [-0.5, 0.1]) shape.bar([x, y + 0.02, z + 0.06], [x + span, y + 0.1, z + 0.02], 0.012, UNDERSIDE);
}

function plates(shape: Shape, front: Vec, rear: Vec): void {
  const at = ([x, y, z]: Vec, w: number, h: number): Vec[] => rectangle(w, h).map(([u, v]) => [x + u, y + v, z]);
  shape.decal(at(front, 0.36, 0.13), [0, 0, 1], PLATE);
  shape.decal(at(rear, 0.36, 0.13), [0, 0, -1], PLATE);
}

function lampDisc(shape: Shape, [x, y, z]: Vec, r: number, facing: 1 | -1, lens: Style, bezel: Style, sides = 8): void {
  const ring = (k: number, dz: number) => turn(sides).map(([u, v]): Vec => [x + u * r * k, y + v * r * k, z + dz * facing]);
  // Small lamps are a plain disc; large ones get a chrome ring and a domed lens.
  const rings = sides > 6 ? [ring(0.75, -0.08), ring(1, 0.01), ring(0.6, 0.045)] : [ring(1, -0.04), ring(0.85, 0.02)];
  shape.loft(rings, (i) => (i === 0 ? bezel : lens), { caps: (_, end) => (end ? lens : bezel), crease: 60 });
}

// ---------------------------------------------------------------------------------------------
// Car, SUV, van, truck

const SEDAN: BodyPlan = {
  front: 2.21, rear: -2.21, floor: 0.2,
  top: [[-2.21, 0.9], [-2.1, 0.97], [-1.6, 1], [-0.4, 0.94], [0.98, 0.91], [1.55, 0.85], [2, 0.74], [2.14, 0.68], [2.21, 0.62]],
  half: [[-2.21, 0.66], [-2.12, 0.77], [-1.7, 0.84], [-0.9, 0.862], [0.9, 0.862], [1.6, 0.84], [1.95, 0.77], [2.12, 0.66], [2.21, 0.54]],
  stations: [-2.12, -1.72, -0.4, 0.4, 0.98, 1.86, 2.03, 2.14],
  arches: [-1.2, 1.36],
  wheel: { r: 0.31, width: 0.2, track: 0.835 },
  levels: [0.34, 0.6], lampFrom: 1.86, tailFrom: -1.72,
  cabin: {
    halfBase: 0.755, halfRoof: 0.56, roof: 1.48, bow: 0.09,
    bays: [
      { base: 1.02, roof: 0.28 }, { base: -0.08, roof: -0.13, frame: { left: 0.06 } },
      { base: -0.98, roof: -0.72 }, { base: -1.62, roof: -1.02, solid: true },
    ],
    rearGlass: { left: 0.07, right: 0.07, bottom: 0.03, top: 0.04 },
  },
};

const SUV: BodyPlan = {
  front: 2.4, rear: -2.4, floor: 0.32,
  top: [[-2.4, 1.02], [-2.3, 1.12], [-0.4, 1.12], [1.05, 1.1], [1.7, 1.07], [2.15, 1], [2.32, 0.94], [2.4, 0.84]],
  half: [[-2.4, 0.78], [-2.3, 0.87], [-1.7, 0.92], [1.6, 0.92], [2.1, 0.86], [2.31, 0.76], [2.4, 0.62]],
  stations: [-2.3, -2.02, -0.4, 0.4, 1.08, 2.02, 2.2, 2.32],
  arches: [-1.36, 1.44],
  wheel: { r: 0.38, width: 0.25, track: 0.9 },
  levels: [0.5, 0.78], lampFrom: 2.02, tailFrom: -2.02, cladding: true,
  cabin: {
    halfBase: 0.81, halfRoof: 0.64, roof: 1.82, bow: 0.09,
    bays: [
      { base: 1.12, roof: 0.52 }, { base: 0.02, roof: 0, frame: { left: 0.06 } },
      { base: -0.98, roof: -0.96 }, { base: -1.98, roof: -1.72, frame: { right: 0.12 } }, { base: -2.3, roof: -2.02, solid: true },
    ],
    rearGlass: { left: 0.09, right: 0.09, bottom: 0.05, top: 0.06 },
  },
};

const VAN: BodyPlan = {
  front: 2.54, rear: -2.54, floor: 0.24,
  top: [[-2.54, 1.06], [-2.46, 1.12], [1.9, 1.08], [2.2, 1.02], [2.42, 0.94], [2.54, 0.8]],
  half: [[-2.54, 0.86], [-2.46, 0.92], [1.8, 0.94], [2.25, 0.88], [2.44, 0.78], [2.54, 0.64]],
  stations: [-2.46, -2.3, -1, 0.4, 1.1, 1.9, 2.18, 2.34, 2.45],
  arches: [-1.52, 1.56],
  wheel: { r: 0.33, width: 0.22, track: 0.92, rim: STEEL },
  levels: [0.42, 0.72], lampFrom: 2.18, tailFrom: -9,
  cabin: {
    halfBase: 0.835, halfRoof: 0.74, roof: 2.1, bow: 0.1,
    bays: [
      { base: 2.2, roof: 1.52 }, { base: 1.08, roof: 1.04, frame: { left: 0.07, top: 0.13 } },
      { base: -0.08, roof: -0.08, frame: { top: 0.13 } }, { base: -1.24, roof: -1.22, frame: { top: 0.13 } }, { base: -2.48, roof: -2.4, frame: { right: 0.12, top: 0.13 } },
    ],
    rearGlass: { left: 0.12, right: 0.12, bottom: 0.08, top: 0.16 },
  },
};

const TRUCK: BodyPlan = {
  front: 3.05, rear: 1.32, floor: 0.42,
  top: [[1.32, 1.22], [2.6, 1.2], [2.9, 1.14], [3.05, 1.02]],
  half: [[1.32, 0.94], [2.6, 0.94], [2.88, 0.9], [2.99, 0.84], [3.05, 0.76]],
  stations: [1.9, 2.78, 2.9, 2.99],
  arches: [2.18],
  wheel: { r: 0.38, width: 0.24, track: 0.92, rim: STEEL },
  levels: [0.6, 0.86], lampFrom: 2.78, tailFrom: -9,
  cabin: {
    halfBase: 0.835, halfRoof: 0.76, roof: 2.1, bow: 0.07,
    bays: [{ base: 2.9, roof: 2.52 }, { base: 1.78, roof: 1.78, frame: { left: 0.07, top: 0.08 } }, { base: 1.36, roof: 1.38, solid: true }],
    rearGlass: null,
  },
};

function sedan(shape: Shape): void {
  carBody(shape, SEDAN);
  doorSeams(shape, SEDAN, [0.9, -0.08, -0.78]);
  doorHandles(shape, SEDAN, [0.08, -0.74], CHROME);
  mirrors(shape, 0.89, 0.98, 0.74, PAINT);
  plates(shape, [0, 0.42, 2.215], [0, 0.72, -2.215]);
  shape.softBox(0, 0.565, 2.17, 0.5, 0.025, 0.08, 0.01, CHROME);
  for (const s of [1, -1]) shape.box(s * 0.44, 0.36, 2.19, 0.12, 0.06, 0.06, LAMP);
}

function suv(shape: Shape): void {
  carBody(shape, SUV);
  doorSeams(shape, SUV, [1, 0.02, -0.92]);
  doorHandles(shape, SUV, [0.18, -0.8], CHROME);
  mirrors(shape, 0.965, 1.2, 0.9, PAINT, 0.17);
  plates(shape, [0, 0.58, 2.405], [0, 0.86, -2.405]);
  for (const y of [0.71, 0.775]) shape.box(0, y, 2.39, 0.86, 0.025, 0.05, CHROME);
  for (const s of [1, -1]) {
    shape.tube([[s * 0.6, 1.78, 0.3], [s * 0.6, 1.86, 0.12], [s * 0.6, 1.86, -1.5], [s * 0.6, 1.78, -1.7]], 0.022, STEEL);
    shape.box(s * 0.92, 0.4, 0.04, 0.12, 0.05, 1.7, PLASTIC);
    shape.box(s * 0.56, 0.5, 2.36, 0.14, 0.08, 0.06, LAMP);
  }
  shape.softBox(0, 1.8, -2.08, 1.1, 0.04, 0.22, 0.015, PAINT);
}

function van(shape: Shape): void {
  carBody(shape, VAN);
  doorSeams(shape, VAN, [1.98, 1.02, -0.12]);
  doorHandles(shape, VAN, [1.18, 0.86], PLASTIC);
  mirrors(shape, 0.985, 1.24, 1.96, PLASTIC, 0.24);
  plates(shape, [0, 0.4, 2.545], [0, 0.82, -2.545]);
  shape.box(0, 0.7, 2.53, 0.8, 0.03, 0.05, CHROME);
  shape.softBox(0, 0.44, -2.53, 1.7, 0.16, 0.08, 0.03, PLASTIC);
  wipers(shape, 1.12, 2.24, 0.42);
  // The sliding door runs on a rail behind it.
  for (const s of [1, -1]) shape.box(s * 0.935, 0.96, -1, 0.02, 0.025, 1.7, PLASTIC);
  // Tall lamps beside the tailgate.
  for (const s of [1, -1]) shape.box(s * 0.83, 0.86, -2.5, 0.13, 0.38, 0.1, TAIL_LAMP);
}

function truck(shape: Shape): void {
  carBody(shape, TRUCK);
  doorSeams(shape, TRUCK, [2.72, 1.72]);
  doorHandles(shape, TRUCK, [1.84], PLASTIC);
  mirrors(shape, 1.06, 1.55, 2.86, PLASTIC, 0.36);
  plates(shape, [0, 0.5, 3.1], [0, 0.62, -3.055]);
  wipers(shape, 1.2, 2.98, 0.4);
  shape.softBox(0, 0.52, 3.02, 1.76, 0.2, 0.14, 0.04, STEEL);
  shape.box(0, 0.86, 3.03, 1.1, 0.03, 0.05, CHROME);
  for (const s of [1, -1]) {
    shape.box(s * 0.36, 0.62, -0.9, 0.1, 0.18, 4.2, UNDERSIDE);
    wheel(shape, s * 0.79, -1.72, 0.38, 0.4, s as 1 | -1, STEEL);
    shape.box(s * 0.78, 0.45, 0.35, 0.42, 0.34, 0.8, s > 0 ? STEEL : PLASTIC);
    shape.box(s * 0.78, 0.62, -3, 0.3, 0.13, 0.06, TAIL_LAMP);
    // Upright ribs on the box, and its corner posts.
    for (const z of [0.56, -0.28, -1.12, -1.96]) shape.box(s * 1.05, 1.88, z, 0.05, 1.9, 0.05, STEEL);
  }
  shape.softBox(0, 1.88, -0.9, 2.1, 2.1, 4.24, 0.05, BOX_WHITE);
  shape.box(0, 0.8, -0.9, 2.14, 0.1, 4.26, STEEL);
  for (const s of [1, -1]) shape.decal([[s * 1.056, 1.5, 1.05], [s * 1.056, 1.5, -2.85], [s * 1.056, 1.74, -2.85], [s * 1.056, 1.74, 1.05]], [s, 0, 0], PAINT);
  for (const x of [0.02, 0.35, -0.35]) shape.box(x, 1.85, -3.025, 0.03, 1.85, 0.03, x === 0.02 ? UNDERSIDE : STEEL);
  // Wind deflector: a wedge that climbs from the cab roof towards the box.
  shape.loft(([[2.42, 0.62, 2.1, 2.13], [2.1, 0.68, 2.08, 2.3], [1.62, 0.7, 2.06, 2.46]] as const).map(([z, w, low, high]): Vec[] => [[w, low, z], [w - 0.05, high, z], [0.05 - w, high, z], [-w, low, z]]), PAINT);
}

// ---------------------------------------------------------------------------------------------
// Motorbike and tricycle

function bikeWheel(shape: Shape, x: number, z: number, r: number): void {
  shape.lathe(x, r * Math.cos(Math.PI / 12), z, [[-0.04, r * 0.78], [-0.045, r * 0.95], [0, r], [0.045, r * 0.95], [0.04, r * 0.78], [-0.04, r * 0.78]], 12, (step) => (step === 4 ? CHROME : RUBBER), 60);
  shape.lathe(x, r, z, [[-0.05, 0], [-0.05, 0.06], [0.05, 0.06], [0.05, 0]], 6, () => ALLOY);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI + 0.3;
    const [y, w] = [Math.sin(a) * r * 0.8, Math.cos(a) * r * 0.8];
    shape.bar([x, r - y, z - w], [x, r + y, z + w], 0.014, ALLOY);
  }
}

/** A small commuter motorbike standing at x. */
function bike(shape: Shape, x: number, topBox: boolean): void {
  const r = 0.29;
  bikeWheel(shape, x, 0.62, r);
  bikeWheel(shape, x, -0.62, r);
  for (const s of [1, -1]) {
    shape.tube([[x + s * 0.075, r - 0.02, 0.627], [x + s * 0.075, 0.86, 0.393]], 0.024, CHROME);
    shape.tube([[x + s * 0.09, 0.62, -0.49], [x + s * 0.09, r - 0.02, -0.625]], 0.03, CHROME);
    shape.tube([[x + s * 0.02, 0.92, 0.36], [x + s * 0.2, 1.0, 0.36], [x + s * 0.34, 0.97, 0.26]], 0.014, CHROME, 3);
    shape.tube([[x + s * 0.24, 0.99, 0.325], [x + s * 0.35, 0.965, 0.25]], 0.022, RUBBER);
    shape.bar([x + s * 0.2, 1.0, 0.35], [x + s * 0.25, 1.08, 0.34], 0.008, CHROME);
    shape.box(x + s * 0.27, 1.085, 0.335, 0.13, 0.07, 0.03, PLASTIC);
    shape.box(x + s * 0.17, 0.28, 0.02, 0.16, 0.03, 0.05, RUBBER);
  }
  // Mudguards follow the tyre.
  const guard = (z: number, from: number, to: number, s: Style) => {
    const arc = Array.from({ length: 5 }, (_, i) => THREE.MathUtils.degToRad(from + ((to - from) * i) / 4));
    const row = (w: number, R: number) => arc.map((a): Vec => [x + w, r + Math.sin(a) * R, z + Math.cos(a) * R]);
    shape.slab([row(0.06, r + 0.02), row(0, r + 0.05), row(-0.06, r + 0.02)], [row(0.055, r + 0.008), row(0, r + 0.035), row(-0.055, r + 0.008)], s, PLASTIC, 60);
  };
  guard(0.62, 35, 150, PAINT);
  guard(-0.62, 75, 185, PAINT);
  // Engine, exhaust, frame.
  shape.softBox(x, 0.36, 0.06, 0.22, 0.2, 0.36, 0.04, STEEL);
  shape.softBox(x, 0.53, 0.14, 0.16, 0.18, 0.16, 0.03, ALLOY);
  shape.tube([[x + 0.1, 0.5, 0.24], [x + 0.13, 0.27, 0.2], [x + 0.14, 0.26, -0.3], [x + 0.15, 0.34, -0.82]], [0.02, 0.02, 0.042, 0.042], CHROME, 6);
  shape.tube([[x, 0.84, 0.38], [x, 0.36, 0.22]], 0.025, PLASTIC);
  // Tank, side panels and tail in one tapering body.
  const body: Array<[z: number, half: number, low: number, high: number]> = [[0.4, 0.05, 0.72, 0.86], [0.3, 0.125, 0.64, 0.93], [0.08, 0.14, 0.6, 0.92], [-0.14, 0.095, 0.56, 0.78], [-0.5, 0.11, 0.58, 0.76], [-0.86, 0.05, 0.7, 0.79]];
  shape.loft(body.map(([z, w, low, high]) => octagon(2 * w, high - low, Math.min(w, (high - low) / 2) * 0.55).map(([u, v]): Vec => [x + u, (low + high) / 2 + v, z])), PAINT, { crease: 70 });
  const seat: Array<[z: number, half: number, y: number]> = [[0.02, 0.07, 0.86], [-0.12, 0.11, 0.82], [-0.45, 0.13, 0.83], [-0.76, 0.1, 0.87]];
  shape.loft(seat.map(([z, w, y]) => octagon(2 * w, 0.1, 0.035).map(([u, v]): Vec => [x + u, y + v - 0.02, z])), RUBBER, { crease: 60 });
  lampDisc(shape, [x, 0.87, 0.49], 0.095, 1, LAMP, CHROME);
  shape.softBox(x, 0.95, 0.42, 0.2, 0.07, 0.1, 0.02, PLASTIC);
  shape.box(x, 0.74, -0.88, 0.12, 0.07, 0.05, TAIL_LAMP);
  shape.decal(rectangle(0.2, 0.13).map(([u, v]): Vec => [x + u, 0.6 + v, -0.93]), [0, 0, -1], PLATE);
  shape.decal(rectangle(0.2, 0.13).map(([u, v]): Vec => [x + u, 0.6 + v, -0.929]), [0, 0, 1], PLASTIC);
  if (topBox) shape.softBox(x, 1.0, -0.76, 0.34, 0.26, 0.3, 0.05, PLASTIC);
}

/** Someone riding the bike at x, holding its handlebars. `size` 1 is a grown person sitting upright. */
function rider(shape: Shape, x: number, size: number, detail: VehicleDetail): void {
  const seat = 0.85;
  const up = (y: number) => seat + (y - seat) * size;
  const torso: Array<[y: number, half: number, deep: number, z: number]> = [[0.84, 0.15, 0.13, -0.24], [1.02, 0.14, 0.11, -0.21], [1.28, 0.19, 0.12, -0.12], [1.4, 0.13, 0.08, -0.09]];
  const near = detail === 'near';
  shape.loft((near ? torso : [torso[0]!, torso[2]!, torso[3]!]).map(([y, w, d, z]): Vec[] =>
    (near ? octagon(2 * w, 2 * d, d * 0.55) : rectangle(2 * w, 2 * d)).map(([u, v]): Vec => [x + u, up(y), z + v])), SHIRT, { crease: 70 });
  // The helmet takes the colour of the bike.
  const head: Array<[y: number, r: number]> = near ? [[1.42, 0.07], [1.47, 0.115], [1.56, 0.135], [1.64, 0.11], [1.69, 0.04]] : [[1.42, 0.09], [1.58, 0.135], [1.68, 0.07]];
  shape.loft(head.map(([y, r]) => turn(near ? 8 : 4).map(([u, v]): Vec => [x + u * r * size, up(y), -0.05 + v * r * 1.1 * size])), (i) => (i === 0 ? SKIN : PAINT), { crease: 75 });
  if (near) shape.decal([[-0.07, 1.5, 0.095], [0.07, 1.5, 0.095], [0.06, 1.59, 0.09], [-0.06, 1.59, 0.09]].map(([u, y, z]): Vec => [x + u! * size, up(y!), z! * size]), [0, 0, 1], GLASS);
  for (const s of [1, -1]) {
    shape.tube([[x + s * 0.09, 0.86, -0.22], [x + s * 0.2, 0.8, 0.14], [x + s * 0.17, 0.34, 0.02]], near ? [0.085, 0.07, 0.05] : 0.07, JEANS, near ? 5 : 3);
    shape.tube([[x + s * 0.19 * size, up(1.32), -0.12], [x + s * 0.27, up(1.08), 0.02], [x + s * 0.28, 1.0, 0.29]], near ? [0.055, 0.045, 0.032] : 0.045, SKIN, near ? 5 : 3);
  }
}

/** Motorbike with a covered passenger cab on its right, which is -x when the front is +z. */
function tricycle(shape: Shape): void {
  const bikeX = 0.52;
  bike(shape, bikeX, false);
  const [inner, outer] = [0.22, -0.92];
  const mid = (inner + outer) / 2;
  const half = (inner - outer) / 2;

  // Tub: floor and low walls whose nose curves round to the front.
  const plan: Array<[z: number, k: number]> = [[-0.95, 0.96], [-0.88, 1], [0.42, 1], [0.72, 0.93], [0.92, 0.74], [1.02, 0.45]];
  const level = (y: number, grow: number, pull: number) => plan.map(([z, k]): Vec => [mid - half * k * grow, y, z - (z > 0.5 ? pull * (z - 0.42) : 0)]);
  const mirrored = (row: Vec[]) => row.map(([x, y, z]): Vec => [2 * mid - x, y, z]);
  const shrink = (row: Vec[], t: number) => row.map(([x, y, z]): Vec => [mid + (x - mid) * (1 - t / half), y, z > 0.5 ? z - t : z]);
  const heights: Array<[y: number, grow: number, pull: number]> = [[0.27, 0.9, 0.22], [0.4, 0.98, 0.03], [0.62, 1, 0], [0.88, 0.98, 0.1]];
  const wall = (pick: (row: Vec[]) => Vec[]) => {
    const rows = heights.map(([y, g, p]) => pick(level(y, g, p)));
    shape.slab(rows, rows.map((row) => shrink(row, 0.04)), PAINT, PLASTIC, 50);
  };
  // The nose joins both sides; the wall by the bike is whole, the outer one leaves a doorway.
  wall((row) => [...row.slice(2), ...mirrored(row).slice(2).reverse()]);
  wall((row) => mirrored(row).slice(1, 3));
  wall((row) => { const [a, b] = [row[1]!, row[2]!]; return [a, mix(a, b, 0.42)]; });
  const floor = [...plan.map(([z, k]): Vec => [mid - half * k * 0.93, 0, z * 0.95]), ...plan.map(([z, k]): Vec => [mid + half * k * 0.93, 0, z * 0.95]).reverse()];
  shape.loft([0.27, 0.32].map((y) => floor.map(([x, , z]): Vec => [x, y, z])), PLASTIC);

  // Back panel with a small window, sloping screen in front, thin posts between.
  const back = (x0: number, x1: number, y0: number, y1: number) => shape.box(mid + ((x0 + x1) / 2) * half, (y0 + y1) / 2, -0.93 , (x1 - x0) * half, y1 - y0, 0.05, PAINT);
  back(-1, 1, 0.27, 1.02);
  back(-1, -0.62, 1.02, 1.6);
  back(0.62, 1, 1.02, 1.6);
  back(-0.62, 0.62, 1.42, 1.6);
  const post = (x: number, z0: number, z1: number, y0: number) => shape.bar([x, y0, z0], [x, 1.6, z1], 0.022, CHROME, 4);
  post(outer + 0.04, 0.44, 0.3, 0.86);
  post(inner - 0.04, 0.44, 0.3, 0.86);
  post(outer + 0.04, -0.33, -0.36, 0.86);
  post(inner - 0.04, -0.33, -0.36, 0.86);
  // Curved windscreen in three panes.
  const low: Vec[] = [[outer + 0.06, 0.87, 0.55], [mid - 0.27, 0.87, 0.86], [mid + 0.27, 0.87, 0.86], [inner - 0.06, 0.87, 0.55]];
  const high: Vec[] = [[outer + 0.07, 1.6, 0.36], [mid - 0.27, 1.6, 0.6], [mid + 0.27, 1.6, 0.6], [inner - 0.07, 1.6, 0.36]];
  shape.slab([low, high], [low, high].map((row) => row.map(([x, y, z]): Vec => [x, y, z - 0.02])), GLASS, GLASS, 20);
  for (let i = 0; i < 4; i++) shape.bar(add(low[i]!, [0, 0, 0.012]), add(high[i]!, [0, 0, 0.012]), 0.02, CHROME);

  // One roof covers the cab and the driver.
  const roof: Array<[z: number, y: number, k: number]> = [[-1.12, 1.6, 0.96], [-1.0, 1.65, 1], [0.35, 1.67, 1], [0.72, 1.63, 0.98], [0.86, 1.57, 0.93]];
  const [r0, r1] = [-0.98, 0.72];
  shape.loft(roof.map(([z, y, k]) => {
    const c = (r0 + r1) / 2;
    const w = ((r1 - r0) / 2) * k;
    return ([[w - 0.02, -0.05], [w, 0], [w * 0.88, 0.055], [-w * 0.88, 0.055], [-w, 0], [0.02 - w, -0.05]] as const).map(([u, v]): Vec => [c + u, y + v, z]);
  }), (_, side) => (side === 5 ? PLASTIC : PAINT), { crease: 50 });
  // Chrome rail on top, and a post behind the driver that carries the overhang.
  for (const x of [-0.8, 0.54]) shape.tube([[x, 1.7, 0.4], [x, 1.735, 0.3], [x, 1.735, -0.85], [x, 1.7, -0.95]], 0.014, CHROME, 3);
  for (const z of [0.25, -0.8]) shape.bar([-0.8, 1.735, z], [0.54, 1.735, z], 0.012, CHROME);
  shape.bar([0.66, 1.62, -0.88], [0.6, 0.62, -0.6], 0.018, CHROME);
  shape.bar([0.66, 1.62, 0.55], [0.56, 0.9, 0.42], 0.014, CHROME);

  // Cab wheel under its own guard, bench, bumper, lamps and stripes.
  wheel(shape, outer, -0.42, 0.24, 0.1, -1, CHROME, 10);
  const arc = [10, 50, 90, 130, 170].map((d) => THREE.MathUtils.degToRad(d));
  const guard = (x: number, R: number) => arc.map((a): Vec => [x, 0.24 + Math.sin(a) * R, -0.42 + Math.cos(a) * R]);
  shape.slab([guard(outer - 0.09, 0.3), guard(outer + 0.04, 0.3)], [guard(outer - 0.09, 0.28), guard(outer + 0.04, 0.28)], CHROME, PLASTIC, 60);
  shape.softBox(mid, 0.55, -0.62, 0.98, 0.14, 0.5, 0.04, SEAT);
  shape.softBox(mid, 0.8, -0.86, 0.98, 0.42, 0.1, 0.04, SEAT);
  shape.tube([[outer + 0.04, 0.4, 0.8], [mid - 0.3, 0.4, 1.1], [mid + 0.3, 0.4, 1.1], [inner - 0.04, 0.4, 0.8]], 0.03, CHROME, 5);
  for (const s of [1, -1]) lampDisc(shape, [mid + s * 0.3, 0.68, 0.98], 0.075, 1, LAMP, CHROME);
  for (const s of [1, -1]) shape.box(mid + s * 0.46, 0.5, -0.965, 0.1, 0.1, 0.03, TAIL_LAMP);
  shape.decal([[mid - 0.3, 0.7, -0.96], [mid + 0.3, 0.7, -0.96], [mid + 0.3, 0.88, -0.96], [mid - 0.3, 0.88, -0.96]], [0, 0, -1], WHITE);
  for (const [y, s] of [[0.5, WHITE], [0.56, RED]] as const) {
    for (const [x, d] of [[outer - 0.004, -1], [inner + 0.004, 1]] as const) {
      const z0 = d < 0 ? -0.34 : -0.86;
      shape.decal([[x, y, z0], [x, y, d < 0 ? -0.33 : 0.4], [x, y + 0.04, d < 0 ? -0.33 : 0.4], [x, y + 0.04, z0]], [d, 0, 0], s);
    }
  }
  // Struts that tie the cab to the motorbike.
  for (const z of [0.3, -0.35]) shape.bar([inner - 0.05, 0.32, z], [bikeX, 0.34, z], 0.02, PLASTIC);
}

// ---------------------------------------------------------------------------------------------
// Jeepney

/** Strokes of the capital letters on the route sign, on a grid 2 wide and 4 high: [x0, y0, x1, y1]. */
const LETTERS: Record<string, Array<[number, number, number, number]>> = {
  O: [[0, 0, 0, 4], [2, 0, 2, 4], [0, 0, 2, 0], [0, 4, 2, 4]],
  L: [[0, 0, 0, 4], [0, 0, 2, 0]],
  N: [[0, 0, 0, 4], [2, 0, 2, 4], [0, 4, 2, 0]],
  G: [[0, 0, 0, 4], [0, 4, 2, 4], [0, 0, 2, 0], [2, 0, 2, 2]],
  A: [[0, 0, 0, 4], [2, 0, 2, 4], [0, 4, 2, 4], [0, 2, 2, 2]],
  P: [[0, 0, 0, 4], [2, 2, 2, 4], [0, 4, 2, 4], [0, 2, 2, 2]],
};

function routeSign(shape: Shape, text: string, y: number, z: number, size: number, s: Style): void {
  const step = size * 0.86;
  const unitX = (size * 0.5) / 2;
  const unitY = size / 4;
  const t = size * 0.08;
  [...text].forEach((letter, i) => {
    const x = (i - (text.length - 1) / 2) * step - unitX;
    for (const [x0, y0, x1, y1] of LETTERS[letter] ?? []) {
      const [ax, ay, bx, by] = [x + x0 * unitX, y + y0 * unitY, x + x1 * unitX, y + y1 * unitY];
      const upright = Math.abs(by - ay) > Math.abs(bx - ax);
      const [dx, dy] = upright ? [t, 0] : [0, t];
      const [ex, ey] = upright ? [0, t] : [t, 0];
      const flip = by < ay || bx < ax ? -1 : 1;
      shape.decal([[ax - dx - ex * flip, ay - dy - ey * flip, z], [ax + dx - ex * flip, ay + dy - ey * flip, z], [bx + dx + ex * flip, by + dy + ey * flip, z], [bx - dx + ex * flip, by - dy + ey * flip, z]], [0, 0, 1], s);
    }
  });
}

/** Little chrome horse, the classic bonnet ornament. */
function horse(shape: Shape, x: number, y: number, z: number, k: number): void {
  const at = (u: number, v: number): Vec => [x, y + v * k, z + u * k];
  shape.tube([at(-0.5, 0.5), at(0.3, 0.62), at(0.55, 1.0), at(0.85, 0.92)], [0.14 * k, 0.17 * k, 0.1 * k, 0.05 * k], CHROME, 3);
  for (const [top, foot] of [[-0.42, -0.6], [0.28, 0.62]] as const) shape.bar(at(top, 0.5), at(foot, 0), 0.05 * k, CHROME);
}

function jeepney(shape: Shape): void {
  const half = 0.98;
  const wheelR = 0.38;
  const [frontAxle, rearAxle] = [2.42, -1.75];
  const [cabFront, bodyRear] = [1.55, -3.1];
  const [sill, waist, header] = [0.56, 1.2, 1.86];

  for (const s of [1, -1] as const) {
    wheel(shape, s * 0.8, frontAxle, wheelR, 0.22, s, CHROME, 10);
    wheel(shape, s * 0.79, rearAxle, wheelR, 0.3, s, CHROME, 10);

    // Side panel: stainless skirt, painted above, with an arch over the rear wheel.
    const zs = [cabFront, 0.6, ...archStations(sill, [rearAxle], wheelR, 0.46, 4), bodyRear].sort((a, b) => b - a);
    const rows = (x: number): Vec[][] => {
      const low = zs.map((z) => lowerEdge(z, sill, [rearAxle], wheelR, 0.46));
      return [zs.map((z, i): Vec => [x - 0.02 * s, low[i]!, z]), zs.map((z, i): Vec => [x, Math.max(0.74, low[i]! + 0.02), z]), zs.map((z): Vec => [x, waist, z])];
    };
    shape.slab(rows(s * half), rows(s * (half - 0.05)), (row) => (row === 0 ? CHROME : PAINT), PLASTIC);
    // Rail along the window line, then the pillars.
    shape.bar([s * half, waist, cabFront], [s * half, waist, bodyRear], 0.045, CHROME, 4);
    for (const z of [0.72, -0.06, -0.84, -1.62, -2.4]) shape.bar([s * (half - 0.03), waist, z], [s * (half - 0.03), header, z], 0.045, PAINT, 4);
    // Painted stripes: a swoosh that rises towards the back.
    const x = s * (half + 0.005);
    const stripe = (y0: number, y1: number, w: number, look: Style) => {
      shape.decal([[x, y0, 1.45], [x, y1, -0.5], [x, y1 + w, -0.5], [x, y0 + w * 0.5, 1.45]], [s, 0, 0], look);
      shape.decal([[x, y1, -0.5], [x, y1, -3.02], [x, y1 + w, -3.02], [x, y1 + w, -0.5]], [s, 0, 0], look);
    };
    stripe(0.8, 0.92, 0.07, WHITE);
    stripe(0.9, 1.02, 0.07, RED);
    stripe(1.0, 1.1, 0.045, YELLOW);

    // Front mudguard: a curved sheet from the bumper over the wheel and down to the running board.
    const path: Array<[z: number, y: number]> = [[2.95, 0.6], [2.82, 0.88], [2.2, 0.96], [1.92, 0.78], [1.68, 0.5], [0.72, 0.46]];
    const guard = (dy: number, edge: number) => [0.5, 0.94, 1.0].map((g, i) => path.map(([z, y]): Vec => [s * g, y + dy - (i === 2 ? edge : 0), z]));
    shape.slab(guard(0, 0.05), guard(-0.03, 0.05), (row) => (row === 0 ? PAINT : CHROME), PLASTIC, 55);

    // Lamps, horn, mirror, aerial with a ribbon, tail lamps.
    lampDisc(shape, [s * 0.68, 1.02, 2.88], 0.13, 1, LAMP, CHROME);
    lampDisc(shape, [s * 0.86, 0.98, 2.84], 0.055, 1, AMBER, CHROME, 6);
    shape.tube([[s * 0.5, 1.4, 1.75], [s * 0.5, 1.4, 2.1], [s * 0.5, 1.4, 2.24]], [0.02, 0.03, 0.08], CHROME, 5);
    shape.bar([s * 0.96, 1.35, 1.5], [s * 1.12, 1.5, 1.66], 0.014, CHROME);
    shape.box(s * 1.12, 1.6, 1.68, 0.16, 0.26, 0.04, CHROME);
    shape.bar([s * 0.92, 0.95, 2.6], [s * 0.96, 1.75, 2.5], 0.009, CHROME);
    shape.box(s * 0.955, 1.62, 2.44, 0.02, 0.08, 0.17, s > 0 ? RED : YELLOW);
    horse(shape, s * 0.27, 1.33, 2.62, 0.2);
    lampDisc(shape, [s * 0.86, 0.96, bodyRear - 0.02], 0.065, -1, TAIL_LAMP, CHROME, 6);

    // The back is open in the middle; these panels stand either side of the entrance.
    shape.box(s * 0.7, (sill + waist) / 2, bodyRear + 0.02, 0.55, waist - sill, 0.05, CHROME);
    shape.box(s * 0.93, (waist + header) / 2, bodyRear + 0.02, 0.09, header - waist, 0.06, CHROME);
    shape.bar([s * 0.42, sill, bodyRear], [s * 0.42, header, bodyRear], 0.018, CHROME);
    // Long benches face each other inside.
    shape.box(s * 0.72, 0.86, -1.15, 0.42, 0.12, 3.6, SEAT);
  }

  shape.box(0, 0.6, -0.8, 1.88, 0.06, 4.6, UNDERSIDE);
  shape.box(0, 0.5, -0.32, 0.7, 0.16, 5.9, UNDERSIDE);
  shape.box(0, 1.0, 0.62, 1.7, 0.5, 0.16, SEAT);

  // Firewall and split windscreen.
  shape.box(0, 0.95, cabFront, 1.9, 0.85, 0.06, PAINT);
  const screen: Triangle[] = [];
  const [y0, y1, z0, z1] = [1.36, header, cabFront + 0.04, cabFront - 0.06];
  for (const [a, b] of [[-0.96, 0], [0, 0.96]] as const) windowBay(screen, [[a, y0, z0], [b, y0, z0], [b, y1, z1], [a, y1, z1]], { left: 0.04, right: 0.04, bottom: 0.05, top: 0.04 }, CHROME);
  quad(screen, [0.96, y0, z0 - 0.06], [-0.96, y0, z0 - 0.06], [-0.96, y1, z1 - 0.06], [0.96, y1, z1 - 0.06], GLASS);
  for (const x of [-0.96, 0.96]) quad(screen, ...(x > 0 ? [z0, z0 - 0.06, z1 - 0.06, z1] : [z0 - 0.06, z0, z1, z1 - 0.06]).map((z, i): Vec => [x, i < 2 ? y0 : y1, z]) as [Vec, Vec, Vec, Vec], CHROME);
  shape.part(screen, 30);

  // Bonnet, tapering to an upright grille.
  const bonnet: Array<[z: number, half: number, top: number]> = [[cabFront, 0.7, 1.4], [2.2, 0.62, 1.37], [2.9, 0.53, 1.31]];
  shape.loft(bonnet.map(([z, w, top]) => ([[w, 0.6], [w, top - 0.14], [w - 0.07, top - 0.04], [w * 0.55, top], [-w * 0.55, top], [0.07 - w, top - 0.04], [-w, top - 0.14], [-w, 0.6]] as const).map(([x, y]): Vec => [x, y, z])), PAINT, { crease: 50 });
  shape.softBox(0, 0.93, 2.93, 0.98, 0.66, 0.08, 0.03, CHROME);
  shape.decal([[-0.42, 0.66, 2.975], [0.42, 0.66, 2.975], [0.42, 1.2, 2.975], [-0.42, 1.2, 2.975]], [0, 0, 1], UNDERSIDE);
  for (let i = -3; i <= 3; i++) shape.bar([i * 0.11, 0.64, 2.975], [i * 0.11, 1.22, 2.975], 0.026, CHROME);
  // Star on the nose, stripe along the bonnet.
  shape.lathe(0, 1.33, 2.86, [[-0.012, 0], [-0.012, 0.09], [0.012, 0.09], [0.012, 0]], 6, () => CHROME);
  shape.decal([[-0.1, 1.405, 1.62], [0.1, 1.405, 1.62], [0.1, 1.376, 2.2], [-0.1, 1.376, 2.2]], [0, 1, 0], WHITE);
  shape.decal([[-0.1, 1.376, 2.2], [0.1, 1.376, 2.2], [0.08, 1.316, 2.84], [-0.08, 1.316, 2.84]], [0, 1, 0], WHITE);

  // Bumper with an upper bar.
  shape.softBox(0, 0.5, 3.12, 1.9, 0.18, 0.12, 0.03, CHROME);
  shape.tube([[-0.62, 0.55, 3.13], [-0.56, 0.78, 3.12], [0.56, 0.78, 3.12], [0.62, 0.55, 3.13]], 0.026, CHROME);
  shape.decal(rectangle(0.36, 0.13).map(([u, v]): Vec => [u, 0.5 + v, 3.185]), [0, 0, 1], PLATE);

  // Roof: painted header all round, rounded edge, ribbed top.
  const roof: Array<[z: number, k: number, dy: number]> = [[bodyRear - 0.16, 0.95, -0.03], [bodyRear - 0.02, 1, 0], [cabFront + 0.02, 1, 0], [cabFront + 0.2, 0.95, -0.04]];
  shape.loft(roof.map(([z, k, dy]) => ([[1.0, 1.84], [1.02, 1.98], [0.93, 2.07], [0.5, 2.12], [-0.5, 2.12], [-0.93, 2.07], [-1.02, 1.98], [-1.0, 1.84]] as const).map(([x, y]): Vec => [x * k, y > 1.9 ? y + dy : y, z])), (_, side) => (side === 7 ? PLASTIC : PAINT), { crease: 45 });
  for (const s of [1, -1]) {
    shape.decal([[s * 1.01, 1.88, 1.5], [s * 1.01, 1.88, -3.05], [s * 1.02, 1.95, -3.05], [s * 1.02, 1.95, 1.5]], [s, 0, 0], BLUE);
  }

  // Visor with the route on it.
  shape.loft([[1.62, 1.84, 2.2], [1.94, 1.88, 2.18]].map(([z, a, b]): Vec[] => [[0.9, a!, z!], [0.9, b!, z!], [-0.9, b!, z!], [-0.9, a!, z!]]), PAINT);
  shape.box(0, 2.03, 1.945, 1.84, 0.33, 0.03, CHROME);
  shape.decal(rectangle(1.72, 0.25).map(([u, v]): Vec => [u, 2.03 + v, 1.963]), [0, 0, 1], WHITE);
  routeSign(shape, 'OLONGAPO', 1.955, 1.967, 0.16, RED);

  // Roof rack and the ladder up to it.
  const [rackY, rackFront, rackRear] = [2.36, 1.1, -3.0];
  for (const s of [1, -1]) {
    shape.tube([[s * 0.86, rackY, rackFront], [s * 0.86, rackY, rackRear]], 0.02, CHROME);
    shape.bar([s * 0.86, rackY - 0.13, rackFront], [s * 0.86, rackY - 0.13, rackRear], 0.012, CHROME);
    for (const z of [rackFront, -0.27, -1.64, rackRear]) shape.bar([s * 0.86, 2.06, z], [s * 0.86, rackY, z], 0.016, CHROME);
  }
  for (const z of [rackFront, rackRear]) shape.bar([-0.86, rackY, z], [0.86, rackY, z], 0.02, CHROME, 4);
  for (const z of [0, -1.1, -2.2]) shape.tube([[-0.86, 2.15, z], [0.86, 2.15, z]], 0.035, STEEL, 3);
  for (const x of [0.5, 0.8]) shape.tube([[x, 0.6, -3.2], [x, 2.1, -3.26], [x, rackY, rackRear]], 0.016, CHROME, 3);
  for (let i = 0; i < 4; i++) shape.bar([0.5, 0.8 + i * 0.36, -3.21 - i * 0.014], [0.8, 0.8 + i * 0.36, -3.21 - i * 0.014], 0.013, CHROME);

  // Step below the entrance, and the plate.
  shape.softBox(0, 0.45, -3.28, 1.8, 0.1, 0.26, 0.03, CHROME);
  shape.decal(rectangle(0.36, 0.13).map(([u, v]): Vec => [-0.68 + u, 0.78 + v, -3.11]), [0, 0, -1], PLATE);
}

// ---------------------------------------------------------------------------------------------
// Far versions: the same outline and colours in about a hundred triangles

/** One roller per axle: from far away only the dark shape below the body counts. */
function axle(shape: Shape, z: number, r: number, half: number, x = 0): void {
  shape.lathe(x, r * Math.cos(Math.PI / 6), z, [[-half, 0], [-half, r], [half, r], [half, 0]], 6, () => RUBBER);
}

function farBody(shape: Shape, plan: BodyPlan): void {
  const zs = [plan.rear, plan.cabin.bays[0]!.base, plan.front - 0.3, plan.front];
  shape.loft(zs.map((z) => {
    const [w, top] = [read(plan.half, z), read(plan.top, z)];
    return [[w, plan.floor, z], [w - 0.02, top - 0.05, z], [w - 0.1, top, z], [0.1 - w, top, z], [0.02 - w, top - 0.05, z], [-w, plan.floor, z]] as Vec[];
  }), (_, side) => (side === 5 ? UNDERSIDE : PAINT), { caps: PAINT, crease: 50 });
  // Grille and tail lamps as stickers, at the same height as on the near model.
  const patch = (x: number, y: number, z: number, w: number, h: number) => rectangle(w, h).map(([u, v]): Vec => [x + u, y + v, z]);
  shape.decal(patch(0, read(plan.top, plan.front) - 0.11, plan.front + 0.005, 2 * read(plan.half, plan.front) - 0.12, 0.11), [0, 0, 1], PLASTIC);
  for (const s of [1, -1]) shape.decal(patch(s * (read(plan.half, plan.rear) - 0.12), read(plan.top, plan.rear) - 0.16, plan.rear - 0.005, 0.16, 0.18), [0, 0, -1], TAIL_LAMP);
  const { halfBase, halfRoof, roof, bays } = plan.cabin;
  const [first, last] = [bays[0]!, bays[bays.length - 1]!];
  const ring = (w: number, y: number, z0: number, z1: number): Vec[] => [[w, y, z0], [-w, y, z0], [-w, y, z1], [w, y, z1]];
  const base = read(plan.top, 0) - 0.03;
  shape.loft([ring(halfBase, base, first.base, last.base), ring(halfRoof, roof - 0.08, first.roof, last.roof), ring(halfRoof * 0.86, roof, first.roof - 0.1, last.roof + 0.1)], (i) => (i === 0 ? GLASS : PAINT), { caps: PAINT, crease: 20 });
  for (const z of plan.arches) axle(shape, z, plan.wheel.r, plan.wheel.track - 0.01);
}

const FAR: Record<VehicleKind, (shape: Shape) => void> = {
  car: (shape) => farBody(shape, SEDAN),
  suv: (shape) => farBody(shape, SUV),
  van: (shape) => farBody(shape, VAN),
  truck(shape) {
    shape.box(0, 0.82, 2.17, 1.86, 0.84, 1.74, PAINT);
    const ring = (w: number, y: number, z0: number): Vec[] => [[w, y, z0], [-w, y, z0], [-w, y, 1.36], [w, y, 1.36]];
    shape.loft([ring(0.86, 1.2, 2.98), ring(0.8, 1.95, 2.56), ring(0.74, 2.1, 2.45)], (i) => (i === 0 ? GLASS : PAINT), { caps: PAINT, crease: 20 });
    shape.box(0, 1.85, -0.9, 2.12, 2.16, 4.24, BOX_WHITE);
    shape.box(0, 0.62, -0.9, 0.9, 0.3, 4.2, UNDERSIDE);
    axle(shape, 2.18, 0.38, 0.92);
    axle(shape, -1.72, 0.38, 0.98);
  },
  jeepney(shape) {
    shape.box(0, 0.87, -0.78, 1.96, 0.66, 4.66, PAINT);
    shape.loft([-3.05, 1.45].map((z): Vec[] => [[0.93, 1.19, z], [0.93, 1.86, z], [-0.93, 1.86, z], [-0.93, 1.19, z]]), GLASS);
    shape.box(0, 1.98, -0.75, 2.02, 0.26, 4.9, PAINT);
    shape.box(0, 0.98, 2.24, 1.2, 0.76, 1.4, PAINT);
    shape.box(0, 0.54, 3.07, 1.85, 0.22, 0.24, CHROME);
    shape.decal([[-0.45, 0.66, 2.945], [0.45, 0.66, 2.945], [0.45, 1.24, 2.945], [-0.45, 1.24, 2.945]], [0, 0, 1], STEEL);
    // Two rails stand for the rack, one strip for the route sign.
    for (const x of [-0.86, 0.86]) shape.decal([[x - 0.04, 2.34, 1.1], [x + 0.04, 2.34, 1.1], [x + 0.04, 2.34, -3], [x - 0.04, 2.34, -3]], [0, 1, 0], STEEL);
    shape.decal(rectangle(1.8, 0.24).map(([u, v]): Vec => [u, 1.98 + v, 1.71]), [0, 0, 1], WHITE);
    axle(shape, 2.42, 0.38, 0.92);
    axle(shape, -1.75, 0.38, 0.94);
  },
  motorbike(shape) {
    farBike(shape, 0);
  },
  tricycle(shape) {
    farBike(shape, 0.52);
    shape.loft([[-0.95, 0.57], [0.5, 0.57], [1.02, 0.3]].map(([z, w]): Vec[] => [[w! - 0.35, 0.3, z!], [w! - 0.35, 0.88, z!], [-w! - 0.35, 0.88, z!], [-w! - 0.35, 0.3, z!]]), PAINT);
    shape.box(-0.35, 1.24, -0.2, 1.08, 0.74, 1.4, GLASS);
    shape.box(-0.13, 1.66, -0.13, 1.7, 0.1, 1.96, PAINT);
  },
};

function farBike(shape: Shape, x: number): void {
  axle(shape, 0.62, 0.29, 0.045, x);
  axle(shape, -0.62, 0.29, 0.045, x);
  shape.box(x, 0.62, -0.08, 0.2, 0.52, 0.9, PAINT);
  shape.box(x, 0.84, 0.4, 0.62, 0.14, 0.1, PLASTIC);
}

/** Middle of the near model in its drawing frame. Both versions use it, so nothing jumps when they swap. */
const MIDDLE: Partial<Record<VehicleKind, readonly [x: number, z: number]>> = {
  jeepney: [0, -0.11], tricycle: [-0.064, 0], truck: [0, 0.022], motorbike: [0, -0.029],
};

const NEAR: Record<VehicleKind, (shape: Shape) => void> = {
  jeepney, tricycle, car: sedan, suv, van, truck, motorbike: (shape) => bike(shape, 0, true),
};

/** Who rides a bike, and how tall they may be. The roof of a tricycle leaves less room. */
const RIDERS: Partial<Record<VehicleKind, { x: number; size: number }>> = { motorbike: { x: 0, size: 1 }, tricycle: { x: 0.52, size: 0.8 } };

/**
 * One merged geometry per vehicle. `color` is the linear colour of unpainted parts and white where
 * painted, `aPaint` is 1 where the instance colour applies, `aGloss` runs from 0 rubber to 1 chrome or glass.
 * Motorbikes and tricycles are empty unless they are `driven`.
 */
export function buildVehicleGeometry(kind: VehicleKind, detail: VehicleDetail, driven = false): THREE.BufferGeometry {
  const shape = new Shape();
  (detail === 'near' ? NEAR : FAR)[kind](shape);
  const person = driven ? RIDERS[kind] : undefined;
  if (person) rider(shape, person.x, person.size, detail);
  const geometry = shape.build(MIDDLE[kind] ?? [0, 0]);
  geometry.name = `${kind}-${detail}`;
  return geometry;
}

/** Material for an InstancedMesh of any vehicle. The instance colour is the paint. */
export function createVehicleMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  material.name = 'road-vehicle';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aPaint;
attribute float aGloss;
varying vec2 vFinish; // gloss, height above the road`)
      .replace('#include <color_vertex>', `
vColor = vec4(color, 1.0);
#ifdef USE_INSTANCING_COLOR
vColor.rgb *= mix(vec3(1.0), instanceColor.rgb, aPaint);
#endif
vFinish = vec2(aGloss, position.y);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFinish;')
      .replace('#include <color_fragment>', `
float gloss = clamp(vFinish.x, 0.0, 1.0);
// Road dust gathers low on the body.
float dust = 0.3 * (1.0 - smoothstep(0.1, 0.75, vFinish.y));
diffuseColor.rgb = mix(diffuseColor.rgb * vColor.rgb, vec3(0.17, 0.15, 0.125), dust);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.95, 0.1, gloss) + 0.3 * dust;')
      // Glass is as glossy as chrome but dark, and only bright parts are metal. Not fully,
      // so that chrome facing the dark road does not go black.
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.65 * smoothstep(0.95, 1.0, gloss) * smoothstep(0.1, 0.3, vColor.g);');
  };
  return material;
}
