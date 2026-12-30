import * as THREE from 'three';
import { BUILDING_KINDS, type Footprint } from '../../src/city/buildingData';
import { chooseStyle } from '../../src/city/buildingStyle';
import { BLOCK } from './block';
import type { Land } from './land';
import type { Pack } from './pack';
import { dress } from './shading';

/** Every footprint of the block. The place in the list serves as the id, so a house looks the same near and far. */
export function readFootprints(pack: Pack): Footprint[] {
  const start = pack.u16('buildingStart');
  const shape = pack.i16('buildingShape');
  const about = pack.u8('buildingAbout');
  const tall = pack.u16('buildingTall');
  const prints: Footprint[] = [];
  let at = 0;
  for (let i = 0; i < tall.length; i += 1) {
    const n = about[i * 2]!;
    const outer = new Float32Array(n * 2);
    let [x, z] = [start[i * 2]! / 10, start[i * 2 + 1]! / 10];
    outer.set([x + BLOCK.x0, z + BLOCK.z0]);
    for (let k = 1; k < n; k += 1) {
      x += shape[at]! / 10;
      z += shape[at + 1]! / 10;
      at += 2;
      outer[k * 2] = x + BLOCK.x0;
      outer[k * 2 + 1] = z + BLOCK.z0;
    }
    prints.push({ id: i + 1, kind: BUILDING_KINDS[about[i * 2 + 1]!]!, heightM: tall[i]! / 10, heightSource: 'satellite-estimate', outer, holes: [] });
  }
  return prints;
}

class Writer {
  position = new Int16Array(4 << 16);
  normal = new Int8Array(4 << 16);
  color = new Uint8Array(4 << 16);
  index = new Uint32Array(3 << 17);
  n = 0;
  m = 0;

  private room(vertices: number, indices: number): void {
    if ((this.n + vertices) * 4 > this.position.length) {
      for (const key of ['position', 'normal', 'color'] as const) {
        const next = new (this[key].constructor as Int16ArrayConstructor)(this[key].length * 2);
        next.set(this[key]);
        (this as unknown as Record<string, unknown>)[key] = next;
      }
    }
    if (this.m + indices > this.index.length) {
      const next = new Uint32Array(this.index.length * 2);
      next.set(this.index);
      this.index = next;
    }
  }

