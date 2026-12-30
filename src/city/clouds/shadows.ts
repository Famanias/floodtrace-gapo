import * as THREE from 'three';
import { BlendFunction, Effect, EffectAttribute } from 'postprocessing';
import { PLACE_LOOKUP } from './shaders';
import type { CloudForm } from './weather';

/**
 * Soft shadows that the clouds drag across the city. They darken the finished picture where its depth shows ground in
 * the shade, so every surface gets them alike and none of the city's own materials has to know about clouds.
 */

const FRAGMENT = `
  ${PLACE_LOOKUP}
  uniform mat4 uToWorld;
  uniform vec3 uEye;
  uniform vec3 uSun;
  uniform float uBase;
  uniform float uStrength;
  uniform float uFog;
  void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
    outputColor = inputColor;
    if (uStrength < 0.01 || depth >= 0.9999999) return;
    vec4 world = uToWorld * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
    vec3 p = world.xyz / world.w;
    vec2 cloud = p.xz + uSun.xz / uSun.y * max(uBase - p.y, 0.0);
    // The texture repeats after kilometres, so look it up at full detail and soften the edge here.
    float shade = smoothstep(0.10, 0.75, cloudAt(cloud));
    // Haze lies between the viewer and the far shadows and is not in the shade itself.
    float haze = length(p - uEye) * uFog;
    shade *= uStrength * exp(-haze * haze);
    outputColor.rgb *= mix(vec3(1.0), vec3(0.46, 0.52, 0.62), shade);
  }
`;

export class CloudShadows extends Effect {
  enabled = true;
  private strength = 0;

  constructor(private readonly camera: THREE.Camera) {
    super('CloudShadows', FRAGMENT, {
      attributes: EffectAttribute.DEPTH,
      blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform>([
        ['uPlaces', new THREE.Uniform(null)],
        ['uDrift', new THREE.Uniform(new THREE.Vector2())],
        ['uCover', new THREE.Uniform(0)],
        ['uToWorld', new THREE.Uniform(new THREE.Matrix4())],
        ['uEye', new THREE.Uniform(new THREE.Vector3())],
        ['uSun', new THREE.Uniform(new THREE.Vector3(0, 1, 0))],
        ['uBase', new THREE.Uniform(800)],
        ['uStrength', new THREE.Uniform(0)],
        ['uFog', new THREE.Uniform(0)],
      ]),
    });
  }

  setPlaces(texture: THREE.Texture, drift: THREE.Vector2): void {
    this.uniforms.get('uPlaces')!.value = texture;
    (this.uniforms.get('uDrift')!.value as THREE.Vector2).copy(drift);
  }

  setLight(sun: THREE.Vector3, form: CloudForm, strength: number, fogDensity: number): void {
    // A low sun would throw the shadows many kilometres away and stretch them out of shape.
    (this.uniforms.get('uSun')!.value as THREE.Vector3).copy(sun).setY(Math.max(sun.y, 0.25));
    this.uniforms.get('uCover')!.value = form.cover;
    this.uniforms.get('uBase')!.value = form.baseM;
    this.uniforms.get('uFog')!.value = fogDensity;
    this.strength = strength;
  }

  override update(): void {
    this.uniforms.get('uStrength')!.value = this.enabled ? this.strength : 0;
    (this.uniforms.get('uToWorld')!.value as THREE.Matrix4).copy(this.camera.matrixWorld).multiply(this.camera.projectionMatrixInverse);
    (this.uniforms.get('uEye')!.value as THREE.Vector3).setFromMatrixPosition(this.camera.matrixWorld);
  }
}
