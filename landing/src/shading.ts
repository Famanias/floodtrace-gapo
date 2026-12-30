import * as THREE from 'three';
import { BLOCK, FINE } from './block';

/** Values that every material on the model reads. */
export const G = {
  gTime: { value: 0 },
  gSun: { value: new THREE.Vector3(-0.5, 0.75, 0.42).normalize() },
  /** Storm centre x and z, how strong it is from 0 to 1, and how far it has turned. */
  gStorm: { value: new THREE.Vector4(-3200, 1800, 1, 0) },
  /** Storm radius, eye radius, height of the cloud base and of its top. */
  gStormSize: { value: new THREE.Vector4(1650, 235, 640, 1500) },
  /** Sky light that every place gets, from the baked height map. */
  gSky: { value: null as THREE.Texture | null },
  gHeight: { value: null as THREE.Texture | null },
  gWater: { value: null as THREE.Texture | null },
  /** Height of the roofs and the ground, seen from above. */
  gTops: { value: null as THREE.Texture | null },
  /** Position of the last lightning and how bright it still is. */
  gFlash: { value: new THREE.Vector4(0, 800, 0, 0) },
  /** Colour and density of the air. */
  gAir: { value: new THREE.Vector4(0.45, 0.55, 0.7, 0) },
  gNight: { value: 0 },
  /** Grey light under a closed sky, for the chapter on the river. */
  gOvercast: { value: 0 },
  gWet: { value: 0 },
};

export const PLACE_GLSL = /* glsl */ `
#define BLOCK_X ${BLOCK.x0.toFixed(1)}
#define BLOCK_Z ${BLOCK.z0.toFixed(1)}
#define BLOCK_SIZE ${BLOCK.size.toFixed(1)}
#define FINE_N ${FINE.toFixed(1)}
vec2 blockUv(vec2 xz) { return (xz - vec2(BLOCK_X, BLOCK_Z)) / BLOCK_SIZE; }
/** Texture position whose samples sit on the corners of the block. */
vec2 fineUv(vec2 xz) { return (blockUv(xz) * (FINE_N - 1.0) + 0.5) / FINE_N; }
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return vnoise(p) * 0.5 + vnoise(p * 2.03 + 7.1) * 0.25 + vnoise(p * 4.1 + 3.7) * 0.125 + vnoise(p * 8.2 + 1.3) * 0.0625; }
`;

export const STORM_GLSL = /* glsl */ `
uniform vec4 gStorm;
uniform vec4 gStormSize;
/** How much cloud stands over a point of the storm's own plane, from 0 to 1. */
float stormCover(vec2 q) {
  float r = length(q);
  float size = gStormSize.x, eye = gStormSize.y;
  float arms = 0.5 + 0.5 * cos(2.0 * (atan(q.y, q.x) - 2.3 * log(max(r, 20.0) / eye) + gStorm.w));
  float body = 1.0 - smoothstep(size * 0.5, size * 1.02, r);
  body *= mix(1.0, 0.25 + 0.75 * arms, smoothstep(eye * 1.6, size * 0.8, r));
  return body * smoothstep(eye * 0.72, eye * 1.2, r) * gStorm.z;
}
`;

