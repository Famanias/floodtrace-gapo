import * as THREE from 'three';
import { sceneToLngLat } from '../../geo/projection';
import type { ViewSpec } from '../../geo/view';
import { ModelBuilder, type Point } from './kit';
import type { LandmarkModel } from './model';
import type { LandmarkId } from './models';
import type { Surfaces } from '../surfaces/paint';
import { createLandmarkMaterials, type Layer } from './surfaces';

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
  /** The box that the model fills with its own gardens and paving: u from, u to, v from, v to. */
  grounds?: [number, number, number, number];
}

/** Scene position of a point given in a landmark's own frame. */
export function siteToScene(site: LandmarkSite, [u, v]: Point): [x: number, z: number] {
  const angle = THREE.MathUtils.degToRad(site.angleDeg);
  return [site.x + u * Math.cos(angle) - v * Math.sin(angle), site.z - u * Math.sin(angle) - v * Math.cos(angle)];
}

/** Ground that a model stands on: the lowest under the outline, so no wall floats, the highest of the model's own footing points, or its fixed level. */
export function siteGround(site: LandmarkSite, sample: (x: number, z: number) => number, model?: Pick<LandmarkModel, 'footing' | 'level'>): number {
  if (model?.level !== undefined) return model.level;
  const footing = model?.footing;
  const height = (p: Point) => sample(...siteToScene(site, p));
  if (footing) return Math.max(...footing.map(height));
  return Math.min(...(site.outline.length > 0 ? site.outline : [[0, 0] as Point]).map(height));
}

export interface Landmarks {
  models: THREE.Group;
  /** Where each name belongs: just above the landmark's highest point. */
  names: Array<{ name: string; position: THREE.Vector3 }>;
  /** Camera view that frames one landmark, with the height to look at. */
  views: Map<LandmarkId, { name: string; view: ViewSpec; targetY: number }>;
  setNightFactor: (nightFactor: number) => void;
}

/** How to show each landmark's front: the direction to look in (degrees clockwise from north), the tilt from straight down, how near, and the point to look at in the model's own frame. */
const FRONTS: Partial<Record<LandmarkId, { bearing: number; pitch?: number; near?: number; at?: Point }>> = {
  'ulo-ng-apo': { bearing: 30, near: 0.8 },
  'kalaklan-lighthouse': { bearing: 330, near: 0.8 },
  'marina-lighthouse': { bearing: 25, near: 0.8 },
  'marina-port': { bearing: 318, pitch: 66, near: 0.6, at: [8, -10] },
  'spanish-gate': { bearing: 78, near: 0.8 },
  'st-joseph-church': { bearing: 60, near: 0.85 },
  'st-columban-church': { bearing: 5, pitch: 70, near: 0.8 },
  'city-hall': { bearing: 325, near: 0.85 },
  'sm-central': { bearing: 158, pitch: 72, near: 0.44, at: [-22, 78] },
  'sm-downtown': { bearing: 25, pitch: 72, near: 0.75 },
  'harbor-point-west': { bearing: 10, pitch: 66, near: 0.8 },
  'convention-center': { bearing: 355, pitch: 70, near: 0.55 },
  'hellships-memorial': { bearing: 212 },
  'inang-laya': { bearing: 212 },
  'marikit-park-jet': { bearing: 78 },
  'marikit-park': { bearing: 106, pitch: 62, near: 0.36, at: [2, 56] },
  'public-market': { bearing: 122, pitch: 70, near: 0.5, at: [12, 24] },
  'rizal-triangle': { bearing: 58, pitch: 64, near: 0.55, at: [-2, 4] },
  'gordon-college': { bearing: 300, pitch: 60, near: 0.62, at: [-8, 4] },
};

export function landmarkView(site: LandmarkSite, model: LandmarkModel): ViewSpec {
  const reach = Math.max(8, ...site.outline.map(([u, v]) => Math.hypot(u, v)));
  const size = Math.max(reach, model.height);
  const front = FRONTS[site.id];
  return {
    target: sceneToLngLat(...siteToScene(site, front?.at ?? [0, 0])),
    distance: Math.max(22, size * 2.7) * (front?.near ?? 1),
    pitchDeg: front?.pitch ?? (size > 40 ? 62 : 74),
    bearingDeg: front?.bearing ?? 0,
  };
}

/**
 * Build every landmark. All of them together cost one draw call per layer: solid parts, glass and lamps.
 * With detailed false, small parts are left out so that a phone can draw them.
 */
export function buildModels(catalog: Partial<Record<LandmarkId, LandmarkModel>>, sites: LandmarkSite[], sample: (x: number, z: number) => number, detailed = true, surfaces?: Pick<Surfaces, 'color' | 'shape'>): Landmarks {
  const models = new THREE.Group();
  models.name = 'landmarks';
  const names: Landmarks['names'] = [];
  const views: Landmarks['views'] = new Map();
  const merged = new Map<Layer, THREE.BufferGeometry[]>();

  for (const site of sites) {
    const model = catalog[site.id]!;
    const ground = siteGround(site, sample, model);
    const builder = new ModelBuilder({ detailed, ground: (u, v) => sample(...siteToScene(site, [u, v])) - ground });
    model.build(builder, site.outline);
    const placement = new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(site.angleDeg)).setPosition(site.x, ground, site.z);
    for (const [layer, geometry] of builder.build()) merged.set(layer, [...(merged.get(layer) ?? []), geometry.applyMatrix4(placement)]);
    if (!model.name) continue;
    views.set(site.id, { name: model.name, view: landmarkView(site, model), targetY: ground + (model.lookAt ?? model.height * 0.42) });
    names.push({ name: model.name, position: new THREE.Vector3(site.x, ground + model.height + 2, site.z) });
  }

  const { byLayer, setNight } = createLandmarkMaterials(surfaces);
  for (const [layer, geometries] of merged) {
    const mesh = new THREE.Mesh(joinGeometries(geometries), byLayer[layer]);
    mesh.name = `landmark-${layer}`;
    mesh.castShadow = layer !== 'glass';
    mesh.receiveShadow = true;
    models.add(mesh);
  }
  return { models, names, views, setNightFactor: setNight };
}

const toSrgb = (value: number): number => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

/** Join the parts, storing directions and colors in one byte per number. */
function joinGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const count = geometries.reduce((sum, geometry) => sum + geometry.getAttribute('position').count, 0);
  const position = new Float32Array(count * 3);
  const facade = new Float32Array(count * 4);
  const normal = new Int8Array(count * 4);
  const tint = new Uint8Array(count * 4);
  let start = 0;
  for (const geometry of geometries) {
    const array = (name: string) => geometry.getAttribute(name).array as Float32Array;
    position.set(array('position'), start * 3);
    facade.set(array('facade'), start * 4);
    const [n, c, glow] = [array('normal'), array('color'), array('glow')];
    for (let i = 0; i < n.length / 3; i += 1) {
      for (let k = 0; k < 3; k += 1) {
        normal[(start + i) * 4 + k] = Math.round(THREE.MathUtils.clamp(n[i * 3 + k]!, -1, 1) * 127);
        tint[(start + i) * 4 + k] = Math.round(THREE.MathUtils.clamp(toSrgb(c[i * 3 + k]!), 0, 1) * 255);
      }
    }
    glow.forEach((value, i) => (tint[(start + i) * 4 + 3] = Math.round(value * 255)));
    start += n.length / 3;
    geometry.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
  out.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true));
  out.setAttribute('facade', new THREE.BufferAttribute(facade, 4));
  return out;
}
