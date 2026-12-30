import * as THREE from 'three';
import { BLOCK, FINE, FINE_STEP, FLOOD_CELLS, HEIGHT_OFFSET, HEIGHT_SCALE } from './block';
import type { Pack } from './pack';
import { dress, PLACE_GLSL } from './shading';

export const BASE_Y = -400;
/** The sea floor is drawn deeper than it is, so that the cut through the bay shows its water. */
export const drawnY = (h: number): number => (h < -3 ? Math.max(-250, -3 + (h + 3) * 9) : h);

/** The heights of the block and what they tell. */
export class Land {
  readonly h = new Float32Array(FINE * FINE);
  readonly riverLevel = new Float32Array(FINE * FINE);
  readonly mask: Uint8Array;
  readonly cover: Uint8Array;

  constructor(readonly pack: Pack) {
    const unroll = (name: string, out: Float32Array) => {
      const changes = pack.u16(name);
      let above = 0;
      let value = 0;
      for (let i = 0; i < out.length; i += 1) {
        value = ((i % FINE === 0 ? above : value) + changes[i]!) & 0xffff;
        if (i % FINE === 0) above = value;
        out[i] = value === 0 ? -999 : value * HEIGHT_SCALE - HEIGHT_OFFSET;
      }
    };
    unroll('height', this.h);
    unroll('river', this.riverLevel);
    this.mask = pack.u8('mask');
    this.cover = pack.u8('cover');
  }

  sample = (x: number, z: number): number => {
    const c = Math.min(FINE - 1.001, Math.max(0, (x - BLOCK.x0) / FINE_STEP));
    const r = Math.min(FINE - 1.001, Math.max(0, (z - BLOCK.z0) / FINE_STEP));
    const [c0, r0] = [Math.floor(c), Math.floor(r)];
    const [u, v] = [c - c0, r - r0];
    const i = r0 * FINE + c0;
    const { h } = this;
    return (h[i]! * (1 - u) + h[i + 1]! * u) * (1 - v) + (h[i + FINE]! * (1 - u) + h[i + FINE + 1]! * u) * v;
  };

  maskAt(x: number, z: number): number {
    const c = Math.round((x - BLOCK.x0) / FINE_STEP);
    const r = Math.round((z - BLOCK.z0) / FINE_STEP);
    return c < 0 || r < 0 || c >= FINE || r >= FINE ? 0 : this.mask[r * FINE + c]!;
  }

  /** ESA WorldCover class: 10 trees, 30 grass, 50 built up and so on. */
  coverAt(x: number, z: number): number {
    const [ox, oz] = this.pack.floodOrigin;
    const c = Math.round((x - ox) / 30);
    const r = Math.round((z - oz) / 30);
    return c < 0 || r < 0 || c >= FLOOD_CELLS || r >= FLOOD_CELLS ? 0 : this.cover[r * FLOOD_CELLS + c]!;
  }
}

export function heightTextures(land: Land): { exact: THREE.DataTexture; smooth: THREE.DataTexture } {
  const exact = new THREE.DataTexture(land.h, FINE, FINE, THREE.RedFormat, THREE.FloatType);
  exact.needsUpdate = true;
  const half = Uint16Array.from(land.h, (v) => THREE.DataUtils.toHalfFloat(v));
  const smooth = new THREE.DataTexture(half, FINE, FINE, THREE.RedFormat, THREE.HalfFloatType, undefined, undefined, undefined, THREE.LinearFilter, THREE.LinearFilter);
  smooth.needsUpdate = true;
  return { exact, smooth };
}

/** Share of trees, grass, town and bare soil, smooth enough to blend. */
function coverTexture(land: Land): THREE.DataTexture {
  const data = new Uint8Array(FLOOD_CELLS ** 2 * 4);
  land.cover.forEach((kind, i) => {
    const slot = kind === 10 || kind === 95 ? 0 : kind === 50 ? 2 : kind === 60 ? 3 : 1;
    data[i * 4 + slot] = 255;
  });
  const texture = new THREE.DataTexture(data, FLOOD_CELLS, FLOOD_CELLS, THREE.RGBAFormat, THREE.UnsignedByteType, undefined, undefined, undefined, THREE.LinearFilter, THREE.LinearFilter);
  texture.needsUpdate = true;
  return texture;
}

