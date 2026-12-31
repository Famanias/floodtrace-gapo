import * as THREE from 'three';
import { seeded } from '../../src/city/buildingStyle';
import { BLOCK } from './block';
import type { Land } from './land';
import { dress } from './shading';

/** A crown of a few leaf masses. The shader breaks it up into leaves. */
function crownGeometry(lumps: number, detail: number): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const ball = new THREE.IcosahedronGeometry(1, detail).getAttribute('position');
  const v = new THREE.Vector3();
  for (let k = 0; k < lumps; k += 1) {
    const a = k * 2.4;
    const [cx, cz] = k === 0 ? [0, 0] : [Math.cos(a) * 0.5, Math.sin(a) * 0.5];
    const cy = k === 0 ? (lumps === 1 ? 0.85 : 1.02) : 0.68 + 0.16 * (k % 3);
    const size = k === 0 ? (lumps === 1 ? 0.95 : 0.66) : 0.5 - 0.03 * k;
    for (let i = 0; i < ball.count; i += 1) {
      v.fromBufferAttribute(ball, i);
      const bump = 1 + 0.16 * Math.sin(v.x * 5 + k) * Math.sin(v.y * 6 + 2 * k) + 0.1 * Math.sin(v.z * 9 + k);
      position.push(cx + v.x * size * bump, cy + v.y * size * 0.8 * bump, cz + v.z * size * bump);
      // Light the whole crown as one mass, softened by its lumps.
      const n = new THREE.Vector3(cx + v.x * size, (cy - 0.62) + v.y * size, cz + v.z * size).normalize().lerp(v, 0.45).normalize();
      normal.push(n.x, n.y, n.z);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  return geometry;
}

function palmGeometry(): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const push = (...points: number[][]) => {
    const [a, b, c] = points.map((p) => new THREE.Vector3(...(p as [number, number, number]))) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    if (n.y < 0) n.negate();
    for (const p of points) { position.push(...p); normal.push(n.x * 0.5, 0.75, n.z * 0.5); }
  };
  for (let k = 0; k < 7; k += 1) {
    const a = (k / 7) * Math.PI * 2 + (k % 2) * 0.2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const spine = [[0, 1.5], [0.42, 1.72], [0.8, 1.6], [1.08, 1.24]] as const;
    for (let j = 0; j < 3; j += 1) {
      const [r0, y0] = spine[j]!;
      const [r1, y1] = spine[j + 1]!;
      const [w0, w1] = [[0.03, 0.15], [0.15, 0.12], [0.12, 0.01]][j]!;
      for (const side of [1, -1]) {
        const [p, q] = [[c * r0, y0, s * r0], [c * r1, y1, s * r1]];
        const [m, o] = [[c * r0 - s * w0! * side, y0 - w0! * 0.6, s * r0 + c * w0! * side], [c * r1 - s * w1! * side, y1 - w1! * 0.6, s * r1 + c * w1! * side]];
        push(p, q, o);
        push(p, o, m);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  return geometry;
}

const COLOR = /* glsl */ `
{
  float px = fwidth(vWorld.x) + fwidth(vWorld.z);
  float leaf = vnoise(vWorld.xz * 1.3 + vWorld.y * 1.1) * 0.6 + vnoise(vWorld.xz * 3.7 - vWorld.y * 2.9) * 0.4;
  float detail = 1.0 - smoothstep(0.4, 1.8, px);
  vec3 c = vColor.rgb * mix(0.95, 0.45 + 1.1 * leaf, detail);
  c *= 0.42 + 0.7 * smoothstep(0.1, 1.5, vCrown);
  // Up close the outline breaks into leaves.
  float rim = abs(dot(normalize(vNormal), normalize(vViewPosition)));
  float tuft = vnoise(vWorld.xz * 2.2 + vWorld.y * 1.7) * 0.6 + vnoise(vWorld.xz * 5.1 - vWorld.y * 4.3) * 0.4;
  if (rim < (tuft - 0.22) * 1.05 * detail * step(0.02, vCrown)) discard;
  diffuseColor.rgb = c;
}`;

const SWAY = /* glsl */ `
{
  vCrown = position.y;
  vec3 at = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec2 s = at.xz - gStorm.xy;
  float r = length(s);
  float gale = gStorm.z * (1.0 - smoothstep(gStormSize.x * 0.4, gStormSize.x * 1.2, r)) * smoothstep(gStormSize.y * 0.5, gStormSize.y * 1.2, r);
  vec2 along = normalize(vec2(s.y, -s.x) + 1e-3);
  float gust = 0.55 + 0.45 * sin(gTime * 2.6 + at.x * 0.013 + at.z * 0.017);
  transformed.xz += (along * gale * gust * 0.55 + vec2(sin(gTime * 1.1 + at.x), cos(gTime * 0.9 + at.z)) * 0.025) * transformed.y;
}`;

export interface Spot { x: number; z: number; palm: boolean; wild: boolean }

/** Where trees stand: those that the map knows in the town, and enough on the hills to break the forest's outline. */
export function treeSpots(land: Land, forest: number, isNear: (x: number, z: number) => boolean, isTaken: (x: number, z: number) => boolean): { far: Spot[]; near: Spot[] } {
  const [far, near]: [Spot[], Spot[]] = [[], []];
  const add = (x: number, z: number, palm: boolean) => !isTaken(x, z) && (isNear(x, z) ? near : far).push({ x, z, palm, wild: land.coverAt(x, z) === 10 });
  const known = land.pack.u16('trees');
  for (let i = 0; i < known.length; i += 2) add((known[i]! >> 1) / 2 + BLOCK.x0, known[i + 1]! / 10 + BLOCK.z0, (known[i]! & 1) === 1);
  for (let i = 0, kept = 0; kept < forest && i < forest * 6; i += 1) {
    const [x, z] = [BLOCK.x0 + 15 + seeded(i, 40) * (BLOCK.size - 30), BLOCK.z0 + 15 + seeded(i, 41) * (BLOCK.size - 30)];
    if (land.coverAt(x, z) !== 10 || land.maskAt(x, z) > 0) continue;
    add(x, z, false);
    kept += 1;
  }
  return { far, near };
}

export function createTrees(land: Land, spots: Spot[]): THREE.Group {
  const group = new THREE.Group();
  const material = dress(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), {
    key: 'trees', vertexHead: 'varying float vCrown; uniform float gTime; uniform vec4 gStorm, gStormSize;', vertex: SWAY, fragmentHead: 'varying float vCrown;', color: COLOR,
    normal: `{
  vec3 p = vWorld * 1.15;
  float px = fwidth(vWorld.x) + fwidth(vWorld.z);
  vec3 lump = vec3(vnoise(p.xz + p.y), vnoise(p.zy + 9.0), vnoise(p.xy + 21.0)) - 0.5;
  normal = normalize(normal + (viewMatrix * vec4(lump, 0.0)).xyz * 1.5 * (1.0 - smoothstep(0.5, 2.4, px)));
}`,
  });
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  const greens = ['#33531d', '#3f6325', '#2c4a1b', '#4c6c2c', '#274518', '#577434'];
  for (const [kind, geometry] of [['crown', crownGeometry(1, 0)], ['palm', palmGeometry()]] as const) {
    const list = spots.filter((s) => s.palm === (kind === 'palm'));
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    list.forEach(({ x, z, palm, wild }, i) => {
      const roll = seeded(i, 43);
      const size = palm ? 3.6 + 1.6 * roll : wild ? 6 + 4 * roll : 3.6 + 2.9 * roll;
      const y = land.sample(x, z) - (wild && !palm ? 2.4 : 0);
      matrix.compose(new THREE.Vector3(x, y, z), turn.setFromAxisAngle(up, seeded(i, 44) * 6.28), new THREE.Vector3(size, size * (0.8 + 0.4 * seeded(i, 45)), size));
      mesh.setMatrixAt(i, matrix);
      color.set(palm ? '#55702e' : greens[Math.floor(seeded(i, 46) * greens.length)]!).multiplyScalar(0.8 + 0.45 * seeded(i, 47));
      mesh.setColorAt(i, color);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.name = kind;
    group.add(mesh);
  }
  return group;
}
