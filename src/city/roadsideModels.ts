import * as THREE from 'three';
import { POWER_GLSL, POWER_UNIFORMS } from './power';

type Point = [x: number, y: number, z: number];

/**
 * Street furniture, coded. Every model stands on y = 0 with its foot continuing below it to hide uneven
 * ground, +z runs along the road and +x points towards the carriageway.
 */
export type FurnitureKind = 'pole' | 'transformer' | 'lamp' | 'stopSign' | 'crossingSign' | 'bollard';

/** How far poles reach into the ground. */
const FOOT_M = 0.9;
export const POLE_HEIGHT_M = 9.5;
/** Lamp head, measured from the lamp's foot: it hangs over the carriageway. */
export const LAMP_HEAD_M: Point = [1.45, 7.5, 0];
/** Where cables are tied to a utility pole, as [towards the road, up]. */
export const POWER_TIES: ReadonlyArray<[number, number]> = [[-0.85, 9.27], [0.35, 9.27], [0.85, 9.27]];
export const TELECOM_TIES: ReadonlyArray<[number, number]> = [[0.24, 6.62], [0.38, 6.5], [0.24, 6.36], [0.4, 6.24], [0.26, 6.1]];

const CONCRETE = '#a39e93';
const CONCRETE_DARK = '#6f695e';
const STEEL = '#8d9294';
const TIMBER = '#5b4a3b';
const CABLE = '#17171a';
const PORCELAIN = '#6b3a26';

/** Collects coloured triangles for one model. */
class ModelMesh {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly glow: number[] = [];
  private readonly index: number[] = [];

  private vertex(p: Point, n: THREE.Vector3, color: THREE.Color, glow = 0): number {
    this.positions.push(...p);
    this.normals.push(n.x, n.y, n.z);
    this.colors.push(color.r, color.g, color.b);
    this.glow.push(glow);
    return this.glow.length - 1;
  }

  /** A flat polygon seen from the side its corners run anticlockwise. */
  face(points: Point[], hex: string, glow = 0): void {
    const [a, b, c] = points.map((p) => new THREE.Vector3(...p));
    const normal = b.sub(a).cross(c.sub(a)).normalize();
    const color = new THREE.Color(hex);
    const ids = points.map((p) => this.vertex(p, normal, color, glow));
    for (let i = 1; i + 1 < ids.length; i++) this.index.push(ids[0], ids[i], ids[i + 1]);
  }

