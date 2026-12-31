import * as THREE from 'three';
import { buildModels, siteToScene, type LandmarkSite } from '../../src/city/landmarks/build';
import { MODELS } from '../../src/city/landmarks/models';
import type { Land } from './land';
import { dress, G } from './shading';

/** Landmarks that the visitor can turn, in order, with the side to look from. */
export const TOUR: Array<{ id: string; name: string; line: string; bearing: number; distance: number; pitch: number; lift: number }> = [
  { id: 'ulo-ng-apo', name: 'Ulo ng Apo', line: 'The old man of the city, in the middle of his roundabout.', bearing: 208, distance: 44, pitch: 12, lift: 6 },
  { id: 'city-hall', name: 'City Hall', line: 'White columns on Rizal Avenue.', bearing: 150, distance: 140, pitch: 17, lift: 12 },
  { id: 'kalaklan-lighthouse', name: 'Kalaklan Lighthouse', line: 'On its headland, where the river meets the bay.', bearing: 205, distance: 150, pitch: 17, lift: 4 },
  { id: 'spanish-gate', name: 'Spanish Gate', line: 'The west gate of the old naval arsenal.', bearing: 258, distance: 62, pitch: 13, lift: 4 },
  { id: 'inang-laya', name: 'Inang Laya', line: 'Freedom, on the waterfront.', bearing: 32, distance: 62, pitch: 13, lift: 8 },
  { id: 'st-joseph-church', name: 'St. Joseph Church', line: 'The parish church, a short walk from Ulo ng Apo.', bearing: 240, distance: 120, pitch: 18, lift: 8 },
];

export class Marks {
  readonly group = new THREE.Group();
  readonly places = new Map<string, THREE.Vector3>();
  private readonly nights: Array<(night: number) => void> = [];

  /** Build the landmarks one by one, with a pause after each so that the page stays smooth. */
  async build(sites: LandmarkSite[], land: Land, detailed: boolean): Promise<void> {
    const shown = new Set(TOUR.map((t) => t.id));
    const order = [...sites].sort((a, b) => Number(shown.has(b.id)) - Number(shown.has(a.id)));
    for (const site of order) {
      const { models, setNightFactor } = buildModels(MODELS, [site], land.sample, detailed && shown.has(site.id));
      for (const mesh of models.children as THREE.Mesh[]) dress(mesh.material as THREE.Material, { key: 'marks' });
      this.nights.push(setNightFactor);
      this.group.add(models);
      const [x, z] = siteToScene(site, [0, 0]);
      this.places.set(site.id, new THREE.Vector3(x, land.sample(x, z), z));
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    }
  }

  update(): void { for (const set of this.nights) set(G.gNight.value); }
}
