import * as THREE from 'three';
import { ATLAS_CELLS, LEAF_CELL, type LeafCell } from './leafAtlas';

export type Vec3 = readonly [number, number, number];
export type Tint = readonly [number, number, number];

export const add = (a: Vec3, b: Vec3, scale = 1): Vec3 => [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const unit = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};
export const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A colour as it looks on screen, turned into linear light. */
export function tint(hex: string, brightness = 1): Tint {
  const color = new THREE.Color(hex);
  return [color.r * brightness, color.g * brightness, color.b * brightness];
}

/** Keep pictures off the edge of their cell. */
const CELL_INSET = 0.012;

/**
 * Collects the triangles of one plant. Besides the usual attributes, each corner has `flex`: how far the wind moves it
 * in metres, and how much sunlight shines through it.
 */
export class PlantWriter {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colors: number[] = [];
  private readonly flex: number[] = [];
  private readonly indices: number[] = [];

  get triangles(): number {
    return this.indices.length / 3;
  }

  vertex(position: Vec3, normal: Vec3, cell: LeafCell, u: number, v: number, color: Tint, sway: number, glow: number): number {
    this.positions.push(...position);
    this.normals.push(...normal);
    const inside = (value: number) => CELL_INSET + Math.max(0, Math.min(1, value)) * (1 - 2 * CELL_INSET);
    this.uvs.push(((cell % ATLAS_CELLS) + inside(u)) / ATLAS_CELLS, (Math.floor(cell / ATLAS_CELLS) + inside(v)) / ATLAS_CELLS);
    this.colors.push(...color);
    this.flex.push(sway, glow);
    return this.positions.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  /** A trunk, branch or stalk along a path, with a radius at each point. */
  tube(path: readonly Vec3[], radii: readonly number[], sides: number, colorAt: (t: number) => Tint, swayAt: (t: number) => number = () => 0): void {
    let previous: number[] | undefined;
    path.forEach((point, i) => {
      const forward = unit(sub(path[Math.min(path.length - 1, i + 1)]!, path[Math.max(0, i - 1)]!));
      const side = unit(cross(Math.abs(forward[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], forward));
      const up = cross(forward, side);
      const t = i / (path.length - 1);
      const ring: number[] = [];
      for (let k = 0; k <= sides; k++) {
        const angle = (k / sides) * Math.PI * 2;
        const out = add([side[0] * Math.cos(angle), side[1] * Math.cos(angle), side[2] * Math.cos(angle)], up, Math.sin(angle));
        ring.push(this.vertex(add(point, out, radii[i]!), out, LEAF_CELL.bark, k / sides, t, colorAt(t), swayAt(t), 0));
      }
      if (previous) {
        for (let k = 0; k < sides; k++) {
          this.triangle(previous[k]!, previous[k + 1]!, ring[k]!);
          this.triangle(previous[k + 1]!, ring[k + 1]!, ring[k]!);
        }
      }
      previous = ring;
    });
  }

  /** A flat picture from the leaf texture. `right` and `up` are half its width and half its height. */
  card(center: Vec3, right: Vec3, up: Vec3, cell: LeafCell, normalAt: (corner: Vec3) => Vec3, colorAt: (corner: Vec3) => Tint, sway: number, glow: number): void {
    const corner = (sx: number, sy: number) => {
      const position = add(add(center, right, sx), up, sy);
      return this.vertex(position, normalAt(position), cell, (sx + 1) / 2, (sy + 1) / 2, colorAt(position), sway, glow);
    };
    const a = corner(-1, -1);
    const b = corner(1, -1);
    const c = corner(1, 1);
    const d = corner(-1, 1);
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  /** A long leaf or frond that bends along a path and folds down on both sides of its middle rib. */
  ribbon(path: readonly Vec3[], halfWidths: readonly number[], fold: number, cell: LeafCell, colorAt: (t: number) => Tint, swayAt: (t: number) => number, glow: number): void {
    let previous: [number, number, number] | undefined;
    path.forEach((point, i) => {
      const forward = unit(sub(path[Math.min(path.length - 1, i + 1)]!, path[Math.max(0, i - 1)]!));
      const flat = unit(cross([0, 1, 0], forward));
      const up = unit(cross(forward, flat));
      const t = i / (path.length - 1);
      const w = halfWidths[i]!;
      const half = (side: number) => add(add(point, flat, side * w * Math.cos(fold)), up, -w * Math.sin(fold));
      // Lean the shading a little to each side, so that the fold catches the light.
      const color = colorAt(t);
      const sway = swayAt(t);
      const row: [number, number, number] = [
        this.vertex(half(-1), unit(add(up, flat, -0.55)), cell, t, 0, color, sway, glow),
        this.vertex(point, unit(add(up, [0, 0.2, 0])), cell, t, 0.5, color, sway, glow),
        this.vertex(half(1), unit(add(up, flat, 0.55)), cell, t, 1, color, sway, glow),
      ];
      if (previous) {
        for (const k of [0, 1]) {
          this.triangle(previous[k]!, previous[k + 1]!, row[k]!);
          this.triangle(previous[k + 1]!, row[k + 1]!, row[k]!);
        }
      }
      previous = row;
    });
  }

  /** A rounded solid, used as the dark inside of a crown and for coconuts. */
  ball(center: Vec3, radii: Vec3, detail: number, colorAt: (direction: Vec3) => Tint, sway: number): void {
    const source = new THREE.IcosahedronGeometry(1, detail);
    const points = source.getAttribute('position');
    const shared = new Map<string, number>();
    const corners: number[] = [];
    for (let i = 0; i < points.count; i++) {
      const direction: Vec3 = [points.getX(i), points.getY(i), points.getZ(i)];
      const key = direction.map((value) => value.toFixed(3)).join();
      let index = shared.get(key);
      if (index === undefined) {
        const position: Vec3 = [center[0] + direction[0] * radii[0], center[1] + direction[1] * radii[1], center[2] + direction[2] * radii[2]];
        index = this.vertex(position, direction, LEAF_CELL.bark, 0.5 + direction[0] * 0.4, 0.5 + direction[1] * 0.4, colorAt(direction), sway, 0);
        shared.set(key, index);
      }
      corners.push(index);
    }
    source.dispose();
    for (let i = 0; i < corners.length; i += 3) this.triangle(corners[i]!, corners[i + 1]!, corners[i + 2]!);
  }

  /** Add a whole other plant, moved, turned and resized. */
  include(other: PlantWriter, at: Vec3, turn: number, scale: number): void {
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const base = this.positions.length / 3;
    for (let i = 0; i < other.positions.length; i += 3) {
      const [x, y, z] = [other.positions[i]!, other.positions[i + 1]!, other.positions[i + 2]!];
      this.positions.push(at[0] + (x * cos + z * sin) * scale, at[1] + y * scale, at[2] + (z * cos - x * sin) * scale);
      const [nx, ny, nz] = [other.normals[i]!, other.normals[i + 1]!, other.normals[i + 2]!];
      this.normals.push(nx * cos + nz * sin, ny, nz * cos - nx * sin);
    }
    for (const value of other.uvs) this.uvs.push(value);
    for (const value of other.colors) this.colors.push(value);
    for (const value of other.flex) this.flex.push(value);
    for (const index of other.indices) this.indices.push(base + index);
  }

  /** The widest reach from the trunk, and the top. */
  extent(): { radius: number; top: number } {
    let radius = 0;
    let top = 0;
    for (let i = 0; i < this.positions.length; i += 3) {
      radius = Math.max(radius, Math.hypot(this.positions[i]!, this.positions[i + 2]!));
      top = Math.max(top, this.positions[i + 1]!);
    }
    return { radius, top };
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('flex', new THREE.Float32BufferAttribute(this.flex, 2));
    geometry.setIndex(this.indices);
    return geometry;
  }
}
