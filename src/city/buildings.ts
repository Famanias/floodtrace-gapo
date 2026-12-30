import * as THREE from 'three';
import { HEIGHT_SOURCES, loadFootprints, type Footprint, type HeightSource } from './buildingData';
import { BuildingDetails, type DetailOptions } from './buildingDetails';
import { createBuildingMaterial, type BuildingUniforms } from './buildingMaterial';
import { MeshWriter, type GroundSampler } from './buildingMesh';
import { addBuilding } from './buildingShapes';
import { createSignAtlas } from './buildingSigns';
import { createSite } from './buildingSite';
import { terraces } from './buildingTerraces';

/** Packed footprint files under public/data/buildings. Add a name here to draw another set. */
export const BUILDING_SETS = ['osm', 'ml'];
/** Buildings share one mesh per square of this size, which keeps draw calls low and still lets far squares be skipped. */
const CHUNK_M = 2000;
/** Give the browser a chance to draw after this long. */
const WORK_SLICE_MS = 24;

export interface BuildingOptions {
  /** Ground height at a scene position. */
  ground: GroundSampler;
  /** OpenStreetMap ids to leave out, for example where a landmark takes the building's place. */
  hiddenIds?: ReadonlySet<number>;
  /** Leave out small rooftop parts, for devices with weak graphics. */
  simple?: boolean;
  /** Front doors and shopfronts turn toward these. */
  roads?: { edgeDistance(x: number, z: number): number };
  /** 0 on dry land, from 1 on a river bank, from 200 in a river or the bay. */
  water?: (x: number, z: number) => number;
  /** Build exterior details around the camera. Without this there are only walls and roofs. */
  detail?: Pick<DetailOptions, 'range' | 'onMesh'>;
}

export type HeightCounts = Record<HeightSource, number>;

function chunkKey(footprint: Footprint): string {
  return `${Math.floor(footprint.outer[0]! / CHUNK_M)}_${Math.floor(footprint.outer[1]! / CHUNK_M)}`;
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function buildBuildings(footprints: readonly Footprint[], options: BuildingOptions): Promise<THREE.Group> {
  const chunks = new Map<string, Footprint[]>();
  const heights = Object.fromEntries(HEIGHT_SOURCES.map((source) => [source, 0])) as HeightCounts;
  for (const footprint of footprints) {
    if (options.hiddenIds?.has(footprint.id)) continue;
    heights[footprint.heightSource] += 1;
    const key = chunkKey(footprint);
    const chunk = chunks.get(key);
    if (chunk) chunk.push(footprint);
    else chunks.set(key, [footprint]);
  }
  if (chunks.size === 0) throw new Error('there are no buildings to draw');

  const group = new THREE.Group();
  group.name = 'buildings';
  const uniforms: BuildingUniforms = { uNightFactor: { value: 0 } };
  // Tests run without a page to draw the signs on.
  if (typeof document !== 'undefined') Object.assign(uniforms, { uSigns: { value: createSignAtlas() } });
  group.userData.buildingUniforms = uniforms;
  group.userData.heightCounts = heights;
  const material = createBuildingMaterial(uniforms);

  // Neighbours are found by the mapped outlines. What is drawn may step down a hill in several parts.
  const site = createSite(footprints, options.roads, options.water);
  const parts = new Map(footprints.map((footprint) => [footprint, terraces(footprint, options.ground, options.water)]));
  await pause();

  let sliceStart = performance.now();
  for (const [key, members] of chunks) {
    const writer = new MeshWriter();
    for (const footprint of members.flatMap((member) => parts.get(member)!)) {
      addBuilding(writer, footprint, options.ground, options.simple, site);
      if (performance.now() - sliceStart > WORK_SLICE_MS) {
        await pause();
        sliceStart = performance.now();
      }
    }
    const mesh = new THREE.Mesh(writer.build(), material);
    mesh.name = `building-chunk-${key}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  if (options.detail) {
    const details = new BuildingDetails(footprints.flatMap((footprint) => parts.get(footprint)!), { ...options, ...options.detail, material, site });
    group.add(details.group);
    group.userData.buildingDetails = details;
  }
  return group;
}

/** The exterior details around the camera, if they were asked for. Whoever draws the scene must update them. */
export function detailsOf(buildingsGroup: THREE.Group): BuildingDetails | undefined {
  return buildingsGroup.userData.buildingDetails as BuildingDetails | undefined;
}

export async function loadBuildings(options: BuildingOptions, sets: readonly string[] = BUILDING_SETS): Promise<THREE.Group> {
  const loaded = await Promise.all(sets.map((name) => loadFootprints(name)));
  return buildBuildings(loaded.flat(), options);
}

export function setBuildingsNightFactor(buildingsGroup: THREE.Group, nightFactor: number): void {
  const uniforms = buildingsGroup.userData.buildingUniforms as BuildingUniforms | undefined;
  if (uniforms) uniforms.uNightFactor.value = THREE.MathUtils.clamp(nightFactor, 0, 1);
}

/** One line for the panel, so that estimated heights are never mistaken for surveyed ones. */
export function describeHeights(buildingsGroup: THREE.Group): string {
  const heights = buildingsGroup.userData.heightCounts as HeightCounts | undefined;
  if (!heights) return 'unknown';
  const mapped = heights['osm-height'] + heights['osm-levels'];
  const total = HEIGHT_SOURCES.reduce((sum, source) => sum + heights[source], 0);
  return `${mapped.toLocaleString('en')} mapped, ${(total - mapped).toLocaleString('en')} estimated`;
}
