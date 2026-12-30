import * as THREE from 'three';
import type { GroundPlanUniforms } from '../ground';
import { GROUND_PLAN_PARS } from '../groundPlan';
import { SURFACE_GLSL } from '../surfaces/paint';
import { createRandom } from './random';
import { PLANT_AIR, type PlantUniforms } from './shading';
import type { Site } from './site';

/**
 * Real blades of grass around the viewer. The ground is cut into squares that each hold a few hundred tufts. Where a
 * tuft stands is worked out here, and the graphics card asks the ground's own plan how much grass grows there and in
 * what colour, so the blades always match the painted ground below them.
 */

export interface TurfQuality {
  /** Blades reach this far, in metres. 0 leaves them out. */
  reachM: number;
  /** Tufts per square metre next to the viewer. */
  tuftsPerM2: number;
}

const SQUARE_M = 8;
/** Squares closer than this have all their tufts, and full blades. */
const CLOSE_M = 12;
/** Share of the tufts that squares farther away get. Each of their blades is wider. */
const SPARSE = 0.28;
/** Share of those that are still drawn at the end of the reach. */
const THINNEST = 0.4;
/** Time per frame for planting new squares. */
const WORK_MS = 2.5;
const LOWEST_M = 0.45;
/** Too steep for grass: metres up per metre along. */
const STEEPEST = 1.1;

/** What all squares take from the same tuft. */
const SHARED = ['foot', 'blade', 'normal'] as const;

