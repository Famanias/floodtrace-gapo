import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * River walls as they are built in Olongapo: sloped concrete slabs in two tiers, sloped river stone set in mortar, or
 * upright concrete.
 * All lengths are metres, x east, y up and z south, like the rest of the scene.
 *
 * What is known: a 2019 news photo from West Bajac-bajac shows the slabs, with a ledge halfway up and no railing. A
 * 2013 photo of the East Bajac-bajac channel shows stone beside upright concrete, with a hollow-block wall on the stone. Drain holes every 2 m follow the public works (DPWH/JICA) guideline. Heights, railings, joint
 * spacing and stains are estimates.
 */
/** A value along a wall: the same everywhere, one per point of its line, or looked up by place. */
export type Height = number | number[] | ((x: number, z: number) => number);

export interface WallRun {
  kind: 'slabs' | 'stone' | 'concrete';
  /** River-side top edge as scene [x, z] points. The land is on the left when walking along it. */
  line: [number, number][];
  /** Level of the land behind the wall. */
  top: Height;
  /** Level of the river bed in front of it. */
  bed: Height;
  /** What stands on top of stone. Upright concrete always has a low guard wall, and slabs have nothing. */
  guard?: 'railing' | 'blocks' | 'none';
  /** How far back the concrete path reaches that levels the ground behind the wall, if there is one. */
  path?: Height;
  /** Distances along the run, in metres, of street drain outlets and of steps down a sloped wall. */
  outlets?: number[];
  steps?: number[];
  /** Stretches [from, to] along the run without a guard wall, such as where a road passes over. */
  open?: [number, number][];
}

/** Metres that the stone leans back for every metre it rises. */
export const STONE_LEAN = 0.93;
const SLAB_LEAN = 0.95;
/** The slabs' ledge: how high up it lies, as a share of the wall, and how wide it is. */
const LEDGE_SHARE = 0.5;
const LEDGE_M = 1.5;
const STATION_M = 2;
const FOOTING_M = 1;
const DRAIN_SPACING_M = 2;
const GUARD_M = 0.9;
const BLOCKS_M = 1.9;
const RAIL_POST_M = 2.5;

export interface Station { x: number; z: number; /** Unit vector towards the land. */ nx: number; nz: number; s: number; top: number; bed: number; path: number }
/** [distance from the top edge, positive towards the land; height; brightness] */
type ProfilePoint = [number, number, number?];
type Profile = (at: Station) => ProfilePoint[];

/** Place evenly spaced stations on the run, with the direction to the land averaged at corners. */
export function wallStations(run: Pick<WallRun, 'line' | 'top' | 'bed' | 'path'>, spacing = STATION_M): Station[] {
  const kept = run.line.map((_, i) => i).filter((i) => i === 0 || Math.hypot(run.line[i][0] - run.line[i - 1][0], run.line[i][1] - run.line[i - 1][1]) > 1e-6);
  const line = kept.map((i) => run.line[i]);
  if (line.length < 2) return [];
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const length = along[along.length - 1];
  const count = Math.max(1, Math.round(length / spacing));
  const locate = (s: number): [number, number] => {
    let i = 1;
    while (i < along.length - 1 && along[i] < s) i++;
    return [i, (s - along[i - 1]) / (along[i] - along[i - 1])];
  };
  const at = (s: number): [number, number] => {
    const [i, t] = locate(s);
    return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t];
  };
  const value = (h: Height, s: number, x: number, z: number): number => {
    if (typeof h === 'number') return h;
    if (typeof h === 'function') return h(x, z);
    const [i, t] = locate(s);
    return h[kept[i - 1]] + (h[kept[i]] - h[kept[i - 1]]) * t;
  };
  const out: Station[] = [];
  for (let i = 0; i <= count; i++) {
    const s = (length * i) / count;
    const [x, z] = at(s);
    const a = at(Math.max(0, s - spacing / 2));
    const b = at(Math.min(length, s + spacing / 2));
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    out.push({ x, z, nx: (b[1] - a[1]) / d, nz: -(b[0] - a[0]) / d, s, top: value(run.top, s, x, z), bed: value(run.bed, s, x, z), path: value(run.path ?? 0, s, x, z) });
  }
  return out;
}

