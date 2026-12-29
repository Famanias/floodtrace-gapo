import * as THREE from 'three';
import { gaugeStatus, type FloodRun } from '../../src/hydrology/floodRun';
import { lngLatToScene } from '../../src/geo/projection';
import { floodedBarangays, valueAt } from './playback';

/** Name tags pinned to bridges and flooded barangays. */

const MAX_BARANGAYS = 7;
/** Barangays with fewer mapped buildings in water than this get no tag. */
const MIN_BUILDINGS = 10;
const HEIGHT_ABOVE_GROUND_M = 28;
const FARTHEST_M = 14_000;

interface Tag { element: HTMLElement; position: THREE.Vector3; priority: number; wanted: boolean; text: string; width: number; height: number }

export interface FloodLabels {
  element: HTMLElement;
  setRun: (run: FloodRun | undefined) => void;
  setFrame: (frame: number) => void;
  place: (camera: THREE.Camera, width: number, height: number) => void;
}

export function createFloodLabels(sample: (x: number, z: number) => number): FloodLabels {
  const element = document.createElement('div');
  element.className = 'flood-labels';
  element.setAttribute('aria-hidden', 'true');
  let run: FloodRun | undefined;
  const bridges = new Map<string, Tag>();
  const barangays = new Map<string, Tag>();

  const makeTag = (kind: string, [lng, lat]: [number, number]): Tag => {
    const tag = document.createElement('div');
    tag.className = `flood-label ${kind}`;
    element.append(tag);
    const [x, , z] = lngLatToScene([lng, lat]);
    return { element: tag, position: new THREE.Vector3(x, sample(x, z) + HEIGHT_ABOVE_GROUND_M, z), priority: 0, wanted: true, text: '', width: 0, height: 0 };
  };
  const write = (tag: Tag, name: string, detail: string, status = '') => {
    const text = `${name}|${detail}`;
    tag.element.dataset.status = status;
    if (tag.text === text) return;
    tag.text = text;
    const strong = document.createElement('strong');
    strong.textContent = name;
    const small = document.createElement('span');
    small.textContent = detail;
    tag.element.replaceChildren(strong, small);
    tag.width = 0;
  };

  const projected = new THREE.Vector3();
  return {
    element,
    setRun: (next) => {
      run = next;
      element.replaceChildren();
      bridges.clear();
      barangays.clear();
      for (const gauge of run?.gauges ?? []) bridges.set(gauge.id, makeTag('bridge', gauge.lngLat));
      for (const barangay of run?.barangays ?? []) if (barangay.floodCentre) barangays.set(barangay.name, makeTag('barangay', barangay.floodCentre));
    },
    setFrame: (frame) => {
      if (!run) return;
      for (const gauge of run.gauges) {
        const tag = bridges.get(gauge.id);
        const level = valueAt(gauge.levelM, frame);
        if (!tag) continue;
        tag.priority = 1e6;
        write(tag, gauge.name, `${level.toFixed(1)} m · ${gaugeStatus(level)}`, gaugeStatus(level).toLowerCase());
      }
      for (const tag of barangays.values()) tag.wanted = false;
      for (const barangay of floodedBarangays(run, frame).slice(0, MAX_BARANGAYS)) {
        const tag = barangays.get(barangay.name);
        if (!tag || barangay.inWater < MIN_BUILDINGS) continue;
        tag.wanted = true;
        tag.priority = barangay.inWater;
        write(tag, barangay.name, `${barangay.inWater.toLocaleString('en-US')} buildings in water`);
      }
    },
    place: (camera, width, height) => {
      const taken: [number, number, number, number][] = [];
      const tags = [...bridges.values(), ...barangays.values()].sort((a, b) => b.priority - a.priority);
      for (const tag of tags) {
        projected.copy(tag.position).project(camera);
        const x = (projected.x + 1) / 2 * width;
        const y = (1 - projected.y) / 2 * height;
        const onScreen = projected.z < 1 && x > 0 && x < width && y > 0 && y < height;
        let show = tag.wanted && onScreen && camera.position.distanceTo(tag.position) < FARTHEST_M;
        if (show) {
          if (tag.width === 0) {
            tag.element.hidden = false;
            tag.width = tag.element.offsetWidth;
            tag.height = tag.element.offsetHeight;
          }
          const box: [number, number, number, number] = [x - tag.width / 2 - 3, y - tag.height - 9, x + tag.width / 2 + 3, y];
          show = !taken.some((other) => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]);
          if (show) taken.push(box);
        }
        tag.element.hidden = !show;
        if (show) tag.element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, calc(-100% - 6px))`;
      }
    },
  };
}