/** Blades of one tuft: x and z of the foot, then the way it leans, its height and its share of full width. */
function tuftGeometry(blades: number, pieces: number, seed: number): THREE.BufferGeometry {
  const random = createRandom(seed);
  const foot: number[] = [];
  const blade: number[] = [];
  const index: number[] = [];
  for (let b = 0; b < blades; b++) {
    const turn = random() * Math.PI * 2;
    const away = Math.sqrt(random()) * 0.15;
    const x = Math.cos(turn) * away;
    const z = Math.sin(turn) * away;
    const lean = random() * Math.PI * 2;
    const tall = 0.55 + random() * 0.6;
    const tone = random();
    const first = foot.length / 4;
    for (let k = 0; k <= pieces; k++) {
      const up = k / pieces;
      for (const side of k === pieces ? [0] : [-1, 1]) {
        foot.push(x, z, side, up);
        blade.push(lean, tall, tone, random());
      }
    }
    for (let k = 0; k < pieces; k++) {
      const at = first + k * 2;
      index.push(at, at + 1, at + 2);
      if (k + 1 < pieces) index.push(at + 1, at + 3, at + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('foot', new THREE.Float32BufferAttribute(foot, 4));
  geometry.setAttribute('blade', new THREE.Float32BufferAttribute(blade, 4));
  // The shader works out its own normals, but without this three.js would shade every face flat.
  geometry.setAttribute('normal', new THREE.Int8BufferAttribute(new Int8Array((foot.length / 4) * 3), 3));
  geometry.setIndex(index);
  return geometry;
}

const VERTEX_PARS = /* glsl */ `
#include <common>
#define GROUND_READ(picture, uv) textureLod(picture, uv, 0.0)
attribute vec4 foot;
attribute vec4 blade;
attribute vec4 place;
attribute vec2 slope;
uniform vec3 uEye;
uniform float uTime;
uniform vec2 uWind;
uniform vec2 uGusts;
uniform float uTurfReach;
/** Width of a pixel at one metre from the viewer. */
uniform float uPixelAngle;
varying vec3 vTurf;
varying float vUp;
varying float vPlantHeight;
${PLANT_AIR}
${SURFACE_GLSL}
${GROUND_PLAN_PARS}`;

const VERTEX_NORMAL = /* glsl */ `
float turn = place.w * 6.2831853;
mat2 yaw = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
vec2 root = place.xz + yaw * foot.xy;
float away = distance(uEye, place.xyz);
float groundY = place.y + dot(yaw * foot.xy, slope);
vec3 groundUp = normalize(vec3(-slope.x, 1.0, -slope.y));
vec3 turfBend = vec3(0.0);
vec3 turfPoint = vec3(root.x, groundY - 0.4, root.y);
vec3 objectNormal = groundUp;
vTurf = vec3(0.0);
vUp = foot.w;
// Every tuft has its own limit, so the edge of the grass thins out instead of ending in a line.
float limit = uTurfReach * (0.55 + 0.45 * fract(place.w * 37.7));
float fade = 1.0 - smoothstep(limit * 0.72, limit, away);
if (fade > 0.0) {
  GroundPlan plan = groundPlan(place.xz, place.y, 1.0 - groundUp.y, 0.02, vec2(0.0), vec2(0.0));
  float lawnShare = plan.share[LAYER_LAWN];
  float meadowShare = plan.share[LAYER_MEADOW];
  float grows = lawnShare + meadowShare;
  // Under forest and in fields the rough grass is thinner, and it never stands on more than half a share of paving.
  float own = fract(place.w * 91.3 + blade.w * 0.13);
  float full = smoothstep(0.42 + 0.3 * own, 0.62 + 0.3 * own, grows) * fade;
  if (full > 0.0) {
    float rough = meadowShare / max(grows, 1e-3);
    float clump = GROUND_READ(uDetail, place.xz / 9.0).r;
    float tall = mix(0.075 + 0.045 * clump, 0.17 + 0.36 * clump * clump, rough) * blade.y * full;
    float width = mix(0.005, 0.0075, rough) * (WIDER);
    // Never thinner than a pixel, or far blades flicker.
    width = max(width, away * uPixelAngle * 0.62);
    float lean = blade.x + turn;
    vec2 way = vec2(cos(lean), sin(lean));
    float up = foot.w;
    float bow = mix(0.45, 0.65, rough) * (0.4 + blade.z * 0.9);
    PlantAir air = plantAir();
    float beat = sin(uTime * (2.6 + blade.z * 1.6) + place.x * 1.7 + place.z * 1.3 + blade.z * 6.0);
    vec2 push = air.along * min(1.0, pow(air.speed / 17.0, 1.1)) * (0.75 + 0.45 * beat);
    vec2 over = (way * bow + push) * tall * up * up;
    float drop = 1.0 - 0.32 * min(1.0, dot(over, over) / max(tall * tall, 1e-5));
    vec2 across = vec2(-way.y, way.x) * foot.z * width * (1.0 - up * 0.75);
    turfPoint = vec3(root.x + over.x + across.x, groundY - 0.006 + tall * up * drop, root.y + over.y + across.y);
    turfBend = vec3(push.x, 0.0, push.y) * tall * up * up;
    // Mostly the light of the ground below, so that a lawn shades like one surface, with a glint on each blade.
    objectNormal = normalize(groundUp * 1.5 + vec3(way.x, 0.25, way.y) * (0.35 + 0.5 * up));
    vec3 tone = mix(plan.lawn, plan.meadow, rough);
    vec3 dry = srgb(176.0, 158.0, 104.0);
    tone = mix(tone, dry, step(mix(0.95, 0.8, rough), blade.z) * 0.8);
    tone *= mix(vec3(0.78, 0.86, 0.72), vec3(1.2, 1.14, 1.0), blade.w * 0.6 + 0.4 * clump);
    vTurf = tone * (1.0 + 0.25 * air.gust * smoothstep(3.0, 14.0, length(uWind)));
  }
}`;

function swap(source: string, chunk: string, replacement: string): string {
  if (!source.includes(chunk)) throw new Error(`turf shader: three.js no longer has ${chunk}`);
  return source.replace(chunk, () => replacement);
}

export interface TurfUniforms {
  uTurfReach: THREE.IUniform<number>;
  uPixelAngle: THREE.IUniform<number>;
}

export function createTurfMaterial(ground: GroundPlanUniforms, plants: PlantUniforms, turf: TurfUniforms, close: boolean): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0, side: THREE.DoubleSide });
  material.name = `turf-${close ? 'close' : 'far'}`;
  material.onBeforeCompile = (shader) => {
    const { uEye, uTime, uWind, uGusts } = plants;
    Object.assign(shader.uniforms, ground, turf, { uEye, uTime, uWind, uGusts });
    let vertex = swap(shader.vertexShader, '#include <common>', VERTEX_PARS);
    vertex = swap(vertex, '#include <beginnormal_vertex>', VERTEX_NORMAL.replace('WIDER', close ? '1.0' : '2.3'));
    vertex = swap(vertex, '#include <begin_vertex>', 'vec3 transformed = turfPoint;');
    // Shadows are drawn once and not in every frame, so look them up where the blade stands without wind.
    vertex = swap(vertex, '#include <worldpos_vertex>', '#include <worldpos_vertex>\n#if defined(USE_SHADOWMAP)\n  worldPosition.xyz -= turfBend;\n#endif');
    shader.vertexShader = swap(vertex, '#include <fog_vertex>', '#include <fog_vertex>\nvPlantHeight = place.y;');
    let fragment = swap(shader.fragmentShader, '#include <common>', '#include <common>\nvarying vec3 vTurf;\nvarying float vUp;\nvarying float vPlantHeight;');
    // Little light reaches the foot of a blade.
    fragment = swap(fragment, '#include <color_fragment>', 'diffuseColor.rgb = vTurf * mix(0.5, 1.28, smoothstep(0.0, 0.85, vUp));');
    fragment = swap(fragment, '#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
    fragment = swap(fragment, '#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColorBlended *= 0.55 * vUp;');
    // Sunlight shines through thin blades when the sun stands behind them.
    fragment = swap(fragment, '#include <lights_fragment_end>', /* glsl */ `
      #include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        float through = pow(saturate(dot(-normalize(vViewPosition), directionalLights[0].direction)), 3.0);
        reflectedLight.directDiffuse += directionalLights[0].color * BRDF_Lambert(material.diffuseColor) * vec3(1.05, 1.0, 0.4) * through * vUp * 0.5;
      #endif`);
    shader.fragmentShader = swap(fragment, '#include <fog_fragment>', /* glsl */ `
      #ifdef USE_FOG
        float turfFog = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, clamp(turfFog * exp(-0.00055 * max(vPlantHeight, 0.0)), 0.0, 0.88));
      #endif`);
  };
  material.customProgramCacheKey = () => `floodtrace-${material.name}`;
  return material;
}

/** Where the tufts of one square stand: x, y, z and a random turn, and the slope of the ground along x and z. */
export interface TurfSquare {
  place: Float32Array;
  slope: Float32Array;
  count: number;
}

/** Tufts of one square, in random order, so that any first part of them covers the whole square evenly. */
export function plantSquare(site: Site, minX: number, minZ: number, size: number, tufts: number): TurfSquare {
  const { ground } = site;
  const bed = ground.city?.header.bedMask ?? Infinity;
  const random = createRandom(Math.imul(Math.round(minX) + 40_013, 73_856_093) ^ Math.imul(Math.round(minZ) + 9_001, 19_349_663));
  // Heights on a coarse grid are enough within one square, and far quicker than asking for each tuft.
  const STEPS = 8;
  const heights = new Float32Array((STEPS + 1) ** 2);
  for (let row = 0; row <= STEPS; row++) {
    for (let col = 0; col <= STEPS; col++) heights[row * (STEPS + 1) + col] = ground.sample(minX + (col / STEPS) * size, minZ + (row / STEPS) * size);
  }
  const place = new Float32Array(tufts * 4);
  const slope = new Float32Array(tufts * 2);
  let count = 0;
  const side = Math.ceil(Math.sqrt(tufts));
  const cells = Array.from({ length: side * side }, (_, i) => i);
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [cells[i], cells[j]] = [cells[j]!, cells[i]!];
  }
  for (let i = 0; i < tufts; i++) {
    const cell = cells[i]!;
    const u = ((cell % side) + random()) / side;
    const v = (Math.floor(cell / side) + random()) / side;
    const turn = random();
    const col = Math.min(STEPS - 1, Math.floor(u * STEPS));
    const row = Math.min(STEPS - 1, Math.floor(v * STEPS));
    const fx = u * STEPS - col;
    const fz = v * STEPS - row;
    const at = row * (STEPS + 1) + col;
    const [a, b, c, d] = [heights[at]!, heights[at + 1]!, heights[at + STEPS + 1]!, heights[at + STEPS + 2]!];
    const y = (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
    if (y < LOWEST_M) continue;
    const step = size / STEPS;
    const sx = ((b - a) * (1 - fz) + (d - c) * fz) / step;
    const sz = ((c - a) * (1 - fx) + (d - b) * fx) / step;
    if (Math.hypot(sx, sz) > STEEPEST) continue;
    const x = minX + u * size;
    const z = minZ + v * size;
    if (ground.channelAt(x, z) >= bed || site.inBuilding(x, z) || site.paved(x, z)) continue;
    place.set([x, y, z, turn], count * 4);
    slope.set([sx, sz], count * 2);
    count++;
  }
  return { place, slope, count };
}

interface PlantedSquare {
  mesh?: THREE.Mesh<THREE.InstancedBufferGeometry>;
  dense: boolean;
  count: number;
  minX: number;
  minZ: number;
}

/** The grass around the viewer, square by square. */
export class Turf {
  readonly group = new THREE.Group();
  private readonly squares = new Map<string, PlantedSquare>();
  private readonly shapes: Record<'close' | 'far', THREE.BufferGeometry>;
  private readonly materials: Record<'close' | 'far', THREE.MeshStandardMaterial>;
  private readonly uniforms: TurfUniforms;

  constructor(private readonly site: Site, private readonly quality: TurfQuality, ground: GroundPlanUniforms, plants: PlantUniforms) {
    this.group.name = 'turf';
    this.uniforms = { uTurfReach: { value: quality.reachM }, uPixelAngle: { value: 0.001 } };
    this.shapes = { close: tuftGeometry(14, 3, 5), far: tuftGeometry(8, 2, 9) };
    this.materials = {
      close: createTurfMaterial(ground, plants, this.uniforms, true),
      far: createTurfMaterial(ground, plants, this.uniforms, false),
    };
  }

  get drawn(): number {
    let total = 0;
    for (const { mesh } of this.squares.values()) if (mesh) total += mesh.geometry.instanceCount;
    return total;
  }

  private release(square: PlantedSquare): void {
    if (!square.mesh) return;
    this.group.remove(square.mesh);
    const { geometry } = square.mesh;
    // The blades belong to all squares; only the places are this one's own.
    geometry.index = null;
    for (const name of SHARED) geometry.deleteAttribute(name);
    geometry.dispose();
  }

  private plant(minX: number, minZ: number, dense: boolean): PlantedSquare {
    const tufts = Math.round(SQUARE_M * SQUARE_M * this.quality.tuftsPerM2 * (dense ? 1 : SPARSE));
    const { place, slope, count } = plantSquare(this.site, minX, minZ, SQUARE_M, tufts);
    const square: PlantedSquare = { dense, count, minX, minZ };
    if (count === 0) return square;
    const shape = this.shapes[dense ? 'close' : 'far'];
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = shape.index;
    for (const name of SHARED) geometry.setAttribute(name, shape.getAttribute(name));
    geometry.setAttribute('place', new THREE.InstancedBufferAttribute(place.slice(0, count * 4), 4));
    geometry.setAttribute('slope', new THREE.InstancedBufferAttribute(slope.slice(0, count * 2), 2));
    geometry.instanceCount = count;
    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < count; i++) {
      low = Math.min(low, place[i * 4 + 1]!);
      high = Math.max(high, place[i * 4 + 1]!);
    }
    geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(minX + SQUARE_M / 2, (low + high) / 2, minZ + SQUARE_M / 2),
      Math.hypot(SQUARE_M, SQUARE_M, high - low) / 2 + 1,
    );
    const mesh = new THREE.Mesh(geometry, this.materials[dense ? 'close' : 'far']);
    mesh.name = 'turf-square';
    mesh.receiveShadow = true;
    this.group.add(mesh);
    square.mesh = mesh;
    return square;
  }

  update(eye: THREE.Vector3, camera: THREE.Camera, screenHeight: number, hurry: boolean): void {
    const { reachM } = this.quality;
    if (camera instanceof THREE.PerspectiveCamera) {
      this.uniforms.uPixelAngle.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / Math.max(1, screenHeight);
    }
    const above = Math.max(0, eye.y - this.site.ground.sample(eye.x, eye.z));
    const flat = Math.sqrt(Math.max(0, reachM ** 2 - above ** 2));
    this.group.visible = flat > 0;
    const distance = (minX: number, minZ: number) =>
      Math.hypot(Math.max(minX - eye.x, 0, eye.x - minX - SQUARE_M), Math.max(minZ - eye.z, 0, eye.z - minZ - SQUARE_M));
    for (const [key, square] of this.squares) {
      if (distance(square.minX, square.minZ) <= flat + SQUARE_M) continue;
      this.release(square);
      this.squares.delete(key);
    }
    if (flat <= 0) return;
    const wanted: Array<[away: number, cx: number, cz: number, dense: boolean]> = [];
    const range = Math.ceil(flat / SQUARE_M);
    const ex = Math.floor(eye.x / SQUARE_M);
    const ez = Math.floor(eye.z / SQUARE_M);
    for (let cx = ex - range; cx <= ex + range; cx++) {
      for (let cz = ez - range; cz <= ez + range; cz++) {
        const away = distance(cx * SQUARE_M, cz * SQUARE_M);
        if (away > flat) continue;
        const nearest = Math.hypot(away, above);
        const known = this.squares.get(`${cx},${cz}`);
        // A square keeps its blades a little longer than it takes to get them, so that small steps do not swap them.
        const dense = nearest < (known?.dense ? CLOSE_M + 4 : CLOSE_M);
        if (known?.dense === dense) continue;
        wanted.push([away, cx, cz, dense]);
      }
    }
    this.plantAll(wanted, hurry);
    // Tufts are in random order, so drawing only the first ones thins the grass evenly.
    for (const { mesh, dense, count, minX, minZ } of this.squares.values()) {
      if (!mesh || dense) continue;
      const share = Math.min(1, Math.max(0, Math.hypot(distance(minX, minZ), above) - CLOSE_M) / (reachM - CLOSE_M));
      mesh.geometry.instanceCount = Math.ceil(count * (1 - (1 - THINNEST) * share));
    }
  }

  private plantAll(wanted: Array<[away: number, cx: number, cz: number, dense: boolean]>, hurry: boolean): void {
    if (wanted.length === 0) return;
    wanted.sort((a, b) => a[0] - b[0]);
    const until = performance.now() + (hurry ? Infinity : WORK_MS);
    for (const [, cx, cz, dense] of wanted) {
      const key = `${cx},${cz}`;
      const old = this.squares.get(key);
      const next = this.plant(cx * SQUARE_M, cz * SQUARE_M, dense);
      if (old) this.release(old);
      this.squares.set(key, next);
      if (performance.now() > until) break;
    }
  }
}