/** Interpolated station at a distance along the run. */
export function stationAt(stations: Station[], s: number): Station {
  const last = stations[stations.length - 1];
  const f = Math.min(1, Math.max(0, s / last.s)) * (stations.length - 1);
  const i = Math.min(stations.length - 2, Math.floor(f));
  const a = stations[i];
  const b = stations[i + 1];
  const t = f - i;
  const mix = (k: keyof Station) => a[k] + (b[k] - a[k]) * t;
  const n = Math.hypot(mix('nx'), mix('nz')) || 1;
  return { x: mix('x'), z: mix('z'), nx: mix('nx') / n, nz: mix('nz') / n, s: mix('s'), top: mix('top'), bed: mix('bed'), path: mix('path') };
}

/** Cut the stations into the stretches inside and outside the openings. */
export function splitStations(stations: Station[], open: [number, number][] = []): { closed: Station[][]; open: Station[][] } {
  const length = stations[stations.length - 1].s;
  const between = (from: number, to: number) => [stationAt(stations, from), ...stations.filter(({ s }) => s > from + 0.01 && s < to - 0.01), stationAt(stations, to)];
  const out = { closed: [] as Station[][], open: [] as Station[][] };
  let done = 0;
  for (const [a, b] of open.map(([a, b]) => [Math.max(0, a), Math.min(length, b)]).sort((p, q) => p[0] - q[0])) {
    if (b <= Math.max(a, done)) continue;
    if (a > done) out.closed.push(between(done, a));
    out.open.push(between(Math.max(a, done), b));
    done = b;
  }
  if (done < length) out.closed.push(done === 0 ? stations : between(done, length));
  return out;
}

