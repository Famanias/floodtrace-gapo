import './minimap.css';
import * as THREE from 'three';
import { cameraToView, type ViewSpec } from '../../geo/view';
import { button, el, icon } from '../ui/dom';
import type { CityMap } from './cityMap';
import { minimapSpan, trackerSpot, viewAt, type Spot, type Tracker } from './tracker';

/** The small map in the corner that follows the person, and the big one it opens. */

export interface Minimap {
  /** Whether the person wants the small map. */
  visible: boolean;
  update: (camera: THREE.PerspectiveCamera, target: THREE.Vector3) => void;
}

/** The drawn picture reaches this much farther than the view, so that small moves only shift it. */
const MARGIN = 1.6;
/** A picture is stretched up to this much while the map zooms, and drawn again after. */
const STRETCH = 1.35;
const SETTLE_MS = 160;
const MIN_SCALE = 0.4;
/** A small map narrower than this has no room for names. */
const NAMES_FROM_PX = 160;
/** A press that moves less than this is a tap. */
const TAP_PX = 6;

/** A canvas that shows a part of the map with the marker on it. */
class MapPicture {
  readonly canvas = document.createElement('canvas');
  private readonly tile = document.createElement('canvas');
  private drawn: { x: number; z: number; scale: number; width: number; height: number; ratio: number; version: number } | undefined;
  private settle = 0;

  constructor(private readonly map: CityMap) {}

  draw(center: Spot, scale: number, tracker: Tracker, halfFov: number): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(width * ratio) || this.canvas.height !== Math.round(height * ratio)) {
      this.canvas.width = Math.round(width * ratio);
      this.canvas.height = Math.round(height * ratio);
    }
    const old = this.drawn;
    const covers = old && old.ratio === ratio && old.version === this.map.version
      && scale / old.scale < STRETCH && old.scale / scale < STRETCH
      && Math.abs(center.x - old.x) + (width / 2) * scale <= (old.width / 2) * old.scale
      && Math.abs(center.z - old.z) + (height / 2) * scale <= (old.height / 2) * old.scale;
    clearTimeout(this.settle);
    if (!covers) this.paint(center, scale, width, height, ratio);
    // Once the zoom rests, a stretched picture is replaced by a sharp one.
    else if (Math.abs(scale / old.scale - 1) > 0.01) {
      this.settle = window.setTimeout(() => {
        this.drawn = undefined;
        this.draw(center, scale, tracker, halfFov);
      }, SETTLE_MS);
    }

    const { drawn } = this;
    const ctx = this.canvas.getContext('2d')!;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const w = (drawn!.width * drawn!.scale) / scale;
    const h = (drawn!.height * drawn!.scale) / scale;
    ctx.drawImage(this.tile, width / 2 + (drawn!.x - center.x) / scale - w / 2, height / 2 + (drawn!.z - center.z) / scale - h / 2, w, h);
    drawTracker(ctx, width / 2 + (tracker.x - center.x) / scale, height / 2 + (tracker.z - center.z) / scale, tracker.heading, halfFov);
  }

  private paint({ x, z }: Spot, scale: number, viewWidth: number, viewHeight: number, ratio: number): void {
    const width = Math.ceil(viewWidth * MARGIN);
    const height = Math.ceil(viewHeight * MARGIN);
    this.tile.width = width * ratio;
    this.tile.height = height * ratio;
    this.map.paint(this.tile.getContext('2d')!, { x, z, scale, width, height, nameless: viewWidth < NAMES_FROM_PX }, ratio);
    this.drawn = { x, z, scale, width, height, ratio, version: this.map.version };
  }
}

/** An arrow the way the person looks, with the part of the city in view spread out before it. */
function drawTracker(ctx: CanvasRenderingContext2D, x: number, y: number, heading: number, halfFov: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading);
  const beam = ctx.createRadialGradient(0, 0, 4, 0, 0, 58);
  beam.addColorStop(0, 'rgba(26, 115, 232, 0.5)');
  beam.addColorStop(1, 'rgba(26, 115, 232, 0)');
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, 58, -Math.PI / 2 - halfFov, -Math.PI / 2 + halfFov);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, -12);
  ctx.lineTo(8.5, 9);
  ctx.lineTo(0, 4.5);
  ctx.lineTo(-8.5, 9);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.fillStyle = '#1a73e8';
  ctx.fill();
  ctx.restore();
}

