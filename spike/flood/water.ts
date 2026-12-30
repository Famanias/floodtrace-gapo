import * as THREE from 'three';
import type { Ground } from '../../src/geo/ground';
import { sceneToGrid } from '../../src/geo/grid';
import type { FloodCells } from '../../src/hydrology/floodRun';
import type { AtmosphereState } from '../atmosphere';
import { buildWaterMesh, flowVectors, waterLevels } from './surface';

/** Depth classes a person can picture, shallowest first. `fromM` is the shallow edge of each class. */
export const DEPTH_CLASSES = [
  { fromM: 0, label: 'Ankle', color: '#cce3fd' },
  { fromM: 0.25, label: 'Knee', color: '#86b6ef' },
  { fromM: 0.5, label: 'Waist', color: '#3987e5' },
  { fromM: 1, label: 'Chest', color: '#1c5cab' },
  { fromM: 1.5, label: 'Over head', color: '#0d366b' },
] as const;

const VERTEX_SHADER = `
  attribute float aLevelA;
  attribute float aLevelB;
  attribute vec2 aFlowA;
  attribute vec2 aFlowB;
  attribute float aStrength;
  uniform float uMix;
  varying vec3 vWorld;
  varying vec2 vFlow;
  varying float vStrength;
  void main() {
    vWorld = vec3(position.x, mix(aLevelA, aLevelB, uMix), position.z);
    vFlow = mix(aFlowA, aFlowB, uMix);
    vStrength = aStrength;
    // Road surfaces are modelled up to 24 cm above the ground, so draw the water that much higher or streets look dry.
    vec4 view = viewMatrix * vec4(vWorld.x, vWorld.y + 0.24, vWorld.z, 1.0);
    // Distant ground is drawn with fewer triangles, so pull the water slightly forward along the line of sight.
    view.xyz *= 1.0 - min(0.0006, 1.5 / max(1.0, -view.z));
    gl_Position = projectionMatrix * view;
  }
`;

