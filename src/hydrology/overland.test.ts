import { describe, expect, it } from 'vitest';
import { createOverlandSolver, type OverlandDomain } from './overland';

/** A straight row of 30 m cells, with an optional river along it. */
function row(ground: number[], options: Partial<OverlandDomain> = {}, sea = false): OverlandDomain {
  const faces: number[] = [];
  for (let cell = 0; cell + 1 < ground.length; cell += 1) faces.push(cell, cell + 1);
  if (sea) faces.push(ground.length - 1, -1);
  return {
    cellSize: 30, ground: Float64Array.from(ground), manning: 0.06, faces: Int32Array.from(faces),
    channelCell: new Int32Array(), channelBed: new Float64Array(), channelWidth: new Float64Array(),
    channelLength: new Float64Array(), channelManning: 0.035, links: new Int32Array(), linkLength: new Float64Array(),
    ...options,
  };
}

describe('overland flow', () => {
  it('settles to a level surface and keeps every litre', () => {
    const solver = createOverlandSolver(row([1, 0.5, 0, 0.5, 1]));
    solver.add(2, 2700);
    solver.advance(6 * 3600, new Float64Array(5), 0);
    const wet = [1, 2, 3].map((cell) => solver.state.surface[cell]);
    expect(Math.max(...wet) - Math.min(...wet)).toBeLessThan(0.01);
    expect(solver.totalVolume()).toBeCloseTo(2700, 3);
    expect(solver.state.created).toBeLessThan(0.01);
  });

  it('keeps still water still over uneven ground', () => {
    const ground = [0, 0.7, 0.2, 0.9, 0.1];
    const solver = createOverlandSolver(row(ground));
    ground.forEach((level, cell) => solver.add(cell, (2 - level) * 900));
    solver.advance(3600, new Float64Array(5), 0);
    for (const level of solver.state.surface) expect(level).toBeCloseTo(2, 9);
  });

  const river: Partial<OverlandDomain> = {
    channelCell: Int32Array.of(1), channelBed: Float64Array.of(-3), channelWidth: Float64Array.of(20), channelLength: Float64Array.of(30),
  };

  it('keeps a river inside its banks until it is full, then floods the lower street behind them', () => {
    // The bank stands at 1 m and the street beside it at 0 m.
    const solver = createOverlandSolver(row([5, 1, 0, 5], river));
    solver.add(1, 3.5 * 20 * 30);
    solver.advance(3600, new Float64Array(4), 0);
    expect(solver.state.surface[1]).toBeCloseTo(0.5, 6);
    expect(solver.state.volume[2]).toBe(0);
    solver.add(1, 2000);
    solver.advance(3600, new Float64Array(4), 0);
    expect(solver.state.volume[2]).toBeGreaterThan(500);
  });

  it('drains a river to the sea and is held back by a higher tide', () => {
    const channel: Partial<OverlandDomain> = {
      channelCell: Int32Array.of(0, 1, 2), channelBed: Float64Array.of(-1, -1.2, -1.4), channelWidth: Float64Array.of(10, 10, 10),
      channelLength: Float64Array.of(30, 30, 30), links: Int32Array.of(0, 1, 1, 2, 2, -1), linkLength: Float64Array.of(30, 30, 30),
    };
    const levelWithSeaAt = (sea: number) => {
      const solver = createOverlandSolver(row([3, 3, 3], channel));
      solver.advance(4 * 3600, Float64Array.of(5, 0, 0), sea);
      const { added, drainedToSea, created } = solver.state;
      expect(added + created - drainedToSea).toBeCloseTo(solver.totalVolume(), 3);
      return solver.state.surface[0];
    };
    expect(levelWithSeaAt(1.5)).toBeGreaterThan(levelWithSeaAt(-1) + 0.5);
  });

  it('runs a flooding river as deep as Manning\'s formula says', () => {
    const [count, slope, width, flow, manning] = [80, 0.004, 40, 500, 0.035];
    const bed = Float64Array.from({ length: count }, (_, cell) => 20 - cell * 30 * slope);
    const links = Array.from({ length: count }, (_, cell) => [cell, cell + 1 < count ? cell + 1 : -1]).flat();
    const solver = createOverlandSolver(row(Array.from(bed, (level) => level + 12), {
      channelCell: Int32Array.from(bed.keys()), channelBed: bed, channelWidth: new Float64Array(count).fill(width),
      channelLength: new Float64Array(count).fill(30), channelManning: manning,
      links: Int32Array.from(links), linkLength: new Float64Array(count).fill(30),
    }));
    const inflow = new Float64Array(count);
    inflow[0] = flow;
    solver.advance(2 * 3600, inflow, bed[count - 1] + 4);

    let normal = 1;
    for (let pass = 0; pass < 200; pass += 1) {
      const radius = width * normal / (width + 2 * normal);
      normal = flow * manning / (width * Math.cbrt(radius) ** 2 * Math.sqrt(slope));
    }
    for (const cell of [20, 21, 30, 40]) expect(solver.state.surface[cell] - bed[cell]).toBeCloseTo(normal, 1);
    expect(solver.state.linkFlow[30] * width).toBeCloseTo(flow, 0);
    expect(solver.state.created).toBeLessThan(1);
  });
});
