import * as THREE from 'three';
import type { AtmosphereState } from '../atmosphere';
import type { StormWeather } from './playback';

/** Rain is drawn as streaks in a box that travels with the camera, and cloud as a dome around it. */

export const DEFAULT_DROPS = 9000;
const BOX = new THREE.Vector3(64, 44, 64);
const FALL_MPS = 9;
/** How long the eye smears each drop, which sets the streak length. */
const STREAK_SECONDS = 0.075;
const DOWNPOUR_MM_PER_HOUR = 40;
const DOME_RADIUS_M = 70_000;

const RAIN_VERTEX = `
  attribute vec3 position;
  attribute float aTail;
  uniform mat4 viewMatrix;
  uniform mat4 projectionMatrix;
  uniform vec3 uCamera;
  uniform vec3 uShift;
  uniform vec3 uBox;
  uniform vec3 uVelocity;
  varying float vFade;
  void main() {
    vec3 offset = mod(position * uBox + uShift, uBox) - uBox * 0.5;
    float reach = length(offset / (uBox * 0.5));
    vFade = (1.0 - smoothstep(0.55, 1.0, reach)) * smoothstep(1.0, 4.0, length(offset)) * (1.0 - 0.75 * aTail);
    gl_Position = projectionMatrix * viewMatrix * vec4(uCamera + offset - uVelocity * aTail * ${STREAK_SECONDS.toFixed(3)}, 1.0);
  }
`;

const RAIN_FRAGMENT = `
  precision mediump float;
  uniform vec3 uColour;
  uniform float uOpacity;
  varying float vFade;
  void main() { gl_FragColor = vec4(uColour, uOpacity * vFade); }
`;

const DOME_VERTEX = `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  }
`;

const DOME_FRAGMENT = `
  uniform vec3 uHorizon;
  uniform vec3 uCloud;
  uniform float uOvercast;
  uniform vec2 uDrift;
  varying vec3 vDirection;
  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float billows(vec2 p) {
    float sum = 0.0;
    float size = 0.5;
    for (int octave = 0; octave < 5; octave += 1) {
      sum += noise(p) * size;
      p = mat2(1.6, 1.2, -1.2, 1.6) * p;
      size *= 0.5;
    }
    return sum;
  }
  void main() {
    vec3 direction = normalize(vDirection);
    float up = max(direction.y, 0.0);
    vec2 p = direction.xz / (up + 0.18) * 1.3 + uDrift;
    float low = billows(p + billows(p * 0.7) * 1.4);
    float shade = smoothstep(0.25, 0.75, low);
    vec3 colour = mix(uCloud * 0.55, uCloud * 1.15, shade);
    colour = mix(uHorizon, colour, smoothstep(0.02, 0.30, up));
    float cover = smoothstep(1.0 - uOvercast * 1.25, 1.35 - uOvercast * 1.25, low + 0.25);
    float alpha = mix(cover, 1.0, smoothstep(0.75, 1.0, uOvercast));
    gl_FragColor = vec4(colour, alpha * smoothstep(0.0, 0.15, uOvercast));
  }
`;

export interface StormEffects {
  object: THREE.Group;
  update: (camera: THREE.Camera, seconds: number, weather: StormWeather) => void;
  syncAtmosphere: (state: AtmosphereState) => void;
}