export interface RoadStroke { kind: number; width: number; points: Float32Array }

export function readRoads(pack: Pack): RoadStroke[] {
  const about = pack.u8('roadAbout');
  const points = pack.u16('roadPoints');
  const roads: RoadStroke[] = [];
  let at = 0;
  for (let i = 0; i < about.length; i += 3) {
    const n = about[i]! * 2;
    roads.push({ kind: about[i + 1]!, width: about[i + 2]! / 10, points: Float32Array.from(points.subarray(at, at + n), (v, k) => v / 10 + (k % 2 ? BLOCK.z0 : BLOCK.x0)) });
    at += n;
  }
  return roads;
}

/** Paint a square of the town plan: red is asphalt, green is paved ground, blue is road paint. */
export function paintPlan(roads: RoadStroke[], rings: Float32Array[], x0: number, z0: number, metres: number, size: number, lines: boolean, again?: THREE.CanvasTexture): THREE.CanvasTexture {
  const canvas = (again?.image as HTMLCanvasElement | undefined) ?? document.createElement('canvas');
  canvas.width = canvas.height = size;
  const pen = canvas.getContext('2d', { alpha: false })!;
  const scale = size / metres;
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, size, size);
  pen.globalCompositeOperation = 'lighter';
  pen.setTransform(scale, 0, 0, scale, -x0 * scale, -z0 * scale);
  pen.lineJoin = pen.lineCap = 'round';
  const trace = (path: Path2D, p: Float32Array, close: boolean) => {
    path.moveTo(p[0]!, p[1]!);
    for (let i = 2; i < p.length; i += 2) path.lineTo(p[i]!, p[i + 1]!);
    if (close) path.closePath();
  };
  const reach = 40;
  const near = (p: Float32Array) => {
    for (let i = 0; i < p.length; i += 2) if (p[i]! > x0 - reach && p[i]! < x0 + metres + reach && p[i + 1]! > z0 - reach && p[i + 1]! < z0 + metres + reach) return true;
    return false;
  };
  // Yards around the houses.
  const yards = new Path2D();
  for (const ring of rings) if (near(ring)) trace(yards, ring, true);
  pen.fillStyle = pen.strokeStyle = '#00ff00';
  pen.lineWidth = 7;
  pen.stroke(yards);
  pen.fill(yards);
  const seen = roads.filter((road) => near(road.points));
  for (const width of new Set(seen.map((road) => road.width))) {
    const path = new Path2D();
    for (const road of seen) if (road.width === width) trace(path, road.points, false);
    pen.strokeStyle = '#003c00';
    pen.lineWidth = width + 3;
    pen.stroke(path);
    pen.strokeStyle = '#ff0000';
    pen.lineWidth = width;
    pen.stroke(path);
  }
  if (lines) {
    pen.lineCap = 'butt';
    const path = new Path2D();
    for (const road of seen) if (road.kind < 2) trace(path, road.points, false);
    pen.strokeStyle = '#0000ff';
    pen.lineWidth = 0.18;
    pen.setLineDash([3, 4.5]);
    pen.stroke(path);
    // No paint where streets meet.
    pen.setLineDash([]);
    pen.globalCompositeOperation = 'multiply';
    pen.fillStyle = '#ffff00';
    for (const { points: p, width } of seen) for (const i of [0, p.length - 2]) { pen.beginPath(); pen.arc(p[i]!, p[i + 1]!, Math.max(7, width * 1.1), 0, 7); pen.fill(); }
  }
  if (again) { again.needsUpdate = true; return again; }
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 8;
  return texture;
}

const TILES = 16;
const PER_TILE = (FINE - 1) / TILES;

