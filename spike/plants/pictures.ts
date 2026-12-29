import * as THREE from 'three';
import { PLANT, PLANT_KINDS, writePlant, type PlantKind } from './models';
import { PICTURE_ELEVATIONS_DEG, PICTURE_SIDES, type PlantUniforms } from './shading';

/**
 * Pictures of our own plant models for far away, taken on the graphics card when the page opens. Each kind has one
 * column, with a picture from each side and height. One texture holds the colours and one the direction each spot faces,
 * so the pictures still react to the sun, the hour and the storm.
 */
const VERTEX = /* glsl */ `
in vec3 color;
in vec2 cell;
in vec2 aim;
uniform vec3 uSize;
uniform float uKind;
uniform vec2 uCells;
out vec2 vUv;
out vec3 vColor;
out vec3 vFacing;
out vec2 vInside;
void main() {
  // The camera looks from this side and height. The same rules as pictureCard() in shading.ts.
  vec3 toward = vec3(cos(aim.x) * cos(aim.y), sin(aim.y), sin(aim.x) * cos(aim.y));
  vec3 right = normalize(vec3(toward.z, 0.0, -toward.x));
  vec3 up = cross(toward, right);
  vec3 p = position - vec3(0.0, uSize.z, 0.0);
  float halfHeight = uSize.y * cos(aim.y) + uSize.x * sin(aim.y);
  vInside = vec2(dot(p, right) / uSize.x, dot(p, up) / halfHeight);
  gl_Position = vec4((cell + 0.5 + vInside * 0.5) / uCells * 2.0 - 1.0, -dot(p, toward) / 60.0, 1.0);
  vUv = uv;
  vColor = color;
  vFacing = vec3(dot(normal, right), dot(normal, up), dot(normal, toward));
}`;

const FRAGMENT = /* glsl */ `
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outNormal;
uniform sampler2D uLeaves;
uniform vec3 uBackdrop;
uniform bool uIsBackdrop;
in vec2 vUv;
in vec3 vColor;
in vec3 vFacing;
in vec2 vInside;
void main() {
  if (uIsBackdrop) {
    // Clear, but leaf coloured, so that small copies of the picture have no dark rim.
    outColor = vec4(sqrt(uBackdrop), 0.0);
    outNormal = vec4(0.5, 0.6, 0.95, 1.0);
    return;
  }
  if (abs(vInside.x) > 0.97 || abs(vInside.y) > 0.97) discard;
  vec4 leaf = texture(uLeaves, vUv);
  if (leaf.a < 0.45) discard;
  outColor = vec4(sqrt(clamp(vColor * leaf.rgb * 2.0, 0.0, 1.0)), 1.0);
  outNormal = vec4(normalize(vFacing) * 0.5 + 0.5, 1.0);
}`;

/** Average leaf colour of a kind, weighted by nothing more than its corners. */
function meanColor(geometry: THREE.BufferGeometry): THREE.Vector3 {
  const colors = geometry.getAttribute('color');
  const flex = geometry.getAttribute('flex');
  const mean = new THREE.Vector3();
  let leaves = 0;
  for (let i = 0; i < colors.count; i++) {
    if (flex.getY(i) <= 0) continue;
    mean.x += colors.getX(i);
    mean.y += colors.getY(i);
    mean.z += colors.getZ(i);
    leaves++;
  }
  return mean.multiplyScalar(1 / Math.max(1, leaves));
}

export interface PlantPictures {
  /** Take the pictures again, after the graphics card has lost them. */
  take: () => void;
  dispose: () => void;
}

export function takePictures(renderer: THREE.WebGLRenderer, uniforms: PlantUniforms, cellPixels: number): PlantPictures {
  const rows = PICTURE_ELEVATIONS_DEG.length * PICTURE_SIDES;
  const target = new THREE.WebGLRenderTarget(PLANT_KINDS * cellPixels, rows * cellPixels, {
    count: 2,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });
  // Set every kind's size at once, because the drawing below and the city both need them.
  for (const kind of Object.values(PLANT)) {
    const { radius, top } = writePlant(kind, 'near').extent();
    uniforms.uKindSize.value[kind]!.set(radius * 1.05, (top / 2) * 1.05, top / 2);
  }

  const take = () => {
    const scene = new THREE.Scene();
    const waste: Array<{ dispose: () => void }> = [];
    const views = rows;
    const cells = new Float32Array(views * 2);
    const aims = new Float32Array(views * 2);
    for (const kind of Object.values(PLANT)) {
      for (let row = 0; row < PICTURE_ELEVATIONS_DEG.length; row++) {
        for (let side = 0; side < PICTURE_SIDES; side++) {
          const i = row * PICTURE_SIDES + side;
          cells.set([kind, i], i * 2);
          aims.set([((side + 0.5) / PICTURE_SIDES) * Math.PI * 2, (PICTURE_ELEVATIONS_DEG[row]! * Math.PI) / 180], i * 2);
        }
      }
      const model = writePlant(kind as PlantKind, 'near').build();
      const backdrop = meanColor(model);
      const material = (isBackdrop: boolean) => {
        const made = new THREE.ShaderMaterial({
          glslVersion: THREE.GLSL3,
          vertexShader: isBackdrop ? VERTEX.replace(/gl_Position = .*/, 'gl_Position = vec4((cell + 0.5 + position.xy * 0.5) / uCells * 2.0 - 1.0, 0.99, 1.0);') : VERTEX,
          fragmentShader: FRAGMENT,
          side: THREE.DoubleSide,
          uniforms: {
            uSize: { value: uniforms.uKindSize.value[kind] },
            uKind: { value: kind },
            uCells: { value: new THREE.Vector2(PLANT_KINDS, rows) },
            uLeaves: uniforms.uLeaves,
            uBackdrop: { value: backdrop },
            uIsBackdrop: { value: isBackdrop },
          },
        });
        waste.push(made);
        return made;
      };
      const card = new THREE.PlaneGeometry(2, 2);
      card.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
      for (const [source, isBackdrop] of [[card, true], [model, false]] as const) {
        const geometry = new THREE.InstancedBufferGeometry();
        geometry.index = source.index;
        for (const name of ['position', 'normal', 'uv', 'color']) geometry.setAttribute(name, source.getAttribute(name));
        geometry.setAttribute('cell', new THREE.InstancedBufferAttribute(cells.slice(), 2));
        geometry.setAttribute('aim', new THREE.InstancedBufferAttribute(aims.slice(), 2));
        geometry.instanceCount = views;
        const mesh = new THREE.Mesh(geometry, material(isBackdrop));
        mesh.frustumCulled = false;
        mesh.renderOrder = isBackdrop ? 0 : 1;
        scene.add(mesh);
        waste.push(geometry);
      }
    }
    const before = renderer.getRenderTarget();
    const shadowsWaiting = renderer.shadowMap.needsUpdate;
    renderer.shadowMap.needsUpdate = false;
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, new THREE.Camera());
    renderer.setRenderTarget(before);
    renderer.shadowMap.needsUpdate = shadowsWaiting;
    for (const thing of waste) thing.dispose();
    uniforms.uPictureColor.value = target.textures[0]!;
    uniforms.uPictureNormal.value = target.textures[1]!;
  };
  take();
  return { take, dispose: () => target.dispose() };
}
