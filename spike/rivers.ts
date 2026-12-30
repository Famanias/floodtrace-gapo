import * as THREE from 'three';
import type { Ground } from '../src/geo/ground';
import { CITY_WATER_STRIDE, citySampleScene } from '../src/geo/ground';
import { BEHIND_ROADS } from './ground';
import { riverCurrents } from './riverFlow';

const TILE_SAMPLES = 256;

const VERTEX_SHADER = `
  attribute float aDepth;
  attribute vec2 aFlow;
  attribute vec3 aStream;
  attribute float aBay;
  varying float vDepth;
  varying float vBay;
  varying vec2 vFlow;
  varying vec3 vStream;
  varying vec3 vWorldPosition;
  void main() {
    vDepth = aDepth;
    vFlow = aFlow;
    vStream = aStream;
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
  varying vec2 vFlow; // metres per second
  varying vec3 vStream; // seconds down the river, metres across it, and how well both follow the current
  varying vec3 vWorldPosition;

  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  /** Smooth value noise in x and its slope in yz. */
  vec3 noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = p - i;
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    float k = a - b - c + d;
    return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * vec2(b - a + k * u.y, c - a + k * u.x));
  }

  /**
   * Streaks that drift down the river: height around 0 in x, slope in the world in yz, and in w how far they show.
   * At the speed of the river one takes \`seconds\` to pass, and it is \`width\` metres across. They stand out while
   * they span a few pixels, and fade before they get finer than that or when smaller ones take over closer up.
   * \`pace\` speeds up the drift, the wide ones most, because the true one is hard to notice, and invisible from
   * high up.
   */
  vec4 streaks(float seconds, float width, float pace, vec2 footprint, vec2 along, float speed) {
    float size = max(footprint.x / seconds, footprint.y / width);
    float shown = smoothstep(0.03, 0.09, size) * (1.0 - smoothstep(0.22, 0.6, size));
    if (shown < 0.004) return vec4(0.0);
    vec2 at = vec2((vStream.x - uTime * pace) / seconds, vStream.y / width);
    vec3 broad = noise(at + width * 7.31);
    vec3 fine = noise(at * vec2(1.9, 2.3) + 41.7);
    float height = broad.x * 0.62 + fine.x * 0.38 - 0.5;
    vec2 rise = broad.yz * 0.62 + fine.yz * 0.38 * vec2(1.9, 2.3);
    vec2 slope = along * rise.x / (speed * seconds) + vec2(-along.y, along.x) * rise.y / width;
    return vec4(height, slope * width, 1.0) * shown;
  }

  void main() {
    vec2 p = vWorldPosition.xz;
    float speed = length(vFlow);
    // Ponds have no current. Only the wind stirs them.
    float moving = smoothstep(0.03, 0.15, speed);
    vec2 along = speed > 0.001 ? vFlow / speed : vec2(0.0, 1.0);
    float pixel = max(length(dFdx(p)), length(dFdy(p)));
    // Pixel size in stream coordinates. It is huge where the pattern is cut, which hides the cut.
    vec2 footprint = max(abs(dFdx(vStream.xy)), abs(dFdy(vStream.xy)));

    // Small ripples ride the current, half as fast again so that it is easy to see. Two copies fade in and out in
    // turn, so they never stretch.
    vec2 slope = vec2(0.0);
    float close = 1.0 - smoothstep(0.12, 0.5, pixel);
    if (close > 0.0) {
      vec2 carry = moving > 0.0 ? vFlow : vec2(0.12, 0.07);
      for (int copy = 0; copy < 2; copy += 1) {
        float phase = fract(uTime * 0.45 + float(copy) * 0.5);
        float weight = 1.0 - abs(phase * 2.0 - 1.0);
        vec2 q = p - carry * (phase - 0.5) / 0.3 + float(copy) * 31.7;
        slope += weight * noise(q * 1.3).yz * 0.075 * close;
        slope += weight * noise(q * 4.3).yz * 0.035 * (1.0 - smoothstep(0.03, 0.12, pixel));
      }
    }

    float streak = 0.0;
    float froth = 0.0;
    if (moving > 0.0) {
      float reach = max(speed, 0.1);
      vec4 a = streaks(3.5, 0.55, 2.1, footprint, along, reach);
      vec4 b = streaks(11.0, 1.7, 6.0, footprint, along, reach);
      vec4 c = streaks(34.0, 4.6, 13.5, footprint, along, reach);
      vec4 d = streaks(110.0, 12.0, 33.0, footprint, along, reach);
      vec4 sum = a + b + c + d;
      float shown = max(1.0, sum.w);
      float follows = moving * vStream.z;
      streak = sum.x / shown * follows;
      slope += (a.yz * 0.10 + b.yz * 0.07 + c.yz * 0.03) * follows;
      // Broken water where the river runs fast.
      froth = smoothstep(0.17, 0.33, streak) * smoothstep(0.75, 1.7, speed) * min(1.0, sum.w);
    }
    vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));

    // Dark green, silty water that hides the bed within about a metre.
    float murk = 1.0 - exp(-2.2 * max(vDepth, 0.0));
    // The lowest reaches lie just above the sea sheet, whose bright shallows would shine through at the banks. The sheet
    // stays solid even where it runs under a bank, because on slopes that face away the ground is drawn a little back.
    float overSea = 1.0 - smoothstep(0.1, 0.4, vWorldPosition.y);
    float cover = mix(murk, 1.0, overSea);
    vec3 day = mix(vec3(0.060, 0.066, 0.042), vec3(0.010, 0.024, 0.017), smoothstep(0.0, 1.2, vDepth));
    day *= 0.92 + 0.16 * noise(p * 0.035).x;
    vec3 body = mix(day, vec3(0.012, 0.020, 0.026), uNightFactor) * (1.0 + 0.9 * streak);

    vec3 viewDir = normalize(cameraPosition - vWorldPosition);
    float ndotv = max(dot(n, viewDir), 0.0);
    float fresnel = 0.03 + 0.97 * pow(1.0 - ndotv, 5.0);
    vec3 reflected = reflect(-viewDir, n);
    vec3 sky = mix(uSkyHorizon, uSkyZenith, smoothstep(0.0, 0.55, max(reflected.y, 0.0)));
    // Buildings and trees along the banks hide much of the bright sky low on the horizon.
    sky *= mix(0.45, 1.0, smoothstep(0.0, 0.5, max(reflected.y, 0.0)));
    // Seen from low down the sky covers the water, and rougher streaks dim it.
    sky *= 1.0 + 0.6 * streak;
    vec3 color = mix(body, sky, clamp(fresnel * 0.8, 0.02, 0.85));
    // Smooth water between the ripples mirrors more of the sky, which is what shows a current from above.
    float sheen = smoothstep(0.02, 0.30, streak);
    color = mix(color, uSkyHorizon, sheen * 0.10);
    color = mix(color, mix(vec3(0.62, 0.66, 0.62), uSkyHorizon, 0.5) * mix(1.0, 0.25, uNightFactor), froth * 0.45);
    // At night the sky is as dark as the water, so the streaks need some contrast of their own.
    color *= 1.0 + 0.5 * streak * uNightFactor;

    vec3 sun = normalize(uSunDir);
    float glint = pow(max(dot(n, normalize(sun + viewDir)), 0.0), 220.0);
    color += uSunColor * glint * 1.1 * smoothstep(-0.04, 0.08, sun.y);

    float dist = length(cameraPosition - vWorldPosition);
    float fog = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    color = mix(color, uSkyHorizon, clamp(fog, 0.0, 0.88));
    // At the mouth the river thins out over the sea surface drawn below it.
    float plume = 1.0 - smoothstep(0.05, 1.0, vBay + 0.25 * (noise(p * 0.03).x - 0.5) * step(0.001, vBay));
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

  const { velocity, stream, trust } = riverCurrents(water, header.cellSize);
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
    const streams: number[] = [];
    const bays: number[] = [];
    const index = triangles.map((v) => {
      let id = local.get(v);
      if (id === undefined) {
        id = local.size;
        local.set(v, id);
        const [col, row, level, , , , bay] = water.subarray(v * CITY_WATER_STRIDE, (v + 1) * CITY_WATER_STRIDE);
        const [x, z] = citySampleScene(ground.grid, header, row, col);
        positions.push(x, level, z);
        depths.push(level - bed[v]);
        flows.push(velocity[v * 2], velocity[v * 2 + 1]);
        streams.push(stream[v * 2], stream[v * 2 + 1], trust[v]);
        bays.push(bay);
      }
      return id;
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
    geometry.setAttribute('aFlow', new THREE.Float32BufferAttribute(flows, 2));
    geometry.setAttribute('aStream', new THREE.Float32BufferAttribute(streams, 3));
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
