import type * as THREE from 'three';
import { cameraToView } from '../src/geo/view';
import { summarizeFrameTimes } from '../src/devtools/visualCheck';

export interface HudOptions { renderer: THREE.WebGLRenderer; camera: THREE.Camera; target: THREE.Vector3; frameTimes: () => number[]; instances: number; terrain: THREE.Object3D; sea: THREE.Object3D; onFog: (enabled: boolean) => void }
export function installHud(options: HudOptions): void {
  const el = document.getElementById('hud'); if (!el) return;
  const toggles = ['terrain', 'landcover', 'sea', 'post-processing', 'AO', 'fog'];
  el.innerHTML = `<div class="hud-title">FLOODTRACE · VISUAL SPIKE</div><div id="hud-metrics"></div><div id="hud-view"></div><div class="hud-toggles">${toggles.map((name) => { const disabled = name === 'landcover' || name === 'post-processing' || name === 'AO'; const suffix = name === 'landcover' ? ' (baked)' : disabled ? ' (unavailable)' : ''; return `<label><input type="checkbox" data-toggle="${name}" ${disabled ? 'disabled' : 'checked'}> ${name}${suffix}</label>`; }).join('')}</div>`;
  el.querySelector('[data-toggle="terrain"]')?.addEventListener('change', (event) => { options.terrain.visible = (event.target as HTMLInputElement).checked; });
  el.querySelector('[data-toggle="landcover"]')?.setAttribute('disabled', '');
  el.querySelector('[data-toggle="sea"]')?.addEventListener('change', (event) => { options.sea.visible = (event.target as HTMLInputElement).checked; });
  el.querySelector('[data-toggle="fog"]')?.addEventListener('change', (event) => options.onFog((event.target as HTMLInputElement).checked));
  const metrics = el.querySelector('#hud-metrics') as HTMLElement; const view = el.querySelector('#hud-view') as HTMLElement;
  const update = () => { const info = options.renderer.info; const summary = summarizeFrameTimes(options.frameTimes().slice(-120)); metrics.textContent = `fps ${summary.fpsAvg.toFixed(1)} (P5 ${summary.fpsP5.toFixed(1)}) · draw ${info.render.calls} · triangles ${info.render.triangles} · instances ${options.instances}`; const v = cameraToView([options.camera.position.x, options.camera.position.y, options.camera.position.z], [options.target.x, options.target.y, options.target.z]); view.textContent = `${v.target[0].toFixed(5)}, ${v.target[1].toFixed(5)} · ${v.distance.toFixed(0)} m · pitch ${v.pitchDeg.toFixed(1)}° · bearing ${v.bearingDeg.toFixed(1)}°`; requestAnimationFrame(update); };
  update();
}
