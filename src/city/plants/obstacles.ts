import type { Footprint } from '../buildingData';

const CELL_M = 2.5;

/** A map of the ground that buildings cover, in small squares, so that nothing grows through a floor. */
export class Obstacles {
  private readonly columns: number;
  private readonly rows: number;
  private readonly bits: Uint8Array;

  constructor(private readonly minX: number, private readonly minZ: number, width: number, depth: number) {
    this.columns = Math.ceil(width / CELL_M);
    this.rows = Math.ceil(depth / CELL_M);
    this.bits = new Uint8Array(Math.ceil((this.columns * this.rows) / 8));
  }

  /** Cover a closed outline and everything within `clear` metres of its walls. */
  cover(outline: ArrayLike<number>, clear = 1.2): void {
    const count = outline.length / 2;
    let west = Infinity;
    let east = -Infinity;
    let north = Infinity;
    let south = -Infinity;
    for (let i = 0; i < count; i++) {
      west = Math.min(west, outline[i * 2]!);
      east = Math.max(east, outline[i * 2]!);
      north = Math.min(north, outline[i * 2 + 1]!);
      south = Math.max(south, outline[i * 2 + 1]!);
    }
    const c0 = Math.max(0, Math.floor((west - clear - this.minX) / CELL_M));
    const c1 = Math.min(this.columns - 1, Math.floor((east + clear - this.minX) / CELL_M));
    const r0 = Math.max(0, Math.floor((north - clear - this.minZ) / CELL_M));
    const r1 = Math.min(this.rows - 1, Math.floor((south + clear - this.minZ) / CELL_M));
    for (let row = r0; row <= r1; row++) {
      const z = this.minZ + (row + 0.5) * CELL_M;
      for (let col = c0; col <= c1; col++) {
        const x = this.minX + (col + 0.5) * CELL_M;
        let inside = false;
        let near = false;
        for (let i = 0, j = count - 1; i < count && !near; j = i++) {
          const ax = outline[i * 2]!;
          const az = outline[i * 2 + 1]!;
          const bx = outline[j * 2]!;
          const bz = outline[j * 2 + 1]!;
          if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
          const dx = bx - ax;
          const dz = bz - az;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
          near = Math.hypot(ax + dx * t - x, az + dz * t - z) < clear + CELL_M * 0.5;
        }
        if (inside || near) this.set(col, row);
      }
    }
  }

  coverCircle(x: number, z: number, radius: number): void {
    const ring = Array.from({ length: 12 }, (_, i) => [x + Math.cos((i / 6) * Math.PI) * radius, z + Math.sin((i / 6) * Math.PI) * radius]);
    this.cover(ring.flat(), 0);
  }

  private set(col: number, row: number): void {
    const i = row * this.columns + col;
    this.bits[i >> 3]! |= 1 << (i & 7);
  }

  blocked(x: number, z: number): boolean {
    const col = Math.floor((x - this.minX) / CELL_M);
    const row = Math.floor((z - this.minZ) / CELL_M);
    if (col < 0 || row < 0 || col >= this.columns || row >= this.rows) return false;
    const i = row * this.columns + col;
    return (this.bits[i >> 3]! & (1 << (i & 7))) !== 0;
  }

  static fromFootprints(footprints: Iterable<Footprint>, minX: number, minZ: number, width: number, depth: number): Obstacles {
    const obstacles = new Obstacles(minX, minZ, width, depth);
    for (const { outer } of footprints) obstacles.cover(outer);
    return obstacles;
  }
}