  /** A flat face. `above` is the height over the foot of the house, or negative on a roof. */
  face(points: ReadonlyArray<readonly [number, number, number]>, rgb: readonly number[], ground: number, roof: number): void {
    this.room(points.length, (points.length - 2) * 3);
    const [a, b, c] = points as [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const first = this.n;
    for (const p of points) {
      const i = this.n * 4;
      this.position[i] = Math.round((p[0] - BLOCK.x0 - 2500) * 10);
      this.position[i + 1] = Math.round(p[1] * 10);
      this.position[i + 2] = Math.round((p[2] - BLOCK.z0 - 2500) * 10);
      this.position[i + 3] = Math.round((p[1] - ground) * 10);
      this.normal[i] = nx * 127; this.normal[i + 1] = ny * 127; this.normal[i + 2] = nz * 127;
      this.color[i] = rgb[0]!; this.color[i + 1] = rgb[1]!; this.color[i + 2] = rgb[2]!; this.color[i + 3] = roof;
      this.n += 1;
    }
    for (let i = 1; i < points.length - 1; i += 1) { this.index[this.m++] = first; this.index[this.m++] = first + i; this.index[this.m++] = first + i + 1; }
  }
}

type P2 = [number, number];
type P3 = [number, number, number];
const ROOF = 255;
const DECK = 200;

function addHouse(out: Writer, print: Footprint, land: Land): void {
  const { outer } = print;
  const n = outer.length / 2;
  let ring: P2[] = [];
  let area = 0;
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < n; i += 1) {
    const [x, z] = [outer[i * 2]!, outer[i * 2 + 1]!];
    const k = ((i + 1) % n) * 2;
    area += x * outer[k + 1]! - outer[k]! * z;
    ring.push([x, z]);
    const g = land.sample(x, z);
    low = Math.min(low, g);
    high = Math.max(high, g);
  }
  if (area < 0) ring.reverse();
  area = Math.abs(area) / 2;
  const style = chooseStyle(print.id, print.kind, area, print.heightM);
  const base = Math.min(high, low + 4);
  const top = base + Math.max(2.6, print.heightM);
  const wall = style.wallColor;
  const seed = (print.id * 37) & 127;
  const quad = ring.length === 4;
  let eave = top;
  const lift = quad && style.roof !== 'flat';
  // Turn it so that sides 0-1 and 2-3 are the long ones.
  if (quad && Math.hypot(ring[1]![0] - ring[0]![0], ring[1]![1] - ring[0]![1]) < Math.hypot(ring[2]![0] - ring[1]![0], ring[2]![1] - ring[1]![1])) ring = [ring[1]!, ring[2]!, ring[3]!, ring[0]!];
  const mid = (a: P2, b: P2, t = 0.5): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const width = quad ? Math.hypot(ring[2]![0] - ring[1]![0], ring[2]![1] - ring[1]![1]) : 0;
  const length = quad ? Math.hypot(ring[1]![0] - ring[0]![0], ring[1]![1] - ring[0]![1]) : 0;
  const rise = lift ? Math.min((style.roof === 'shed' ? width : width / 2) * style.slope, 6) : 0;
  if (lift) eave = Math.max(base + 2.3, top - rise);
  const ridge = eave + rise;
  const wallTop = (i: number): number => (lift && style.roof === 'shed' && i >= 2 ? ridge : eave);
  for (let i = 0; i < ring.length; i += 1) {
    const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!];
    out.face([[b[0], low - 1.5, b[1]], [a[0], low - 1.5, a[1]], [a[0], wallTop(i), a[1]], [b[0], wallTop((i + 1) % ring.length), b[1]]], wall, base, seed);
  }
  if (lift) {
    const over = style.overhangM;
    const along: P2 = [(ring[1]![0] - ring[0]![0]) / length, (ring[1]![1] - ring[0]![1]) / length];
    const across: P2 = [(ring[2]![0] - ring[1]![0]) / width, (ring[2]![1] - ring[1]![1]) / width];
    const out3 = (p: P2, u: number, v: number, y: number): P3 => [p[0] + along[0] * u + across[0] * v, y, p[1] + along[1] * u + across[1] * v];
    const drop = over * style.slope;
    if (style.roof === 'shed') {
      out.face([out3(ring[3]!, -over, over, ridge + drop), out3(ring[2]!, over, over, ridge + drop), out3(ring[1]!, over, -over, eave - drop), out3(ring[0]!, -over, -over, eave - drop)], style.roofColor, base, ROOF);
      return;
    }
    const hip = style.roof === 'hip' ? Math.min(width / 2, length * 0.42) : -over;
    const m0 = mid(ring[3]!, ring[0]!);
    const m1 = mid(ring[1]!, ring[2]!);
    const r0 = out3(m0, hip, 0, ridge);
    const r1 = out3(m1, -hip, 0, ridge);
    const [e0, e1, e2, e3] = [out3(ring[0]!, -over, -over, eave - drop), out3(ring[1]!, over, -over, eave - drop), out3(ring[2]!, over, over, eave - drop), out3(ring[3]!, -over, over, eave - drop)];
    const c = style.roofColor;
    out.face([e1, e0, r0, r1], c, base, ROOF);
    out.face([e3, e2, r1, r0], c, base, ROOF);
    if (style.roof === 'hip') {
      out.face([e2, e1, r1], c, base, ROOF);
      out.face([e0, e3, r0], c, base, ROOF);
    } else {
      out.face([[ring[2]![0], eave, ring[2]![1]], [ring[1]![0], eave, ring[1]![1]], [m1[0], ridge, m1[1]]], wall, base, seed);
      out.face([[ring[0]![0], eave, ring[0]![1]], [ring[3]![0], eave, ring[3]![1]], [m0[0], ridge, m0[1]]], wall, base, seed);
    }
    return;
  }
  // A flat deck, sunk behind a parapet.
  const flat = ring.map(([x, z]) => new THREE.Vector2(x, z));
  const deck = top - (area > 60 ? Math.min(0.9, style.parapetM) : 0);
  const color = style.roof === 'flat' ? style.roofColor : chooseStyle(print.id, 'commercial', area, 20).roofColor;
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat, []) as Array<[number, number, number]>) {
    const [p, q, r] = [ring[a]!, ring[b]!, ring[c]!];
    const up = (q[1] - p[1]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[1] - p[1]) > 0;
    const [s, t] = up ? [q, r] : [r, q];
    out.face([[p[0], deck, p[1]], [s[0], deck, s[1]], [t[0], deck, t[1]]], color, base, DECK);
  }
  if (deck < top) for (let i = 0; i < ring.length; i += 1) {
    const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!];
    out.face([[a[0], deck, a[1]], [b[0], deck, b[1]], [b[0], top, b[1]], [a[0], top, a[1]]], wall, base, DECK);
  }
  // Stair head, tanks and air conditioning.
  if (area > 90 && quad && print.heightM > 5) {
    const c = mid(mid(ring[0]!, ring[2]!), ring[3]!, 0.35);
    const [w, d, h] = [Math.min(5, width * 0.3), Math.min(4, width * 0.22), 2.4];
    const along: P2 = [(ring[1]![0] - ring[0]![0]) / length, (ring[1]![1] - ring[0]![1]) / length];
    const p = (u: number, v: number, y: number): P3 => [c[0] + along[0] * u - along[1] * v, y, c[1] + along[1] * u + along[0] * v];
    const box: Array<[number, number]> = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
    box.forEach((a, i) => { const b = box[(i + 1) % 4]!; out.face([p(...b, deck), p(...a, deck), p(...a, deck + h), p(...b, deck + h)], wall, base, DECK); });
    out.face([p(...box[3]!, deck + h), p(...box[2]!, deck + h), p(...box[1]!, deck + h), p(...box[0]!, deck + h)], color, base, DECK);
  }
}

