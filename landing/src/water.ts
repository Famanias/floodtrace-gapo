import * as THREE from 'three';
import { BLOCK, FINE, FINE_STEP, FLOOD_CELLS } from './block';
import { drawnY, type Land } from './land';
import type { Pack } from './pack';
import { G, Pass, PLACE_GLSL, STORM_GLSL } from './shading';

const target = (size: number, format: THREE.PixelFormat, type: THREE.TextureDataType, filter: THREE.MagnificationTextureFilter = THREE.NearestFilter) =>
  new THREE.WebGLRenderTarget(size, size, { format, type, magFilter: filter, minFilter: filter, depthBuffer: false, generateMipmaps: false });

const CELL = /* glsl */ `
uniform sampler2D uGround, uDepth, uFlux;
uniform float uDt, uDx;
#define AT(tex, p) texelFetch(tex, clamp(p, ivec2(0), ivec2(textureSize(uGround, 0)) - 1), 0)
`;

/** Shallow water in the local inertial form of Bates, Horritt and Fewtrell (2010), the kind of scheme that flood models use. */
const FLUX = /* glsl */ `${CELL}
out vec4 o;
float face(ivec2 a, ivec2 b, float q) {
  float ha = AT(uGround, a).r, hb = AT(uGround, b).r;
  float za = ha + AT(uDepth, a).r, zb = hb + AT(uDepth, b).r;
  float deep = max(za, zb) - max(ha, hb);
  if (deep < 0.004) return 0.0;
  float slope = (zb - za) / uDx;
  q = (q - 9.81 * deep * uDt * slope) / (1.0 + 9.81 * uDt * 0.0025 * abs(q) / pow(deep, 2.3333));
  float most = deep * min(sqrt(9.81 * deep), 6.0);
  float held = (q > 0.0 ? AT(uDepth, a).r : AT(uDepth, b).r) * uDx / uDt * 0.23;
  return clamp(q, -min(most, held), min(most, held));
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), n = textureSize(uGround, 0);
  vec2 q = AT(uFlux, p).rg;
  o = vec4(p.x + 1 < n.x ? face(p, p + ivec2(1, 0), q.x) : 0.0, p.y + 1 < n.y ? face(p, p + ivec2(0, 1), q.y) : 0.0, 0.0, 0.0);
}`;

const DEPTH = /* glsl */ `${CELL}
${PLACE_GLSL}
${STORM_GLSL}
uniform sampler2D uRest;
uniform float uRain, uDrain, uSurge;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), n = textureSize(uGround, 0);
  float d = AT(uDepth, p).r;
  vec2 q = AT(uFlux, p).rg;
  float west = p.x > 0 ? AT(uFlux, p - ivec2(1, 0)).r : 0.0, north = p.y > 0 ? AT(uFlux, p - ivec2(0, 1)).g : 0.0;
  d += uDt / uDx * (west - q.x + north - q.y);
  vec2 at = vec2(BLOCK_X, BLOCK_Z) + vec2(p) / vec2(n - 1) * BLOCK_SIZE;
  vec2 s = at - gStorm.xy;
  float r = length(s);
  float falls = (1.0 - smoothstep(gStormSize.x * 0.35, gStormSize.x * 0.95, r)) * smoothstep(gStormSize.y * 0.6, gStormSize.y * 1.1, r);
  d += uDt * (uRain * falls * gStorm.z - uDrain * (0.35 + d));
  // x: depth at rest, y: 1 in the sea, 0.5 in a river.
  vec2 rest = AT(uRest, p).rg;
  if (rest.y > 0.25) d = max(d, rest.x);
  if (rest.y > 0.75) d = rest.x;
  bool rim = p.x == 0 || p.y == 0 || p.x == n.x - 1 || p.y == n.y - 1;
  if (rim) d = rest.y > 0.25 ? rest.x + uSurge * step(rest.y, 0.75) : 0.0;
  o = vec4(max(d, 0.0), 0.0, 0.0, 1.0);
}`;