  box([x, y, z]: Point, [w, h, d]: Point, hex: string): void {
    const p = (sx: number, sy: number, sz: number): Point => [x + (sx * w) / 2, y + (sy * h) / 2, z + (sz * d) / 2];
    this.face([p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)], hex);
    this.face([p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1)], hex);
    this.face([p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1)], hex);
    this.face([p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)], hex);
    this.face([p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1)], hex);
    this.face([p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)], hex);
  }

  /** A round bar through the given rings, smoothly shaded; `cap` closes the last ring. */
  tube(rings: Array<{ at: Point; radius: number; color?: string }>, sides: number, hex: string, cap = false): void {
    const centers = rings.map((ring) => new THREE.Vector3(...ring.at));
    let previous: number[] = [];
    rings.forEach((ring, r) => {
      const along = centers[Math.min(rings.length - 1, r + 1)].clone().sub(centers[Math.max(0, r - 1)]).normalize();
      const helper = Math.abs(along.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const u = helper.cross(along).normalize();
      const v = along.clone().cross(u);
      const color = new THREE.Color(ring.color ?? hex);
      const points: Point[] = [];
      const row: number[] = [];
      for (let k = 0; k < sides; k++) {
        const angle = ((k + 0.5) / sides) * Math.PI * 2;
        const n = u.clone().multiplyScalar(Math.cos(angle)).addScaledVector(v, Math.sin(angle));
        const p = centers[r].clone().addScaledVector(n, ring.radius);
        points.push([p.x, p.y, p.z]);
        row.push(this.vertex([p.x, p.y, p.z], n, color));
      }
      for (let k = 0; k < sides && r > 0; k++) {
        const l = (k + 1) % sides;
        this.index.push(previous[k], previous[l], row[l], previous[k], row[l], row[k]);
      }
      previous = row;
      if (cap && r === rings.length - 1) this.face(points, ring.color ?? hex);
    });
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('aGlow', new THREE.Float32BufferAttribute(this.glow, 1));
    geometry.setIndex(this.index);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function addPoleShaft(mesh: ModelMesh, sides: number): void {
  mesh.tube(
    [
      { at: [0, -FOOT_M, 0], radius: 0.19, color: CONCRETE_DARK },
      { at: [0, 0.7, 0], radius: 0.18, color: '#8b857a' },
      { at: [0, POLE_HEIGHT_M, 0], radius: 0.11, color: CONCRETE },
    ],
    sides, CONCRETE, sides > 4,
  );
}

function utilityPole(transformer: boolean, near: boolean): THREE.BufferGeometry {
  const mesh = new ModelMesh();
  addPoleShaft(mesh, near ? 8 : 4);
  if (!near) {
    mesh.box([0, 8.95, 0], [1.9, 0.12, 0.12], TIMBER);
    mesh.box([0.27, 6.36, 0], [0.16, 0.66, 0.3], CABLE);
    if (transformer) mesh.tube([{ at: [-0.05, 7.25, 0.5], radius: 0.32 }, { at: [-0.05, 8.3, 0.5], radius: 0.32 }], 5, '#8f979a', true);
    return mesh.geometry();
  }
  mesh.box([0, 8.95, 0.15], [1.95, 0.13, 0.11], TIMBER);
  for (const side of [-1, 1]) mesh.tube([{ at: [0.1 * side, 8.35, 0.13], radius: 0.02 }, { at: [0.6 * side, 8.9, 0.17], radius: 0.02 }], 3, STEEL);
  for (const [x, y] of POWER_TIES) {
    mesh.tube([{ at: [x, 9, 0.15], radius: 0.03 }, { at: [x, 9.1, 0.15], radius: 0.075 }, { at: [x, y, 0.15], radius: 0.035 }], 5, PORCELAIN);
  }
  // Telephone, cable TV and internet lines share one bracket, with splice boxes and a slack coil.
  mesh.box([0.24, 6.36, 0], [0.07, 0.72, 0.09], STEEL);
  mesh.tube([{ at: [0.32, 6.34, 0.25], radius: 0.075 }, { at: [0.32, 6.3, 0.85], radius: 0.075 }], 5, CABLE);
  const loops = transformer ? 6 : 8;
  mesh.tube(
    Array.from({ length: loops + 1 }, (_, k) => {
      const angle = (k / loops) * Math.PI * 2;
      return { at: [0.24, 5.62 + Math.cos(angle) * 0.33, Math.sin(angle) * 0.27] as Point, radius: 0.045 };
    }),
    3, CABLE,
  );
  if (transformer) {
    mesh.tube([{ at: [-0.05, 7.2, 0.52], radius: 0.31 }, { at: [-0.05, 8.2, 0.52], radius: 0.33 }, { at: [-0.05, 8.3, 0.52], radius: 0.27 }], 10, '#8f979a', true);
    mesh.box([-0.05, 7.8, 0.18], [0.16, 0.7, 0.1], STEEL);
    for (const x of [-0.18, 0.1]) mesh.tube([{ at: [x, 8.28, 0.52], radius: 0.05 }, { at: [x, 8.56, 0.52], radius: 0.03 }], 4, PORCELAIN);
  } else {
    // Electricity meters hang on the pole in many streets.
    mesh.box([-0.02, 2.1, -0.22], [0.3, 0.42, 0.14], '#7e8486');
    mesh.box([-0.02, 2.62, -0.2], [0.24, 0.3, 0.12], '#a7aaa6');
  }
  return mesh.geometry();
}

function streetLamp(near: boolean): THREE.BufferGeometry {
  const mesh = new ModelMesh();
  const [reach, height] = LAMP_HEAD_M;
  const metal = '#7b8385';
  mesh.tube(
    [{ at: [0, -FOOT_M, 0], radius: 0.1, color: '#53585a' }, { at: [0, 0.5, 0], radius: 0.1, color: '#6b7173' }, { at: [0, 6.6, 0], radius: 0.06 }],
    near ? 8 : 3, metal,
  );
  const bend: Array<[number, number]> = near ? [[0, 6.6], [0.08, 7.1], [0.35, 7.45], [0.75, 7.58], [reach - 0.25, 7.6]] : [[0, 6.6], [0.35, 7.45], [reach - 0.25, 7.6]];
  mesh.tube(bend.map(([x, y], i) => ({ at: [x, y, 0] as Point, radius: 0.055 - i * 0.004 })), near ? 6 : 3, metal);
  if (near) {
    mesh.box([0, 0.1, 0], [0.34, 0.12, 0.34], '#8a867c');
    mesh.box([0.02, 0.95, 0.09], [0.13, 0.36, 0.05], '#565b5d');
  }
  // A flat head that tapers to its tip, with the lens on its underside.
  const [x0, x1] = [reach - 0.4, reach + 0.42];
  const [low, top] = [height + 0.02, height + 0.17];
  const corner = (x: number, y: number, side: number): Point => [x, y, side * (x === x0 ? 0.13 : 0.1) * (y === top ? 0.75 : 1)];
  const c = (i: number, y: number, side: number) => corner(i ? x1 : x0, y, side);
  const shell = '#a9afb0';
  mesh.face([c(0, top, 1), c(1, top, 1), c(1, top, -1), c(0, top, -1)], shell);
  mesh.face([c(0, low, 1), c(1, low, 1), c(1, top, 1), c(0, top, 1)], shell);
  mesh.face([c(1, low, -1), c(0, low, -1), c(0, top, -1), c(1, top, -1)], shell);
  mesh.face([c(1, low, 1), c(1, low, -1), c(1, top, -1), c(1, top, 1)], shell);
  mesh.face([c(0, low, -1), c(0, low, 1), c(0, top, 1), c(0, top, -1)], shell);
  mesh.face([c(0, low, -1), c(1, low, -1), c(1, low, 1), c(0, low, 1)], shell);
  const lens = (x: number, y: number, z: number): Point => [reach + x, height + y, z];
  const [p, q, r, s] = [lens(-0.24, 0.015, -0.1), lens(0.3, 0.015, -0.085), lens(0.3, 0.015, 0.085), lens(-0.24, 0.015, 0.1)];
  const [p2, q2, r2, s2] = [lens(-0.18, -0.05, -0.07), lens(0.24, -0.05, -0.06), lens(0.24, -0.05, 0.06), lens(-0.18, -0.05, 0.07)];
  const glass = '#d9d6c8';
  mesh.face([p2, q2, r2, s2], glass, 1);
  mesh.face([p, q, q2, p2], glass, 1);
  mesh.face([q, r, r2, q2], glass, 1);
  mesh.face([r, s, s2, r2], glass, 1);
  mesh.face([s, p, p2, s2], glass, 1);
  return mesh.geometry();
}

/** A flat outline on a post, facing traffic that drives towards +z. */
function plate(mesh: ModelMesh, outline: Array<[number, number]>, height: number, z: number, hex: string, back = false): void {
  const points = outline.map(([x, y]): Point => [x, height + y, z]);
  mesh.face(back ? points : [...points].reverse(), hex);
}

/** Corners of a regular polygon, anticlockwise as seen from +z. */
function polygon(sides: number, radius: number, turn: number, x = 0, y = 0): Array<[number, number]> {
  return Array.from({ length: sides }, (_, k) => {
    const angle = ((k + turn) / sides) * Math.PI * 2;
    return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius];
  });
}

function signPost(mesh: ModelMesh, height: number): void {
  mesh.tube([{ at: [0, -FOOT_M, 0], radius: 0.035 }, { at: [0, height, 0], radius: 0.035 }], 6, STEEL, true);
}

/** The letters S, T, O and P as bars: left, bottom, width and height in metres from the middle of the sign. */
const STOP_STROKES: ReadonlyArray<[number, number, number, number]> = (() => {
  const [wide, high, thick, pitch] = [0.11, 0.2, 0.032, 0.145];
  const across = (y: number): [number, number, number, number] => [0, y, wide, thick];
  const upright = (x: number, y: number, h: number): [number, number, number, number] => [x, y, thick, h];
  const [top, middle, right, half] = [high - thick, (high - thick) / 2, wide - thick, high / 2];
  const letters = [
    [across(0), across(middle), across(top), upright(0, half, half), upright(right, 0, half)],
    [across(top), upright((wide - thick) / 2, 0, high)],
    [across(0), across(top), upright(0, 0, high), upright(right, 0, high)],
    [across(middle), across(top), upright(0, 0, high), upright(right, middle, high - middle)],
  ];
  return letters.flatMap((bars, i) => bars.map(([x, y, w, h]): [number, number, number, number] => [x + (i - 1.5) * pitch - wide / 2, y - high / 2, w, h]));
})();

function stopSign(): THREE.BufferGeometry {
  const mesh = new ModelMesh();
  signPost(mesh, 2.75);
  plate(mesh, polygon(8, 0.4, 0.5), 2.4, -0.045, '#e8e6df');
  plate(mesh, polygon(8, 0.36, 0.5), 2.4, -0.05, '#b3161b');
  plate(mesh, polygon(8, 0.4, 0.5), 2.4, -0.038, '#8b8f90', true);
  for (const [x, y, w, h] of STOP_STROKES) {
    // Read from the back of the model, so left and right are swapped.
    const [left, right, low, high] = [-(x + w), -x, y, y + h];
    plate(mesh, [[left, low], [right, low], [right, high], [left, high]], 2.4, -0.055, '#e8e6df');
  }
  return mesh.geometry();
}

function crossingSign(): THREE.BufferGeometry {
  const mesh = new ModelMesh();
  const black = '#141414';
  signPost(mesh, 2.75);
  plate(mesh, polygon(4, 0.48, 0), 2.35, -0.045, black);
  plate(mesh, polygon(4, 0.445, 0), 2.35, -0.05, '#c8d418');
  plate(mesh, polygon(4, 0.48, 0), 2.35, -0.038, '#8b8f90', true);
  const figure = (outline: Array<[number, number]>) => plate(mesh, outline, 2.35, -0.055, black);
  figure(polygon(6, 0.05, 0, 0.02, 0.23));
  figure([[-0.045, -0.02], [0.05, -0.02], [0.06, 0.16], [-0.02, 0.16]]);
  figure([[-0.17, -0.22], [-0.11, -0.22], [0.02, -0.01], [-0.045, -0.01]]);
  figure([[0.08, -0.23], [0.14, -0.23], [0.05, 0], [-0.01, 0]]);
  figure([[0.04, 0.1], [0.14, 0.02], [0.16, 0.05], [0.05, 0.15]]);
  figure([[-0.15, 0.03], [-0.12, 0.01], [0, 0.11], [-0.01, 0.15]]);
  return mesh.geometry();
}

function bollard(): THREE.BufferGeometry {
  const mesh = new ModelMesh();
  const [yellow, black] = ['#d8a516', '#232323'];
  const ring = (y: number, color: string, radius = 0.11) => ({ at: [0, y, 0] as Point, radius, color });
  mesh.tube([ring(-0.4, CONCRETE_DARK), ring(0.3, yellow), ring(0.301, black), ring(0.5, black), ring(0.501, yellow), ring(0.8, yellow), ring(0.86, yellow, 0.07)], 8, yellow, true);
  return mesh.geometry();
}

export function buildFurnitureGeometry(kind: FurnitureKind, detail: 'near' | 'far' = 'near'): THREE.BufferGeometry {
  const near = detail === 'near';
  if (kind === 'pole' || kind === 'transformer') return utilityPole(kind === 'transformer', near);
  if (kind === 'lamp') return streetLamp(near);
  if (kind === 'stopSign') return stopSign();
  return kind === 'crossingSign' ? crossingSign() : bollard();
}

/** 0 by day, 1 at night; shared by everything here that lights up or goes dark. */
export type NightUniform = { value: number };

/** One material for all furniture. Lamp lenses, marked by aGlow, light up at night. */
export function createFurnitureMaterial(night: NightUniform): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
  material.name = 'roadside';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uNight: night }, POWER_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float aGlow;\nvarying float vGlow;${POWER_GLSL}`)
      // The whole lamp stands in one block, so ask at its foot.
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;\n#ifdef USE_INSTANCING\nif (aGlow > 0.0) vGlow *= powered(instanceMatrix[3].xz);\n#endif');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow * uNight * vec3(6.0, 4.3, 2.3);');
  };
  return material;
}

const WIRE_PARTS = 12;

/** A flat strip, stretched along each cable by the wire material. x runs 0 to 1, y is -1 or 1. */
export function createWireGeometry(capacity: number): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= WIRE_PARTS; i++) {
    positions.push(i / WIRE_PARTS, -1, 0, i / WIRE_PARTS, 1, 0);
    if (i < WIRE_PARTS) index.push(2 * i, 2 * i + 2, 2 * i + 1, 2 * i + 1, 2 * i + 2, 2 * i + 3);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  for (const name of ['aFrom', 'aTo']) {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attribute);
  }
  geometry.instanceCount = 0;
  return geometry;
}

/** Metres covered by one pixel at a given depth. `trackPixelSize` keeps the picture height up to date. */
export const PIXEL = `
uniform float uHeight;
float pixelAt(float depth) { return 2.0 * depth / (projectionMatrix[1][1] * uHeight); }`;

/**
 * Sagging cables that face the viewer. A cable thinner than a pixel is drawn one pixel wide and fainter
 * instead, so it neither flickers nor looks like a rope.
 */
export function createWireMaterial(night: NightUniform, range: number): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    name: 'roadside-wires',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uHeight: { value: 1080 }, uRange: { value: range } },
    vertexShader: `