/** The surface as squares: fine beside water, coarse on hills and the sea floor. Each hangs a skirt that hides the seams. */
function surfaceGeometry(land: Land): THREE.BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  const vertex = (c: number, r: number, drop = 0) => {
    position.push(BLOCK.x0 + c * FINE_STEP, drawnY(land.h[r * FINE + c]!) - drop, BLOCK.z0 + r * FINE_STEP);
    return position.length / 3 - 1;
  };
  for (let tr = 0; tr < TILES; tr += 1) for (let tc = 0; tc < TILES; tc += 1) {
    const [c0, r0] = [tc * PER_TILE, tr * PER_TILE];
    let water = 0;
    let shore = false;
    for (let r = r0; r <= r0 + PER_TILE; r += 1) for (let c = c0; c <= c0 + PER_TILE; c += 1) {
      const m = land.mask[r * FINE + c]!;
      if (m === 255) water += 1;
      else if (m > 0) shore = true;
    }
    const all = (PER_TILE + 1) ** 2;
    const step = water === all ? 8 : shore || water > 0 ? 1 : 2;
    const n = PER_TILE / step;
    const first = position.length / 3;
    for (let r = 0; r <= n; r += 1) for (let c = 0; c <= n; c += 1) vertex(c0 + c * step, r0 + r * step);
    for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) {
      const a = first + r * (n + 1) + c;
      index.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
    }
    const edge = (at: (k: number) => [number, number], flip: boolean) => {
      for (let k = 0; k < n; k += 1) {
        const [a, b] = [at(k), at(k + 1)];
        const [p, q, r, s] = [vertex(...a), vertex(...b), vertex(...a, 9), vertex(...b, 9)];
        if (flip) index.push(p, q, r, q, s, r);
        else index.push(p, r, q, q, r, s);
      }
    };
    if (tr > 0) edge((k) => [c0 + k * step, r0], true);
    if (tr < TILES - 1) edge((k) => [c0 + k * step, r0 + PER_TILE], false);
    if (tc > 0) edge((k) => [c0, r0 + k * step], false);
    if (tc < TILES - 1) edge((k) => [c0 + PER_TILE, r0 + k * step], true);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(position), 3));
  const normal = new Int8Array((position.length / 3) * 4);
  for (let i = 1; i < normal.length; i += 4) normal[i] = 127;
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
  geometry.setIndex(new THREE.BufferAttribute(Uint32Array.from(index), 1));
  return geometry;
}

const GROUND_HEAD = /* glsl */ `
uniform sampler2D uCover, uPlan, uNearPlan;
uniform vec4 uNearBox;
vec3 groundN;
/** Tree crowns from above: x and y lean, z height, w which tree. */
vec4 crowns(vec2 p, float size) {
  vec2 g = p / size, i = floor(g), f = fract(g);
  float best = 9.0, id = 0.0; vec2 to = vec2(0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y), h = hash22(i + o), d = o + 0.15 + 0.7 * h - f;
    float l = dot(d, d) / (0.55 + 0.6 * h.x);
    if (l < best) { best = l; to = d; id = h.y; }
  }
  return vec4(-to, max(0.0, 1.0 - best * 1.5), id);
}
`;

