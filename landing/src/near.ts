import * as THREE from 'three';
import type { Footprint } from '../../src/city/buildingData';
import { addExtras } from '../../src/city/buildingExtras';
import { addFacade } from '../../src/city/buildingFacades';
import { createBuildingMaterial } from '../../src/city/buildingMaterial';
import { MeshWriter } from '../../src/city/buildingMesh';
import { planBuilding } from '../../src/city/buildingPlan';
import { addShell } from '../../src/city/buildingShapes';
import { createSignAtlas } from '../../src/city/buildingSigns';
import { createSite } from '../../src/city/buildingSite';
import { seeded } from '../../src/city/buildingStyle';
import { PLANT, writePlant, type PlantKind } from '../../src/city/plants/models';
import { createModelMaterial, createModelShadowMaterial, createPlantUniforms, type PlantUniforms } from '../../src/city/plants/shading';
import { Kit, propMaterial } from './kit';
import type { Land } from './land';
import { dress, G } from './shading';

const rest = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** The parts that every close-up shares: the paint of the houses, and what the app knows about each site. */
export function quarterKit(all: Footprint[], land: Land) {
  const material = dress(createBuildingMaterial({ uNightFactor: G.gNight, uSigns: { value: createSignAtlas() } }), { key: 'quarter' });
  return { material, site: createSite(all, undefined, (x, z) => land.maskAt(x, z)) };
}

/** The houses around one place, drawn by the app's own building code with every window, gutter and water tank. */
export async function buildQuarter(prints: Footprint[], { material, site }: ReturnType<typeof quarterKit>, land: Land, at: { x: number; z: number }, detail: number, slice: () => number): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = 'quarter';
  const [shell, parts] = [new MeshWriter(), new MeshWriter()];
  let last = performance.now();
  for (const print of prints) {
    const plan = planBuilding(print, land.sample, site);
    addShell(shell, plan);
    const far = Math.hypot(print.outer[0]! - at.x, print.outer[1]! - at.z);
    for (const tier of ['mid', 'near'] as const) if (far < detail * (tier === 'mid' ? 1.5 : 1)) { addFacade(parts, plan, tier); addExtras(parts, plan, tier); }
    if (performance.now() - last > slice()) { await rest(); last = performance.now(); }
  }
  for (const writer of [shell, parts]) {
    const mesh = new THREE.Mesh(writer.build(), material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.noSky = writer === parts;
    group.add(mesh);
  }
  return group;
}

/** The app's coded trees, for the places that the camera comes close to. */
export class Garden {
  readonly group = new THREE.Group();
  readonly uniforms: PlantUniforms;

  constructor(land: Land, spots: Array<{ x: number; z: number; palm: boolean; wild: boolean }>, leaf: number, detailed: boolean) {
    this.uniforms = createPlantUniforms(leaf);
    this.uniforms.uReach.value.set(detailed ? 150 : 1, 5000, 9000);
    this.uniforms.uTime = G.gTime;
    this.uniforms.uSun = G.gSun;
    const lists = new Map<PlantKind, number[]>();
    spots.forEach(({ x, z, palm, wild }, i) => {
      const roll = seeded(i, 80);
      const kind: PlantKind = palm ? PLANT.coconut : wild ? (roll < 0.5 ? PLANT.canopyRound : roll < 0.8 ? PLANT.canopyOpen : PLANT.lauan)
        : roll < 0.3 ? PLANT.mango : roll < 0.5 ? PLANT.talisay : roll < 0.62 ? PLANT.flameTree : roll < 0.75 ? PLANT.rainTree : roll < 0.9 ? PLANT.banana : PLANT.bamboo;
      const list = lists.get(kind) ?? [];
      list.push(x, land.sample(x, z) - 0.1, z, 0.75 + 0.45 * seeded(i, 81));
      lists.set(kind, list);
    });
    for (const band of detailed ? (['near', 'mid'] as const) : (['mid'] as const)) {
      const material = dress(createModelMaterial(this.uniforms, band, false), { key: `garden-${band}` });
      const shadow = createModelShadowMaterial(this.uniforms, band);
      for (const [kind, place] of lists) {
        const shape = writePlant(kind, band).build();
        const geometry = new THREE.InstancedBufferGeometry();
        geometry.index = shape.index;
        for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
        const n = place.length / 4;
        geometry.setAttribute('place', new THREE.InstancedBufferAttribute(Float32Array.from(place), 4));
        geometry.setAttribute('look', new THREE.InstancedBufferAttribute(Uint8Array.from({ length: n * 4 }, (_, i) => (i % 4 === 1 ? kind : Math.floor(seeded(i, 82) * 255))), 4, true));
        geometry.instanceCount = n;
        const mesh = new THREE.Mesh(geometry, material);
        mesh.customDepthMaterial = shadow;
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.userData.noSky = true;
        this.group.add(mesh);
      }
    }
  }

