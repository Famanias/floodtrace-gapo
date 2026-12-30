import type { FloodRun } from '../../hydrology/floodRun';
import { CITY, type LngLat } from '../../hydrology/typhoonStorm';
import { COAST } from './coast';

/** A small map of the seas around the Philippines with a typhoon's track. It shows a storm on its way, or lets a person draw one. */

const WEST = 113;
const EAST = 136;
const SOUTH = 9.5;
const NORTH = 26;
const PER_DEGREE = 20;
/** A degree of longitude is this much shorter than one of latitude, in the middle of the map. */
const SQUEEZE = Math.cos(17 * Math.PI / 180);
const WIDTH = (EAST - WEST) * PER_DEGREE * SQUEEZE;
const HEIGHT = (NORTH - SOUTH) * PER_DEGREE;
const KEY_STEP_DEG = 0.1;
const KM_PER_DEGREE = 110.57;
/** Corners of the Philippine Area of Responsibility, from PAGASA. */
const RESPONSIBILITY: readonly LngLat[] = [[120, 25], [135, 25], [135, 5], [115, 5], [115, 15], [120, 21]];

export const toMap = ([lng, lat]: readonly [number, number]): [number, number] => [(lng - WEST) * PER_DEGREE * SQUEEZE, (NORTH - lat) * PER_DEGREE];
export const fromMap = ([x, y]: readonly [number, number]): LngLat => [
  Math.min(EAST, Math.max(WEST, WEST + x / PER_DEGREE / SQUEEZE)), Math.min(NORTH, Math.max(SOUTH, NORTH - y / PER_DEGREE)),
];

const points = (line: readonly (readonly [number, number])[]) => line.map((point) => toMap(point).map((value) => value.toFixed(1)).join(',')).join(' ');

function draw<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number>): SVGElementTagNameMap[K] {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

export interface StormMap {
  element: SVGSVGElement;
  setPath: (path: readonly LngLat[], radiusKm: number) => void;
  /** Put the storm at an hour of the run. */
  setHour: (typhoon: NonNullable<FloodRun['typhoon']>, hour: number) => void;
}

/** With `onDrag`, every point of the track can be moved, by hand or with the arrow keys. */
export function createStormMap(onDrag?: (path: LngLat[]) => void): StormMap {
  const svg = draw('svg', { viewBox: `0 0 ${WIDTH.toFixed(0)} ${HEIGHT}`, class: 'storm-map', role: 'group', 'aria-label': 'Map of the typhoon\'s track' });
  const land = COAST.map((ring) => draw('polygon', { class: 'storm-land', points: points(ring.split(' ').map((pair) => pair.split(',').map(Number) as LngLat)) }));
  const area = draw('polygon', { class: 'storm-area', points: points(RESPONSIBILITY) });
  const track = draw('polyline', { class: 'storm-track' });
  const reach = draw('circle', { class: 'storm-reach' });
  const eye = draw('circle', { class: 'storm-eye', r: 5 });
  const [cityX, cityY] = toMap(CITY);
  const city = draw('circle', { class: 'storm-city', cx: cityX, cy: cityY, r: 4 });
  const name = draw('text', { class: 'storm-name', x: cityX - 8, y: cityY + 4, 'text-anchor': 'end' });
  name.textContent = 'Olongapo';
  const handles = draw('g', {});
  svg.append(...land, area, track, reach, eye, city, name, handles);
  reach.style.display = 'none';
  eye.style.display = 'none';

  let path: LngLat[] = [];
  const showPath = () => {
    track.setAttribute('points', points(path));
    [...handles.children].forEach((handle, index) => {
      const [x, y] = toMap(path[index]);
      handle.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      handle.setAttribute('aria-label', `Track point ${index + 1} of ${path.length}, ${path[index][1].toFixed(1)} north, ${path[index][0].toFixed(1)} east`);
    });
  };
  const move = (index: number, to: LngLat) => {
    path = path.map((point, at) => (at === index ? to : point));
    showPath();
    onDrag?.(path);
  };
  const addHandle = (index: number) => {
    const handle = draw('g', { class: 'storm-handle', tabindex: 0, role: 'button' });
    handle.append(draw('circle', { r: 15, class: 'storm-grip' }), draw('circle', { r: 6 }));
    handle.addEventListener('pointerdown', (event) => { handle.setPointerCapture(event.pointerId); event.preventDefault(); handle.focus(); });
    handle.addEventListener('pointermove', (event) => {
      if (!handle.hasPointerCapture(event.pointerId)) return;
      const matrix = svg.getScreenCTM();
      if (!matrix) return;
      const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      move(index, fromMap([x, y]));
    });
    handle.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
      if (!step) return;
      event.preventDefault();
      event.stopPropagation();
      move(index, fromMap(toMap([path[index][0] + step[0] * KEY_STEP_DEG, path[index][1] + step[1] * KEY_STEP_DEG])));
    });
    handles.append(handle);
  };

  return {
    element: svg,
    setPath: (next, radiusKm) => {
      if (onDrag && next.length !== handles.children.length) {
        handles.replaceChildren();
        next.forEach((_, index) => addHandle(index));
      }
      path = next.map(([lng, lat]) => [lng, lat]);
      reach.setAttribute('r', (radiusKm / KM_PER_DEGREE * PER_DEGREE).toFixed(1));
      showPath();
    },
    setHour: ({ hours }, hour) => {
      const first = Math.min(hours.length - 1, Math.max(0, Math.floor(hour)));
      const next = Math.min(hours.length - 1, first + 1);
      const share = Math.min(1, Math.max(0, hour - first));
      const [x, y] = toMap([0, 1].map((axis) => hours[first].lngLat[axis] + (hours[next].lngLat[axis] - hours[first].lngLat[axis]) * share) as LngLat);
      for (const circle of [reach, eye]) {
        circle.style.display = '';
        circle.setAttribute('cx', x.toFixed(1));
        circle.setAttribute('cy', y.toFixed(1));
      }
    },
  };
}
