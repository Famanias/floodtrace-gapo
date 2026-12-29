/**
 * Two-dimensional flood spreading with channels, after the local-inertial method used by LISFLOOD-FP
 * (Bates, Horritt and Fewtrell 2010; subgrid channels after Neal, Schumann and Bates 2012).
 *
 * Water moves between neighbouring 30 m cells because its surface is higher on one side. River channels are
 * narrower than a cell, so they are carried as links with their own width and bed. A channel only gives water
 * to the street beside it once its surface is above both the bank and that street, and takes it back when the
 * river falls.
 */

const GRAVITY = 9.81;
/** Thinner films than this do not flow. */
const MIN_FLOW_DEPTH_M = 0.005;
const MAX_STEP_S = 10;
/** Largest part of a cell's water that may leave in one step, over all its openings together. */
const MAX_SHARE = 0.8;
const STABILITY = 0.6;
const STEPS_PER_SCAN = 5;

export interface OverlandDomain {
  cellSize: number;
  /** Ground elevation of each cell. In a river cell this is the bank top. */
  ground: Float64Array;
  manning: number;
  /** Pairs of side-by-side cells: a, b, a, b, ... The sea is cell index -1 and only appears as b. */
  faces: Int32Array;
  /** River cells, each with a bed, a channel width and a channel length. */
  channelCell: Int32Array;
  channelBed: Float64Array;
  channelWidth: Float64Array;
  channelLength: Float64Array;
  channelManning: number;
  /** Channel links: from, to (index into channelCell, or -1 for the sea). */
  links: Int32Array;
  linkLength: Float64Array;
}

export interface OverlandState {
  /** Water-surface elevation of each cell. Equal to the ground, or the channel bed, when dry. */
  surface: Float64Array;
  /** Water volume of each cell in m³. */
  volume: Float64Array;
  faceFlow: Float64Array;
  linkFlow: Float64Array;
  /** Totals in m³ for the water balance. */
  added: number;
  drainedToSea: number;
  created: number;
}

export interface OverlandSolver {
  domain: OverlandDomain;
  state: OverlandState;
  /** Adds (or removes, down to empty) water in m³. Returns the volume actually changed. */
  add: (cell: number, volumeM3: number) => number;
  /** Advances by the given number of seconds, with m³/s inflows held constant and the sea at a fixed level. */
  advance: (seconds: number, inflow: Float64Array, seaLevelM: number) => number;
  totalVolume: () => number;
}