  update(camera: THREE.Camera, wind: number): void {
    this.uniforms.uEye.value.copy(camera.position);
    this.uniforms.uWind.value.set(2 + 11 * wind, 1 + 5 * wind);
    this.uniforms.uGusts.value.copy(this.uniforms.uWind.value).multiplyScalar(G.gTime.value);
  }
}

/** Poles, their cables, and the staff that shows how high the river stands. */
export function buildStreet(land: Land, lines: Array<Float32Array>, staff: { x: number; z: number; foot: number }): THREE.Group {
  const kit = new Kit();
  const group = new THREE.Group();
  const wires: number[] = [];
  for (const points of lines) {
    let left = 12;
    let before: THREE.Vector3[] | undefined;
    for (let i = 2; i < points.length; i += 2) {
      const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
      const length = Math.hypot(bx - ax, bz - az);
      const [dx, dz] = [(bx - ax) / length, (bz - az) / length];
      while (left < length) {
        const [x, z] = [ax + dx * left - dz * 3.7, az + dz * left + dx * 3.7];
        left += 32;
        if (land.maskAt(x, z) > 0) { before = undefined; continue; }
        const y = land.sample(x, z);
        kit.place(x, y, z, Math.atan2(-dz, dx));
        kit.post(0, -1, 0, 9.6, 0.17, 0.11, '#958f84', 8);
        kit.box(0, 9.1, 0, 0.12, 0.12, 2.1, '#6b5a48');
        kit.box(0, 8.3, 0, 0.1, 0.1, 1.4, '#6b5a48');
        if (seeded(Math.round(x), 90) < 0.35) kit.post(0.35, 7.1, 0.25, 8, 0.28, 0.28, '#83898c', 10);
        const ties = [[9.25, -0.95], [9.25, 0], [9.25, 0.95], [8.4, 0.6], [6.6, 0.1], [6.35, 0.16]].map(([h, s]) => new THREE.Vector3(x - dz * s!, y + h!, z + dx * s!));
        if (before) ties.forEach((b, k) => {
          const a = before![k]!;
          const sag = 0.35 + 0.35 * seeded(k + Math.round(x), 91);
          for (let j = 0; j < 7; j += 1) for (const t of [j / 7, (j + 1) / 7]) wires.push(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t), a.z + (b.z - a.z) * t);
        });
        before = ties;
      }
      left -= length;
    }
  }
  // The staff counts metres from the city's own zero, with a mark at 4 m, where the river spills.
  kit.place(staff.x, staff.foot, staff.z, 0.4);
  for (let m = 0; m < 6; m += 1) for (let k = 0; k < 5; k += 1) kit.box(0, m + k * 0.2 + 0.1, 0, 0.75, 0.2, 0.22, m === 4 ? (k % 2 ? '#f7f9fc' : '#d9482f') : k % 2 ? '#f7f9fc' : m % 2 ? '#1c4fb8' : '#17233d');
  kit.box(0, 6.1, 0, 1, 0.2, 0.4, '#ffc629');
  kit.box(0, -2, -0.3, 0.3, 16, 0.3, '#6f7478');
  const mesh = new THREE.Mesh(kit.geometry(), propMaterial());
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.userData.noSky = true;
  group.add(mesh);
  const cable = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(wires, 3)), new THREE.LineBasicMaterial({ color: '#0c0e12', transparent: true, opacity: 0.75, depthWrite: false }));
  // Far cables would pile up into a black band, so they fade.
  (cable.material as THREE.Material).onBeforeCompile = (shader) => { shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', 'diffuseColor.a *= 1.0 - smoothstep(60.0, 210.0, 1.0 / gl_FragCoord.w);\n#include <opaque_fragment>'); };
  group.add(cable);
  return group;
}