export function createMinimap(map: CityMap, onGo: (view: ViewSpec) => void): Minimap {
  const right = new THREE.Vector3();
  let tracker: Tracker = { x: 0, z: 0, heading: 0 };
  let view = { distance: 1_000, pitchDeg: 60, halfFov: 0.5 };
  let wanted = true;
  let shown = '';

  const small = new MapPicture(map);
  const opener = button('minimap', () => setOpen(true), small.canvas, el('span', 'minimap-north', 'N'));
  opener.id = 'minimap';
  opener.title = 'Open the map (M)';
  opener.setAttribute('aria-label', 'Open the map');

  const big = new MapPicture(map);
  let center: Spot = tracker;
  let scale = 6;
  /** The map moves along with the person until they drag it away. */
  let following = true;
  const drawBig = () => {
    if (!sheet.open) return;
    big.draw(center, scale, tracker, view.halfFov);
    recenter.hidden = following;
  };
  /** Zoom so that the point under the fingers or the pointer stays there. */
  const zoomBy = (factor: number, px = big.canvas.clientWidth / 2, py = big.canvas.clientHeight / 2) => {
    const next = Math.max(MIN_SCALE, scale * factor);
    const dx = px - big.canvas.clientWidth / 2;
    const dy = py - big.canvas.clientHeight / 2;
    show(center.x + dx * (scale - next), center.z + dy * (scale - next), next);
    drawBig();
  };
  /** Set what the big map shows, as far as there is map. */
  const show = (x: number, z: number, nextScale = scale) => {
    const fitted = map.fit(x, z, nextScale, Math.max(1, big.canvas.clientWidth), Math.max(1, big.canvas.clientHeight));
    center = { x: fitted.x, z: fitted.z };
    scale = fitted.scale;
  };
  const named = (label: string, element: HTMLButtonElement) => {
    element.setAttribute('aria-label', label);
    element.title = label;
    return element;
  };
  const recenter = named('Back to where you are', button('ui-button map-button', () => {
    following = true;
    show(tracker.x, tracker.z);
    drawBig();
  }, icon('locate')));
  const sheet = el(
    'dialog', 'big-map ui-card', big.canvas,
    el('div', 'map-buttons',
      named('Close the map', button('ui-button map-button', () => setOpen(false), icon('close'))),
      named('Zoom in', button('ui-button map-button', () => zoomBy(1 / 1.6), icon('plus'))),
      named('Zoom out', button('ui-button map-button', () => zoomBy(1.6), icon('minus'))),
      recenter),
    el('p', 'map-hint', matchMedia('(pointer: coarse)').matches ? 'Tap a place to go there' : 'Click a place to go there'),
    el('p', 'map-credit', '© OpenStreetMap contributors'),
  );
  sheet.setAttribute('aria-label', 'Map of Olongapo');

  const setOpen = (open: boolean) => {
    if (open === sheet.open) return;
    if (!open) {
      sheet.close();
      return;
    }
    following = true;
    sheet.showModal();
    // The big map shows a good deal more than the small one.
    show(tracker.x, tracker.z, (2.5 * minimapSpan(view.distance)) / Math.max(big.canvas.clientWidth, big.canvas.clientHeight, 1));
    drawBig();
  };

  const fingers = new Map<number, { x: number; y: number }>();
  let travelled = 0;
  const spread = () => {
    const [a, b] = [...fingers.values()];
    return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, apart: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) } : undefined;
  };
  const local = (event: MouseEvent) => {
    const box = big.canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  big.canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (fingers.size === 0) travelled = 0;
    fingers.set(event.pointerId, local(event));
    // Two fingers never make a tap.
    if (fingers.size > 1) travelled = Infinity;
    big.canvas.setPointerCapture(event.pointerId);
  });
  big.canvas.addEventListener('pointermove', (event) => {
    const last = fingers.get(event.pointerId);
    if (!last) return;
    const now = local(event);
    const before = spread();
    travelled += Math.hypot(now.x - last.x, now.y - last.y);
    fingers.set(event.pointerId, now);
    const after = spread();
    if (travelled < TAP_PX) return;
    following = false;
    const [dx, dy] = before && after ? [after.x - before.x, after.y - before.y] : [now.x - last.x, now.y - last.y];
    show(center.x - dx * scale, center.z - dy * scale);
    if (before && after) zoomBy(before.apart / after.apart, after.x, after.y);
    else drawBig();
  });
  const lift = (event: PointerEvent) => {
    if (!fingers.delete(event.pointerId) || event.type !== 'pointerup' || fingers.size > 0 || travelled >= TAP_PX) return;
    const { x, y } = local(event);
    const spot = { x: center.x + (x - big.canvas.clientWidth / 2) * scale, z: center.z + (y - big.canvas.clientHeight / 2) * scale };
    setOpen(false);
    onGo(viewAt(spot, tracker.heading, view.distance, view.pitchDeg));
  };
  big.canvas.addEventListener('pointerup', lift);
  big.canvas.addEventListener('pointercancel', lift);
  big.canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const { x, y } = local(event);
    following = false;
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    zoomBy(Math.exp(Math.max(-0.5, Math.min(0.5, pixels * 0.0015))), x, y);
  }, { passive: false });
  sheet.addEventListener('close', () => fingers.clear());
  // A press beside the map closes it.
  sheet.addEventListener('click', (event) => { if (event.target === sheet) setOpen(false); });
  addEventListener('resize', () => { shown = ''; drawBig(); });
  addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'm' || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (event.target instanceof Element && event.target.closest('select, textarea, input:not([type="checkbox"], [type="range"])')) return;
    if (wanted || sheet.open) setOpen(!sheet.open);
  });

  document.body.append(opener, sheet);

  return {
    get visible() { return wanted; },
    set visible(visible) {
      wanted = visible;
      opener.hidden = !visible;
      shown = '';
    },
    update: (camera, target) => {
      if (!wanted && !sheet.open) return;
      const distance = camera.position.distanceTo(target);
      // The camera's right hand gives the heading even when it looks straight down.
      right.set(1, 0, 0).applyQuaternion(camera.quaternion);
      tracker = { ...trackerSpot(camera.position, target, distance), heading: Math.atan2(right.z, right.x) };
      const halfFov = Math.min(1.2, Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect));
      view = { distance, pitchDeg: cameraToView(camera.position.toArray(), target.toArray()).pitchDeg, halfFov };
      // Drawing nothing at rest keeps the page as idle as it was without the map.
      const state = [tracker.x.toFixed(1), tracker.z.toFixed(1), tracker.heading.toFixed(3), distance.toPrecision(4), halfFov.toFixed(2), map.version].join();
      if (state === shown) return;
      shown = state;
      if (wanted) small.draw(tracker, minimapSpan(distance) / Math.max(small.canvas.clientWidth, 1), tracker, halfFov);
      if (following && sheet.open) show(tracker.x, tracker.z);
      drawBig();
    },
  };
}
