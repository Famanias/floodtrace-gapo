import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { AtmosphereState } from '../atmosphere';
import { BILLOW_FRAGMENT, DOME_FRAGMENT, DOME_VERTEX, PLACES_FRAGMENT, QUAD_VERTEX, SKY_FRAGMENT, TILE_M } from './shaders';
import type { CloudShadows } from './shadows';
import { cloudDrift, cloudForm, FAIR_WEATHER, weatherChange, type CloudWeather } from './weather';

/** Clouds over the city, from fair-weather heaps to the torn grey sheet of a typhoon, and their shadows on the ground. */

export interface CloudQuality {
  /** Size of the picture of the sky, all the way round and from the horizon to overhead. */
  width: number;
  height: number;
  /** Most steps a ray takes through the clouds. */
  steps: number;
  /** Edge of the block of noise that shapes them. */
  billows: number;
}

export interface Clouds {
  object: THREE.Object3D;
  setWeather: (weather: CloudWeather) => void;
  syncAtmosphere: (state: AtmosphereState, fogEnabled: boolean) => void;
  /** Move the clouds on and draw the next strips. Call before each frame. */
  update: (nowMs: number) => void;
  /** Draw everything again after the graphics card has lost it. */
  redraw: () => void;
}

/** The picture is drawn in this many upright strips, a few in each frame. */
const STRIPS = 64;
/** Time to draw one picture and fade to it: in slow air, in strong wind, and right after the weather or the hour jumps. */
const CALM_MS = 5_000;
const WINDY_MS = 2_000;
const HURRY_MS = 450;
const WINDY_KPH = 40;
/** Changes that should show soon, and not only in the next slow round. */
const WEATHER_STEP = 0.04;
const SUN_STEP = 0.02;
/** A lower sun would need endless steps through the cloud. */
const LOWEST_SUN = 0.06;
const LIGHT_STEPS = 5;
/** Distance to the edge of the modelled sea, and the farthest that the clouds follow it below the horizon. */
const SEA_EDGE_M = 8_000;
const LOWEST_EDGE = 0.15;
const WHITE = new THREE.Color(1, 1, 1);
const OPEN_SKY = new THREE.Color('#a9c4e6');

interface Picture { target: THREE.WebGLRenderTarget; weather: CloudWeather; sun: THREE.Vector3 }

const wrap = (value: number) => ((value % TILE_M) + TILE_M) % TILE_M;