export function createOverlandSolver(domain: OverlandDomain): OverlandSolver {
  const { ground, faces, links, cellSize, channelCell, channelBed, channelWidth, channelLength, linkLength } = domain;
  const cells = ground.length;
  const area = cellSize * cellSize;
  const channelOf = new Int32Array(cells).fill(-1);
  channelCell.forEach((cell, channel) => { channelOf[cell] = channel; });
  const channelStore = new Float64Array(channelCell.length);
  channelCell.forEach((cell, channel) => {
    channelStore[channel] = Math.max(0, ground[cell] - channelBed[channel]) * channelWidth[channel] * channelLength[channel];
  });
  const base = Float64Array.from(ground, (level, cell) => (channelOf[cell] >= 0 ? Math.min(level, channelBed[channelOf[cell]]) : level));
  const state: OverlandState = {
    surface: base.slice(), volume: new Float64Array(cells),
    faceFlow: new Float64Array(faces.length / 2), linkFlow: new Float64Array(links.length / 2),
    added: 0, drainedToSea: 0, created: 0,
  };
  const { surface, volume, faceFlow, linkFlow } = state;
  const net = new Float64Array(cells);
  const outflow = new Float64Array(cells);
  const open = new Float64Array(cells);
  const faceCount = faces.length / 2;
  const faceA = Int32Array.from({ length: faceCount }, (_, face) => faces[face * 2]);
  const faceB = Int32Array.from({ length: faceCount }, (_, face) => faces[face * 2 + 1]);
  const faceSill = Float64Array.from(faceA, (a, face) => (faceB[face] < 0 ? ground[a] : Math.max(ground[a], ground[faceB[face]])));
  const linkCount = links.length / 2;
  const roughness = domain.manning * domain.manning * GRAVITY;
  const channelRoughness = domain.channelManning * domain.channelManning * GRAVITY;

  const linkSill = Float64Array.from({ length: linkCount }, (_, link) => {
    const bed = channelBed[links[link * 2]];
    return links[link * 2 + 1] < 0 ? bed : Math.max(bed, channelBed[links[link * 2 + 1]]);
  });

  const linkWidth = Float64Array.from({ length: linkCount }, (_, link) => {
    const from = channelWidth[links[link * 2]];
    return links[link * 2 + 1] < 0 ? from : (from + channelWidth[links[link * 2 + 1]]) / 2;
  });

  const updateSurface = (cell: number) => {
    const channel = channelOf[cell];
    if (channel < 0) {
      surface[cell] = ground[cell] + volume[cell] / area;
    } else if (volume[cell] <= channelStore[channel]) {
      surface[cell] = channelBed[channel] + volume[cell] / (channelWidth[channel] * channelLength[channel]);
    } else {
      surface[cell] = ground[cell] + (volume[cell] - channelStore[channel]) / area;
    }
  };

  const add = (cell: number, amount: number): number => {
    const change = Math.max(amount, -volume[cell]);
    volume[cell] += change;
    state.added += change;
    updateSurface(cell);
    return change;
  };

  /** Flow per metre of width after one step, limited so that it never becomes supercritical. */
  const inertial = (flow: number, depth: number, slope: number, dt: number, friction: number, radius: number): number => {
    const next = (flow + GRAVITY * depth * dt * slope)
      / (1 + dt * friction * Math.abs(flow) / (depth * radius * Math.cbrt(radius)));
    const limit = depth * Math.sqrt(GRAVITY * depth);
    return Math.min(limit, Math.max(-limit, next));
  };

  // Most cells are dry or hold only a film of rain. Each step visits just the openings where water can move.
  const activeFaces = new Int32Array(faceCount);
  const activeLinks = new Int32Array(linkCount);
  const activeCells = new Int32Array(cells);
  const marked = new Uint8Array(cells);
  let facesActive = 0;
  let linksActive = 0;
  let cellsActive = 0;
  const mark = (cell: number) => {
    if (marked[cell]) return;
    marked[cell] = 1;
    activeCells[cellsActive++] = cell;
  };
  const findActive = (inflow: Float64Array, seaLevelM: number): number => {
    for (let index = 0; index < cellsActive; index += 1) marked[activeCells[index]] = 0;
    facesActive = 0;
    linksActive = 0;
    cellsActive = 0;
    let deepest = 0.05;
    for (let face = 0; face < faceCount; face += 1) {
      const a = faceA[face];
      const b = faceB[face];
      const levelA = surface[a];
      const levelB = b < 0 ? seaLevelM : surface[b];
      const depth = (levelA > levelB ? levelA : levelB) - faceSill[face];
      if (depth <= MIN_FLOW_DEPTH_M) { faceFlow[face] = 0; continue; }
      if (depth > deepest) deepest = depth;
      activeFaces[facesActive++] = face;
      mark(a);
      if (b >= 0) mark(b);
    }
    for (let link = 0; link < linkCount; link += 1) {
      const to = links[link * 2 + 1];
      const a = channelCell[links[link * 2]];
      const depth = Math.max(surface[a], to < 0 ? seaLevelM : surface[channelCell[to]]) - linkSill[link];
      if (depth <= MIN_FLOW_DEPTH_M) { linkFlow[link] = 0; continue; }
      if (depth > deepest) deepest = depth;
      activeLinks[linksActive++] = link;
      mark(a);
      if (to >= 0) mark(channelCell[to]);
    }
    for (let cell = 0; cell < cells; cell += 1) if (inflow[cell] > 0) mark(cell);
    return deepest;
  };

  const step = (dt: number, inflow: Float64Array, seaLevelM: number) => {
    for (let index = 0; index < cellsActive; index += 1) {
      const cell = activeCells[index];
      net[cell] = inflow[cell];
      outflow[cell] = 0;
      state.added += inflow[cell] * dt;
    }
    for (let index = 0; index < facesActive; index += 1) {
      const face = activeFaces[index];
      const a = faceA[face];
      const b = faceB[face];
      const levelA = surface[a];
      const levelB = b < 0 ? seaLevelM : surface[b];
      const depth = (levelA > levelB ? levelA : levelB) - faceSill[face];
      if (depth <= MIN_FLOW_DEPTH_M) { faceFlow[face] = 0; continue; }
      const flow = inertial(faceFlow[face], depth, (levelA - levelB) / cellSize, dt, roughness, depth);
      faceFlow[face] = flow;
      if (flow > 0) outflow[a] += flow * cellSize;
      else if (b >= 0) outflow[b] -= flow * cellSize;
    }
    for (let index = 0; index < linksActive; index += 1) {
      const link = activeLinks[index];
      const to = links[link * 2 + 1];
      const a = channelCell[links[link * 2]];
      const levelA = surface[a];
      const levelB = to < 0 ? seaLevelM : surface[channelCell[to]];
      const depth = Math.max(levelA, levelB) - linkSill[link];
      if (depth <= MIN_FLOW_DEPTH_M) { linkFlow[link] = 0; continue; }
      const width = linkWidth[link];
      const radius = width * depth / (width + 2 * depth);
      const flow = inertial(linkFlow[link], depth, (levelA - levelB) / linkLength[link], dt, channelRoughness, radius);
      linkFlow[link] = flow;
      if (flow > 0) outflow[a] += flow * width;
      else if (to >= 0) outflow[channelCell[to]] -= flow * width;
    }
    // Only a cell that would run dry within the step has its openings narrowed. A fixed limit on each opening would
    // slow deep rivers and make the result depend on the length of the step.
    for (let index = 0; index < cellsActive; index += 1) {
      const cell = activeCells[index];
      const available = MAX_SHARE * volume[cell];
      open[cell] = outflow[cell] * dt > available ? available / (outflow[cell] * dt) : 1;
    }
    for (let index = 0; index < facesActive; index += 1) {
      const face = activeFaces[index];
      const a = faceA[face];
      const b = faceB[face];
      if (faceFlow[face] > 0) faceFlow[face] *= open[a];
      else if (b >= 0) faceFlow[face] *= open[b];
      const flow = faceFlow[face] * cellSize;
      net[a] -= flow;
      if (b >= 0) net[b] += flow;
      else state.drainedToSea += flow * dt;
    }
    for (let index = 0; index < linksActive; index += 1) {
      const link = activeLinks[index];
      const to = links[link * 2 + 1];
      const a = channelCell[links[link * 2]];
      if (linkFlow[link] > 0) linkFlow[link] *= open[a];
      else if (to >= 0) linkFlow[link] *= open[channelCell[to]];
      const flow = linkFlow[link] * linkWidth[link];
      net[a] -= flow;
      if (to >= 0) net[channelCell[to]] += flow;
      else state.drainedToSea += flow * dt;
    }
    for (let index = 0; index < cellsActive; index += 1) {
      const cell = activeCells[index];
      volume[cell] += net[cell] * dt;
      if (volume[cell] < 0) { state.created -= volume[cell]; volume[cell] = 0; }
      updateSurface(cell);
    }
  };

  const advance = (seconds: number, inflow: Float64Array, seaLevelM: number): number => {
    let remaining = seconds;
    let steps = 0;
    while (remaining > 1e-9) {
      const deepest = findActive(inflow, seaLevelM);
      const dt = Math.min(remaining, MAX_STEP_S, STABILITY * cellSize / Math.sqrt(GRAVITY * deepest));
      for (let repeat = 0; repeat < STEPS_PER_SCAN && remaining > 1e-9; repeat += 1) {
        const size = Math.min(dt, remaining);
        step(size, inflow, seaLevelM);
        remaining -= size;
        steps += 1;
      }
    }
    return steps;
  };

  return { domain, state, add, advance, totalVolume: () => volume.reduce((sum, value) => sum + value, 0) };
}
