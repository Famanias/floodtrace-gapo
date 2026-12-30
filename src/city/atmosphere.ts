import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import {
  computeAtmosphereLighting,
  computeSolarPosition,
  getOlongapoLocalTime,
  type AtmosphereLighting,
  type SolarPosition,
} from '../geo/solar';
import { CLEAR_SKY, stormLighting, type StormSky } from './flood/stormLight';
import { shadowExtentForDistance } from './tuning';

const SUN_DISTANCE_M = 12_000;
const SHADOW_NEAR_M = 200;
const SHADOW_FAR_M = 19_000;
const PMREM_REFRESH_DELTA_HOURS = 0.25;
const PMREM_REFRESH_DELTA_OVERCAST = 0.15;

export interface AtmosphereState {
  localHours: number;
  dayOfYear: number;
  solar: SolarPosition;
  lighting: AtmosphereLighting;
  sunDirection: THREE.Vector3;
  horizonColor: THREE.Color;
}

export interface AtmosphereController {
  sun: THREE.DirectionalLight;
  hemisphere: THREE.HemisphereLight;
  sky: Sky;
  stars: THREE.Points;
  state: AtmosphereState;
  setTime: (localHours: number, dayOfYear?: number) => AtmosphereState;
  /** Dim, grey and thicken the air for storm cloud and rain. */
  setStorm: (sky: StormSky) => AtmosphereState;
  updateForCamera: (target: THREE.Vector3, distanceM: number) => void;
  setFogEnabled: (enabled: boolean) => void;
  setShadowsEnabled: (enabled: boolean) => void;
  dispose: () => void;
}

