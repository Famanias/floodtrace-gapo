import * as THREE from 'three';

/** Names farther away than this are hidden. */
const RANGE_M = 6_000;
const LINE_HEIGHT_PX = 24;

export interface ScreenLabel { x: number; y: number; width: number; distance: number }

/** Choose which labels to draw: nearest first, leaving out any that would cover one already chosen. */
export function pickLabels(labels: readonly ScreenLabel[]): Set<number> {
  const chosen: number[] = [];
  const order = labels.map((_, i) => i).sort((a, b) => labels[a]!.distance - labels[b]!.distance);
  for (const i of order) {
    const a = labels[i]!;
    const covers = chosen.some((j) => {
      const b = labels[j]!;
      return Math.abs(a.x - b.x) < (a.width + b.width) / 2 + 4 && Math.abs(a.y - b.y) < LINE_HEIGHT_PX;
    });
    if (!covers) chosen.push(i);
  }
  return new Set(chosen);
}

/** Landmark names as page text over the 3D view, so post-processing and fog never blur them. */
export class LandmarkNames {
  visible = true;
  private readonly root = document.createElement('div');
  private entries: Array<{ element: HTMLElement; position: THREE.Vector3; width: number }> = [];
  private readonly point = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();

  constructor(parent: HTMLElement) {
    this.root.id = 'landmark-names';
    parent.appendChild(this.root);
  }

  set(names: ReadonlyArray<{ name: string; position: THREE.Vector3 }>): void {
    this.root.replaceChildren();
    this.entries = names.map(({ name, position }) => {
      const element = document.createElement('span');
      element.textContent = name;
      this.root.appendChild(element);
      return { element, position, width: element.offsetWidth };
    });
  }

  update(camera: THREE.PerspectiveCamera, width: number, height: number): void {
    this.root.hidden = !this.visible;
    if (!this.visible) return;
    camera.updateMatrixWorld();
    camera.getWorldPosition(this.eye);
    const shown: typeof this.entries = [];
    const labels: ScreenLabel[] = [];
    for (const entry of this.entries) {
      const distance = entry.position.distanceTo(this.eye);
      this.point.copy(entry.position).project(camera);
      const onScreen = this.point.z < 1 && Math.abs(this.point.x) < 1 && Math.abs(this.point.y) < 1 && distance < RANGE_M;
      entry.element.hidden = true;
      if (!onScreen) continue;
      shown.push(entry);
      labels.push({ x: ((this.point.x + 1) / 2) * width, y: ((1 - this.point.y) / 2) * height, width: entry.width, distance });
    }
    const chosen = pickLabels(labels);
    shown.forEach(({ element }, i) => {
      element.hidden = !chosen.has(i);
      element.style.transform = `translate(${labels[i]!.x.toFixed(1)}px, ${labels[i]!.y.toFixed(1)}px) translate(-50%, -100%)`;
    });
  }
}
