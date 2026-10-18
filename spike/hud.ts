import * as THREE from 'three';
import { cameraToView } from '../src/geo/view';
import { summarizeFrameTimes } from '../src/devtools/visualCheck';

export interface HudOptions {
  renderer: THREE.WebGLRenderer; camera: THREE.Camera; target: THREE.Vector3; frameTimes: () => number[]; instances: () => number;
  terrain: THREE.Object3D; sea: THREE.Object3D; buildings: THREE.Object3D; vegetation: THREE.Object3D; roads: THREE.Object3D; overlays: THREE.Object3D; flood: THREE.Mesh; onFog: (enabled: boolean) => void;
  postProcessingEnabled: boolean; aoEnabled: boolean; layerStatus?: () => Record<string, string>;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character] ?? character));
}

export function installHud(options: HudOptions): void {
  const el = document.getElementById('hud'); if (!el) return;
  const toggles = ['terrain', 'buildings', 'vegetation', 'roads', 'sea', 'streams / basins', 'post-processing', 'AO', 'fog'];
  const initialFlood = THREE.MathUtils.clamp(options.flood.position.y, 0, 15);
  el.innerHTML = `<div class="hud-title">FLOODTRACE · VISUAL SPIKE</div><div id="hud-metrics"></div><div id="hud-view"></div><div id="hud-layers" style="margin-top:5px;color:#d7d0c2"></div><div class="hud-toggles">${toggles.map((name) => {
    const isPost = name === 'post-processing';
    const isAo = name === 'AO';
    const status = isPost ? options.postProcessingEnabled : isAo ? options.aoEnabled : true;
    const disabled = isPost || isAo;
    const suffix = status ? '' : ' (unavailable)';
    return `<label><input type="checkbox" data-toggle="${name}" ${status ? 'checked' : ''} ${disabled ? 'disabled' : ''}> ${name}${suffix}</label>`;
  }).join('')}</div><label style="display:block;margin-top:7px;color:#d7d0c2">flood depth <input id="flood-depth" type="range" min="0" max="15" step="0.1" value="${initialFlood}"> <output id="flood-value">${initialFlood.toFixed(1)} m</output></label>`;
  const targetFor = (name: string): THREE.Object3D | undefined => ({ terrain: options.terrain, buildings: options.buildings, vegetation: options.vegetation, roads: options.roads, sea: options.sea, 'streams / basins': options.overlays }[name]);
  for (const name of toggles) el.querySelector(`[data-toggle="${name}"]`)?.addEventListener('change', (event) => { const object = targetFor(name); if (object) object.visible = (event.target as HTMLInputElement).checked; });
  el.querySelector('[data-toggle="fog"]')?.addEventListener('change', (event) => options.onFog((event.target as HTMLInputElement).checked));
  const floodInput = el.querySelector('#flood-depth') as HTMLInputElement; const floodValue = el.querySelector('#flood-value') as HTMLOutputElement; floodInput.addEventListener('input', () => { const value = Number(floodInput.value); options.flood.position.y = value; options.flood.visible = value > 0; floodValue.value = `${value.toFixed(1)} m`; });
  const metrics = el.querySelector('#hud-metrics') as HTMLElement; const view = el.querySelector('#hud-view') as HTMLElement; const layers = el.querySelector('#hud-layers') as HTMLElement;
  const update = () => { const info = options.renderer.info; const summary = summarizeFrameTimes(options.frameTimes().slice(-120)); metrics.textContent = `fps ${summary.fpsAvg.toFixed(1)} (P5 ${summary.fpsP5.toFixed(1)}) · draw ${info.render.calls} · triangles ${info.render.triangles} · instances ${options.instances()}`; const v = cameraToView([options.camera.position.x, options.camera.position.y, options.camera.position.z], [options.target.x, options.target.y, options.target.z]); view.textContent = `${v.target[0].toFixed(5)}, ${v.target[1].toFixed(5)} · ${v.distance.toFixed(0)} m · pitch ${v.pitchDeg.toFixed(1)}° · bearing ${v.bearingDeg.toFixed(1)}°`; const status = options.layerStatus?.() ?? {}; layers.innerHTML = Object.entries(status).map(([name, value]) => { const failed = /^(missing|error)\b/i.test(value.trim()); return `<span class="${failed ? 'layer-status-error' : 'layer-status-ok'}">${escapeHtml(name)}: ${escapeHtml(value)}</span>`; }).join(' · '); requestAnimationFrame(update); };
  update();
}