const GROUND_COLOR = /* glsl */ `
{
  vec2 p = vWorld.xz;
  float px = max(fwidth(p.x), fwidth(p.y));
  vec2 huv = fineUv(p);
  float e = 1.0 / FINE_N;
  float hx = texture2D(gHeight, huv + vec2(e, 0)).r - texture2D(gHeight, huv - vec2(e, 0)).r;
  float hz = texture2D(gHeight, huv + vec2(0, e)).r - texture2D(gHeight, huv - vec2(0, e)).r;
  vec3 n = normalize(vec3(-hx, 15.6, -hz));
  float slope = 1.0 - n.y;
  float wide = fbm(p * 0.011), mid = fbm(p * 0.06 + 9.0), small = fbm(p * 0.45);
  vec2 wander = (vec2(vnoise(p * 0.03), vnoise(p * 0.03 + 40.0)) - 0.5) * 34.0;
  vec2 cuv = (p + wander - uCoverBox.xy) / uCoverBox.z;
  vec4 cover = texture2D(uCover, cuv);
  cover /= max(0.01, dot(cover, vec4(1)));
  vec4 plan = texture2D(uPlan, blockUv(p));
  vec2 nuv = (p - uNearBox.xy) / uNearBox.z;
  if (uNearBox.z > 0.0 && all(greaterThan(nuv, vec2(0))) && all(lessThan(nuv, vec2(1)))) plan = texture2D(uNearPlan, nuv);
  float road = smoothstep(0.25, 0.7, plan.r), paved = smoothstep(0.1, 0.8, plan.g), paint = plan.b;
  float bare = (1.0 - paved) * (1.0 - road);
  float forest = smoothstep(0.35, 0.65, cover.r + (mid - 0.45) * 0.35) * bare;
  forest = max(forest, smoothstep(0.14, 0.24, slope) * bare * step(cover.b, 0.5));

  float blades = vnoise(p * 2.3) * 0.6 + vnoise(p * 5.9) * 0.4;
  vec3 grass = mix(vec3(0.052, 0.098, 0.022), vec3(0.135, 0.15, 0.05), smoothstep(0.25, 0.7, mid + 0.25 * small));
  grass *= mix(1.0, 0.55 + 0.9 * blades, 1.0 - smoothstep(0.15, 0.7, px));
  vec3 soil = mix(vec3(0.17, 0.125, 0.078), vec3(0.27, 0.215, 0.145), small * 1.4);
  vec3 ground = mix(grass, soil, smoothstep(0.52, 0.66, wide + small * 0.25) * 0.55);
  vec3 concrete = mix(vec3(0.135, 0.13, 0.12), vec3(0.29, 0.28, 0.255), clamp(mid * 0.9 + small * 0.55, 0.0, 1.0));
  ground = mix(ground, concrete, clamp(paved * 0.93 + cover.b * 0.35, 0.0, 1.0) * (0.8 + 0.2 * step(0.35, small)));
  // A narrow beach, and mud below the banks.
  float h = texture2D(gHeight, huv).r;
  vec3 sand = mix(vec3(0.5, 0.41, 0.27), vec3(0.62, 0.53, 0.38), small);
  ground = mix(ground, sand, (1.0 - smoothstep(0.7, 2.1, h + mid)) * (1.0 - paved) * (1.0 - road));
  ground = mix(ground, vec3(0.11, 0.1, 0.07), 1.0 - smoothstep(-2.0, -0.6, h));

  // The forest closes into crowns, each lit from its own side.
  if (forest > 0.01) {
    float seen = 1.0 - smoothstep(1.6, 6.0, px), close = 1.0 - smoothstep(0.3, 0.9, px);
    vec4 big = crowns(p + wander * 0.2, 10.5);
    vec4 fine = crowns(p * 1.0 + 31.0, 4.1);
    vec3 leaf = mix(vec3(0.03, 0.075, 0.016), vec3(0.085, 0.15, 0.03), mix(0.45, big.w, seen));
    leaf = mix(leaf, vec3(0.13, 0.17, 0.04), smoothstep(0.55, 0.8, wide + 0.1 * big.w) * 0.6);
    float dome = mix(0.55, big.z * 0.75 + fine.z * 0.25, seen);
    leaf *= 0.35 + 0.95 * dome;
    leaf = mix(leaf, vec3(0.035, 0.062, 0.018) * (0.4 + 1.3 * blades) * (0.7 + 0.6 * mid), close);
    ground = mix(ground, leaf, forest);
    vec2 lean = (big.xy * 0.9 + fine.xy * 0.55) * seen * forest * (1.0 - close);
    n = normalize(n + vec3(lean.x, 0.0, lean.y));
  }
  vec3 asphalt = mix(vec3(0.075, 0.077, 0.082), vec3(0.135, 0.133, 0.13), mid * 0.8 + small * 0.4);
  ground = mix(ground, asphalt, road);
  ground = mix(ground, vec3(0.72, 0.7, 0.62), paint * road * 0.8);

  // Wet ground is darker, and streets shine under the storm.
  vec4 w = texture2D(gWater, huv);
  vec2 q = p - gStorm.xy;
  float rained = max(gWet, (1.0 - smoothstep(gStormSize.x * 0.45, gStormSize.x * 0.95, length(q))) * gStorm.z);
  rained = max(rained, 1.0 - smoothstep(0.0, 0.9, vWorld.y - w.r));
  ground *= mix(1.0, 0.62, rained * (1.0 - 0.5 * forest));
  groundN = n;
  diffuseColor.rgb = ground;
}
`;

