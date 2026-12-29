import * as THREE from 'three';
import type { Ground } from '../src/geo/ground';
import { CITY_WATER_STRIDE, citySampleScene } from '../src/geo/ground';
import { BEHIND_ROADS } from './ground';

const TILE_SAMPLES = 256;

const VERTEX_SHADER = `
  attribute float aDepth;
  attribute vec2 aFlow;
  attribute float aBay;
  varying float vDepth;
  varying float vBay;
  varying vec2 vFlow;
  varying vec3 vWorldPosition;
  void main() {
    vDepth = aDepth;
    vFlow = aFlow;
    vBay = aBay;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorldPosition = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const FRAGMENT_SHADER = `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSkyZenith;
  uniform float uNightFactor;
  uniform float uFogDensity;
  varying float vDepth;
  varying float vBay;
  varying vec2 vFlow;
  varying vec3 vWorldPosition;

  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float ripples(vec2 p) {
    return noise(p * 0.55) * 0.55 + noise(p * 1.6 + 7.3) * 0.30 + noise(p * 4.1 + 2.9) * 0.15;
  }

  void main() {
    vec2 p = vWorldPosition.xz;
    float speed = length(vFlow);
    vec2 flow = speed > 0.001 ? vFlow / speed : vec2(0.0, 1.0);

    // Carry the ripples downstream in two overlapping phases, so the pattern never visibly resets.
    float t = uTime * 0.12;
    float phaseA = fract(t);
    float phaseB = fract(t + 0.5);
    float blend = abs(phaseA * 2.0 - 1.0);
    vec2 a = p - flow * phaseA * 7.0;
    vec2 b = p - flow * phaseB * 7.0 + 31.7;
    float e = 0.35;
    float h0 = mix(ripples(a), ripples(b), blend);
    float hx = mix(ripples(a + vec2(e, 0.0)), ripples(b + vec2(e, 0.0)), blend);
    float hz = mix(ripples(a + vec2(0.0, e)), ripples(b + vec2(0.0, e)), blend);
    float pixel = max(fwidth(p.x), fwidth(p.y));
    float detail = 1.0 - smoothstep(0.4, 2.5, pixel);
    vec3 n = normalize(vec3((h0 - hx) * 0.55 * detail, 1.0, (h0 - hz) * 0.55 * detail));

    // Dark green, silty water that hides the bed within about a metre.
    float murk = 1.0 - exp(-2.2 * max(vDepth, 0.0));
    // The lowest reaches lie just above the sea sheet, whose bright shallows would shine through at the banks. The sheet
    // stays solid even where it runs under a bank, because on slopes that face away the ground is drawn a little back.
    float overSea = 1.0 - smoothstep(0.1, 0.4, vWorldPosition.y);
    float cover = mix(murk, 1.0, overSea);
    vec3 day = mix(vec3(0.060, 0.066, 0.042), vec3(0.010, 0.024, 0.017), smoothstep(0.0, 1.2, vDepth));
    day *= 0.92 + 0.16 * noise(p * 0.035);
    vec3 body = mix(day, vec3(0.012, 0.020, 0.026), uNightFactor);

    vec3 viewDir = normalize(cameraPosition - vWorldPosition);
    float ndotv = max(dot(n, viewDir), 0.0);
    float fresnel = 0.03 + 0.97 * pow(1.0 - ndotv, 5.0);
    vec3 reflected = reflect(-viewDir, n);
    vec3 sky = mix(uSkyHorizon, uSkyZenith, smoothstep(0.0, 0.55, max(reflected.y, 0.0)));
    // Buildings and trees along the banks hide much of the bright sky low on the horizon.
    sky *= mix(0.45, 1.0, smoothstep(0.0, 0.5, max(reflected.y, 0.0)));
    vec3 color = mix(body, sky, clamp(fresnel * 0.8, 0.02, 0.85));

    vec3 sun = normalize(uSunDir);
    float glint = pow(max(dot(n, normalize(sun + viewDir)), 0.0), 220.0);
    color += uSunColor * glint * 1.1 * smoothstep(-0.04, 0.08, sun.y);

    float dist = length(cameraPosition - vWorldPosition);
    float fog = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    color = mix(color, uSkyHorizon, clamp(fog, 0.0, 0.88));
    // At the mouth the river thins out over the sea surface drawn below it.
    float plume = 1.0 - smoothstep(0.05, 1.0, vBay + 0.25 * (noise(p * 0.03) - 0.5) * step(0.001, vBay));
    gl_FragColor = vec4(color, clamp(cover, fresnel * 0.5, mix(0.97, 1.0, overSea)) * plume);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Triangles for the low-water surface, one geometry per tile. */
export function buildRiverGeometries(ground: Ground, water: Float32Array): THREE.BufferGeometry[] {
  if (!ground.city) return [];
  const { header, heights } = ground.city;
  const { size } = header;
  // River mouths outside the square have columns and rows below 0 or past the last one.
  const key = (row: number, col: number) => (row + 0x8000) * 0x10000 + col + 0x8000;
  const slot = new Map<number, number>();
  const count = water.length / CITY_WATER_STRIDE;
  const bed = new Float32Array(count);
  for (let v = 0; v < count; v++) {
    const col = water[v * CITY_WATER_STRIDE];
    const row = water[v * CITY_WATER_STRIDE + 1];
    slot.set(key(row, col), v);
    const inside = col >= 0 && row >= 0 && col < size && row < size;
    bed[v] = inside ? heights[row * size + col] : ground.sample(...citySampleScene(ground.grid, header, row, col));
  }

  const tiles = new Map<number, number[]>();
  for (let v = 0; v < count; v++) {
    const col = water[v * CITY_WATER_STRIDE];
    const row = water[v * CITY_WATER_STRIDE + 1];
    const nw = v;
    const sw = slot.get(key(row + 1, col));
    const ne = slot.get(key(row, col + 1));
    const se = slot.get(key(row + 1, col + 1));
    if (sw === undefined || ne === undefined || se === undefined) continue;
    const corners = [nw, sw, ne, se];
    // Skip squares that lie wholly under the banks.
    if (corners.every((k) => bed[k] > water[k * CITY_WATER_STRIDE + 2])) continue;
    const tile = Math.floor(row / TILE_SAMPLES) * 1000 + Math.floor(col / TILE_SAMPLES);
    let quads = tiles.get(tile);
    if (!quads) tiles.set(tile, (quads = []));
    // Split along the deeper diagonal, so a narrow ditch is not cut by a line from bank to bank.
    const [hNw, hSw, hNe, hSe] = corners.map((k) => bed[k]);
    if (hNw + hSe < hNe + hSw) quads.push(nw, sw, se, nw, se, ne);
    else quads.push(nw, sw, ne, ne, sw, se);
  }

  return [...tiles.values()].map((triangles) => {
    const local = new Map<number, number>();
    const positions: number[] = [];
    const depths: number[] = [];
    const flows: number[] = [];
    const bays: number[] = [];
    const index = triangles.map((v) => {
      let id = local.get(v);
      if (id === undefined) {
        id = local.size;
        local.set(v, id);
        const [col, row, level, , flowX, flowZ, bay] = water.subarray(v * CITY_WATER_STRIDE, (v + 1) * CITY_WATER_STRIDE);
        const [x, z] = citySampleScene(ground.grid, header, row, col);
        positions.push(x, level, z);
        depths.push(level - bed[v]);
        flows.push(flowX, flowZ);
        bays.push(bay);
      }
      return id;
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
    geometry.setAttribute('aFlow', new THREE.Float32BufferAttribute(flows, 2));
    geometry.setAttribute('aBay', new THREE.Float32BufferAttribute(bays, 1));
    geometry.setIndex(index);
    geometry.computeBoundingSphere();
    return geometry;
  });
}

/**
 * The rivers at low water. The sheet runs a little way under the banks, so the ground draws the water's edge.
 * The uniforms share the names of the sea's, so updateSeaAtmosphere() also lights the rivers.
 */
export function createRivers(ground: Ground, water?: Float32Array): THREE.Group {
  const group = new THREE.Group();
  group.name = 'rivers';
  if (!water) return group;
  const material = new THREE.ShaderMaterial({
    transparent: true,
    // Win against the sea plane, which lies a few centimetres lower around the mouth.
    polygonOffset: true,
    polygonOffsetFactor: BEHIND_ROADS.polygonOffsetFactor - 1,
    polygonOffsetUnits: BEHIND_ROADS.polygonOffsetUnits - 4,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, -0.5).normalize() },
      uSunColor: { value: new THREE.Color('#fff5e6') },
      uSkyHorizon: { value: new THREE.Color('#b8cde0') },
      uSkyZenith: { value: new THREE.Color('#4d83c4') },
      uNightFactor: { value: 0 },
      uFogDensity: { value: 1.2e-5 },
    },
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
  });
  for (const geometry of buildRiverGeometries(ground, water)) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'river';
    group.add(mesh);
  }
  return group;
}

/** The mesh that carries the shared river material, for per-frame uniform updates. */
export function riverSurface(rivers: THREE.Group): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | undefined {
  return rivers.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | undefined;
}
