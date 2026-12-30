import * as THREE from 'three';
import { cameraToView } from '../geo/view';
import { summarizeFrameTimes } from '../devtools/visualCheck';
import { formatLocalHours } from '../geo/solar';
import type { AtmosphereState } from './atmosphere';
import { friendlyTime } from './ui/clock';
import { button, icon } from './ui/dom';

/** Settings, kept out of sight behind one button: what to show, picture quality, the exact time and the technical numbers. */

export interface HudOptions {
  renderer: THREE.WebGLRenderer;
  camera: THREE.Camera;
  target: THREE.Vector3;
  frameTimes: () => number[];
  /** True while the scene is deliberately rendering at the reduced idle rate. */
  idle?: () => boolean;
  instances: () => number;
  terrain: THREE.Object3D;
  sea: THREE.Object3D;
  clouds: THREE.Object3D;
  buildings: THREE.Object3D;
  landmarks: THREE.Object3D;
  landmarkNames: { visible: boolean };
  minimap: { visible: boolean };
  vegetation: THREE.Object3D;
  roads: THREE.Object3D;
  overlays: THREE.Object3D;
  onFog: (enabled: boolean) => void;
  onLayerToggle?: () => void;
  onShadows?: (enabled: boolean) => void;
  onPostProcessing?: (enabled: boolean) => void;
  onAo?: (enabled: boolean) => void;
  onTimeChange?: (hours: number) => void;
  getAtmosphereState?: () => AtmosphereState;
  postProcessingEnabled: boolean;
  aoEnabled: boolean;
  layerStatus?: () => Record<string, string>;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character] ?? character));
}

export interface Hud {
  /** Show a clock time that something else has set. */
  setClock: (hours: number) => void;
}

