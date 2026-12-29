import * as THREE from 'three';
import type { ViewSpec } from '../../src/geo/view';
import { sceneToLngLat } from '../../src/geo/projection';
import { ModelBuilder, SURFACES, type Point, type Surface } from './kit';
import { MODELS, type LandmarkId } from './models';

export interface LandmarkSite {
  id: LandmarkId;
  /** Scene position in metres. */
  x: number;
  z: number;
  /** Turn of the model's own axis from east towards north. */
  angleDeg: number;
  /** Counter-clockwise outline in the model's own frame. Empty when the landmark is not mapped as a building. */
  outline: Point[];
  replacesOsmIds: number[];
}

/** OpenStreetMap buildings that a landmark model replaces, so the plain block must not be drawn too. */
export const LANDMARK_OSM_IDS: ReadonlySet<number> = new Set([
  540967257, 29252684, 103259772, 1420957195, 1420957196, 114541568, 473937732, 836693084, 131639035, 540975625, 540975627, 148064870,
]);

const LABEL_RANGE_M = 5_000;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function validateLandmarkSites(raw: unknown): LandmarkSite[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('landmark list is empty or malformed');
  return raw.map((value, index) => {
    const site = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
    if (typeof site.id !== 'string' || !Object.hasOwn(MODELS, site.id)) throw new Error(`landmark ${index} has no model`);
    if (!finite(site.x) || !finite(site.z) || !finite(site.angleDeg)) throw new Error(`landmark ${site.id} has an invalid position`);
    const outline = site.outline;
    if (!Array.isArray(outline) || (outline.length > 0 && outline.length < 3) || outline.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(finite))) {
      throw new Error(`landmark ${site.id} has an invalid outline`);
    }
    if (!Array.isArray(site.replacesOsmIds) || !site.replacesOsmIds.every(Number.isInteger)) throw new Error(`landmark ${site.id} has invalid building ids`);
    return value as LandmarkSite;
  });
}

/** Scene position of a point given in a landmark's own frame. */
export function siteToScene(site: LandmarkSite, [u, v]: Point): [x: number, z: number] {
  const angle = THREE.MathUtils.degToRad(site.angleDeg);
  return [site.x + u * Math.cos(angle) - v * Math.sin(angle), site.z - u * Math.sin(angle) - v * Math.cos(angle)];
}

/** Lowest ground under the outline, so no wall floats. */
export function siteGround(site: LandmarkSite, sample: (x: number, z: number) => number): number {
  const points: Point[] = site.outline.length > 0 ? site.outline : [[0, 0]];
  return Math.min(...points.map((p) => sample(...siteToScene(site, p))));
}

const STONE_PATTERN = `#include <color_fragment>
{
  // Courses of cut stone with staggered joints, drawn in the wall's own direction.
  vec3 n = abs(vStoneNormal);
  float along = n.x > n.z ? vStonePosition.z : vStonePosition.x;
  vec2 cell = n.y > 0.7 ? vStonePosition.xz / vec2(0.9, 0.9) : vec2(along / 0.95, vStonePosition.y / 0.42);
  cell.x += 0.5 * mod(floor(cell.y), 2.0);
  vec2 id = floor(cell);
  vec2 edge = min(fract(cell), 1.0 - fract(cell)) * vec2(0.95, 0.42);
  vec2 blur = fwidth(cell) * vec2(0.95, 0.42);
  float joint = smoothstep(0.0, 0.03 + max(blur.x, blur.y), min(edge.x, edge.y));
  float tone = fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5453);
  float detail = 1.0 - smoothstep(0.15, 0.6, max(blur.x, blur.y));
  diffuseColor.rgb *= mix(0.93, mix(0.62, 0.8 + 0.34 * tone, joint), detail);
}`;

function createMaterials(): Record<Surface, THREE.MeshStandardMaterial> {
  const make = (roughness: number, metalness = 0, emissive = '#000000') =>
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness, emissive, emissiveIntensity: 0 });
  const stone = make(0.95);
  stone.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStonePosition;\nvarying vec3 vStoneNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStonePosition = position;\nvStoneNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStonePosition;\nvarying vec3 vStoneNormal;')
      .replace('#include <color_fragment>', STONE_PATTERN);
  };
  return {
    wall: make(0.85),
    stone,
    roof: make(0.55, 0.1),
    glass: make(0.18, 0.2),
    litGlass: make(0.18, 0.2, '#ffc57a'),
    lamp: make(0.3, 0, '#ffe2a0'),
  };
}

function createLabel(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  const font = '600 40px system-ui, sans-serif';
  context.font = font;
  canvas.width = Math.ceil(context.measureText(text).width) + 48;
  canvas.height = 72;
  context.font = font;
  context.fillStyle = 'rgba(20, 24, 30, 0.82)';
  context.beginPath();
  context.roundRect(0, 0, canvas.width, canvas.height, 14);
  context.fill();
  context.fillStyle = '#f5f2eb';
  context.textBaseline = 'middle';
  context.fillText(text, 24, canvas.height / 2 + 2);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  // toneMapped and fog are off so the text stays readable at any hour. The size is constant on screen.
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, sizeAttenuation: false, depthWrite: false, toneMapped: false, fog: false }));
  const height = 0.022;
  sprite.scale.set((height * canvas.width) / canvas.height, height, 1);
  sprite.center.set(0.5, 0);
  sprite.renderOrder = 10;
  return sprite;
}