export function createLand(land: Land, plan: THREE.Texture, nearPlan: THREE.Texture, nearBox: THREE.Vector4): THREE.Group {
  const group = new THREE.Group();
  const [ox, oz] = land.pack.floodOrigin;
  const material = dress(new THREE.MeshLambertMaterial(), {
    key: 'ground',
    uniforms: {
      uCover: { value: coverTexture(land) }, uPlan: { value: plan }, uNearPlan: { value: nearPlan }, uNearBox: { value: nearBox },
      uCoverBox: { value: new THREE.Vector3(ox - 15, oz - 15, FLOOD_CELLS * 30) },
    },
    fragmentHead: `uniform vec3 uCoverBox;\n${GROUND_HEAD}`,
    color: GROUND_COLOR,
    normal: 'normal = normalize((viewMatrix * vec4(groundN, 0.0)).xyz);',
  });
  const surface = new THREE.Mesh(surfaceGeometry(land), material);
  surface.name = 'land';
  surface.castShadow = surface.receiveShadow = true;
  group.add(surface, createSides(land));
  return group;
}

/** The cut through the ground, with its layers. */
function createSides(land: Land): THREE.Mesh {
  const position: number[] = [];
  const normal: number[] = [];
  const top: number[] = [];
  const index: number[] = [];
  const last = FINE - 1;
  const side = (at: (k: number) => [number, number], nx: number, nz: number) => {
    for (let k = 0; k <= last; k += 2) {
      const [c, r] = at(k);
      const y = drawnY(land.h[r * FINE + c]!);
      const [x, z] = [BLOCK.x0 + c * FINE_STEP, BLOCK.z0 + r * FINE_STEP];
      const i = position.length / 3;
      position.push(x, y, z, x, BASE_Y, z);
      normal.push(nx, 0, nz, nx, 0, nz);
      top.push(y, y);
      if (k < last) index.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
    }
  };
  side((k) => [k, last], 0, 1);
  side((k) => [last - k, 0], 0, -1);
  side((k) => [last, last - k], 1, 0);
  side((k) => [0, k], -1, 0);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('aTop', new THREE.Float32BufferAttribute(top, 1));
  geometry.setIndex(index);
  const material = dress(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), {
    key: 'sides',
    vertexHead: 'attribute float aTop; varying float vTop;',
    vertex: 'vTop = aTop;',
    fragmentHead: 'varying float vTop;',
    color: /* glsl */ `
{
  float along = abs(vNormal.x) > 2.0 ? 0.0 : vWorld.x + vWorld.z;
  float depth = vTop - vWorld.y;
  float bend = (fbm(vec2(along * 0.0016, 3.0)) - 0.5) * 90.0 + (fbm(vec2(along * 0.012, vWorld.y * 0.02)) - 0.5) * 22.0;
  float bed = vWorld.y + bend + vTop * 0.25;
  float grain = fbm(vec2(along * 0.09, vWorld.y * 0.16));
  float band = fract(bed / 46.0), which = hash12(vec2(floor(bed / 46.0), 5.0));
  vec3 rock = mix(vec3(0.17, 0.15, 0.145), vec3(0.33, 0.27, 0.215), which);
  rock *= 0.78 + 0.34 * grain + 0.1 * smoothstep(0.0, 0.08, band) - 0.16 * smoothstep(0.9, 1.0, band);
  // Boulders in the upper rock.
  vec2 cell = vec2(along, vWorld.y) / vec2(15.0, 9.0) + grain;
  vec2 hv = hash22(floor(cell));
  float stone = 1.0 - smoothstep(0.1, 0.3, length(fract(cell) - 0.3 - 0.4 * hv));
  vec3 clay = mix(vec3(0.36, 0.2, 0.11), vec3(0.45, 0.28, 0.16), grain * 1.3);
  clay = mix(clay, vec3(0.42, 0.37, 0.31), stone * step(0.55, hv.x) * 0.8);
  float clayDepth = 34.0 + bend * 0.35;
  vec3 c = mix(clay, rock, smoothstep(clayDepth - 5.0, clayDepth + 5.0, depth + grain * 9.0));
  c = mix(vec3(0.095, 0.062, 0.036), c, smoothstep(3.0, 8.5, depth + grain * 3.0));
  if (vTop > 1.5) c = mix(vec3(0.09, 0.15, 0.035), c, smoothstep(0.8, 2.4, depth));
  diffuseColor.rgb = c * mix(1.0, 0.55, smoothstep(60.0, 330.0, depth));
}`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sides';
  mesh.receiveShadow = false;
  return mesh;
}

export { PLACE_GLSL };