const FRAGMENT_SHADER = `
  uniform sampler2D uCoarse;
  uniform vec4 uCoarseRect;
  uniform sampler2D uFine;
  uniform vec4 uFineRect;
  uniform float uTime;
  uniform float uMud;
  uniform float uRain;
  uniform float uDepthColours;
  uniform vec3 uClassColour[5];
  uniform vec3 uLight;
  uniform vec3 uSunDir;
  uniform vec3 uSunLight;
  uniform vec3 uHorizon;
  uniform vec3 uZenith;
  uniform float uFogDensity;
  varying vec3 vWorld;
  varying vec2 vFlow;
  varying float vStrength;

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

  float groundAt(vec2 p) {
    vec2 fine = (p - uFineRect.xy) * uFineRect.zw;
    if (uFineRect.z > 0.0 && fine.x > 0.0 && fine.y > 0.0 && fine.x < 1.0 && fine.y < 1.0) return texture2D(uFine, fine).r;
    return texture2D(uCoarse, (p - uCoarseRect.xy) * uCoarseRect.zw).r;
  }

  /** Fades a pattern out before it gets smaller than a pixel. */
  float visible(float pixel, float wavelength) {
    return 1.0 - smoothstep(0.15, 0.5, pixel / wavelength);
  }

  /**
   * Streaks \`width\` metres across that lie along the current and ride it, from about -0.5 to 0.5 in x, and how far they
   * show in y. They are noise smeared along the flow, which keeps them straight where the current changes direction.
   * A \`pace\` above 1 speeds up the wide ones, because from high up the true drift is too slow to see.
   */
  vec2 streaks(vec2 p, float width, float seconds, float pace, float pixel, vec2 along) {
    float size = pixel / width;
    float shown = smoothstep(0.03, 0.09, size) * (1.0 - smoothstep(0.22, 0.6, size));
    if (shown < 0.004) return vec2(0.0);
    float height = 0.0;
    for (int copy = 0; copy < 2; copy += 1) {
      float phase = fract(uTime / seconds + float(copy) * 0.5);
      float weight = 1.0 - abs(phase * 2.0 - 1.0);
      vec2 q = p - vFlow * pace * (phase - 0.5) * seconds + (float(copy) + floor(uTime / seconds + float(copy) * 0.5)) * 37.0;
      for (int tap = -2; tap <= 2; tap += 1) height += weight * noise(q / width + along * float(tap) * 1.1).x * 0.2;
    }
    return vec2((height - 0.5) * 2.0, 1.0) * shown;
  }

  /** Slope of one layer of rings spreading from raindrops. */
  vec2 rainRings(vec2 p, float size, float speed) {
    vec2 cell = floor(p / size);
    float seed = hash(cell);
    float age = fract(uTime * speed + seed);
    vec2 middle = (cell + 0.3 + 0.4 * vec2(hash(cell + 17.0 + floor(uTime * speed + seed)), hash(cell + 41.0))) * size;
    vec2 away = p - middle;
    float distance = length(away);
    float ring = age * size * 0.45;
    float wave = sin((distance - ring) * 40.0 / size) * exp(-abs(distance - ring) * 14.0 / size) * (1.0 - age);
    return away / max(distance, 0.001) * wave;
  }

  void main() {
    float depth = vWorld.y - groundAt(vWorld.xz);
    if (depth < 0.02) discard;

    vec2 p = vWorld.xz;
    float pixel = max(length(dFdx(p)), length(dFdy(p)));
    float speed = length(vFlow);
    vec3 toCamera = cameraPosition - vWorld;
    float cameraDistance = length(toCamera);
    vec3 viewDir = toCamera / cameraDistance;

    // Ripples ride the current. Two copies fade in and out in turn, so the pattern never stretches.
    vec2 slope = vec2(0.0);
    for (int copy = 0; copy < 2; copy += 1) {
      float phase = fract(uTime * 0.25 + float(copy) * 0.5);
      float weight = 1.0 - abs(phase * 2.0 - 1.0);
      vec2 q = p - vFlow * (phase - 0.5) * 4.0 + float(copy) * 37.0;
      slope += weight * noise(q * 0.09).yz * 0.030 * visible(pixel, 11.0);
      slope += weight * noise(q * 0.41).yz * (0.020 + 0.030 * speed) * visible(pixel, 2.4);
      slope += weight * noise(q * 1.7).yz * (0.012 + 0.030 * speed) * visible(pixel, 0.6);
    }
    float streak = 0.0;
    float moving = smoothstep(0.12, 0.9, speed);
    if (moving > 0.0) {
      vec2 along = vFlow / speed;
      vec2 sum = streaks(p, 0.9, 3.0, 1.2, pixel, along) + streaks(p, 4.0, 4.5, 3.5, pixel, along) + streaks(p, 14.0, 5.0, 10.0, pixel, along);
      streak = sum.x / max(1.0, sum.y) * moving;
    }
    float rain = clamp(uRain / 25.0, 0.0, 1.0);
    if (rain > 0.02 && pixel < 0.25) {
      float near = 1.0 - smoothstep(0.08, 0.25, pixel);
      slope += (rainRings(p, 0.8, 1.7) + rainRings(p + 5.3, 1.3, 1.3)) * 0.22 * rain * near;
    }
    vec3 normal = normalize(vec3(-slope.x, 1.0, -slope.y));

    // River water carries more soil as the storm goes on, from olive to milky brown.
    vec3 clear = vec3(0.045, 0.060, 0.042);
    vec3 silt = mix(vec3(0.225, 0.150, 0.082), vec3(0.165, 0.108, 0.060), smoothstep(0.2, 2.5, depth));
    vec3 body = mix(clear, silt, uMud) * (0.9 + 0.2 * noise(p * 0.013).x);
    vec3 colour = body * uLight;
    float murk = mix(1.6, 7.0, uMud);
    float alpha = (1.0 - exp(-depth * murk)) * 0.97;

    // Paler and darker bands of silt show the current from far off, and foam where it runs fast.
    colour *= 1.0 + 0.45 * streak;
    float foam = smoothstep(0.10, 0.36, streak) * smoothstep(0.7, 2.2, speed);
    colour = mix(colour, vec3(0.62, 0.55, 0.45) * uLight, foam * 0.4);

    float facing = max(dot(normal, viewDir), 0.0);
    float fresnel = 0.03 + 0.97 * pow(1.0 - facing, 5.0);
    vec3 bounce = reflect(-viewDir, normal);
    vec3 sky = mix(uHorizon, uZenith, smoothstep(0.0, 0.6, max(bounce.y, 0.0)));
    sky *= 1.0 + 0.35 * streak;
    float mirror = clamp(fresnel * 0.9, 0.0, 0.75);
    colour = mix(colour, sky, mirror);
    alpha = max(alpha, mirror * smoothstep(0.02, 0.08, depth));
    vec3 halfway = normalize(uSunDir + viewDir);
    colour += uSunLight * pow(max(dot(normal, halfway), 0.0), 180.0) * 0.5;

    if (uDepthColours > 0.5) {
      vec3 shade = uClassColour[0];
      shade = mix(shade, uClassColour[1], smoothstep(0.24, 0.26, depth));
      shade = mix(shade, uClassColour[2], smoothstep(0.49, 0.51, depth));
      shade = mix(shade, uClassColour[3], smoothstep(0.98, 1.02, depth));
      shade = mix(shade, uClassColour[4], smoothstep(1.48, 1.52, depth));
      colour = shade * max(uLight, vec3(0.35)) * (0.92 + 0.08 * normal.y);
      alpha = 0.92 * smoothstep(0.02, 0.05, depth) * smoothstep(0.9, 1.0, vStrength);
    }

    // Over the bay the mud thins out in uneven drifts, sooner when the rivers run clear.
    float drift = clamp(vStrength + (noise(p * 0.011).x + noise(p * 0.031).x - 1.0) * 0.8 * vStrength * (1.0 - vStrength), 0.0, 1.0);
    alpha *= smoothstep(0.02, 0.07, depth) * pow(drift, 1.0 + 2.0 * (1.0 - uMud));
    float haze = cameraDistance * uFogDensity;
    colour = mix(colour, uHorizon, 1.0 - exp(-haze * haze));
    gl_FragColor = vec4(colour, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Height of the water that is showing, for whatever has to keep out of it. */
export interface FloodLevels {
  /** Number of the cell at a scene point, -1 where there is never any water. */
  cellAt: (x: number, z: number) => number;
  /** Metres above sea level. Below the ground where a cell is dry. */
  level: (cell: number) => number;
}

export interface FloodWater {
  object: THREE.Mesh;
  levels: FloodLevels;
  /** Show the water between two saved frames; mix 0 is the first and 1 the second. */
  show: (first: number, second: number, mix: number) => void;
  setRun: (frames: readonly Int16Array[], tideM: readonly number[]) => void;
  setTime: (seconds: number) => void;
  setRain: (mmPerHour: number) => void;
  /** 0 for a clear dry-season river, 1 for a river full of soil. */
  setMud: (mud: number) => void;
  setDepthColours: (enabled: boolean) => void;
  syncAtmosphere: (state: AtmosphereState, fogEnabled: boolean) => void;
}

/** Heights as half floats, which phones can filter smoothly while many cannot filter full floats. */
function heightTexture(heights: Float32Array, width: number, height: number): THREE.DataTexture {
  const half = new Uint16Array(heights.length);
  for (let i = 0; i < heights.length; i += 1) half[i] = THREE.DataUtils.toHalfFloat(heights[i]);
  const texture = new THREE.DataTexture(half, width, height, THREE.RedFormat, THREE.HalfFloatType);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

export function createFloodWater(cells: FloodCells, ground: Ground, seaMask?: Uint8Array): FloodWater {
  const { grid, city } = ground;
  const mesh = buildWaterMesh(cells, grid, ground.heights, seaMask);
  const positions = new Float32Array(mesh.count * 3);
  for (let vertex = 0; vertex < mesh.count; vertex += 1) {
    positions[vertex * 3] = mesh.xz[vertex * 2];
    positions[vertex * 3 + 2] = mesh.xz[vertex * 2 + 1];
  }
  const dynamic = (size: number) => {
    const attribute = new THREE.BufferAttribute(new Float32Array(mesh.count * size), size);
    attribute.setUsage(THREE.DynamicDrawUsage);
    return attribute;
  };
  const slots = [{ level: dynamic(1), flow: dynamic(2), frame: -1 }, { level: dynamic(1), flow: dynamic(2), frame: -1 }];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aStrength', new THREE.BufferAttribute(mesh.strength, 1));
  geometry.setAttribute('aLevelA', slots[0].level);
  geometry.setAttribute('aLevelB', slots[1].level);
  geometry.setAttribute('aFlowA', slots[0].flow);
  geometry.setAttribute('aFlowB', slots[1].flow);
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));

  // Texel centres are the samples, so each rectangle starts half a texel before the first one.
  const rect = (west: number, north: number, size: number, columns: number, rows: number) =>
    new THREE.Vector4(west - grid.originE, grid.originN - north, 1 / (size * columns), 1 / (size * rows));
  const coarse = heightTexture(ground.heights, grid.width, grid.height);
  const header = city?.header;
  const fine = city && header ? heightTexture(city.heights, header.size, header.size) : coarse;
  const material = new THREE.ShaderMaterial({
    name: 'flood-water',
    transparent: true,
    depthWrite: false,
    uniforms: {
      uCoarse: { value: coarse },
      uCoarseRect: { value: rect(grid.west, grid.north, grid.cellSize, grid.width, grid.height) },
      uFine: { value: fine },
      uFineRect: {
        value: header
          ? rect(header.west - header.cellSize / 2, header.north + header.cellSize / 2, header.cellSize, header.size, header.size)
          : new THREE.Vector4(),
      },
      uTime: { value: 0 },
      uMix: { value: 0 },
      uMud: { value: 0 },
      uRain: { value: 0 },
      uDepthColours: { value: 0 },
      uClassColour: { value: DEPTH_CLASSES.map(({ color }) => new THREE.Color(color)) },
      uLight: { value: new THREE.Color(1, 1, 1) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunLight: { value: new THREE.Color(1, 1, 1) },
      uHorizon: { value: new THREE.Color('#b8cde0') },
      uZenith: { value: new THREE.Color('#4d83c4') },
      uFogDensity: { value: 0 },
    },
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
  });
  const { uniforms } = material;

  const object = new THREE.Mesh(geometry, material);
  object.name = 'flood-water';
  object.frustumCulled = false; // heights live in attributes that three.js does not know about
  object.renderOrder = 2; // after the sea

  let frames: readonly Int16Array[] = [];
  let tide: readonly number[] = [];
  const fill = (slot: (typeof slots)[number], frame: number) => {
    if (slot.frame === frame) return;
    slot.frame = frame;
    waterLevels(mesh, cells, frames[frame], tide[frame], slot.level.array as Float32Array);
    flowVectors(mesh, cells, slot.level.array as Float32Array, frames[frame], slot.flow.array as Float32Array);
    slot.level.needsUpdate = true;
    slot.flow.needsUpdate = true;
  };

  let vertices: Int32Array | undefined;
  const levels: FloodLevels = {
    cellAt: (x, z) => {
      if (!vertices) {
        vertices = new Int32Array(grid.width * grid.height).fill(-1);
        for (let vertex = 0; vertex < mesh.count; vertex += 1) {
          const { row, col } = sceneToGrid(grid, mesh.xz[vertex * 2], mesh.xz[vertex * 2 + 1]);
          vertices[Math.round(row) * grid.width + Math.round(col)] = vertex;
        }
      }
      const { row, col } = sceneToGrid(grid, x, z);
      return vertices[Math.round(row) * grid.width + Math.round(col)] ?? -1;
    },
    level: (cell) => (slots[0].frame < 0 ? -Infinity : slots[0].level.getX(cell)),
  };

  const light = uniforms.uLight.value as THREE.Color;
  const part = new THREE.Color();
  return {
    object,
    levels,
    setRun: (nextFrames, tideM) => {
      frames = nextFrames;
      tide = tideM;
      for (const slot of slots) slot.frame = -1;
    },
    show: (first, second, mix) => {
      // Moving on by one frame makes the old second frame the new first one, so reuse its numbers.
      if (slots[1].frame === first && slots[0].frame !== first) {
        slots.reverse();
        geometry.setAttribute('aLevelA', slots[0].level);
        geometry.setAttribute('aLevelB', slots[1].level);
        geometry.setAttribute('aFlowA', slots[0].flow);
        geometry.setAttribute('aFlowB', slots[1].flow);
      }
      fill(slots[0], first);
      fill(slots[1], second);
      uniforms.uMix.value = mix;
    },
    setTime: (seconds) => { uniforms.uTime.value = seconds % 3600; },
    setRain: (mmPerHour) => { uniforms.uRain.value = mmPerHour; },
    setMud: (mud) => { uniforms.uMud.value = mud; },
    setDepthColours: (enabled) => { uniforms.uDepthColours.value = enabled ? 1 : 0; },
    syncAtmosphere: (state, fogEnabled) => {
      const { lighting } = state;
      // The same light that a flat matt surface gets from the scene: sun or moon, sky dome and sky reflections.
      const height = Math.max(0, lighting.keyLightDirection[1]);
      light.set(lighting.keyLightColor).multiplyScalar(lighting.keyLightIntensity * height / Math.PI);
      light.add(part.set(lighting.hemiSkyColor).multiplyScalar(lighting.hemiIntensity / Math.PI));
      light.add(part.set(lighting.fogColor).multiplyScalar(0.45 * (1 - lighting.nightFactor)));
      (uniforms.uSunDir.value as THREE.Vector3).set(...lighting.keyLightDirection).normalize();
      (uniforms.uSunLight.value as THREE.Color).set(lighting.keyLightColor).multiplyScalar(lighting.keyLightIntensity);
      (uniforms.uHorizon.value as THREE.Color).set(lighting.fogColor);
      (uniforms.uZenith.value as THREE.Color).set(lighting.hemiSkyColor);
      uniforms.uFogDensity.value = fogEnabled ? lighting.fogDensity : 0;
    },
  };
}