#include <common>
#include <fog_pars_vertex>
attribute vec4 aFrom; // start, sag
attribute vec4 aTo;   // end, radius
uniform float uRange;
varying float vAcross;
varying float vHalf;
varying float vShare;
${PIXEL}
void main() {
  float t = position.x;
  vec3 span = aTo.xyz - aFrom.xyz;
  vec3 p = aFrom.xyz + span * t;
  p.y -= aFrom.w * 4.0 * t * (1.0 - t);
  span.y -= aFrom.w * 4.0 * (1.0 - 2.0 * t);
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  vec3 side = cross((modelViewMatrix * vec4(span, 0.0)).xyz, mvPosition.xyz);
  float size = length(side);
  side = size > 1e-5 ? side / size : vec3(0.0, 1.0, 0.0);
  float pixel = pixelAt(max(0.1, -mvPosition.z));
  float inPixels = aTo.w / pixel;
  vHalf = max(inPixels, 0.5) + 0.5;
  vAcross = position.y * vHalf;
  // A little stronger than the true share, because the eye picks out lines against the sky.
  vShare = pow(min(1.0, inPixels * 2.0), 0.7) * (1.0 - smoothstep(0.55, 1.0, length(mvPosition.xyz) / uRange));
  mvPosition.xyz += side * vAcross * pixel;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`,
    fragmentShader: `
#include <common>
#include <fog_pars_fragment>
uniform float uNight;
varying float vAcross;
varying float vHalf;
varying float vShare;
void main() {
  float alpha = clamp(vHalf - abs(vAcross), 0.0, 1.0) * vShare;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(mix(vec3(0.016, 0.017, 0.019), vec3(0.0015, 0.0018, 0.0025), uNight), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`,
  });
  material.uniforms.uNight = night;
  return material;
}

/** One square per lamp, drawn as a soft glow around the lens at night. */
export function createHaloGeometry(capacity: number): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const at = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  at.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aAt', at);
  geometry.instanceCount = 0;
  return geometry;
}

export function createHaloMaterial(night: NightUniform): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'roadside-halos',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uHeight: { value: 1080 }, uNight: night, ...POWER_UNIFORMS },
    vertexShader: `
attribute vec3 aAt;
varying vec2 vAt;
varying float vFade;
${PIXEL}
${POWER_GLSL}
void main() {
  vAt = position.xy;
  vec4 mvPosition = modelViewMatrix * vec4(aAt, 1.0);
  float depth = max(0.1, -mvPosition.z);
  // Pulled a little towards the viewer so that the lamp's own head does not cut it in half.
  mvPosition.xyz *= 1.0 - min(0.5, 0.6 / depth);
  float radius = 0.95;
  float shown = max(radius, 3.0 * pixelAt(depth));
  vFade = radius / shown * powered(aAt.xz);
  mvPosition.xy += position.xy * shown;
  gl_Position = projectionMatrix * mvPosition;
}`,
    fragmentShader: `
uniform float uNight;
varying vec2 vAt;
varying float vFade;
void main() {
  float d = length(vAt);
  float glow = exp(-d * d * 22.0) * 1.6 + 0.16 * pow(max(0.0, 1.0 - d), 2.0);
  gl_FragColor = vec4(vec3(1.0, 0.72, 0.38) * glow * uNight * vFade, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
}

/** Tell a material that measures in pixels how tall the picture is that it is being drawn into. */
export function trackPixelSize(mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>): void {
  const size = new THREE.Vector2();
  mesh.onBeforeRender = (renderer) => {
    const target = renderer.getRenderTarget();
    mesh.material.uniforms.uHeight.value = target ? target.height : renderer.getDrawingBufferSize(size).y;
    mesh.material.uniformsNeedUpdate = true;
  };
}