const HOUSE_COLOR = /* glsl */ `
{
  float roofness = step(0.7, vColor.a);
  vec3 c = vColor.rgb;
  float px = fwidth(vWorld.x) + fwidth(vWorld.y) + fwidth(vWorld.z);
  vec3 wn = vSide;
  vec2 t = normalize(vec2(-wn.z, wn.x) + 1e-5);
  float s = dot(vWorld.xz, t);
  float stain = vnoise(vWorld.xz * 0.31 + vWorld.y * 0.2);
  if (roofness > 0.5) {
    // Corrugated sheets, patched and rusting.
    float detail = 1.0 - smoothstep(0.25, 1.1, px);
    if (vColor.a > 0.95) {
      c *= 1.0 + detail * 0.13 * sin(s * 12.0);
      c = mix(c, vec3(0.24, 0.1, 0.045), smoothstep(0.62, 0.86, stain) * 0.5);
      c *= 0.72 + 0.32 * hash12(floor(vWorld.xz / 2.6) + 7.0);
    } else c *= 0.8 + 0.36 * stain;
    houseGlow = vec3(0);
  } else {
    float seed = floor(vColor.a * 255.0 + 0.5);
    float storey = vAbove / 3.0, bay = s / 2.7;
    vec2 id = vec2(floor(bay), floor(storey)) + seed * 3.1;
    vec2 f = vec2(fract(bay), fract(storey));
    float detail = 1.0 - smoothstep(0.5, 2.6, px);
    vec2 soft = vec2(px * 0.3) + 0.01;
    float inX = smoothstep(0.24 - soft.x, 0.24 + soft.x, f.x) * (1.0 - smoothstep(0.76 - soft.x, 0.76 + soft.x, f.x));
    float inY = smoothstep(0.32 - soft.y, 0.32 + soft.y, f.y) * (1.0 - smoothstep(0.78 - soft.y, 0.78 + soft.y, f.y));
    float window = inX * inY * step(0.3, hash12(id)) * step(0.0, vAbove);
    float flatShare = 0.24 * 0.7;
    window = mix(flatShare, window, detail);
    float ledge = (1.0 - smoothstep(0.05, 0.09, abs(f.y - 0.29))) * inX * detail;
    c *= 0.72 + 0.3 * stain;
    c *= mix(0.72, 1.0, smoothstep(0.0, 1.6, vAbove));
    c = mix(c, vec3(0.045, 0.06, 0.075), window * 0.86);
    c += ledge * 0.12;
    float lamp = step(0.58, hash12(id + 13.0));
    float some = hash12(vec2(floor(bay * 0.34), seed + 3.0));
    vec3 warm = mix(vec3(1.0, 0.6, 0.27), vec3(0.8, 0.92, 1.0), step(0.72, hash12(id + 5.0)));
    houseGlow = warm * window * mix(0.06 + 0.8 * some * some * some, lamp, detail) * gNight * 2.6;
  }
  diffuseColor.rgb = c;
}`;

export function createHouses(prints: Footprint[], land: Land): THREE.Group {
  const group = new THREE.Group();
  group.name = 'houses';
  const material = dress(new THREE.MeshLambertMaterial({ vertexColors: true }), {
    key: 'houses',
    vertexHead: 'attribute float aAbove; varying float vAbove; varying vec3 vSide;',
    vertex: 'vAbove = aAbove * 0.1; vSide = normal;',
    fragmentHead: 'varying float vAbove; varying vec3 vSide; vec3 houseGlow;',
    color: HOUSE_COLOR,
    glow: 'totalEmissiveRadiance += houseGlow;',
  });
  const out = new Writer();
  for (const print of prints) addHouse(out, print, land);
  const geometry = new THREE.BufferGeometry();
  const buffer = new THREE.InterleavedBuffer(out.position.slice(0, out.n * 4), 4);
  geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
  geometry.setAttribute('aAbove', new THREE.InterleavedBufferAttribute(buffer, 1, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(out.normal.slice(0, out.n * 4), 4, true));
  geometry.setAttribute('color', new THREE.BufferAttribute(out.color.slice(0, out.n * 4), 4, true));
  geometry.setIndex(new THREE.BufferAttribute(out.index.slice(0, out.m), 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 40000);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(BLOCK.x0 + 2500, 0, BLOCK.z0 + 2500);
  mesh.scale.setScalar(0.1);
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
  return group;
}