const LEVEL = /* glsl */ `
precision highp sampler2DArray;
${PLACE_GLSL}
uniform sampler2D uGround, gHeight, uDepth, uFlux, uRest;
uniform sampler2DArray uSaved;
uniform vec3 uFrames;
uniform vec4 uFrom;
uniform float uPlayback, uSwap;
uniform vec3 uSavedBox;
out vec4 o;
void main() {
  vec2 xz = vec2(BLOCK_X, BLOCK_Z) + (gl_FragCoord.xy - 0.5) / (FINE_N - 1.0) * BLOCK_SIZE;
  float h = texelFetch(gHeight, ivec2(gl_FragCoord.xy), 0).r;
  float rest = texture2D(uRest, vUv).g;
  // The live water.
  ivec2 n = textureSize(uGround, 0);
  ivec2 p = ivec2(vUv * vec2(n));
  float d = texelFetch(uDepth, p, 0).r;
  float level = texelFetch(uGround, p, 0).r + d;
  vec2 q = texelFetch(uFlux, p, 0).rg / max(d, 0.25);
  if (d < 0.05) {
    float best = -999.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      ivec2 k = clamp(p + ivec2(x, y), ivec2(0), n - 1);
      float dk = texelFetch(uDepth, k, 0).r;
      if (dk >= 0.05) best = max(best, texelFetch(uGround, k, 0).r + dk);
    }
    level = best > -900.0 ? min(best, h + 0.02) : h - 1.5;
    q = vec2(0);
  }
  // Saved water levels from the app's own flood runs.
  vec2 suv = (xz - uSavedBox.xy) / uSavedBox.z;
  float then = mix(texture(uSaved, vec3(suv, uFrames.x)).r, texture(uSaved, vec3(suv, uFrames.y)).r, uFrames.z);
  if (uSwap < 1.0) then = mix(mix(texture(uSaved, vec3(suv, uFrom.x)).r, texture(uSaved, vec3(suv, uFrom.y)).r, uFrom.z), then, uSwap);
  if (rest > 0.75) then = 0.0;
  level = mix(level, then, uPlayback);
  o = vec4(level, level - h, q * (1.0 - uPlayback));
}`;

const WAVES = /* glsl */ `
uniform float gTime;
float rough(vec2 xz) { return gStorm.z * (1.0 - smoothstep(gStormSize.y * 0.8, gStormSize.x * 1.25, length(xz - gStorm.xy))) * smoothstep(gStormSize.y * 0.1, gStormSize.y, length(xz - gStorm.xy) + 60.0); }
float swell(vec2 xz) {
  float a = 0.5 + 6.5 * rough(xz);
  return a * (0.5 * sin(dot(xz, vec2(0.021, -0.013)) + gTime * 1.15) + 0.3 * sin(dot(xz, vec2(-0.034, -0.026)) + gTime * 1.6 + 1.0) + 0.2 * sin(dot(xz, vec2(0.052, -0.061)) + gTime * 2.3));
}
`;