function createStarfield(): THREE.Points {
  const count = 800;
  const positions = new Float32Array(count * 3);
  let seed = 0x51a9c3d7;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const radius = 58_000;
  for (let i = 0; i < count; i++) {
    const u = random();
    const v = random();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(0.06 + v * 0.94); // upper hemisphere only
    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.cos(phi);
    positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: '#dce8ff',
    size: 160,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const stars = new THREE.Points(geometry, material);
  stars.name = 'starfield';
  stars.frustumCulled = false;
  stars.renderOrder = -10; // behind the clouds
  return stars;
}

/** The three.js sky with one extra control, because its raw output is far brighter than the rest of the scene. */
function createSky(): Sky {
  const sky = new Sky();
  const output = 'gl_FragColor = vec4( texColor, 1.0 );';
  if (!sky.material.fragmentShader.includes(output)) throw new Error('sky shader: three.js changed its output line');
  sky.material = sky.material.clone();
  sky.material.uniforms['skyGain'] = { value: 1 };
  // Its flat painted clouds would show behind the ones in ./clouds.
  sky.material.uniforms['cloudCoverage'].value = 0;
  sky.material.fragmentShader = `uniform float skyGain;\n${sky.material.fragmentShader.replace(output, 'gl_FragColor = vec4( texColor * skyGain, 1.0 );')}`;
  return sky;
}

export function installAtmosphere(
  scene: THREE.Scene,
  cameraDistanceM = 9000,
  renderer?: THREE.WebGLRenderer,
  initialHours?: number,
  initialDayOfYear?: number,
  shadowMapSize = 2048,
): AtmosphereController {
  const clock = getOlongapoLocalTime();
  const startHours = initialHours ?? clock.hours;
  const startDay = initialDayOfYear ?? clock.dayOfYear;

  const sky = createSky();
  sky.name = 'sky-dome';
  sky.scale.setScalar(80_000);
  scene.add(sky);

  const stars = createStarfield();
  scene.add(stars);

  const sun = new THREE.DirectionalLight('#fff5e6', 2.4);
  sun.name = 'sun-light';
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  sun.shadow.camera.near = SHADOW_NEAR_M;
  sun.shadow.camera.far = SHADOW_FAR_M;
  scene.add(sun);
  scene.add(sun.target);

  const hemisphere = new THREE.HemisphereLight('#9ec5f0', '#5c5240', 0.7);
  hemisphere.name = 'hemisphere-light';
  scene.add(hemisphere);

  let fogEnabled = true;
  let storm = CLEAR_SKY;
  let lastPmremHours = Number.NaN;
  let lastPmremOvercast = 0;
  let pmremGenerator: THREE.PMREMGenerator | null = null;
  let envRenderTarget: THREE.WebGLRenderTarget | null = null;
  const envScene = new THREE.Scene();
  const envSky = createSky();
  // The sun already lights the scene as a directional light.
  envSky.material.uniforms['showSunDisc'].value = 0;
  envSky.scale.setScalar(1000);
  envScene.add(envSky);

  if (renderer) {
    try {
      pmremGenerator = new THREE.PMREMGenerator(renderer);
      pmremGenerator.compileEquirectangularShader();
    } catch {
      pmremGenerator = null;
    }
  }

  const state: AtmosphereState = {
    localHours: startHours,
    dayOfYear: startDay,
    solar: computeSolarPosition(startHours, startDay),
    lighting: computeAtmosphereLighting(computeSolarPosition(startHours, startDay), startHours),
    sunDirection: new THREE.Vector3(0.5, 0.7, 0.5),
    horizonColor: new THREE.Color('#b8cde0'),
  };

  const lastTarget = new THREE.Vector3(0, 0, 0);
  let lastDistance = cameraDistanceM;

  // What the current shadow map was drawn for. NaN never matches, so the first sync always draws.
  let shadowExtent = Number.NaN;
  const shadowTarget = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);
  const shadowKeyDirection = new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN);

  const syncShadowCamera = (target: THREE.Vector3, distanceM: number) => {
    lastTarget.copy(target);
    lastDistance = distanceM;
    const wantedExtent = Math.min(4500, Math.max(180, shadowExtentForDistance(distanceM) * 0.75));
    // Ignore sub-0.1% changes so rounding noise while orbiting does not redraw the shadow map.
    const extent = Math.abs(wantedExtent - shadowExtent) <= shadowExtent * 0.001 ? shadowExtent : wantedExtent;
    const texelSize = (extent * 2) / shadowMapSize;
    const snappedX = Math.round(target.x / texelSize) * texelSize;
    const snappedZ = Math.round(target.z / texelSize) * texelSize;
    const [kx, ky, kz] = state.lighting.keyLightDirection;
    if (
      extent === shadowExtent &&
      shadowTarget.x === snappedX && shadowTarget.y === target.y && shadowTarget.z === snappedZ &&
      shadowKeyDirection.x === kx && shadowKeyDirection.y === ky && shadowKeyDirection.z === kz
    ) {
      return;
    }
    shadowExtent = extent;
    shadowTarget.set(snappedX, target.y, snappedZ);
    shadowKeyDirection.set(kx, ky, kz);

    sun.target.position.set(snappedX, target.y, snappedZ);
    sun.target.updateMatrixWorld();
    sun.position.set(
      snappedX + kx * SUN_DISTANCE_M,
      target.y + Math.max(0.08, ky) * SUN_DISTANCE_M,
      snappedZ + kz * SUN_DISTANCE_M,
    );
    // Offsets of about one shadow texel stop speckling without pulling shadows away from the walls that cast them.
    sun.shadow.normalBias = Math.min(1.5, texelSize);
    sun.shadow.bias = (-0.6 * texelSize) / (SHADOW_FAR_M - SHADOW_NEAR_M);
    sun.shadow.camera.left = -extent;
    sun.shadow.camera.right = extent;
    sun.shadow.camera.top = extent;
    sun.shadow.camera.bottom = -extent;
    sun.shadow.camera.updateProjectionMatrix();
    if (renderer) renderer.shadowMap.needsUpdate = true;
  };

  const refreshEnvironment = (hours: number) => {
    if (!pmremGenerator) return;
    scene.environmentIntensity = state.lighting.environmentIntensity;
    if (
      Number.isFinite(lastPmremHours) && Math.abs(hours - lastPmremHours) < PMREM_REFRESH_DELTA_HOURS &&
      Math.abs(storm.overcast - lastPmremOvercast) < PMREM_REFRESH_DELTA_OVERCAST
    ) {
      return;
    }
    lastPmremHours = hours;
    lastPmremOvercast = storm.overcast;
    const nextTarget = pmremGenerator.fromScene(envScene, 0.04);
    scene.environment = nextTarget.texture;
    if (envRenderTarget) envRenderTarget.dispose();
    envRenderTarget = nextTarget;
  };

  const applySkyUniforms = (targetSky: Sky, lighting: AtmosphereLighting, sunVec: THREE.Vector3) => {
    const uniforms = targetSky.material.uniforms;
    uniforms['skyGain'].value = lighting.skyGain;
    uniforms['turbidity'].value = lighting.skyTurbidity;
    uniforms['rayleigh'].value = lighting.skyRayleigh;
    uniforms['mieCoefficient'].value = lighting.skyMieCoefficient;
    uniforms['mieDirectionalG'].value = lighting.skyMieDirectionalG;
    (uniforms['sunPosition'].value as THREE.Vector3).copy(sunVec);
  };

  const setTime = (localHours: number, dayOfYear = state.dayOfYear): AtmosphereState => {
    const wrapped = ((localHours % 24) + 24) % 24;
    const solar = computeSolarPosition(wrapped, dayOfYear);
    const lighting = stormLighting(computeAtmosphereLighting(solar, wrapped), storm);

    state.localHours = wrapped;
    state.dayOfYear = dayOfYear;
    state.solar = solar;
    state.lighting = lighting;
    state.sunDirection.set(...solar.direction).normalize();
    state.horizonColor.set(lighting.fogColor);

    applySkyUniforms(sky, lighting, state.sunDirection);
    applySkyUniforms(envSky, lighting, state.sunDirection);
    sky.visible = lighting.nightFactor < 0.98;

    const starMat = stars.material as THREE.PointsMaterial;
    starMat.opacity = lighting.starOpacity;
    stars.visible = lighting.starOpacity > 0.01;

    sun.color.set(lighting.keyLightColor);
    sun.intensity = lighting.keyLightIntensity;
    hemisphere.color.set(lighting.hemiSkyColor);
    hemisphere.groundColor.set(lighting.hemiGroundColor);
    hemisphere.intensity = lighting.hemiIntensity;

    scene.background = state.horizonColor.clone();
    if (!(scene.fog instanceof THREE.FogExp2)) {
      scene.fog = new THREE.FogExp2(lighting.fogColor, fogEnabled ? lighting.fogDensity : 0);
    } else {
      scene.fog.color.set(lighting.fogColor);
      scene.fog.density = fogEnabled ? lighting.fogDensity : 0;
    }

    syncShadowCamera(lastTarget, lastDistance);
    refreshEnvironment(wrapped);
    return state;
  };

  setTime(startHours, startDay);

  return {
    sun,
    hemisphere,
    sky,
    stars,
    state,
    setTime,
    setStorm: (next) => {
      storm = next;
      return setTime(state.localHours);
    },
    updateForCamera: syncShadowCamera,
    setFogEnabled: (enabled: boolean) => {
      fogEnabled = enabled;
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.density = enabled ? state.lighting.fogDensity : 0;
      }
    },
    setShadowsEnabled: (enabled: boolean) => {
      sun.castShadow = enabled;
    },
    dispose: () => {
      envRenderTarget?.dispose();
      pmremGenerator?.dispose();
      stars.geometry.dispose();
      (stars.material as THREE.Material).dispose();
    },
  };
}

export function setFogEnabled(scene: THREE.Scene, enabled: boolean, density = 1.4e-5): void {
  if (!(scene.fog instanceof THREE.FogExp2)) scene.fog = new THREE.FogExp2('#b8cde0', density);
  (scene.fog as THREE.FogExp2).density = enabled ? density : 0;
}
