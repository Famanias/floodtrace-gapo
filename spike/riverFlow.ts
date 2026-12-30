import { CITY_WATER_STRIDE } from '../src/geo/ground';

/**
 * How the river water moves. The map says which way each river runs but nothing about its speed, so the speeds here
 * are estimates from the fall, depth and width of the channel. They only drive the picture.
 */
export interface RiverCurrents {
  /** Metres per second along scene x and z, two numbers per vertex. Zero in ponds. */
  velocity: Float32Array;
  /**
   * Where each vertex lies along and across its river: seconds that the water needs to get there, then metres
   * sideways. A pattern drawn in these coordinates follows the bends, and it drifts downstream when time is
   * subtracted from the first one.
   */
  stream: Float32Array;
  /** 1 where the stream coordinates follow the current, down to 0 where rivers meet at an angle and they get bent. */
  trust: Float32Array;
}

/** Samples per side of the blocks that share one speed. */
const BLOCK = 8;
/** The fall of the water is measured over this many blocks to each side, because the mapped levels go down in steps. */
const SLOPE_BLOCKS = 4;
const ROUGHNESS = 0.05;
export const MIN_SPEED_MPS = 0.35;
export const MAX_SPEED_MPS = 1.9;
/** The bay takes most of the current away. */
const SPEED_IN_BAY = 0.35;
const BLOCK_SWEEPS = 150;
const VERTEX_SWEEPS = 12;
/** Overshoot for each sweep, which makes long rivers settle much sooner. */
const RELAX = 1.7;
/** How many times its usual travel time two neighbours may differ before the pattern is cut between them. */
const TEAR = 4;

/** Pairs of neighbours with the change wanted from the first to the second, in both stream coordinates. */
interface Links {
  a: Int32Array;
  b: Int32Array;
  weight: Float32Array;
  time: Float32Array;
  across: Float32Array;
  /** Seconds that the water takes for this distance when it runs straight along it. */
  usual: Float32Array;
}

/** Numbers for every point whose steps along the links come as close as they can to the ones wanted. */
function settle(count: number, links: Links, sweeps: number, start?: Float64Array): Float64Array {
  const { a, b, weight } = links;
  const degree = new Int32Array(count + 1);
  for (let i = 0; i < a.length; i++) { degree[a[i] + 1]++; degree[b[i] + 1]++; }
  for (let i = 0; i < count; i++) degree[i + 1] += degree[i];
  const fill = degree.slice(0, count);
  const other = new Int32Array(a.length * 2);
  const link = new Int32Array(a.length * 2);
  for (let i = 0; i < a.length; i++) {
    other[fill[a[i]]] = b[i];
    link[fill[a[i]]++] = i;
    other[fill[b[i]]] = a[i];
    link[fill[b[i]]++] = i;
  }
  const value = start ?? new Float64Array(count * 2);
  const known = new Uint8Array(count);
  /** The place that the neighbours would give this point, or false when none of them has one yet. */
  const wanted = [0, 0];
  const ask = (point: number): boolean => {
    let sum = 0;
    let time = 0;
    let across = 0;
    for (let k = degree[point]; k < degree[point + 1]; k++) {
      const from = other[k];
      if (!known[from]) continue;
      const i = link[k];
      const sign = b[i] === point ? 1 : -1;
      sum += weight[i];
      time += weight[i] * (value[from * 2] + sign * links.time[i]);
      across += weight[i] * (value[from * 2 + 1] + sign * links.across[i]);
    }
    if (sum === 0) return false;
    wanted[0] = time / sum;
    wanted[1] = across / sum;
    return true;
  };
  if (start) known.fill(1);
  else {
    // Walk outwards from one point of each river first. That is close, and the sweeps then share out what is left.
    for (let seed = 0; seed < count; seed++) {
      if (known[seed]) continue;
      known[seed] = 1;
      const queue = [seed];
      for (let head = 0; head < queue.length; head++) {
        for (let k = degree[queue[head]]; k < degree[queue[head] + 1]; k++) {
          const next = other[k];
          if (known[next]) continue;
          ask(next);
          value[next * 2] = wanted[0];
          value[next * 2 + 1] = wanted[1];
          known[next] = 1;
          queue.push(next);
        }
      }
    }
  }
  // Water that splits and joins again cannot agree on one travel time. Cut such a loop at the one place where its two
  // ends meet, or the sweeps would spread the difference and turn the pattern around along whole canals.
  for (let i = 0; i < a.length; i++) {
    const off = value[b[i] * 2] - value[a[i] * 2] - links.time[i];
    if (Math.abs(off) > TEAR * links.usual[i]) weight[i] = 0;
  }
  for (let sweep = 0; sweep < sweeps; sweep++) {
    // Back and forth, so that a correction runs both up and down the river.
    for (let step = 0; step < count; step++) {
      const point = sweep % 2 ? count - 1 - step : step;
      if (!ask(point)) continue;
      value[point * 2] += RELAX * (wanted[0] - value[point * 2]);
      value[point * 2 + 1] += RELAX * (wanted[1] - value[point * 2 + 1]);
    }
  }
  return value;
}

