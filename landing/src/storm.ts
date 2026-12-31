import * as THREE from 'three';
import { G, Pass, PLACE_GLSL, STORM_GLSL } from './shading';

/** Noise that repeats, one slice at a time: soft billows in red, small cells in green. */
const NOISE = /* glsl */ `
uniform float uSlice;
out vec4 o;
vec3 h33(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float cells(vec3 p, float n) {
  p *= n; vec3 i = floor(p), f = fract(p); float best = 1.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 c = vec3(x, y, z); vec3 d = c + h33(mod(i + c, n) + n * 7.0) - f; best = min(best, dot(d, d));
  }
  return 1.0 - sqrt(best);
}
float value(vec3 p, float n) {
  p *= n; vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); float s = 0.0;
  for (int k = 0; k < 8; k++) { vec3 c = vec3(k & 1, (k >> 1) & 1, k >> 2); vec3 w = mix(1.0 - f, f, c); s += h33(mod(i + c, n) + n * 3.0).x * w.x * w.y * w.z; }
  return s;
}
void main() {
  vec3 p = vec3(vUv, uSlice);
  float soft = value(p, 4.0) * 0.5 + value(p, 8.0) * 0.3 + value(p, 16.0) * 0.2;
  float big = cells(p, 4.0) * 0.6 + cells(p, 8.0) * 0.28 + cells(p, 16.0) * 0.12;
  float fine = cells(p, 6.0) * 0.55 + cells(p, 12.0) * 0.3 + cells(p, 24.0) * 0.15;
  o = vec4(clamp(big * 0.72 + soft * 0.45 - 0.12, 0.0, 1.0), fine, soft, 1.0);
}`;