/** Push a cross-section along the stations. Every face has its own corners, so edges stay crisp. */
export function sweepProfile(stations: Station[], profile: Profile, tile: number, fit = false): THREE.BufferGeometry {
  const position: number[] = [];
  const uv: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const rows = stations.map(profile);
  const faces = (rows[0]?.length ?? 1) - 1;
  const n = stations.length;
  for (let j = 0; j < faces; j++) {
    for (let i = 0; i < n; i++) {
      const at = stations[i];
      const row = rows[i];
      let across = 0;
      for (let k = 1; k <= j; k++) across += Math.hypot(row[k][0] - row[k - 1][0], row[k][1] - row[k - 1][1]);
      const face = Math.hypot(row[j + 1][0] - row[j][0], row[j + 1][1] - row[j][1]);
      for (const k of [0, 1]) {
        const [d, y, shade = 1] = row[j + k];
        position.push(at.x + at.nx * d, y, at.z + at.nz * d);
        uv.push(at.s / tile, fit ? (y - at.bed) / (at.top + GUARD_M - at.bed) : (across + face * k) / tile);
        color.push(shade, shade, shade);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const a = (j * n + i) * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Where the wall's face stands at a height, as a distance from the top edge: 0 or less, towards the river. */
export function wallFaceAt(kind: WallRun['kind'], y: number, top: number, bed: number): number {
  if (kind === 'concrete') return -0.24;
  if (kind === 'stone') return -(top - y) * STONE_LEAN;
  return -(top - y) * SLAB_LEAN - (y < bed + (top - bed) * LEDGE_SHARE ? LEDGE_M : 0);
}

const slabsFace: Profile = ({ top, bed }) => {
  const ledge = bed + (top - bed) * LEDGE_SHARE;
  const inner = -(top - ledge) * SLAB_LEAN;
  const toe = wallFaceAt('slabs', bed, top, bed);
  return [[toe - 0.5, bed - 0.3, 0.5], [toe - 0.5, bed + 0.1, 0.55], [toe, bed + 0.1, 0.55], [inner - LEDGE_M, ledge, 0.92], [inner, ledge + 0.03, 0.85], [0, top + 0.05, 1], [0.4, top + 0.05, 1], [0.4, top - 0.1, 0.9]];
};
const stoneFace: Profile = ({ top, bed }) => {
  const toe = -(top - bed) * STONE_LEAN;
  const at = (f: number, shade: number): ProfilePoint => [toe * (1 - f), bed + (top - bed) * f, shade];
  // Darker where the water stands and algae grows.
  return [[toe - 0.8, bed - 0.3, 0.5], [toe - 0.8, bed + 0.1, 0.55], at(0.02, 0.55), at(0.24, 0.55), at(0.42, 0.88), at(1, 1)];
};
const concreteFace: Profile = ({ top, bed }) => [[0, top + GUARD_M], [-0.14, top], [-0.22, top - 0.1], [-0.28, bed - 0.2]];

/** Cross-section outline of a run, for drawing where a wall is cut open: closed, as [distance, height] pairs. */
export function wallSection(kind: WallRun['kind'], top: number, bed: number): [number, number][] {
  if (kind === 'concrete') return [[0, top + GUARD_M], [0.25, top + GUARD_M], [0.25, top - 0.2], [0.8, bed - FOOTING_M], [-1.3, bed - FOOTING_M], [-1.3, bed - 0.2], [-0.28, bed - 0.2], [-0.22, top - 0.1], [-0.14, top]];
  if (kind === 'slabs') {
    const ledge = bed + (top - bed) * LEDGE_SHARE;
    const inner = -(top - ledge) * SLAB_LEAN;
    const foot = wallFaceAt(kind, bed, top, bed);
    return [[foot, bed], [inner - LEDGE_M, ledge], [inner, ledge], [0, top + 0.05], [0.4, top + 0.05], [0.4, top - 0.2], [inner + 0.15, ledge - 0.3], [inner - LEDGE_M + 0.15, ledge - 0.3], [foot + 0.4, bed - FOOTING_M], [foot - 0.5, bed - FOOTING_M], [foot - 0.5, bed]];
  }
  const toe = -(top - bed) * STONE_LEAN;
  return [[toe, bed], [0, top], [1, top], [1, top - 0.6], [toe + 0.8, bed - FOOTING_M], [toe - 0.8, bed - FOOTING_M], [toe - 0.8, bed]];
}

/** Close an end of a run with its cross-section, so that nobody looks in behind the face. */
function endCap(kind: WallRun['kind'], at: Station): THREE.BufferGeometry {
  const back = Math.max(at.path, 0.4);
  const deep = at.bed - FOOTING_M;
  const v = (d: number, y: number) => new THREE.Vector2(d, y);
  const face = wallSection(kind, at.top, at.bed);
  // The face from its foot up to the top edge, then back along the path and down.
  const upTo = face.findIndex(([d, y]) => d === 0 && y >= at.top);
  const shapes = kind === 'concrete'
    ? [face.map(([d, y]) => v(d, y)), [v(0, at.top), v(back, at.top), v(back, deep), v(0, deep)]]
    : [[...face.slice(0, upTo + 1).map(([d, y]) => v(d, y)), v(back, at.top), v(back, deep), v(face[0][0], deep)]];
  return flatAcross(at, shapes);
}

/** Outlines as [distance, height], standing upright across the run. */
function flatAcross(at: Station, shapes: THREE.Vector2[][]): THREE.BufferGeometry {
  const flat = mergeGeometries(shapes.map((points) => new THREE.ShapeGeometry(new THREE.Shape(points))))!;
  const p = flat.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setXYZ(i, at.x + at.nx * p.getX(i), p.getY(i), at.z + at.nz * p.getX(i));
  flat.computeVertexNormals();
  flat.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(p.count * 3).fill(0.85), 3));
  return flat;
}

// --- drawn surfaces ---------------------------------------------------------------------------------------------

function randomFrom(seed: number): (hi?: number, lo?: number) => number {
  let state = seed;
  return (hi = 1, lo = 0) => {
    state = (state * 16807) % 2147483647;
    return lo + (hi - lo) * (state / 2147483647);
  };
}

function drawn(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void, color = true): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext('2d')!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

type Random = ReturnType<typeof randomFrom>;

function speckle(g: CanvasRenderingContext2D, random: Random, n: number, colors: string[], lo: number, hi: number, alpha: number): void {
  const { width: w, height: h } = g.canvas;
  for (let i = 0; i < n; i++) {
    g.globalAlpha = random(alpha);
    g.fillStyle = colors[Math.floor(random(colors.length))];
    const x = random(w);
    const y = random(h);
    const r = random(hi, lo);
    // Repeat across the edges so the tiles join.
    for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) {
      if (x + dx < -r || x + dx > w + r || y + dy < -r || y + dy > h + r) continue;
      g.beginPath();
      g.ellipse(x + dx, y + dy, r, r * 0.75, 0, 0, 7);
      g.fill();
    }
  }
  g.globalAlpha = 1;
}

/** River stones set in mortar: colour, and height for the bumps. Tiles in both directions. */
function stoneTextures(random: Random): [THREE.Texture, THREE.Texture] {
  const size = 512;
  const n = 11;
  const stones: [number, number, number, number][] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) stones.push([(i + random(0.95, 0.05) + (j % 2) * 0.3) / n, (j + random(0.9, 0.1)) / n, random(), random()]);
  const color = new ImageData(size, size);
  const bump = new ImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      let nearest = 9;
      let second = 9;
      let stone = stones[0];
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
        const q = stones[((Math.floor(v * n) + j + n) % n) * n + ((Math.floor(u * n) + i + n) % n)];
        let dx = Math.abs(q[0] - u);
        let dy = Math.abs(q[1] - v);
        if (dx > 0.5) dx = Math.abs(1 - dx);
        if (dy > 0.5) dy = Math.abs(1 - dy);
        const d = Math.hypot(dx, dy * 1.15);
        if (d < nearest) { second = nearest; nearest = d; stone = q; } else if (d < second) second = d;
      }
      const edge = (second - nearest) * n;
      const inside = Math.min(1, Math.max(0, (edge - 0.1) / 0.16));
      const grain = random(12, -12);
      const o = (y * size + x) * 4;
      const rock = [118 + stone[2] * 52 + stone[3] * 14, 113 + stone[2] * 48, 102 + stone[2] * 42];
      const mortar = [158, 154, 144];
      const height = 40 + inside * 150 * Math.min(1, 0.5 + edge * 0.7) + grain * 0.6;
      for (let c = 0; c < 3; c++) {
        color.data[o + c] = mortar[c] * (1 - inside) + rock[c] * (0.72 + 0.28 * Math.min(1, edge * 1.6)) * inside + grain;
        bump.data[o + c] = height;
      }
      color.data[o + 3] = bump.data[o + 3] = 255;
    }
  }
  return [drawn(size, size, (g) => g.putImageData(color, 0, 0)), drawn(size, size, (g) => g.putImageData(bump, 0, 0), false)];
}