export function createClouds(
  renderer: THREE.WebGLRenderer,
  quality: CloudQuality,
  options: {
    shadows?: CloudShadows;
    /** Hold the clouds still and draw each picture at once, for comparable screenshots. */
    still?: boolean;
  } = {},
): Clouds {
  const billows = new THREE.WebGL3DRenderTarget(quality.billows, quality.billows, quality.billows, { depthBuffer: false });
  Object.assign(billows.texture, {
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping,
  });
  const places = new THREE.WebGLRenderTarget(512, 512, {
    depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true,
  });
  const pass = (name: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines = {}) => new FullScreenQuad(
    new THREE.ShaderMaterial({ name, vertexShader: QUAD_VERTEX, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false }),
  );
  const billowPass = pass('cloud-billows', BILLOW_FRAGMENT, { uSlice: { value: 0 } });
  const placesPass = pass('cloud-places', PLACES_FRAGMENT, {});
  const sky = {
    uBillows: { value: billows.texture },
    uPlaces: { value: places.texture },
    uSunDirection: { value: new THREE.Vector3(0, 1, 0) },
    uDrift: { value: new THREE.Vector2() },
    uAlong: { value: new THREE.Vector2(1, 0) },
    uChurn: { value: 0 },
    uCover: { value: 0 },
    uBase: { value: 0 },
    uTop: { value: 1 },
    uThickness: { value: 0 },
    uSheet: { value: 0 },
    uShreds: { value: 0 },
    uCurtains: { value: 0 },
    uVeil: { value: 0 },
  };
  const skyPass = pass('cloud-sky', SKY_FRAGMENT, sky, { STEPS: quality.steps, LIGHT_STEPS });

  const pictures: Picture[] = [0, 1, 2].map(() => ({
    target: new THREE.WebGLRenderTarget(quality.width, quality.height, {
      type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    }),
    weather: FAIR_WEATHER,
    sun: new THREE.Vector3(),
  }));
  let [before, after, next] = pictures as [Picture, Picture, Picture];

  const dome = {
    uBefore: { value: before.target.texture },
    uAfter: { value: after.target.texture },
    uBlend: { value: 1 },
    uSize: { value: new THREE.Vector2(quality.width, quality.height) },
    uSunLight: { value: new THREE.Color() },
    uSkyLight: { value: new THREE.Color() },
    uHaze: { value: new THREE.Color() },
    uHazeM: { value: 30_000 },
    uLowered: { value: 0 },
  };
  const object = new THREE.Mesh(new THREE.SphereGeometry(100, 64, 48), new THREE.ShaderMaterial({
    name: 'clouds', side: THREE.BackSide, transparent: true, premultipliedAlpha: true, depthWrite: false,
    uniforms: dome, vertexShader: DOME_VERTEX, fragmentShader: DOME_FRAGMENT,
  }));
  object.name = 'clouds';
  // The modelled sea ends far short of a real horizon, so from high up the clouds reach down to its edge.
  object.onBeforeRender = (_renderer, _scene, camera) => {
    dome.uLowered.value = THREE.MathUtils.clamp(camera.matrixWorld.elements[13]! / SEA_EDGE_M, 0, LOWEST_EDGE);
  };
  object.frustumCulled = false;
  object.renderOrder = -5; // over the stars, and behind the sea and flood, which are transparent too

  let weather = FAIR_WEATHER;
  const sun = new THREE.Vector3(0, 1, 0);
  const drift = new THREE.Vector2();
  let churn = 0;
  let lastMs = Number.NaN;
  let noiseReady = false;
  let shown = false;
  let strip = 0;
  let startedMs = 0;
  let roundMs = CALM_MS;

  const clearColour = new THREE.Color();
  const withRenderer = (draw: () => void) => {
    const target = renderer.getRenderTarget();
    const { autoClear } = renderer;
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(clearColour);
    renderer.autoClear = false;
    draw();
    renderer.autoClear = autoClear;
    renderer.setClearColor(clearColour, alpha);
    renderer.setRenderTarget(target);
  };
  const makeNoise = () => {
    for (let slice = 0; slice < quality.billows; slice += 1) {
      (billowPass.material as THREE.ShaderMaterial).uniforms.uSlice!.value = (slice + 0.5) / quality.billows;
      renderer.setRenderTarget(billows, slice);
      billowPass.render(renderer);
    }
    renderer.setRenderTarget(places);
    placesPass.render(renderer);
    noiseReady = true;
  };

  const changed = (picture: Picture) => weatherChange(picture.weather, weather) > WEATHER_STEP || picture.sun.distanceTo(sun) > SUN_STEP;
  /** Fix what the next picture shows: the sky as it will be once the picture has fully faded in. */
  const beginRound = (nowMs: number, hurry: boolean) => {
    strip = 0;
    startedMs = nowMs;
    roundMs = hurry ? HURRY_MS : CALM_MS + (WINDY_MS - CALM_MS) * Math.min(1, weather.windKph / WINDY_KPH);
    next.weather = weather;
    next.sun.copy(sun);
    const [east, south] = cloudDrift(weather);
    const ahead = options.still ? 0 : 2 * roundMs / 1000;
    const form = cloudForm(weather);
    sky.uDrift.value.set(wrap(drift.x + east * ahead), wrap(drift.y + south * ahead));
    const speed = Math.hypot(east, south);
    if (speed > 0) sky.uAlong.value.set(east / speed, south / speed);
    sky.uChurn.value = churn;
    sky.uSunDirection.value.copy(sun).setY(Math.max(sun.y, LOWEST_SUN)).normalize();
    sky.uCover.value = form.cover;
    sky.uBase.value = form.baseM;
    sky.uTop.value = form.topM;
    sky.uThickness.value = form.thickness;
    sky.uSheet.value = form.sheet;
    sky.uShreds.value = form.shreds;
    sky.uCurtains.value = form.curtains;
    sky.uVeil.value = form.veil;
  };
  const drawStrips = (until: number) => {
    if (until <= strip) return;
    const { target } = next;
    const from = Math.floor(strip / STRIPS * quality.width);
    target.scissorTest = true;
    target.scissor.set(from, 0, Math.floor(until / STRIPS * quality.width) - from, quality.height);
    strip = until;
    withRenderer(() => {
      renderer.setRenderTarget(target);
      skyPass.render(renderer);
    });
  };
  const showNext = () => {
    [before, after, next] = [after, next, before];
    dome.uBefore.value = before.target.texture;
    dome.uAfter.value = after.target.texture;
  };
  const drawAtOnce = (nowMs: number) => {
    beginRound(nowMs, true);
    drawStrips(STRIPS);
    showNext();
    dome.uBlend.value = 1;
  };
  /** Start from an empty sky, into which the first clouds fade. */
  const clear = () => withRenderer(() => {
    for (const { target } of pictures) {
      target.scissorTest = false;
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
    }
  });

  return {
    object,
    setWeather: (wanted) => { weather = wanted; },
    syncAtmosphere: ({ lighting }, fogEnabled) => {
      sun.set(...lighting.keyLightDirection);
      const { overcast } = weather;
      const form = cloudForm(weather);
      const { nightFactor } = lighting;
      // Storm cloud is lit by the grey sky above it, so it takes the colour that the storm gives the sky.
      const grey = new THREE.Color(lighting.hemiSkyColor);
      // Up there the sun is less yellow than on the ground, and the shaded sides face open blue sky.
      const blue = grey.clone().lerp(OPEN_SKY, 0.75 * (1 - nightFactor));
      dome.uSunLight.value.set(lighting.keyLightColor).lerp(WHITE, 0.4 * (1 - nightFactor) * THREE.MathUtils.smoothstep(sun.y, 0.1, 0.5))
        .multiplyScalar((0.8 - 0.6 * nightFactor) * lighting.keyLightIntensity * (1 - overcast))
        .add(grey.clone().multiplyScalar(0.24 * overcast));
      dome.uSkyLight.value.copy(blue).multiplyScalar((0.62 - 0.5 * nightFactor) * (1 - overcast))
        .add(grey.clone().multiplyScalar((0.46 - 0.12 * form.curtains) * overcast));
      dome.uHaze.value.set(lighting.fogColor);
      dome.uHazeM.value = fogEnabled ? 42_000 - 18_000 * overcast : 1e9;
      const { shadows } = options;
      if (shadows) {
        shadows.setLight(sun, form, (1 - overcast) * THREE.MathUtils.smoothstep(lighting.keyLightIntensity, 1, 2.4), lighting.fogDensity);
      }
    },
    update: (nowMs) => {
      const elapsed = Number.isFinite(lastMs) && !options.still ? Math.min(0.25, (nowMs - lastMs) / 1000) : 0;
      lastMs = nowMs;
      const [east, south] = cloudDrift(weather);
      drift.set(wrap(drift.x + east * elapsed), wrap(drift.y + south * elapsed));
      // Clouds boil slowly as they go. All the noise fits this height a whole number of times.
      churn = (churn + elapsed * (0.8 + weather.windKph / 15)) % 4_000;
      if (options.shadows) options.shadows.enabled = object.visible;
      if (!object.visible) return;
      if (!noiseReady) withRenderer(makeNoise);
      options.shadows?.setPlaces(places.texture, drift);
      if (!shown) {
        shown = true;
        if (options.still) return drawAtOnce(nowMs);
        clear();
        beginRound(nowMs, true);
      }
      if (options.still) {
        if (changed(after)) drawAtOnce(nowMs);
        return;
      }
      // Drop a slow round whose sky is out of date. A quick one is nearly done, so let it finish.
      if (roundMs > HURRY_MS && changed(next)) {
        // The fade that is under way ends early, close to where it would have ended.
        beginRound(nowMs, true);
      }
      const share = Math.min(1, (nowMs - startedMs) / roundMs);
      dome.uBlend.value = Math.max(dome.uBlend.value, share);
      drawStrips(Math.ceil(share * STRIPS));
      if (share < 1) return;
      showNext();
      dome.uBlend.value = 0;
      beginRound(nowMs, changed(after));
    },
    redraw: () => {
      noiseReady = false;
      shown = false;
    },
  };
}