export interface Landmarks {
  models: THREE.Group;
  labels: THREE.Group;
  /** Camera view that frames one landmark, with the height to look at. */
  views: Map<LandmarkId, { name: string; view: ViewSpec; targetY: number }>;
  setNightFactor: (nightFactor: number) => void;
  /** Hide names that are too far away to be useful. */
  updateLabels: (camera: THREE.Camera) => void;
}

/** Direction to look in, in degrees clockwise from north, that shows each landmark's front. */
const FRONT_BEARING: Partial<Record<LandmarkId, number>> = {
  'ulo-ng-apo': 30, 'kalaklan-lighthouse': 330, 'marina-lighthouse': 25, 'spanish-gate': 62, 'st-joseph-church': 68, 'st-columban-church': 340,
  'city-hall': 335, 'sm-central': 235, 'sm-downtown': 335, 'harbor-point-west': 25, 'convention-center': 335,
};

export function landmarkView(site: LandmarkSite): ViewSpec {
  const reach = Math.max(8, ...site.outline.map(([u, v]) => Math.hypot(u, v)));
  const size = Math.max(reach, MODELS[site.id].height);
  return { target: sceneToLngLat(site.x, site.z), distance: Math.max(26, size * 2.7), pitchDeg: size > 40 ? 62 : 74, bearingDeg: FRONT_BEARING[site.id] ?? 0 };
}

/** Build every landmark. All of them together cost one draw call per surface type, plus the names. */
export function buildLandmarks(sites: LandmarkSite[], sample: (x: number, z: number) => number, withLabels = true): Landmarks {
  const models = new THREE.Group();
  models.name = 'landmarks';
  const labels = new THREE.Group();
  labels.name = 'landmark-names';
  const views: Landmarks['views'] = new Map();
  const merged = new Map<Surface, THREE.BufferGeometry[]>(SURFACES.map((surface) => [surface, []]));

  for (const site of sites) {
    const model = MODELS[site.id];
    const builder = new ModelBuilder();
    model.build(builder, site.outline);
    const ground = siteGround(site, sample);
    const placement = new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(site.angleDeg)).setPosition(site.x, ground, site.z);
    for (const [surface, geometry] of builder.build()) {
      // The stone pattern reads positions near the origin, so keep those models unmerged.
      if (surface === 'stone') {
        const mesh = new THREE.Mesh(geometry);
        mesh.applyMatrix4(placement);
        mesh.userData.surface = surface;
        models.add(mesh);
      } else merged.get(surface)!.push(geometry.applyMatrix4(placement));
    }
    if (!model.name) continue;
    views.set(site.id, { name: model.name, view: landmarkView(site), targetY: ground + model.height * 0.42 });
    if (withLabels) {
      const label = createLabel(model.name);
      label.position.set(site.x, ground + model.height + 2, site.z);
      labels.add(label);
    }
  }

  const materials = createMaterials();
  for (const [surface, geometries] of merged) {
    if (geometries.length === 0) continue;
    const mesh = new THREE.Mesh(joinGeometries(geometries));
    mesh.userData.surface = surface;
    models.add(mesh);
  }
  for (const child of models.children as THREE.Mesh[]) {
    const surface = child.userData.surface as Surface;
    child.name = `landmark-${surface}`;
    child.material = materials[surface];
    child.castShadow = surface !== 'glass' && surface !== 'litGlass';
    child.receiveShadow = true;
  }

  const position = new THREE.Vector3();
  return {
    models,
    labels,
    views,
    setNightFactor: (nightFactor) => {
      const night = THREE.MathUtils.clamp(nightFactor, 0, 1);
      materials.litGlass.emissiveIntensity = night * 1.1;
      materials.lamp.emissiveIntensity = night * 3;
    },
    updateLabels: (camera) => {
      camera.getWorldPosition(position);
      for (const label of labels.children) label.visible = label.position.distanceTo(position) < LABEL_RANGE_M;
    },
  };
}

function joinGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color'] as const) {
    const arrays = geometries.map((geometry) => geometry.getAttribute(name).array as Float32Array);
    const joined = new Float32Array(arrays.reduce((sum, array) => sum + array.length, 0));
    let offset = 0;
    for (const array of arrays) {
      joined.set(array, offset);
      offset += array.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(joined, 3));
  }
  for (const geometry of geometries) geometry.dispose();
  return out;
}

export async function loadLandmarks(sample: (x: number, z: number) => number): Promise<Landmarks> {
  const response = await fetch('/data/landmarks.json');
  if (!response.ok) throw new Error(`landmark list ${response.status}`);
  return buildLandmarks(validateLandmarkSites(await response.json()), sample);
}