export function installHud(options: HudOptions): Hud | undefined {
  const el = document.getElementById('hud');
  if (!el) return undefined;

  type Toggle = { name: string; checked: boolean; disabled?: boolean; label: string };
  const shown: Toggle[] = [
    { name: 'buildings', checked: true, label: 'Buildings' },
    { name: 'landmarks', checked: true, label: 'Landmarks' },
    { name: 'landmark names', checked: options.landmarkNames.visible, label: 'Landmark names' },
    { name: 'minimap', checked: options.minimap.visible, label: 'Small map' },
    { name: 'vegetation', checked: true, label: 'Trees and plants' },
    { name: 'roads', checked: true, label: 'Roads' },
    { name: 'sea', checked: true, label: 'Sea and rivers' },
    { name: 'clouds', checked: true, label: 'Clouds' },
    { name: 'terrain', checked: true, label: 'Ground' },
  ];
  const picture: Toggle[] = [
    { name: 'shadows', checked: true, label: 'Shadows' },
    { name: 'fog', checked: true, label: 'Haze in the distance' },
    { name: 'post-processing', checked: options.postProcessingEnabled, disabled: !options.postProcessingEnabled, label: 'Smooth edges and glow' },
    { name: 'AO', checked: options.aoEnabled, disabled: !options.postProcessingEnabled, label: 'Extra soft shadows (slower)' },
  ];
  const technical: Toggle[] = [{ name: 'streams / basins', checked: false, label: 'Mapped streams and river basins' }];

  // Keep technical stream/basin overlay hidden by default for a clean photorealistic render
  options.overlays.visible = false;

  const checkboxes = (toggles: Toggle[]) => `<div class="hud-toggles">${toggles
    .map((t) => `<label><input type="checkbox" data-toggle="${t.name}" ${t.checked ? 'checked' : ''} ${t.disabled ? 'disabled' : ''}> ${t.label}</label>`)
    .join('')}</div>`;

  el.innerHTML = `
    <div class="hud-head"><h2>Settings</h2></div>
    <h3>Show in the city</h3>
    ${checkboxes(shown)}
    <h3>Picture</h3>
    ${checkboxes(picture)}
    <h3><label for="time-slider">Exact time of day</label> <span id="hud-time"></span></h3>
    <input id="time-slider" type="range" min="0" max="23.95" step="0.05">
    <details id="hud-technical">
      <summary>Technical details</summary>
      <div id="hud-metrics"></div>
      <div id="hud-view"></div>
      <div id="hud-time-readout"></div>
      <div id="hud-layers"></div>
      ${checkboxes(technical)}
    </details>
  `;

  const setOpen = (open: boolean) => {
    el.hidden = !open;
    opener.setAttribute('aria-expanded', String(open));
    if (open) closer.focus();
    else opener.focus();
  };
  const opener = button('ui-button ui-card hud-open', () => setOpen(Boolean(el.hidden)), icon('settings'));
  opener.title = 'Settings';
  opener.setAttribute('aria-label', 'Settings');
  opener.setAttribute('aria-controls', 'hud');
  opener.setAttribute('aria-expanded', 'false');
  const closer = button('ui-button hud-close', () => setOpen(false), icon('close'));
  closer.setAttribute('aria-label', 'Close settings');
  el.querySelector('.hud-head')?.append(closer);
  el.before(opener);
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !el.hidden) setOpen(false);
  });

  const targetFor = (name: string): { visible: boolean } | undefined =>
    ({
      terrain: options.terrain,
      buildings: options.buildings,
      landmarks: options.landmarks,
      'landmark names': options.landmarkNames,
      minimap: options.minimap,
      vegetation: options.vegetation,
      roads: options.roads,
      sea: options.sea,
      clouds: options.clouds,
      'streams / basins': options.overlays,
    })[name];

  for (const t of [...shown, ...picture, ...technical]) {
    el.querySelector(`[data-toggle="${t.name}"]`)?.addEventListener('change', (event) => {
      const checked = (event.target as HTMLInputElement).checked;
      const object = targetFor(t.name);
      if (object) {
        object.visible = checked;
        options.onLayerToggle?.();
      }
      if (t.name === 'fog') options.onFog(checked);
      if (t.name === 'shadows') options.onShadows?.(checked);
      if (t.name === 'post-processing') options.onPostProcessing?.(checked);
      if (t.name === 'AO') options.onAo?.(checked);
    });
  }

  const timeSlider = el.querySelector('#time-slider') as HTMLInputElement;
  const timeLabel = el.querySelector('#hud-time') as HTMLElement;
  timeSlider.addEventListener('input', () => options.onTimeChange?.(Number(timeSlider.value)));

  const metrics = el.querySelector('#hud-metrics') as HTMLElement;
  const view = el.querySelector('#hud-view') as HTMLElement;
  const layers = el.querySelector('#hud-layers') as HTMLElement;
  const technicalDetails = el.querySelector('#hud-technical') as HTMLDetailsElement;
  const timeReadout = el.querySelector('#hud-time-readout') as HTMLElement;

  let hudTick = 0;
  const update = () => {
    hudTick += 1;
    // Throttle HUD DOM updates to ~10 Hz to avoid DOM churn on every rAF, and write nothing while nobody can see it
    if (hudTick % 6 === 1 && !el.hidden && technicalDetails.open) {
      const info = options.renderer.info;
      const frameTimes = options.frameTimes().slice(-120);
      const summary = summarizeFrameTimes(frameTimes);
      const fps = frameTimes.length > 0 ? `${summary.fpsAvg.toFixed(1)} (P5 ${summary.fpsP5.toFixed(1)})` : '…';
      metrics.textContent = `fps ${fps}${options.idle?.() ? ' idle, limited to 15' : ''} · draw ${info.render.calls} · tris ${info.render.triangles} · trees ${options.instances()}`;
      const v = cameraToView(
        [options.camera.position.x, options.camera.position.y, options.camera.position.z],
        [options.target.x, options.target.y, options.target.z],
      );
      view.textContent = `${v.target[0].toFixed(5)}, ${v.target[1].toFixed(5)} · ${v.distance.toFixed(0)} m · pitch ${v.pitchDeg.toFixed(1)}° · bearing ${v.bearingDeg.toFixed(1)}°`;

      const atmos = options.getAtmosphereState?.();
      if (atmos) {
        timeReadout.textContent = `Olongapo ${formatLocalHours(atmos.localHours)} PHT · ${atmos.lighting.phase} · sun ${atmos.solar.elevationDeg.toFixed(1)}°`;
      }

      const status = options.layerStatus?.() ?? {};
      layers.innerHTML = Object.entries(status)
        .map(([name, value]) => {
          const failed = /^(missing|error)\b/i.test(value.trim());
          return `<span class="${failed ? 'layer-status-error' : 'layer-status-ok'}">${escapeHtml(name)}: ${escapeHtml(value)}</span>`;
        })
        .join(' · ');
    }
    requestAnimationFrame(update);
  };
  update();
  return {
    setClock: (hours) => {
      timeSlider.value = hours.toFixed(2);
      timeLabel.textContent = friendlyTime(hours);
    },
  };
}