export function createStormEffects(drops = DEFAULT_DROPS): StormEffects {
  const seeds = new Float32Array(drops * 6);
  const tails = new Float32Array(drops * 2);
  let state = 0x2f6e2b1;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  for (let drop = 0; drop < drops; drop += 1) {
    const seed = [random(), random(), random()];
    seeds.set(seed, drop * 6);
    seeds.set(seed, drop * 6 + 3);
    tails[drop * 2 + 1] = 1;
  }
  const rainGeometry = new THREE.BufferGeometry();
  rainGeometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
  rainGeometry.setAttribute('aTail', new THREE.BufferAttribute(tails, 1));
  const rainMaterial = new THREE.RawShaderMaterial({
    name: 'rain',
    transparent: true,
    depthWrite: false,
    uniforms: {
      uCamera: { value: new THREE.Vector3() },
      uShift: { value: new THREE.Vector3() },
      uBox: { value: BOX },
      uVelocity: { value: new THREE.Vector3(0, -FALL_MPS, 0) },
      uColour: { value: new THREE.Color('#ffffff') },
      uOpacity: { value: 0 },
    },
    vertexShader: RAIN_VERTEX,
    fragmentShader: RAIN_FRAGMENT,
  });
  const rain = new THREE.LineSegments(rainGeometry, rainMaterial);
  rain.name = 'rain';
  rain.frustumCulled = false;
  rain.renderOrder = 10;

  const domeMaterial = new THREE.ShaderMaterial({
    name: 'storm-cloud',
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uHorizon: { value: new THREE.Color('#a3adb3') },
      uCloud: { value: new THREE.Color('#a3adb3') },
      uOvercast: { value: 0 },
      uDrift: { value: new THREE.Vector2() },
    },
    vertexShader: DOME_VERTEX,
    fragmentShader: DOME_FRAGMENT,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(DOME_RADIUS_M, 48, 24), domeMaterial);
  dome.name = 'storm-cloud';
  dome.frustumCulled = false;
  dome.renderOrder = -5; // behind the sea and flood, which are transparent too

  const object = new THREE.Group();
  object.name = 'storm-effects';
  object.add(rain, dome);

  const velocity = rainMaterial.uniforms.uVelocity.value as THREE.Vector3;
  const shift = rainMaterial.uniforms.uShift.value as THREE.Vector3;
  const fallen = new THREE.Vector3();
  let lastSeconds = Number.NaN;
  const wrap = (value: number, size: number) => ((value % size) + size) % size;
  return {
    object,
    update: (camera, seconds, weather) => {
      const elapsed = Number.isFinite(lastSeconds) ? Math.min(0.1, seconds - lastSeconds) : 0;
      lastSeconds = seconds;
      const towards = (weather.windFromDeg + 180) * Math.PI / 180;
      const gust = weather.windKph / 3.6 * (1 + 0.25 * Math.sin(seconds * 0.7) * Math.sin(seconds * 0.31));
      velocity.set(Math.sin(towards) * gust, -FALL_MPS, -Math.cos(towards) * gust);
      fallen.addScaledVector(velocity, elapsed);
      shift.set(
        wrap(fallen.x - camera.position.x, BOX.x), wrap(fallen.y - camera.position.y, BOX.y), wrap(fallen.z - camera.position.z, BOX.z),
      );
      fallen.set(wrap(fallen.x, BOX.x), wrap(fallen.y, BOX.y), wrap(fallen.z, BOX.z));
      (rainMaterial.uniforms.uCamera.value as THREE.Vector3).copy(camera.position);
      const strength = Math.min(1, weather.rainMmPerHour / DOWNPOUR_MM_PER_HOUR);
      rain.visible = weather.rainMmPerHour > 0.2;
      rainGeometry.setDrawRange(0, Math.round(drops * strength ** 0.6) * 2);
      rainMaterial.uniforms.uOpacity.value = 0.2 + 0.28 * strength;

      dome.visible = weather.overcast > 0;
      dome.position.copy(camera.position);
      domeMaterial.uniforms.uOvercast.value = weather.overcast;
      const drift = domeMaterial.uniforms.uDrift.value as THREE.Vector2;
      drift.x -= velocity.x * elapsed * 0.0012;
      drift.y -= velocity.z * elapsed * 0.0012;
    },
    syncAtmosphere: ({ lighting }) => {
      const horizon = domeMaterial.uniforms.uHorizon.value as THREE.Color;
      horizon.set(lighting.fogColor);
      (domeMaterial.uniforms.uCloud.value as THREE.Color).set(lighting.hemiSkyColor);
      (rainMaterial.uniforms.uColour.value as THREE.Color).copy(horizon).lerp(new THREE.Color(1, 1, 1), 0.35 * (1 - lighting.nightFactor) + 0.08);
    },
  };
}