/** Poured concrete from the bed to the top of the guard wall, with panel joints, streaks and a dark tide line. */
function concreteTexture(random: Random): THREE.Texture {
  return drawn(1024, 512, (g) => {
    const { width: w, height: h } = g.canvas;
    g.fillStyle = '#bab7ad';
    g.fillRect(0, 0, w, h);
    speckle(g, random, 500, ['#cbc7bb', '#a3a097', '#c2bcac'], 8, 50, 0.13);
    speckle(g, random, 5000, ['#77756d', '#dedacd'], 0.5, 1.4, 0.35);
    g.fillStyle = '#6d6b64';
    g.globalAlpha = 0.4;
    for (let i = 0; i < 3; i++) g.fillRect(0, (i * h) / 3.6 + 4, w, 2);
    for (let i = 0; i < 5; i++) {
      g.globalAlpha = i ? 0.28 : 0.75;
      g.fillRect((i * w) / 5, 0, i ? 2 : 5, h);
    }
    for (let i = 0; i < 130; i++) {
      const length = random(300, 40);
      const streak = g.createLinearGradient(0, 0, 0, length);
      streak.addColorStop(0, 'rgba(58,56,49,.28)');
      streak.addColorStop(1, 'rgba(58,56,49,0)');
      g.globalAlpha = random(0.9, 0.2);
      g.fillStyle = streak;
      g.fillRect(random(w), 0, random(15, 2), length);
    }
    g.globalAlpha = 1;
    const algae = g.createLinearGradient(0, h * 0.5, 0, h);
    algae.addColorStop(0, 'rgba(66,72,48,0)');
    algae.addColorStop(0.4, 'rgba(66,72,48,.5)');
    algae.addColorStop(1, 'rgba(40,46,34,.88)');
    g.fillStyle = algae;
    g.fillRect(0, h * 0.5, w, h);
  });
}

