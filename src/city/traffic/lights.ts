import * as THREE from 'three';
import type { VehicleKind } from '../roadVehicles';
import { VEHICLES } from '../roadVehicles';
import { PIXEL, trackPixelSize } from '../roadsideModels';

/**
 * Shadows and lamps of moving vehicles. The scene's shadow map is only redrawn when something still changes, so what
 * moves brings its own shadow: a flat patch on the road, stretched away from the sun.
 */

interface Lamp { x: number; y: number; z: number }
/** Where the lamps sit, in metres from the middle of the vehicle, on its left side. A lamp at x = 0 is the only one. */
const LAMPS: Record<VehicleKind, { front: Lamp; rear: Lamp }> = {
  car: { front: { x: 0.62, y: 0.68, z: 2.2 }, rear: { x: 0.68, y: 0.8, z: -2.25 } },
  suv: { front: { x: 0.72, y: 0.9, z: 2.4 }, rear: { x: 0.78, y: 0.98, z: -2.45 } },
  van: { front: { x: 0.72, y: 0.85, z: 2.52 }, rear: { x: 0.83, y: 0.86, z: -2.6 } },
  truck: { front: { x: 0.75, y: 0.95, z: 3.05 }, rear: { x: 0.85, y: 0.75, z: -3.1 } },
  jeepney: { front: { x: 0.68, y: 1.02, z: 3.05 }, rear: { x: 0.86, y: 0.96, z: -3.1 } },
  tricycle: { front: { x: 0.45, y: 0.85, z: 0.95 }, rear: { x: 0.4, y: 0.6, z: -1.1 } },
  motorbike: { front: { x: 0, y: 0.85, z: 0.75 }, rear: { x: 0, y: 0.7, z: -0.95 } },
};
const WHITE = [1, 0.9, 0.72];
const RED = [0.9, 0.03, 0.015];
const BEAM_M = 15;

export interface TrafficLight {
  /** 0 by day, 1 with every lamp on. */
  lamps: { value: number };
  /** Direction towards the sun or moon. */
  sun: { value: THREE.Vector3 };
  /** How dark a cast shadow is, 0 under solid cloud. */
  shade: { value: number };
}

function instanced(corners: number[], attributes: Record<string, number>, capacity: number): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  for (const [name, size] of Object.entries(attributes)) {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
    attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attribute);
  }
  geometry.instanceCount = 0;
  return geometry;
}

const FRAME = `
attribute vec4 aMiddle; // place, fade
attribute vec3 aLeft;
attribute vec3 aAhead;
attribute vec3 aSize;   // half width, half length, height
vec3 up() { return cross(aAhead, aLeft); }
vec3 onRoad(vec2 at, float lift) { return aMiddle.xyz + aLeft * at.x + aAhead * at.y + up() * lift; }`;

function shadowMaterial(light: TrafficLight): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'traffic-shadows', transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    uniforms: { uSun: light.sun, uShade: light.shade },
    vertexShader: `
uniform vec3 uSun;
varying vec2 vAt;
varying vec2 vHalf;
varying vec2 vCast;
varying float vFade;
${FRAME}
void main() {
  vec3 sun = vec3(dot(uSun, aLeft), dot(uSun, up()), dot(uSun, aAhead));
  // The roof is narrower than the body, so its shadow falls short of a full box's.
  vCast = -sun.xz / max(0.22, sun.y) * aSize.z * 0.8;
  vHalf = aSize.xy;
  vFade = aMiddle.w;
  vec2 low = min(-vHalf, vCast - vHalf) - 0.5;
  vec2 high = max(vHalf, vCast + vHalf) + 0.5;
  vAt = mix(low, high, position.xy * 0.5 + 0.5);
  gl_Position = projectionMatrix * viewMatrix * vec4(onRoad(vAt, 0.03), 1.0);
}`,
    fragmentShader: `
uniform float uShade;
varying vec2 vAt;
varying vec2 vHalf;
varying vec2 vCast;
varying float vFade;
float outside(vec2 p) {
  vec2 d = abs(p) - (vHalf - 0.25);
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
void main() {
  // The nearest of the places that the body passes over on its way along the shadow.
  float t = clamp(dot(vAt, vCast) / max(dot(vCast, vCast), 1e-4), 0.0, 1.0);
  float thrown = min(outside(vAt - vCast * t), min(outside(vAt), outside(vAt - vCast)));
  float shade = uShade * (1.0 - smoothstep(0.05, 0.4, thrown));
  // Hardly any light gets under the body, whatever the weather.
  float under = 0.62 * (1.0 - smoothstep(-0.45, 0.45, outside(vAt)));
  gl_FragColor = vec4(0.0, 0.0, 0.0, max(shade, under) * vFade);
}`,
  });
}

function beamMaterial(light: TrafficLight): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'traffic-beams', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
    uniforms: { uLamps: light.lamps },
    vertexShader: `
varying vec2 vAt;
varying float vFade;
${FRAME}
void main() {
  vAt = position.xy * 0.5 + 0.5;
  vFade = aMiddle.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(onRoad(vec2(position.x * (aSize.x + 1.6), aSize.y - 0.2 + vAt.y * ${BEAM_M.toFixed(1)}), 0.05), 1.0);
}`,
    fragmentShader: `
uniform float uLamps;
varying vec2 vAt;
varying float vFade;
void main() {
  float across = abs(vAt.x * 2.0 - 1.0);
  float width = mix(0.45, 1.0, vAt.y);
  float glow = smoothstep(0.0, 0.12, vAt.y) * pow(1.0 - vAt.y, 1.6) * (1.0 - smoothstep(width * 0.45, width, across));
  gl_FragColor = vec4(vec3(1.0, 0.86, 0.62) * glow * 0.13 * uLamps * vFade, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
}

function glowMaterial(light: TrafficLight): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'traffic-glows', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uHeight: { value: 1080 }, uLamps: light.lamps },
    vertexShader: `
