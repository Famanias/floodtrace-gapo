import * as THREE from 'three';
import { cameraToView } from '../src/geo/view';
import { summarizeFrameTimes } from '../src/devtools/visualCheck';
import { formatLocalHours } from '../src/geo/solar';
import type { AtmosphereState } from './atmosphere';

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
  buildings: THREE.Object3D;
  landmarks: THREE.Object3D;
  landmarkNames: { visible: boolean };
  vegetation: THREE.Object3D;
  roads: THREE.Object3D;
  overlays: THREE.Object3D;
  flood: THREE.Mesh;
  onFog: (enabled: boolean) => void;
  onOrtho?: (enabled: boolean) => void;
  onLayerToggle?: () => void;
  onShadows?: (enabled: boolean) => void;
  onPostProcessing?: (enabled: boolean) => void;
  onAo?: (enabled: boolean) => void;
  onTimeChange?: (hours: number, live: boolean) => void;
  onSelectView?: (viewName: string) => void;
  getAtmosphereState?: () => AtmosphereState;
  initialHours?: number;
  initialLiveTime?: boolean;
  postProcessingEnabled: boolean;
  aoEnabled: boolean;
  layerStatus?: () => Record<string, string>;
}

const TIME_PRESETS: Array<{ label: string; hours: number }> = [
  { label: 'Dawn', hours: 5.75 },
  { label: 'Morning', hours: 8.5 },
  { label: 'Noon', hours: 12.25 },
  { label: 'Golden', hours: 16.85 },
  { label: 'Sunset', hours: 17.85 },
  { label: 'Night', hours: 21.0 },
];

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character] ?? character));
}

/** Fill the landmark menu once the landmarks have loaded. */
export function setLandmarkChoices(choices: Array<{ id: string; name: string }>): void {
  const select = document.getElementById('hud-landmarks') as HTMLSelectElement | null;
  if (!select) return;
  for (const { id, name } of choices) select.add(new Option(name, id));
  select.disabled = choices.length === 0;
}