export function riverCurrents(water: Float32Array, cellSize: number): RiverCurrents {
  const count = water.length / CITY_WATER_STRIDE;
  const at = (v: number, field: number) => water[v * CITY_WATER_STRIDE + field];
  const velocity = new Float32Array(count * 2);
  const stream = new Float32Array(count * 2);
  const key = (row: number, col: number) => (row + 0x8000) * 0x10000 + col + 0x8000;

  // Blocks of water with their middle, level, depth and direction, looked up through a grid of block numbers.
  let [firstRow, firstCol, lastRow, lastCol] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let v = 0; v < count; v++) {
    firstRow = Math.min(firstRow, Math.floor(at(v, 1) / BLOCK));
    firstCol = Math.min(firstCol, Math.floor(at(v, 0) / BLOCK));
    lastRow = Math.max(lastRow, Math.floor(at(v, 1) / BLOCK));
    lastCol = Math.max(lastCol, Math.floor(at(v, 0) / BLOCK));
  }
  const columns = lastCol - firstCol + 1;
  const blockGrid = new Int32Array(count > 0 ? columns * (lastRow - firstRow + 1) : 0).fill(-1);
  const blockAt = (row: number, col: number): number =>
    row < firstRow || row > lastRow || col < firstCol || col > lastCol ? -1 : blockGrid[(row - firstRow) * columns + col - firstCol];
  const block = new Int32Array(count).fill(-1);
  const blocks: { row: number; col: number; n: number; x: number; z: number; level: number; depth: number; fx: number; fz: number; bay: number }[] = [];
  const slot = new Map<number, number>();
  for (let v = 0; v < count; v++) {
    if (Math.hypot(at(v, 4), at(v, 5)) < 0.01) continue; // a pond
    slot.set(key(at(v, 1), at(v, 0)), v);
    const row = Math.floor(at(v, 1) / BLOCK);
    const col = Math.floor(at(v, 0) / BLOCK);
    let id = blockAt(row, col);
    if (id < 0) {
      id = blocks.length;
      blockGrid[(row - firstRow) * columns + col - firstCol] = id;
      blocks.push({ row, col, n: 0, x: 0, z: 0, level: 0, depth: 0, fx: 0, fz: 0, bay: 0 });
    }
    block[v] = id;
    const sum = blocks[id];
    sum.n += 1;
    sum.x += at(v, 0) * cellSize;
    sum.z += at(v, 1) * cellSize;
    sum.level += at(v, 2);
    sum.depth += Math.max(0.2, at(v, 3));
    sum.fx += at(v, 4);
    sum.fz += at(v, 5);
    sum.bay += at(v, 6);
  }
  for (const sum of blocks) {
    const length = Math.max(1e-6, Math.hypot(sum.fx, sum.fz));
    sum.fx /= length;
    sum.fz /= length;
    for (const field of ['x', 'z', 'level', 'depth', 'bay'] as const) sum[field] /= sum.n;
  }
  type Block = (typeof blocks)[number];
  /** The blocks around one that belong to the same current. */
  const around = (id: number, reach: number, visit: (other: Block, otherId: number, alike: number) => void) => {
    const here = blocks[id];
    const { row, col } = here;
    for (let r = row - reach; r <= row + reach; r++) {
      for (let c = col - reach; c <= col + reach; c++) {
        const other = blockAt(r, c);
        if (other < 0) continue;
        const alike = here.fx * blocks[other].fx + here.fz * blocks[other].fz;
        if (alike > 0) visit(blocks[other], other, alike);
      }
    }
  };
  /** Water surface nearby, which stands for the width of the river. */
  const wet = blocks.map((_, id) => {
    let samples = 0;
    around(id, 1, (other) => { samples += other.n; });
    return samples;
  });
  let speeds = blocks.map((here, id) => {
    let weights = 0;
    let along = 0;
    let level = 0;
    let both = 0;
    let square = 0;
    let usual = 0;
    around(id, SLOPE_BLOCKS, (other, otherId, alike) => {
      const s = (other.x - here.x) * here.fx + (other.z - here.z) * here.fz;
      const w = alike * other.n;
      weights += w;
      along += w * s;
      level += w * other.level;
      both += w * s * other.level;
      square += w * s * s;
      usual += w * wet[otherId];
    });
    const spread = square - along * along / weights;
    const fall = spread > 1 ? Math.max(0, -(both - along * level / weights) / spread) : 0;
    // Manning's formula, then quicker where the river squeezes through and slower where it opens out.
    const squeeze = Math.min(1.6, Math.max(0.6, usual / weights / wet[id]));
    return here.depth ** (2 / 3) * Math.sqrt(fall) / ROUGHNESS * squeeze;
  });
  speeds = speeds.map((speed, id) => {
    const wide = Math.min(MAX_SPEED_MPS, Math.max(MIN_SPEED_MPS, speed));
    return wide * (1 - (1 - SPEED_IN_BAY) * blocks[id].bay);
  });
  for (let pass = 0; pass < 2; pass++) {
    speeds = speeds.map((_, id) => {
      let weights = 0;
      let sum = 0;
      around(id, 1, (other, otherId, alike) => { weights += alike * other.n; sum += alike * other.n * speeds[otherId]; });
      return sum / weights;
    });
  }

  // Speed at each vertex, blended between the blocks so that it has no steps.
  const speedAt = (v: number): number => {
    const r = at(v, 1) / BLOCK - 0.5;
    const c = at(v, 0) / BLOCK - 0.5;
    let sum = 0;
    let weights = 0;
    for (let corner = 0; corner < 4; corner++) {
      const row = Math.floor(r) + (corner >> 1);
      const col = Math.floor(c) + (corner & 1);
      const id = blockAt(row, col);
      if (id < 0) continue;
      const w = (1 - Math.abs(row - r)) * (1 - Math.abs(col - c)) + 1e-4;
      sum += w * speeds[id];
      weights += w;
    }
    return weights > 0 ? sum / weights : speeds[block[v]];
  };
  for (let v = 0; v < count; v++) {
    if (block[v] < 0) continue;
    const scale = speedAt(v) / Math.hypot(at(v, 4), at(v, 5));
    velocity[v * 2] = at(v, 4) * scale;
    velocity[v * 2 + 1] = at(v, 5) * scale;
  }

  /** The step wanted between two points: seconds along the current and metres to its side. */
  const step = (dx: number, dz: number, ax: number, az: number, bx: number, bz: number) => {
    const [sa, sb] = [Math.hypot(ax, az), Math.hypot(bx, bz)];
    const [ux, uz, wx, wz] = [ax / sa, az / sa, bx / sb, bz / sb];
    return {
      // Where currents meet head on, let the pattern tear instead of bending both of them.
      weight: Math.max(0.02, ux * wx + uz * wz),
      time: ((ux * dx + uz * dz) / sa + (wx * dx + wz * dz) / sb) / 2,
      across: (-uz * dx + ux * dz - wz * dx + wx * dz) / 2,
      usual: Math.hypot(dx, dz) * 2 / (sa + sb),
    };
  };
  const link = (pairs: [number, number][], stepOf: (a: number, b: number) => ReturnType<typeof step>): Links => {
    const links: Links = {
      a: new Int32Array(pairs.length), b: new Int32Array(pairs.length),
      weight: new Float32Array(pairs.length), time: new Float32Array(pairs.length), across: new Float32Array(pairs.length),
      usual: new Float32Array(pairs.length),
    };
    pairs.forEach(([a, b], i) => {
      const { weight, time, across, usual } = stepOf(a, b);
      links.a[i] = a;
      links.b[i] = b;
      links.weight[i] = weight;
      links.time[i] = time;
      links.across[i] = across;
      links.usual[i] = usual;
    });
    return links;
  };

  const blockPairs: [number, number][] = [];
  blocks.forEach(({ row, col }, id) => {
    for (const [dr, dc] of [[0, 1], [1, -1], [1, 0], [1, 1]]) {
      const other = blockAt(row + dr, col + dc);
      if (other >= 0) blockPairs.push([id, other]);
    }
  });
  const coarse = settle(blocks.length, link(blockPairs, (a, b) => {
    const [p, q] = [blocks[a], blocks[b]];
    return step(q.x - p.x, q.z - p.z, p.fx * speeds[a], p.fz * speeds[a], q.fx * speeds[b], q.fz * speeds[b]);
  }), BLOCK_SWEEPS);

  const pairs: [number, number][] = [];
  const start = new Float64Array(count * 2);
  for (let v = 0; v < count; v++) {
    if (block[v] < 0) continue;
    const [row, col] = [at(v, 1), at(v, 0)];
    for (const other of [slot.get(key(row, col + 1)), slot.get(key(row + 1, col))]) if (other !== undefined) pairs.push([v, other]);
    const from = blocks[block[v]];
    const guess = step(col * cellSize - from.x, row * cellSize - from.z, velocity[v * 2], velocity[v * 2 + 1], velocity[v * 2], velocity[v * 2 + 1]);
    start[v * 2] = coarse[block[v] * 2] + guess.time;
    start[v * 2 + 1] = coarse[block[v] * 2 + 1] + guess.across;
  }
  const links = link(pairs, (a, b) => step(
    (at(b, 0) - at(a, 0)) * cellSize, (at(b, 1) - at(a, 1)) * cellSize,
    velocity[a * 2], velocity[a * 2 + 1], velocity[b * 2], velocity[b * 2 + 1],
  ));
  stream.set(settle(count, links, VERTEX_SWEEPS, start));

  let bend = new Float32Array(count);
  for (let i = 0; i < pairs.length; i++) {
    const { a, b, time, across, usual } = links;
    const late = (stream[b[i] * 2] - stream[a[i] * 2] - time[i]) / usual[i];
    const aside = (stream[b[i] * 2 + 1] - stream[a[i] * 2 + 1] - across[i]) / cellSize;
    const off = Math.min(1, Math.hypot(late, aside));
    bend[a[i]] = Math.max(bend[a[i]], off);
    bend[b[i]] = Math.max(bend[b[i]], off);
  }
  // Fade over a few vertices, so that no hard edge shows.
  for (let pass = 0; pass < 2; pass++) {
    const wider = bend.slice();
    for (let i = 0; i < pairs.length; i++) {
      const [a, b] = [links.a[i], links.b[i]];
      wider[a] = Math.max(wider[a], bend[b] * 0.7);
      wider[b] = Math.max(wider[b], bend[a] * 0.7);
    }
    bend = wider;
  }
  const trust = bend.map((off) => 1 - Math.min(1, Math.max(0, (off - 0.4) / 0.35)));
  return { velocity, stream, trust };
}