attribute vec3 aAt;
attribute vec3 aFacing;
attribute vec3 aColour;
uniform float uLamps;
varying vec2 vAt;
varying vec3 vColour;
${PIXEL}
void main() {
  vAt = position.xy;
  vec4 mvPosition = viewMatrix * vec4(aAt, 1.0);
  float depth = max(0.1, -mvPosition.z);
  float turned = dot(aFacing, normalize(cameraPosition - aAt));
  // Pulled a little towards the viewer so that the bodywork does not cut the glow in half.
  mvPosition.xyz *= 1.0 - min(0.5, 0.35 / depth);
  float radius = 0.5;
  float shown = max(radius, 2.2 * pixelAt(depth));
  vColour = aColour * uLamps * (radius / shown) * smoothstep(-0.05, 0.55, turned);
  mvPosition.xy += position.xy * shown;
  gl_Position = projectionMatrix * mvPosition;
}`,
    fragmentShader: `
varying vec2 vAt;
varying vec3 vColour;
void main() {
  float d = length(vAt);
  float glow = exp(-d * d * 26.0) * 1.8 + 0.14 * pow(max(0.0, 1.0 - d), 2.0);
  gl_FragColor = vec4(vColour * glow, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
}

/** Everything about one moving vehicle that its shadow and lamps need. */
export interface Pose {
  kind: VehicleKind;
  /** Column vectors: left, up, ahead, place. */
  matrix: Float32Array;
  braking: boolean;
}

/** Shadows, beams and lamp glows, refilled for every picture. */
export class TrafficLights {
  readonly group = new THREE.Group();
  private readonly shadows: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly beams: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly glows: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private patches = 0;
  private lamps = 0;

  constructor(private readonly light: TrafficLight, private readonly patchRoom: number, private readonly lampRoom: number) {
    const square = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];
    const flat = instanced(square, { aMiddle: 4, aLeft: 3, aAhead: 3, aSize: 3 }, patchRoom);
    this.shadows = new THREE.Mesh(flat, shadowMaterial(light));
    this.beams = new THREE.Mesh(flat, beamMaterial(light));
    this.glows = new THREE.Mesh(instanced(square, { aAt: 3, aFacing: 3, aColour: 3 }, lampRoom), glowMaterial(light));
    // Seen from above, the corners of a patch run clockwise.
    for (const mesh of [this.shadows, this.beams]) mesh.material.side = THREE.DoubleSide;
    trackPixelSize(this.glows);
    for (const [mesh, name, order] of [[this.shadows, 'traffic-shadows', 0], [this.beams, 'traffic-beams', 1], [this.glows, 'traffic-glows', 4]] as const) {
      mesh.name = name;
      mesh.renderOrder = order;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
  }

  clear(): void {
    this.patches = this.lamps = 0;
  }

  /** `fade` runs from 1 nearby to 0 where the patch on the road is left out. */
  add({ kind, matrix: m, braking }: Pose, fade: number): void {
    const { width, length, height } = VEHICLES[kind];
    if (fade > 0 && this.patches < this.patchRoom) {
      const { aMiddle, aLeft, aAhead, aSize } = this.shadows.geometry.attributes;
      const i = this.patches++;
      aMiddle.array.set([m[12], m[13], m[14], fade], i * 4);
      aLeft.array.set([m[0], m[1], m[2]], i * 3);
      aAhead.array.set([m[8], m[9], m[10]], i * 3);
      aSize.array.set([width / 2 - 0.08, length / 2, height], i * 3);
    }
    if (this.light.lamps.value < 0.01) return;
    const { front, rear } = LAMPS[kind];
    for (const [lamp, colour, facing, power] of [[front, WHITE, 1, 1], [rear, RED, -1, braking ? 1.6 : 0.6]] as const) {
      for (const side of lamp.x === 0 ? [1] : [1, -1]) {
        if (this.lamps >= this.lampRoom) return;
        const { aAt, aFacing, aColour } = this.glows.geometry.attributes;
        const [x, y, z] = [lamp.x * side, lamp.y, lamp.z];
        const i = this.lamps++;
        aAt.array.set([0, 1, 2].map((k) => m[12 + k] + m[k] * x + m[4 + k] * y + m[8 + k] * z), i * 3);
        aFacing.array.set([m[8] * facing, m[9] * facing, m[10] * facing], i * 3);
        aColour.array.set(colour.map((v) => v * power), i * 3);
      }
    }
  }

  finish(): void {
    const on = this.light.lamps.value > 0.01;
    for (const [mesh, count] of [[this.shadows, this.patches], [this.glows, on ? this.lamps : 0]] as const) {
      mesh.geometry.instanceCount = count;
      mesh.visible = count > 0;
      if (count === 0) continue;
      for (const attribute of Object.values(mesh.geometry.attributes)) {
        if (!(attribute instanceof THREE.InstancedBufferAttribute)) continue;
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
    this.beams.visible = on && this.patches > 0;
  }
}