export function installHud(options: HudOptions): void {
  const el = document.getElementById('hud');
  if (!el) return;

  const toggles: Array<{ name: string; checked: boolean; disabled?: boolean; label?: string }> = [
    { name: 'terrain', checked: true },
    { name: 'ortho', checked: true, label: 'satellite ortho' },
    { name: 'buildings', checked: true },
    { name: 'landmarks', checked: true },
    { name: 'landmark names', checked: options.landmarkNames.visible },
    { name: 'vegetation', checked: true },
    { name: 'roads', checked: true },
    { name: 'sea', checked: true },
    { name: 'streams / basins', checked: false },
    { name: 'shadows', checked: true },
    { name: 'post-processing', checked: options.postProcessingEnabled, disabled: !options.postProcessingEnabled },
    { name: 'AO', checked: options.aoEnabled, disabled: !options.postProcessingEnabled, label: 'AO (heavier GPU)' },
    { name: 'fog', checked: true },
  ];

  // Keep technical stream/basin overlay hidden by default for a clean photorealistic render
  options.overlays.visible = false;

  const initialFlood = THREE.MathUtils.clamp(options.flood.position.y, 0, 15);
  const initialHours = options.initialHours ?? 16.5;
  const initialLive = options.initialLiveTime ?? true;

  el.innerHTML = `
    <div class="hud-title">FLOODTRACE · OLONGAPO 3D</div>
    <div id="hud-metrics"></div>
    <div id="hud-view"></div>
    <div id="hud-time-readout" style="margin-top:5px;color:#f3c08b"></div>
    <div class="hud-time-row">
      <label><input id="time-live" type="checkbox" ${initialLive ? 'checked' : ''}> Live PHT</label>
      <input id="time-slider" type="range" min="0" max="23.95" step="0.05" value="${initialHours.toFixed(2)}" style="flex:1">
    </div>
    <div class="hud-presets">
      ${TIME_PRESETS.map((p) => `<button type="button" data-time-preset="${p.hours}">${p.label}</button>`).join('')}
    </div>
    <div class="hud-presets" style="margin-top:4px">
      <button type="button" data-view-preset="overview">Overview</button>
      <button type="button" data-view-preset="oblique">Oblique</button>
      <button type="button" data-view-preset="close">Street</button>
      <select id="hud-landmarks" aria-label="Go to a landmark" disabled><option value="">Go to landmark…</option></select>
    </div>
    <div id="hud-layers" style="margin-top:6px;color:#d7d0c2"></div>
    <div class="hud-toggles">${toggles
      .map(
        (t) =>
          `<label><input type="checkbox" data-toggle="${t.name}" ${t.checked ? 'checked' : ''} ${t.disabled ? 'disabled' : ''}> ${t.label ?? t.name}</label>`,
      )
      .join('')}</div>
    <label style="display:block;margin-top:7px;color:#d7d0c2">flood level <input id="flood-depth" type="range" min="0" max="15" step="0.1" value="${initialFlood}"> <output id="flood-value">${initialFlood.toFixed(1)} m</output></label>
  `;

  const targetFor = (name: string): { visible: boolean } | undefined =>
    ({
      terrain: options.terrain,
      buildings: options.buildings,
      landmarks: options.landmarks,
      'landmark names': options.landmarkNames,
      vegetation: options.vegetation,
      roads: options.roads,
      sea: options.sea,
      'streams / basins': options.overlays,
    })[name];

  for (const t of toggles) {
    el.querySelector(`[data-toggle="${t.name}"]`)?.addEventListener('change', (event) => {
      const checked = (event.target as HTMLInputElement).checked;
      const object = targetFor(t.name);
      if (object) {
        object.visible = checked;
        options.onLayerToggle?.();
      }
      if (t.name === 'fog') options.onFog(checked);
      if (t.name === 'ortho') options.onOrtho?.(checked);
      if (t.name === 'shadows') options.onShadows?.(checked);
      if (t.name === 'post-processing') options.onPostProcessing?.(checked);
      if (t.name === 'AO') options.onAo?.(checked);
    });
  }

  const timeLiveInput = el.querySelector('#time-live') as HTMLInputElement;
  const timeSlider = el.querySelector('#time-slider') as HTMLInputElement;
  timeLiveInput.addEventListener('change', () => {
    options.onTimeChange?.(Number(timeSlider.value), timeLiveInput.checked);
  });
  timeSlider.addEventListener('input', () => {
    timeLiveInput.checked = false;
    options.onTimeChange?.(Number(timeSlider.value), false);
  });
  for (const btn of el.querySelectorAll('[data-time-preset]')) {
    btn.addEventListener('click', () => {
      const hours = Number((btn as HTMLElement).dataset.timePreset);
      timeLiveInput.checked = false;
      timeSlider.value = hours.toFixed(2);
      options.onTimeChange?.(hours, false);
    });
  }
  for (const btn of el.querySelectorAll('[data-view-preset]')) {
    btn.addEventListener('click', () => {
      const viewName = (btn as HTMLElement).dataset.viewPreset;
      if (viewName) options.onSelectView?.(viewName);
    });
  }

  const landmarkSelect = el.querySelector('#hud-landmarks') as HTMLSelectElement;
  landmarkSelect.addEventListener('change', () => {
    if (landmarkSelect.value) options.onSelectView?.(landmarkSelect.value);
    // Back to the prompt, so the same landmark can be chosen again after moving away.
    landmarkSelect.value = '';
  });

  const floodInput = el.querySelector('#flood-depth') as HTMLInputElement;
  const floodValue = el.querySelector('#flood-value') as HTMLOutputElement;
  floodInput.addEventListener('input', () => {
    const value = Number(floodInput.value);
    options.flood.position.y = value;
    options.flood.visible = value > 0;
    floodValue.value = `${value.toFixed(1)} m`;
  });

  const metrics = el.querySelector('#hud-metrics') as HTMLElement;
  const view = el.querySelector('#hud-view') as HTMLElement;
  const layers = el.querySelector('#hud-layers') as HTMLElement;
  const timeReadout = el.querySelector('#hud-time-readout') as HTMLElement;

  let hudTick = 0;
  const update = () => {
    hudTick += 1;
    // Throttle HUD DOM updates to ~10 Hz to avoid DOM churn on every rAF
    if (hudTick % 6 === 1) {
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
        if (timeLiveInput.checked) timeSlider.value = atmos.localHours.toFixed(2);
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
}