const CLOUD = /* glsl */ `
${STORM_GLSL}
uniform sampler3D uNoise;
uniform sampler2D uSceneDepth;
uniform mat4 uUnproject;
uniform vec3 uEyeAt, gSun, uSunColor, uSkyColor;
uniform vec4 gFlash;
uniform vec2 uNearFar;
uniform float gTime, uSpin, uHold, gNight, uRainy, uSteps;
out vec4 o;

/** The storm without its small shapes. Returns how solid it is, and how high up in it the point lies. */
float shapeAt(vec3 p, out float high) {
  float size = gStormSize.x, eye0 = gStormSize.y;
  vec2 q = p.xz - gStorm.xy;
  float r = length(q);
  high = (p.y - gStormSize.z) / (gStormSize.w - gStormSize.z);
  if (r > size * 1.05 || high < 0.0 || high > 1.0) return 0.0;
  // The eye opens upward like a stadium.
  float eye = eye0 * (0.82 + 1.05 * high * high);
  float wall = smoothstep(eye * 0.86, eye * 1.12 + 26.0, r);
  float angle = atan(q.y, q.x) - 2.3 * log(max(r, 20.0) / eye0) + uSpin;
  float arms = 0.5 + 0.5 * cos(2.0 * angle);
  arms = mix(arms, 0.5 + 0.5 * cos(5.0 * angle + 1.3 * sin(angle)), 0.22);
  float outward = smoothstep(eye0 * 1.5, size * 0.78, r);
  float band = mix(1.0, arms * arms * (3.0 - 2.0 * arms), outward);
  float tall = (0.3 + 0.7 * exp(-max(r - eye0, 0.0) / (size * 0.36))) * (0.5 + 0.5 * band);
  float upright = smoothstep(0.0, 0.05, high) * (1.0 - smoothstep(tall * 0.5, tall, high));
  return wall * (1.0 - smoothstep(size * 0.5, size, r)) * upright * (0.18 + 0.82 * band);
}
vec3 turning(vec3 p) {
  vec2 q = p.xz - gStorm.xy;
  float a = uSpin - 1.5 * log(max(length(q), 60.0) / gStormSize.y);
  float c = cos(a), s = sin(a);
  return vec3(c * q.x - s * q.y, p.y * 1.25 - gTime * 7.0, s * q.x + c * q.y);
}
float thickness(vec3 p, bool fine) {
  float high;
  float shape = shapeAt(p, high);
  if (shape < 0.01) return 0.0;
  vec3 n = turning(p);
  float big = texture(uNoise, n / 1180.0).r;
  float d = shape * 1.45 - (1.0 - big) * 1.22;
  if (d <= 0.0) return 0.0;
  if (fine) {
    float small = texture(uNoise, n / 345.0 + 0.3).g;
    float wisps = texture(uNoise, n / 118.0).g;
    d -= ((1.0 - small) * 0.52 + (1.0 - wisps) * 0.2) * (1.0 - smoothstep(0.3, 1.0, d));
  }
  return clamp(d * 3.0, 0.0, 1.0);
}
float phase(float c, float g) { float g2 = g * g; return (1.0 - g2) / pow(1.0 + g2 - 2.0 * g * c, 1.5) * 0.25; }

void main() {
  o = vec4(0);
  if (gStorm.z < 0.01) return;
  vec4 far = uUnproject * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 dir = normalize(far.xyz / far.w - uEyeAt);
  float z = texture(uSceneDepth, vUv).r;
  vec4 hit = uUnproject * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
  float stop = z >= 1.0 ? 1e6 : length(hit.xyz / hit.w - uEyeAt);
  // The part of the ray inside a drum around the storm.
  float low = 0.0, top = gStormSize.w;
  float t0 = (low - uEyeAt.y) / dir.y, t1 = (top - uEyeAt.y) / dir.y;
  float a = max(min(t0, t1), 0.0), b = min(max(t0, t1), stop);
  vec2 q = uEyeAt.xz - gStorm.xy;
  float R = gStormSize.x * 1.04;
  float qa = dot(dir.xz, dir.xz), qb = dot(q, dir.xz), qc = dot(q, q) - R * R;
  float disc = qb * qb - qa * qc;
  if (disc < 0.0) return;
  a = max(a, (-qb - sqrt(disc)) / qa); b = min(b, (-qb + sqrt(disc)) / qa);
  if (b <= a) return;

  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float base = gStormSize.z;
  float through = 1.0;
  vec3 light = vec3(0);
  float cosine = dot(dir, gSun);
  float glow = mix(phase(cosine, 0.62), phase(cosine, -0.2), 0.45) * 3.1 + 0.32;
  float day = 1.0 - gNight;
  vec3 sunny = uSunColor * 0.8;

  // Cloud first, then the rain under it, in the order the ray meets them.
  float tb = (base - uEyeAt.y) / dir.y;
  bool down = dir.y < 0.0;
  float ca = down ? a : max(a, tb), cb = down ? min(b, tb) : b;
  if (uEyeAt.y < base && down) { ca = 0.0; cb = 0.0; }
  if (cb > ca) {
    float span = cb - ca;
    float step1 = max(span / uSteps, 22.0);
    float t = ca + jitter * step1;
    for (int i = 0; i < 72; i++) {
      if (t > cb || through < 0.02) break;
      vec3 p = uEyeAt + dir * t;
      float high;
      float hull = shapeAt(p, high);
      if (hull < 0.01) { t += step1 * 1.35; continue; }
      float d = thickness(p, true);
      if (d > 0.004) {
        float shade = 0.0, reach = 42.0;
        for (int k = 0; k < 4; k++) { shade += thickness(p + gSun * reach, k < 1) * reach * 0.62; reach *= 2.05; }
        float direct = max(exp(-shade * 0.021), 0.33 * exp(-shade * 0.0046));
        float powder = 1.0 - 0.55 * exp(-d * 5.0);
        vec3 ambient = uSkyColor * mix(0.2, 0.66, smoothstep(0.0, 0.6, high)) * mix(1.0, 0.72, d);
        vec3 c = sunny * direct * glow * powder + ambient;
        c = mix(c * vec3(0.72, 0.78, 0.86), c, smoothstep(0.0, 0.22, high));
        vec3 e = gFlash.xyz - p;
        c += vec3(0.7, 0.82, 1.0) * gFlash.w * 3.4 * exp(-dot(e, e) / 110000.0);
        c += vec3(0.1, 0.12, 0.05) * uHold * (1.0 - d);
        float gone = exp(-d * step1 * 0.034);
        light += through * (1.0 - gone) * c;
        through *= gone;
      }
      t += step1;
    }
  }
  // Rain hangs below in grey curtains.
  float ra = down ? max(a, tb) : a, rb = down ? b : min(b, tb);
  if (uEyeAt.y < base && down) ra = a;
  if (uRainy > 0.01 && rb > ra && through > 0.03) {
    float step2 = (rb - ra) / 9.0;
    float t = ra + jitter * step2;
    for (int i = 0; i < 9; i++) {
      vec3 p = uEyeAt + dir * t;
      vec2 s = p.xz - gStorm.xy;
      float cover = stormCover(s) * (1.0 - smoothstep(gStormSize.x * 0.42, gStormSize.x * 0.85, length(s)));
      float curtain = texture(uNoise, vec3(s.x / 520.0, p.y / 5200.0 + gTime * 0.12, s.y / 520.0)).b;
      float d = cover * smoothstep(0.36, 0.7, curtain) * uRainy;
      float gone = exp(-d * step2 * 0.0011);
      vec3 c = uSkyColor * 0.62 + sunny * 0.05 + vec3(0.7, 0.82, 1.0) * gFlash.w * 0.5;
      light += through * (1.0 - gone) * c;
      through *= gone;
      t += step2;
    }
  }
  o = vec4(light, 1.0 - through);
}`;