/** Pale slabs cast side by side on the slope, with open joints, patches and cracks. */
const slabTexture = (random: Random) => drawn(1024, 512, (g) => {
  const { width: w, height: h } = g.canvas;
  for (let i = 0; i < 4; i++) {
    g.fillStyle = ['#bdb9ab', '#b3b0a4', '#c3bfb1', '#b8b4a6'][i];
    g.fillRect((i * w) / 4, 0, w / 4, h);
  }
  speckle(g, random, 260, ['#cdc9bb', '#a19e92', '#b9ad95'], 10, 60, 0.16);
  speckle(g, random, 6000, ['#7b786e', '#dedaca'], 0.5, 1.5, 0.35);
  for (let i = 0; i < 40; i++) {
    g.globalAlpha = random(0.16);
    g.fillStyle = '#5a5746';
    g.fillRect(random(w), 0, random(26, 4), h);
  }
  g.globalAlpha = 0.8;
  g.fillStyle = '#55534a';
  for (let i = 0; i < 4; i++) g.fillRect((i * w) / 4, 0, 5, h);
  g.strokeStyle = '#4f4d45';
  g.lineWidth = 1.6;
  for (let i = 0; i < 7; i++) {
    let x = random(w - 160, 40);
    let y = random(h);
    g.globalAlpha = 0.6;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 9; k++) g.lineTo((x += random(18, -8)), (y += random(30, 6)));
    g.stroke();
  }
  g.globalAlpha = 1;
});

const plainTexture = (random: Random) => drawn(256, 256, (g) => {
  g.fillStyle = '#b9b6ac';
  g.fillRect(0, 0, 256, 256);
  speckle(g, random, 120, ['#c9c5b9', '#a3a097'], 5, 30, 0.18);
  speckle(g, random, 1200, ['#78766f', '#dcd8cc'], 0.5, 1.2, 0.4);
});

/** Unpainted hollow blocks, dark with age. */
const blockTexture = (random: Random) => drawn(512, 256, (g) => {
  g.fillStyle = '#77746b';
  g.fillRect(0, 0, 512, 256);
  for (let j = 0; j < 8; j++) for (let i = -1; i < 8; i++) {
    const s = random(24, -14);
    g.fillStyle = `rgb(${112 + s},${109 + s},${100 + s})`;
    g.fillRect(i * 64 + (j % 2) * 32 + 2, j * 32 + 2, 60, 28);
  }
  g.fillStyle = '#2e2f29';
  for (let i = 0; i < 60; i++) {
    g.globalAlpha = random(0.35);
    g.fillRect(random(512), 0, random(22, 3), random(256));
  }
  speckle(g, random, 60, ['#4b5236', '#3b3d35'], 4, 20, 0.2);
});

const stainTexture = () => drawn(32, 64, (g) => {
  const down = g.createLinearGradient(0, 0, 0, 64);
  down.addColorStop(0, 'rgba(44,47,35,.75)');
  down.addColorStop(1, 'rgba(44,47,35,0)');
  g.fillStyle = down;
  g.fillRect(6, 0, 20, 64);
});

export type WallMaterials = ReturnType<typeof createWallMaterials>;

/** The drawn surfaces. Make them once and hand them to every call. */
export function createWallMaterials() {
  const random = randomFrom(7);
  const face = (options: THREE.MeshStandardMaterialParameters) =>
    new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.DoubleSide, vertexColors: true, ...options });
  const [stone, stoneBump] = stoneTextures(random);
  const plain = plainTexture(random);
  return {
    stone: face({ map: stone, bumpMap: stoneBump, bumpScale: 5 }),
    concrete: face({ map: concreteTexture(random) }),
    slabs: face({ map: slabTexture(random) }),
    plain: face({ map: plain }),
    blocks: face({ map: blockTexture(random) }),
    post: new THREE.MeshStandardMaterial({ map: plain, color: '#dedbd0', roughness: 0.9 }),
    steel: new THREE.MeshStandardMaterial({ color: '#4d7f86', metalness: 0.3, roughness: 0.5 }),
    hole: new THREE.MeshStandardMaterial({ color: '#2b2b28', roughness: 1 }),
    stain: new THREE.MeshStandardMaterial({ map: stainTexture(), transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1 }),
  };
}

// --- assembly ---------------------------------------------------------------------------------------------------

