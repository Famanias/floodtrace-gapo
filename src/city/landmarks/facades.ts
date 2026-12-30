/** Building fronts that several landmarks share. */
import { clipRing, hash, type Bounds, type ModelBuilder, type Point, type Surface, type Vec } from './kit';
import { roofMachines } from './props';

export interface MallPart { box: Bounds; height: number; wall: string; glass?: boolean; units?: number; roof?: string }

/** A big building made of parts that share one outline but have their own heights. */
export function massing(m: ModelBuilder, outline: Point[], parts: MallPart[], band: string): void {
  for (const part of parts) {
    const ring = clipRing(outline, part.box);
    if (ring.length < 3) continue;
    const { height } = part;
    m.building(ring, height, part.wall, part.roof ?? '#c4c5c0', 1.1, 'panel');
    m.band(ring, height - 2.6, height - 1.3, band);
    m.pilasters(ring, 0, height - 2.6, 12.6, part.wall);
    if (part.glass) m.windows(ring, { from: 0.4, to: Math.min(height - 3, 9.4), floors: 2, bay: 4.2, width: 0.86, height: 0.74 });
    else m.windows(ring, { from: height * 0.45, to: height - 3.2, floors: 1, bay: 9, width: 0.34, height: 0.4, minWall: 18 });
    if (part.units) roofMachines(m, ring, height - 1.1, part.units);
  }
}

/** Point on the wall from a to b: s metres along it, out metres in front of it. The wall faces right of a to b. */
export function wallPoint(a: Point, b: Point): (s: number, y: number, out: number) => Vec {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [du, dv] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  return (s, y, out) => [a[0] + du * s + dv * out, a[1] + dv * s - du * out, y];
}

/** Box that stands out from the wall a to b, without its hidden back. */
export function wallBox(m: ModelBuilder, a: Point, b: Point, s0: number, s1: number, y0: number, y1: number, out: number, color: string, surface: Surface = 'wall'): void {
  const at = wallPoint(a, b);
  m.quad(surface, color, at(s0, y0, out), at(s1, y0, out), at(s1, y1, out), at(s0, y1, out));
  m.quad(surface, color, at(s0, y1, out), at(s1, y1, out), at(s1, y1, 0), at(s0, y1, 0));
  m.quad(surface, color, at(s0, y0, 0), at(s1, y0, 0), at(s1, y0, out), at(s0, y0, out));
  m.quad(surface, color, at(s0, y0, 0), at(s0, y0, out), at(s0, y1, out), at(s0, y1, 0));
  m.quad(surface, color, at(s1, y0, out), at(s1, y0, 0), at(s1, y1, 0), at(s1, y1, out));
}

/** Cladding panels of different colors and depths, for the modular look of a modern mall. */
export function panelWall(m: ModelBuilder, a: Point, b: Point, y0: number, y1: number, colors: readonly string[], width: number, height: number, depth = 0.35): void {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [columns, rows] = [Math.max(1, Math.round(length / width)), Math.max(1, Math.round((y1 - y0) / height))];
  for (let i = 0; i < columns; i += 1) {
    for (let k = 0; k < rows; k += 1) {
      const pick = hash(a[0] + i * 2.3 + b[1], a[1] + k * 5.7);
      if (pick < 0.3 || (!m.detailed && pick < 0.55)) continue;
      const color = colors[Math.floor(hash(i + a[1], k * 3.1 + b[0]) * colors.length)]!;
      wallBox(m, a, b, (i * length) / columns + 0.05, ((i + 1) * length) / columns - 0.05, y0 + ((y1 - y0) * k) / rows + 0.05, y0 + ((y1 - y0) * (k + 1)) / rows - 0.05, 0.08 + depth * pick, color, 'panel');
    }
  }
}

/** Glass wall from a to b with floor edges and upright fins in front of it. */
export function glassWall(m: ModelBuilder, a: Point, b: Point, y0: number, y1: number, floor = 4, bay = 4, fin = '#d9dcdc', tint = '#2b4450'): void {
  const at = wallPoint(a, b);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [columns, rows] = [Math.max(1, Math.round(length / bay)), Math.max(1, Math.round((y1 - y0) / floor))];
  for (let k = 0; k < rows; k += 1) {
    const [low, high] = [y0 + ((y1 - y0) * k) / rows, y0 + ((y1 - y0) * (k + 1)) / rows];
    for (let i = 0; i < columns; i += 1) {
      const [s0, s1] = [(i * length) / columns, ((i + 1) * length) / columns];
      m.glass(hash(i + a[0], k + b[1]) > 0.25 ? 'litGlass' : 'glass', tint, at(s0, low, 0.12), at(s1, low, 0.12), at(s1, high, 0.12), at(s0, high, 0.12));
    }
    if (k) wallBox(m, a, b, 0, length, low - 0.2, low + 0.2, 0.3, fin, 'panel');
  }
  for (let i = 0; i <= columns; i += m.detailed ? 1 : 2) {
    const s = Math.min(length - 0.1, Math.max(0.1, (i * length) / columns));
    wallBox(m, a, b, s - 0.09, s + 0.09, y0, y1, 0.45, fin, 'panel');
  }
}

/** Flat canopy on slim posts along the foot of a wall. */
export function canopy(m: ModelBuilder, a: Point, b: Point, s0: number, s1: number, y: number, depth: number, color: string, posts = 6): void {
  const at = wallPoint(a, b);
  wallBox(m, a, b, s0, s1, y, y + 0.45, depth, color, 'panel');
  if (!posts) return;
  const count = Math.max(1, Math.round((s1 - s0) / posts));
  for (let i = 0; i <= count; i += 1) {
    const [u, v] = at(s0 + 0.3 + ((s1 - s0 - 0.6) * i) / count, 0, depth - 0.4);
    m.bar('paint', color, [u, v, -1], [u, v, y], 0.14, 0.14, m.detailed ? 10 : 5);
  }
}