/** Rain as falling lines. Each finds the ground below it and starts again. */
const RAIN_VERTEX = /* glsl */ `
precision highp float;
uniform sampler2D gHeight;
uniform float gTime, uAmount, uLength, uSpeed, uTop;
uniform vec3 uCenter;
uniform float uRadius, uHole;
varying float vFade;
${PLACE_GLSL}
attribute float aEnd;
void main() {
  float id = floor(float(gl_VertexID) * 0.5);
  vec2 h = hash22(vec2(id, 3.7)), g = hash22(vec2(id, 11.3));
  float r = mix(uHole, 1.0, sqrt(h.x)) * uRadius, a = h.y * 6.2832 - gTime * 0.12 * (1.0 + g.y) * step(0.001, uHole);
  vec2 xz = uCenter.xz + vec2(cos(a), sin(a)) * r;
  vec2 uv = blockUv(xz);
  bool inside = all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)));
  float ground = inside ? max(texture2D(gHeight, fineUv(xz)).r, 0.0) : 1e5;
  float span = uTop - ground;
  float fall = fract(g.x - gTime * uSpeed / 700.0 * (0.8 + 0.4 * g.y));
  float y = ground + span * fall + aEnd * uLength;
  vec3 p = vec3(xz.x + (y - ground) * 0.09, y, xz.y - (y - ground) * 0.05);
  vFade = step(g.y, uAmount) * smoothstep(0.0, 0.05, fall) * (1.0 - 0.8 * fall) * (1.0 - aEnd * 0.7);
  gl_Position = !inside || g.y > uAmount ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

export class Storm {
  readonly rain: THREE.LineSegments;
  readonly closeRain: THREE.LineSegments;
  readonly cloud: Pass;
  readonly hold = { value: 0 };
  readonly rainy = { value: 0 };
  steps = { value: 40 };

  constructor(renderer: THREE.WebGLRenderer, smooth: THREE.Texture, colors: { uSunColor: THREE.IUniform; uSkyColor: THREE.IUniform }, noiseSize: number, lines: number) {
    const noise = new THREE.WebGL3DRenderTarget(noiseSize, noiseSize, noiseSize, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, depthBuffer: false });
    Object.assign(noise.texture, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping });
    const pass = new Pass(NOISE, { uSlice: { value: 0 } });
    for (let i = 0; i < noiseSize; i += 1) {
      pass.uniforms.uSlice!.value = (i + 0.5) / noiseSize;
      pass.render(renderer, noise as unknown as THREE.WebGLRenderTarget, i);
    }
    this.cloud = new Pass(CLOUD, {
      gStorm: G.gStorm, gStormSize: G.gStormSize, uNoise: { value: noise.texture }, uSceneDepth: { value: null }, uUnproject: { value: new THREE.Matrix4() },
      uEyeAt: { value: new THREE.Vector3() }, gSun: G.gSun, ...colors, gFlash: G.gFlash, uNearFar: { value: new THREE.Vector2() }, gTime: G.gTime,
      uSpin: { value: 0 }, uHold: this.hold, gNight: G.gNight, uRainy: this.rainy, uSteps: this.steps,
    });
    const make = (count: number, uniforms: Record<string, THREE.IUniform>) => {
      const geometry = new THREE.BufferGeometry();
      const end = new Float32Array(count * 2);
      for (let i = 1; i < end.length; i += 2) end[i] = 1;
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 6), 3));
      geometry.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
      const material = new THREE.ShaderMaterial({
        vertexShader: RAIN_VERTEX, transparent: true, depthWrite: false,
        fragmentShader: 'precision highp float; varying float vFade; uniform vec3 uTint; void main() { gl_FragColor = vec4(uTint, vFade * 0.15); }',
        uniforms: { gHeight: { value: smooth }, gTime: G.gTime, uTint: { value: new THREE.Color(0.75, 0.85, 0.95) }, ...uniforms },
        blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      });
      const mesh = new THREE.LineSegments(geometry, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      return mesh;
    };
    this.rain = make(lines, { uAmount: { value: 0 }, uLength: { value: 95 }, uSpeed: { value: 620 }, uTop: { value: 700 }, uCenter: { value: new THREE.Vector3() }, uRadius: { value: 1000 }, uHole: { value: 0.24 } });
    this.closeRain = make(Math.round(lines * 0.8), { uAmount: { value: 0 }, uLength: { value: 7 }, uSpeed: { value: 420 }, uTop: { value: 190 }, uCenter: { value: new THREE.Vector3() }, uRadius: { value: 260 }, uHole: { value: 0 } });
  }
}