const SURFACE_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D gWater, gHeight, gSky, gTops, uSeaMask;
uniform vec3 gSun, uSunColor, uSkyColor;
uniform vec4 gFlash, gAir;
uniform float gNight, gOvercast, gWet, uFlood, uMark;
varying vec3 vWorld;
varying float vSide;
varying vec3 vOut;
${PLACE_GLSL}
${STORM_GLSL}
${WAVES}
vec2 ripple(vec2 p, float t) {
  float e = 0.35;
  float a = vnoise(p + vec2(t, t * 0.6)) + 0.6 * vnoise(p * 2.1 - vec2(t * 1.3, -t));
  float b = vnoise(p + vec2(t, t * 0.6) + vec2(e, 0)) + 0.6 * vnoise((p + vec2(e, 0)) * 2.1 - vec2(t * 1.3, -t));
  float c = vnoise(p + vec2(t, t * 0.6) + vec2(0, e)) + 0.6 * vnoise((p + vec2(0, e)) * 2.1 - vec2(t * 1.3, -t));
  return vec2(a - b, a - c) / e;
}
/** Rings where the rain hits. */
vec2 rings(vec2 p, float t) {
  vec2 i = floor(p), f = fract(p), lean = vec2(0);
  float born = hash12(i), turn = floor(t + born), age = fract(t + born);
  vec2 d = f - 0.3 - 0.4 * hash22(i + turn * 7.3);
  float l = length(d), edge = age * 0.42;
  float wave = sin((l - edge) * 42.0) * smoothstep(0.13, 0.0, abs(l - edge)) * (1.0 - age);
  return d / max(l, 0.01) * wave;
}
void main() {
  vec2 xz = vWorld.xz;
  vec4 w = texture2D(gWater, fineUv(xz));
  float h = texture2D(gHeight, fineUv(xz)).r;
  float sea = smoothstep(0.35, 0.65, texture2D(uSeaMask, fineUv(xz)).r);
  float depth = mix(w.r, max(w.r, vWorld.y), sea) - h;
  float wild = rough(xz);
  float far = length(cameraPosition - vWorld);
  vec3 view = (cameraPosition - vWorld) / far;
  vec2 q = xz - gStorm.xy + gSun.xz / max(gSun.y, 0.2) * gStormSize.z;
  float sun = (1.0 - 0.9 * stormCover(q)) * (1.0 - 0.95 * gOvercast);
  float day = 1.0 - gNight;
  if (vSide > 0.5) {
    // The cut through the bay.
    float under = clamp(-vWorld.y / 125.0, 0.0, 1.0);
    vec3 c = mix(vec3(0.03, 0.3, 0.36), vec3(0.006, 0.055, 0.135), pow(under, 0.55));
    float beam = fbm(vec2((xz.x + xz.y) * 0.012 - vWorld.y * 0.006, gTime * 0.12));
    c *= 0.75 + 0.8 * beam * (1.0 - under);
    c += vec3(0.25, 0.5, 0.5) * (1.0 - smoothstep(0.0, 5.0, abs(vWorld.y - swell(xz)))) * 0.5;
    c *= mix(0.32, 1.25, day) * (0.55 + 0.45 * sun);
    gl_FragColor = vec4(c, 0.93);
    return;
  }
  if (depth < 0.06) discard;
  float speed = length(w.ba);
  vec2 drift = w.ba * gTime * 0.0;
  // Ripples that the current carries, in two layers that take turns.
  float phase = fract(gTime * 0.35), phase2 = fract(gTime * 0.35 + 0.5);
  vec2 carry = w.ba * 5.0;
  float scale = mix(0.13, 0.045, sea) * mix(1.0, 0.45, smoothstep(900.0, 4200.0, far));
  vec2 lean = mix(ripple((xz - carry * phase) * scale, gTime * 0.35), ripple((xz - carry * phase2) * scale + 13.0, gTime * 0.35), abs(phase * 2.0 - 1.0));
  // Ripples smaller than a pixel only make noise, so they fade out first.
  vec2 spanX = dFdx(xz), spanY = dFdy(xz);
  float span = max(length(spanX), length(spanY));
  lean *= exp(-span * scale * 1.6);
  float close = (1.0 - smoothstep(120.0, 700.0, far)) * exp(-span * 1.1);
  if (close > 0.01) lean += close * 0.7 * mix(ripple((xz - carry * phase) * 0.62, gTime * 0.9), ripple((xz - carry * phase2) * 0.62 + 5.0, gTime * 0.9), abs(phase * 2.0 - 1.0));
  lean *= mix(0.017 + 0.03 * min(speed, 2.0), 0.11, sea) * (1.0 + 2.6 * wild);
  if (gWet > 0.0 && span < 0.8) lean += (rings(xz * 0.42, gTime * 1.3) + rings(xz * 0.61 + 17.0, gTime * 1.7)) * 0.2 * gWet * exp(-span * 2.4);
  float e = 9.0;
  vec2 broad = vec2(swell(xz - vec2(e, 0)) - swell(xz + vec2(e, 0)), swell(xz - vec2(0, e)) - swell(xz + vec2(0, e))) / (2.0 * e) * sea;
  vec3 n = normalize(vec3(lean.x + broad.x, 1.0, lean.y + broad.y));

  vec3 bay = mix(vec3(0.035, 0.34, 0.35), vec3(0.012, 0.13, 0.225), smoothstep(1.0, 17.0, depth));
  bay = mix(bay, vec3(0.055, 0.13, 0.14), 0.75 * wild);
  vec3 river = vec3(0.105, 0.105, 0.062);
  vec3 mud = vec3(0.125, 0.08, 0.04);
  float flooded = clamp(uFlood, 0.0, 1.0);
  vec3 c = mix(river, mud, max(flooded, smoothstep(0.4, 1.6, speed) * 0.6));
  c = mix(c, c * 1.2, (1.0 - smoothstep(0.1, 1.2, depth)) * 0.6);
  c = mix(c, bay, sea);
  // Light inside the water, then the sky and the sun on top of it.
  float open = mix(texture2D(gSky, blockUv(xz)).r, 1.0, 0.35);
  float glance = 0.03 + 0.97 * pow(1.0 - max(dot(n, view), 0.0), mix(3.3, 5.0, sea));
  vec3 sky = uSkyColor * mix(1.0, 0.5, stormCover(xz - gStorm.xy)) * open;
  vec3 light = uSunColor * max(dot(n, gSun), 0.0) * sun + sky;
  vec3 look = c * light;
  // Low rays meet the hills and the houses, not the sky.
  vec3 bounce = reflect(-view, n);
  vec3 seen = mix(vec3(0.07, 0.085, 0.07) * (light + 0.1), sky, mix(smoothstep(0.04, 0.34, bounce.y), 1.0, sea * 0.7));
  // Houses stand in the water upside down: follow the ray over the roofs of the town.
  if (sea < 0.5 && far < 1500.0) {
    vec3 ray = normalize(vec3(bounce.x, max(bounce.y, 0.05), bounce.z));
    float t = 1.2 + 0.8 * hash12(gl_FragCoord.xy), hit = 0.0;
    for (int i = 0; i < 13; i++) {
      vec3 at = vWorld + ray * t;
      float top = texture2D(gTops, blockUv(at.xz)).r;
      if (at.y < top) { hit = smoothstep(0.0, 0.7, top - at.y); break; }
      t *= 1.36;
    }
    seen = mix(seen, vec3(0.13, 0.125, 0.12) * (light + 0.05), hit * 0.92);
  }
  look += seen * glance * mix(1.0, 0.8, sea);
  vec3 half1 = normalize(gSun + view);
  look += uSunColor * sun * (1.0 - 0.85 * smoothstep(0.88, 0.97, gSun.y)) * (pow(max(dot(n, half1), 0.0), mix(260.0, 70.0, smoothstep(700.0, 3500.0, far))) * mix(2.4, 0.35, smoothstep(700.0, 3500.0, far)) + pow(max(dot(n, half1), 0.0), 40.0) * 0.05);
  // Foam on the shore, on wave tops and in fast water.
  mat2 turned = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 lay = turned * xz;
  float lace = vnoise(lay * 0.09 + gTime * 0.1) * 0.5 + vnoise(turned * lay * 0.21 - gTime * 0.17) * 0.3 + vnoise(xz * 0.53 + gTime * 0.2) * 0.2;
  float shore = sea * (1.0 - smoothstep(0.2, 1.7 + 2.2 * wild, depth + 0.55 * sin(gTime * 0.8 + xz.x * 0.03 + 3.0 * vnoise(xz * 0.012))));
  float caps = sea * smoothstep(0.35, 0.85, wild) * smoothstep(0.56, 0.7, lace) * smoothstep(0.0, 3.5, swell(xz));
  float rapid = (1.0 - sea) * smoothstep(1.1, 3.2, speed) * smoothstep(0.42, 0.66, lace);
  float foam = clamp(shore * smoothstep(0.3, 0.6, lace) + caps * 0.8 + rapid * 0.65, 0.0, 1.0);
  look = mix(look, vec3(0.85, 0.88, 0.87) * (light * 0.5), foam * 0.8);
  // On the page of the six storms the flood is coloured like a map, darker where it is deeper.
  if (uMark > 0.0 && sea < 0.9) {
    vec3 ink = mix(vec3(0.05, 0.3, 0.98), vec3(0.006, 0.045, 0.36), smoothstep(0.15, 2.2, depth)) * (0.75 + 0.45 * light);
    look = mix(look, ink, uMark * (1.0 - sea));
  }
  look += vec3(0.75, 0.85, 1.0) * gFlash.w * 0.18 * exp(-length(gFlash.xyz - vWorld) / 1100.0);
  look = mix(look, gAir.rgb, 1.0 - exp(-far * gAir.w));
  float body = 1.0 - exp(-depth * mix(4.5, 0.42, sea));
  gl_FragColor = vec4(look, clamp(max(body, foam), 0.0, 1.0) * smoothstep(0.06, 0.16, depth));
}`;

const SURFACE_VERTEX = /* glsl */ `
precision highp float;
uniform sampler2D gWater, uSeaMask;
attribute vec3 aOut;
varying vec3 vWorld;
varying float vSide;
varying vec3 vOut;
${PLACE_GLSL}
${STORM_GLSL}
${WAVES}
void main() {
  vec3 p = position;
  vOut = aOut;
  vSide = step(0.5, abs(aOut.x) + abs(aOut.z));
  float sea = texture2D(uSeaMask, fineUv(p.xz)).r;
  if (p.y > -0.5) p.y = vSide > 0.5 ? swell(p.xz) : texture2D(gWater, fineUv(p.xz)).r + swell(p.xz) * smoothstep(0.5, 0.95, sea);
  vWorld = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

export interface SurfaceColors { uSunColor: THREE.IUniform<THREE.Color>; uSkyColor: THREE.IUniform<THREE.Color> }

/** The water: a live flow under the visitor's storm, or the saved flood of a real one. */
export class Water {
  readonly mesh = new THREE.Group();
  /** 0 shows the live water, 1 the saved levels. */
  playback = 0;
  private from = new THREE.Vector4();
  readonly frames = new THREE.Vector3();
  private readonly n: number;
  private depth: THREE.WebGLRenderTarget[];
  private flux: THREE.WebGLRenderTarget[];
  private readonly level: THREE.WebGLRenderTarget;
  private readonly small: THREE.WebGLRenderTarget;
  private readonly fluxPass: Pass;
  private readonly depthPass: Pass;
  private readonly levelPass: Pass;
  private readonly readPass: Pass;
  private readonly startPass: Pass;
  private readonly flood = { value: 0 };
  /** 1 colours the flood like a map. */
  readonly mark = { value: 0 };
  private swap = 1;
  private reading = false;
  private readonly bytes = new Uint8Array(FLOOD_CELLS ** 2 * 4);
  /** Rain that fell so far, for the colour of the rivers. */
  rained = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer, land: Land, pack: Pack, exact: THREE.Texture, smooth: THREE.Texture, colors: SurfaceColors, half: boolean, full: boolean) {
    this.n = half ? (FINE - 1) / 2 + 1 : FINE;
    const { n } = this;
    const step = half ? 2 : 1;
    const ground = new Float32Array(n * n);
    const rest = new Float32Array(n * n * 4);
    for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) {
      const at = r * step * FINE + c * step;
      let h = land.h[at]!;
      let mask = land.mask[at]!;
      let level = land.riverLevel[at]!;
      // The coarse grid keeps narrow rivers open.
      if (half) for (const o of [-1, 1, -FINE, FINE]) if ((land.mask[at + o] ?? 0) >= 200 && land.h[at + o]! < h) { h = land.h[at + o]!; mask = land.mask[at + o]!; level = land.riverLevel[at + o]!; }
      const i = r * n + c;
      ground[i] = h;
      const sea = mask === 255;
      const river = !sea && mask >= 200;
      rest[i * 4] = sea ? Math.max(0, -h) : river ? Math.max(0.5, (level > -900 ? level : h + 1) - h) : 0;
      rest[i * 4 + 1] = sea ? 1 : river ? 0.5 : 0;
    }
    const float = renderer.extensions.has('EXT_color_buffer_float') && full ? THREE.FloatType : THREE.HalfFloatType;
    const groundTexture = new THREE.DataTexture(ground, n, n, THREE.RedFormat, THREE.FloatType);
    const restTexture = new THREE.DataTexture(Uint16Array.from(rest, (v) => THREE.DataUtils.toHalfFloat(v)), n, n, THREE.RGBAFormat, THREE.HalfFloatType, undefined, undefined, undefined, THREE.LinearFilter, THREE.LinearFilter);
    groundTexture.needsUpdate = restTexture.needsUpdate = true;
    this.depth = [0, 1].map(() => target(n, THREE.RGBAFormat, float));
    this.flux = [0, 1].map(() => target(n, THREE.RGBAFormat, float));
    this.level = target(FINE, THREE.RGBAFormat, THREE.HalfFloatType, THREE.LinearFilter);
    this.small = target(FLOOD_CELLS, THREE.RGBAFormat, THREE.UnsignedByteType);
    const dx = { value: BLOCK.size / (n - 1) };
    const dt = { value: half ? 1.4 : 0.72 };
    const shared = { uGround: { value: groundTexture }, uDt: dt, uDx: dx, uRest: { value: restTexture } };
    this.fluxPass = new Pass(FLUX, { ...shared, uDepth: { value: null }, uFlux: { value: null } });
    this.depthPass = new Pass(DEPTH, { ...shared, uDepth: { value: null }, uFlux: { value: null }, gStorm: G.gStorm, gStormSize: G.gStormSize, uRain: { value: 0 }, uDrain: { value: 0 }, uSurge: { value: 0 } });

    const count = pack.arrays.flood!.length / FLOOD_CELLS ** 2;
    const changes = pack.i16('flood');
    const saved = new Uint16Array(changes.length);
    const last = new Int32Array(FLOOD_CELLS ** 2);
    const cells = FLOOD_CELLS ** 2;
    for (let k = 0; k < count; k += 1) for (let i = 0; i < cells; i += 1) {
      last[i] = changes[k * cells + i]! + (k ? last[i]! : i ? last[i - 1]! : 0);
      saved[k * cells + i] = THREE.DataUtils.toHalfFloat(last[i]! / 50);
    }
    const levels = new THREE.DataArrayTexture(saved, FLOOD_CELLS, FLOOD_CELLS, count);
    levels.format = THREE.RedFormat;
    levels.type = THREE.HalfFloatType;
    levels.minFilter = levels.magFilter = THREE.LinearFilter;
    levels.needsUpdate = true;
    const [ox, oz] = pack.floodOrigin;
    this.levelPass = new Pass(LEVEL, {
      ...shared, gHeight: { value: exact }, uDepth: { value: null }, uFlux: { value: null }, uSaved: { value: levels }, uFrames: { value: this.frames }, uFrom: { value: this.from },
      uPlayback: { value: 0 }, uSwap: { value: 1 }, uSavedBox: { value: new THREE.Vector3(ox - 15, oz - 15, FLOOD_CELLS * 30) },
    });
    this.readPass = new Pass(`${PLACE_GLSL}\nuniform sampler2D gWater, uRest; uniform vec3 uSavedBox; out vec4 o;
void main() { vec2 xz = uSavedBox.xy + vUv * uSavedBox.z; vec2 uv = fineUv(xz); float wet = texture(uRest, uv).g; vec2 w = texture(gWater, uv).rg; o = vec4(clamp(w.g / 2.0, 0.0, 1.0) * step(wet, 0.05) * step(0.5, w.r - w.g), 0, 0, 1); }`,
    { gWater: { value: this.level.texture }, uRest: shared.uRest, uSavedBox: this.levelPass.uniforms.uSavedBox! });
    this.startPass = new Pass('uniform sampler2D uRest; out vec4 o; void main() { o = vec4(texelFetch(uRest, ivec2(gl_FragCoord.xy), 0).r, 0, 0, 1); }', { uRest: shared.uRest });
    this.reset();
    G.gWater.value = this.level.texture;

    const mask = new THREE.DataTexture(Uint8Array.from(land.mask, (m, i) => (m === 255 || (m < 200 && land.h[i]! < 0.1) ? 255 : 0)), FINE, FINE, THREE.RedFormat, THREE.UnsignedByteType, undefined, undefined, undefined, THREE.LinearFilter, THREE.LinearFilter);
    mask.unpackAlignment = 1;
    mask.needsUpdate = true;
    const material = new THREE.ShaderMaterial({
      vertexShader: SURFACE_VERTEX, fragmentShader: SURFACE_FRAGMENT, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { ...G, ...colors, gWater: { value: this.level.texture }, gHeight: { value: smooth }, uSeaMask: { value: mask }, uFlood: this.flood, uMark: this.mark },
      // Colour covers what is below it, and the picture stays solid.
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const surface = new THREE.Mesh(this.surface(half ? 200 : 320), material);
    const sides = new THREE.Mesh(this.sides(land), material);
    surface.frustumCulled = sides.frustumCulled = false;
    sides.renderOrder = 2;
    surface.renderOrder = 1;
    this.mesh.add(surface, sides);
  }

  private surface(n: number): THREE.BufferGeometry {
    const geometry = new THREE.PlaneGeometry(BLOCK.size, BLOCK.size, n, n).rotateX(-Math.PI / 2).translate(BLOCK.x0 + BLOCK.size / 2, 0, BLOCK.z0 + BLOCK.size / 2);
    geometry.setAttribute('aOut', new THREE.BufferAttribute(new Int8Array(geometry.getAttribute('position').count * 3), 3));
    return geometry;
  }

  /** The bay where the block is cut. */
  private sides(land: Land): THREE.BufferGeometry {
    const position: number[] = [];
    const out: number[] = [];
    const index: number[] = [];
    const last = FINE - 1;
    const side = (at: (k: number) => [number, number], nx: number, nz: number) => {
      let open = false;
      for (let k = 0; k <= last; k += 2) {
        const [c, r] = at(k);
        const i = r * FINE + c;
        const wet = land.mask[i] === 255;
        const n = position.length / 3;
        const [x, z] = [BLOCK.x0 + c * FINE_STEP + nx * 0.4, BLOCK.z0 + r * FINE_STEP + nz * 0.4];
        position.push(x, 0, z, x, Math.min(-0.6, wet ? drawnY(land.h[i]!) : -0.6), z);
        out.push(nx, 0, nz, nx, 0, nz);
        if (open && wet) index.push(n - 2, n - 1, n, n, n - 1, n + 1);
        open = wet;
      }
    };
    side((k) => [k, last], 0, 1);
    side((k) => [last, last - k], 1, 0);
    side((k) => [0, k], -1, 0);
    side((k) => [last - k, 0], 0, -1);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('aOut', new THREE.Float32BufferAttribute(out, 3));
    geometry.setIndex(index);
    return geometry;
  }

  reset(): void {
    for (const t of this.depth) this.startPass.render(this.renderer, t);
    for (const t of this.flux) { this.renderer.setRenderTarget(t); this.renderer.setClearColor(0, 0); this.renderer.clear(); }
    this.rained = 0;
  }

  /** Move the live water on. `rain` is in millimetres an hour. */
  run(steps: number, rain: number, drain: number, surge: number): void {
    const { fluxPass, depthPass, renderer } = this;
    depthPass.uniforms.uRain!.value = rain / 3.6e6;
    depthPass.uniforms.uDrain!.value = drain;
    depthPass.uniforms.uSurge!.value = surge;
    for (let i = 0; i < steps; i += 1) {
      fluxPass.uniforms.uDepth!.value = this.depth[0]!.texture;
      fluxPass.uniforms.uFlux!.value = this.flux[0]!.texture;
      fluxPass.render(renderer, this.flux[1]!);
      this.flux.reverse();
      depthPass.uniforms.uDepth!.value = this.depth[0]!.texture;
      depthPass.uniforms.uFlux!.value = this.flux[0]!.texture;
      depthPass.render(renderer, this.depth[1]!);
      this.depth.reverse();
    }
  }

  /** Cross over to other saved levels instead of jumping there. */
  crossTo(a: number, b: number, t: number): void {
    if (this.frames.x === a && this.frames.y === b) { this.frames.z = t; return; }
    this.from.set(this.frames.x, this.frames.y, this.frames.z, 0);
    this.frames.set(a, b, t);
    this.swap = 0;
  }

  /** Scrolling runs through the saved levels without any crossing over. */
  showFrame(a: number, b: number, t: number): void {
    this.frames.set(a, b, t);
    this.swap = 1;
  }

  update(seconds: number): void {
    this.swap = Math.min(1, this.swap + seconds / 1.6);
    const u = this.levelPass.uniforms;
    u.uDepth!.value = this.depth[0]!.texture;
    u.uFlux!.value = this.flux[0]!.texture;
    u.uPlayback!.value = this.playback;
    u.uSwap!.value = this.swap * this.swap * (3 - 2 * this.swap);
    this.flood.value = Math.max(this.playback, this.rained);
    this.levelPass.render(this.renderer, this.level);
  }

  /** Depth on land in centimetres on the 30 m cells. The answer comes a moment later, without holding up the picture. */
  async measure(): Promise<Uint8Array | undefined> {
    if (this.reading) return undefined;
    this.reading = true;
    try {
      this.readPass.render(this.renderer, this.small);
      await this.renderer.readRenderTargetPixelsAsync(this.small, 0, 0, FLOOD_CELLS, FLOOD_CELLS, this.bytes);
      return this.bytes;
    } finally {
      this.reading = false;
    }
  }
}