const HEAD = /* glsl */ `
varying vec3 vWorld;
uniform float gTime, gNight, gOvercast, gWet;
uniform vec3 gSun;
uniform vec4 gFlash, gAir;
uniform sampler2D gSky, gHeight, gWater;
${PLACE_GLSL}
${STORM_GLSL}
/** Share of the sun that gets past the storm. */
float sunThrough(vec3 p) {
  vec2 q = p.xz + gSun.xz / max(gSun.y, 0.2) * (gStormSize.z + 120.0 - p.y) - gStorm.xy;
  return (1.0 - 0.9 * stormCover(q)) * (1.0 - 0.93 * gOvercast);
}
/** Share of the sky that a point sees between the houses. */
float skySeen(vec3 p, vec3 n) {
  vec2 uv = blockUv(p.xz + n.xz * 2.6);
  float open = texture2D(gSky, uv).r;
  float up = clamp((p.y - texture2D(gHeight, fineUv(p.xz)).r) / 16.0, 0.0, 1.0);
  open = mix(open, 1.0, up * 0.75 * (1.0 - n.y * n.y));
  vec2 q = p.xz - gStorm.xy;
  float roof = (1.0 - smoothstep(gStormSize.x * 0.5, gStormSize.x * 1.15, length(q))) * smoothstep(gStormSize.y * 0.3, gStormSize.y * 1.7, length(q));
  return open * (1.0 - 0.42 * roof * gStorm.z);
}
vec3 throughAir(vec3 color, vec3 p) {
  float far = length(p - cameraPosition);
  return mix(color, gAir.rgb, 1.0 - exp(-far * gAir.w));
}
vec3 flashLight(vec3 p, vec3 n) {
  vec3 d = gFlash.xyz - p;
  float l = length(d);
  return vec3(0.75, 0.85, 1.0) * gFlash.w * (0.3 + 0.7 * max(0.0, dot(n, d / l))) * exp(-l / 1100.0);
}
`;

export interface Dress {
  key: string;
  uniforms?: Record<string, THREE.IUniform>;
  vertexHead?: string;
  /** Runs once `transformed` is known. */
  vertex?: string;
  fragmentHead?: string;
  /** Sets `diffuseColor.rgb`. */
  color?: string;
  /** Changes `normal`, which is in view space. */
  normal?: string;
  /** Adds to `totalEmissiveRadiance`. */
  glow?: string;
}

/** Give a three.js material the light, shade and air of the model, on top of whatever it already does. */
export function dress<T extends THREE.Material>(material: T, look: Dress): T {
  const before = material.onBeforeCompile;
  const keyBefore = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    Object.assign(shader.uniforms, G, look.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWorld;\n${look.vertexHead ?? ''}`)
      .replace('#include <project_vertex>', `${look.vertex ?? ''}
vec4 inWorld = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
inWorld = instanceMatrix * inWorld;
#endif
vWorld = (modelMatrix * inWorld).xyz;
#include <project_vertex>`);
    let fragment = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${HEAD}\n${look.fragmentHead ?? ''}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
{
  vec3 worldN = inverseTransformDirection(normal, viewMatrix);
  float lit = sunThrough(vWorld);
  float open = skySeen(vWorld, worldN);
  reflectedLight.directDiffuse *= lit;
  reflectedLight.directSpecular *= lit;
  reflectedLight.indirectDiffuse *= open;
  reflectedLight.indirectSpecular *= open * mix(1.0, lit, 0.4);
  reflectedLight.indirectDiffuse += diffuseColor.rgb * flashLight(vWorld, worldN) * open;
}`)
      .replace('#include <opaque_fragment>', 'outgoingLight = throughAir(outgoingLight, vWorld);\n#include <opaque_fragment>');
    if (look.color) fragment = fragment.replace('#include <color_fragment>', `#include <color_fragment>\n${look.color}`);
    if (look.normal) fragment = fragment.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${look.normal}`);
    if (look.glow) fragment = fragment.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${look.glow}`);
    shader.fragmentShader = fragment;
  };
  material.customProgramCacheKey = () => `${keyBefore}|landing-${look.key}`;
  return material;
}

/** A pass that fills a texture, or the screen. */
export class Pass {
  private static readonly triangle = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  readonly material: THREE.RawShaderMaterial;

  constructor(fragmentShader: string, readonly uniforms: Record<string, THREE.IUniform>, defines: Record<string, string | number> = {}) {
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms, defines, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      vertexShader: 'in vec3 position; out vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position, 1.0); }',
      fragmentShader: `precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D;\n#define texture2D texture\nin vec2 vUv;\n${fragmentShader}`,
    });
    const mesh = new THREE.Mesh(Pass.triangle, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }

  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, layer = 0): void {
    renderer.setRenderTarget(target, layer);
    renderer.render(this.scene, this.camera);
  }
}