interface Placed { at: Station; d: number; y: number; tilt?: number }

function instances(name: string, geometry: THREE.BufferGeometry, material: THREE.Material, places: Placed[], shadow: boolean): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, places.length);
  const pose = new THREE.Object3D();
  places.forEach(({ at, d, y, tilt = 0 }, i) => {
    pose.position.set(at.x + at.nx * d, y, at.z + at.nz * d);
    // Local +z looks out over the river.
    pose.rotation.set(tilt, Math.atan2(-at.nx, -at.nz), 0, 'YXZ');
    pose.updateMatrix();
    mesh.setMatrixAt(i, pose.matrix);
  });
  mesh.name = name;
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  return mesh;
}

/** Build every run into one group. Runs share their materials. */
export function createRiverWalls(runs: WallRun[], materials?: WallMaterials): THREE.Group {
  const group = new THREE.Group();
  group.name = 'river-walls';
  if (runs.length === 0) return group;
  materials ??= createWallMaterials();
  // Parts that share a material become one mesh.
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const list = parts.get(material);
    if (list) list.push(geometry);
    else parts.set(material, [geometry]);
  };
  const posts: Placed[] = [];
  const pillars: Placed[] = [];
  const holes: Placed[] = [];
  const stains: Placed[] = [];
  const pipes: Placed[] = [];
  const pipeStains: Placed[] = [];
  const treads: Placed[] = [];

  for (const run of runs) {
    const stations = wallStations(run);
    if (stations.length < 2) continue;
    const length = stations[stations.length - 1].s;
    const stone = run.kind === 'stone';
    const guard = run.guard ?? (stone ? 'railing' : 'none');
    const faceAt = (at: Station, y: number) => wallFaceAt(run.kind, y, at.top, at.bed);

    const { closed, open } = splitStations(stations, run.open);
    /** Close the cut ends of something [from, to] thick that stands on the wall beside an opening. */
    const cutEnds = (from: number, to: number, height: number) => {
      for (const part of closed) for (const at of [part[0], part[part.length - 1]]) {
        if (at.s > 0.01 && at.s < length - 0.01) add(flatAcross(at, [[[from, 0], [to, 0], [to, height], [from, height]].map(([d, y]) => new THREE.Vector2(d, at.top + y))]), materials.plain);
      }
    };

    if (stone) {
      add(sweepProfile(stations, stoneFace, 4), materials.stone);
      for (const part of closed) add(sweepProfile(part, ({ top }) => [[-0.05, top - 0.12], [-0.05, top + 0.22], [0.8, top + 0.22], [0.8, top]], 3), materials.plain);
      for (const part of open) add(sweepProfile(part, ({ top }) => [[0, top], [0.8, top + 0.05]], 3), materials.plain);
      cutEnds(-0.05, 0.8, 0.22);
    } else if (run.kind === 'slabs') {
      add(sweepProfile(stations, slabsFace, 12), materials.slabs);
    } else {
      for (const part of closed) {
        add(sweepProfile(part, concreteFace, 12, true), materials.concrete);
        add(sweepProfile(part, ({ top }) => [[0.25, top + GUARD_M], [0.25, top]], 12, true), materials.concrete);
        add(sweepProfile(part, ({ top }) => { const a = top + GUARD_M - 0.04; return [[-0.09, a], [-0.09, a + 0.16], [0.34, a + 0.16], [0.34, a], [-0.09, a]]; }, 3), materials.plain);
      }
      for (const part of open) add(sweepProfile(part, (at) => [[0.25, at.top], ...concreteFace(at).slice(1)], 12, true), materials.concrete);
      cutEnds(-0.09, 0.3, GUARD_M + 0.1);
      add(sweepProfile(stations, ({ bed }) => [[-1.3, bed - 0.1, 0.5], [-1.3, bed + 0.75, 0.6], [-0.26, bed + 0.75, 0.6]], 3), materials.plain);
    }
    for (const at of [stations[0], stations[stations.length - 1]]) add(endCap(run.kind, at), materials.plain);
    if (run.path) {
      const from = { slabs: 0.4, stone: 0.8, concrete: 0.25 }[run.kind];
      add(sweepProfile(stations, ({ top, path }) => [[from, top + 0.05], [Math.max(from, path), top + 0.05], [Math.max(from, path), top - 1.5]], 5), materials.plain);
    }

    if (stone && guard === 'blocks') {
      for (const part of closed) {
        add(sweepProfile(part, ({ top }) => [[0.15, top + 0.2], [0.15, top + 0.2 + BLOCKS_M], [0.35, top + 0.2 + BLOCKS_M], [0.35, top + 0.2]], 3.2), materials.blocks);
        add(sweepProfile(part, ({ top }) => { const a = top + 0.2 + BLOCKS_M; return [[0.07, a], [0.07, a + 0.1], [0.43, a + 0.1], [0.43, a], [0.07, a]]; }, 3), materials.plain);
        const [from, to] = [part[0].s, part[part.length - 1].s];
        const bays = Math.max(1, Math.round((to - from) / 3));
        for (let i = 0; i <= bays; i++) { const at = stationAt(stations, from + ((to - from) * i) / bays); pillars.push({ at, d: 0.25, y: at.top + 0.2 + BLOCKS_M / 2 }); }
      }
    }
    if (stone && guard === 'railing') {
      const count = Math.max(1, Math.round(length / RAIL_POST_M));
      for (let i = 0; i <= count; i++) { const at = stationAt(stations, (length * i) / count); posts.push({ at, d: 0.25, y: at.top + 0.72 }); }
      for (const up of [0.62, 1.08]) {
        const curve = new THREE.CatmullRomCurve3(stations.map((at) => new THREE.Vector3(at.x + at.nx * 0.25, at.top + up, at.z + at.nz * 0.25)));
        add(new THREE.TubeGeometry(curve, stations.length, 0.045, 6), materials.steel);
      }
    }

    // Drain holes in two staggered rows, the lower one just above ordinary water.
    for (const [row, share] of [0.42, 0.68].entries()) {
      for (let s = 1 + row; s < length; s += DRAIN_SPACING_M) {
        const at = stationAt(stations, s);
        const y = at.bed + (at.top - at.bed) * share;
        const d = faceAt(at, y);
        holes.push({ at, d: d - 0.02, y, tilt: Math.PI / 2 });
        if (run.kind === 'concrete') stains.push({ at, d: d - 0.03, y: y - 0.45 });
      }
    }
    for (const s of run.outlets ?? []) {
      const at = stationAt(stations, s);
      const y = at.bed + (at.top - at.bed) * 0.6;
      pipes.push({ at, d: faceAt(at, y) - 0.06, y });
      if (run.kind === 'concrete') pipeStains.push({ at, d: faceAt(at, y) - 0.035, y: y - 1.1 });
    }
    if (run.kind !== 'concrete') for (const s of run.steps ?? []) {
      const at = stationAt(stations, s);
      const rise = 0.255;
      for (let y = at.top - 0.1; y > at.bed + 0.6; y -= rise) treads.push({ at, d: faceAt(at, y) - 0.02, y: y - 0.12 });
    }
  }

  for (const [material, geometries] of parts) {
    const mesh = new THREE.Mesh(mergeGeometries(geometries)!, material);
    mesh.name = 'river-wall';
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  const place = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material, places: Placed[], shadow = true) => {
    if (places.length > 0) group.add(instances(name, geometry, material, places, shadow));
  };
  place('wall-posts', new THREE.BoxGeometry(0.18, 1.05, 0.18), materials.post, posts);
  place('wall-pillars', new THREE.BoxGeometry(0.3, BLOCKS_M + 0.2, 0.34), materials.post, pillars);
  place('wall-drain-holes', new THREE.CylinderGeometry(0.0375, 0.0375, 0.16, 5), materials.hole, holes, false);
  place('wall-stains', new THREE.PlaneGeometry(0.16, 0.9), materials.stain, stains, false);
  place('wall-outlets', new THREE.TorusGeometry(0.42, 0.09, 8, 24), materials.post, pipes);
  place('wall-outlets-dark', new THREE.CircleGeometry(0.42, 24), materials.hole, pipes, false);
  place('wall-outlet-stains', new THREE.PlaneGeometry(1, 2), materials.stain, pipeStains, false);
  place('wall-steps', new THREE.BoxGeometry(2, 0.4, 0.62), materials.post, treads);
  return group;
}
