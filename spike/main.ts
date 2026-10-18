import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { createHeightSampler } from '../src/geo/heightSampler';
import { installVisualCheck, summarizeFrameTimes, type FrameMetrics } from '../src/devtools/visualCheck';
import { loadSpikeData } from './data';
import { clampAboveTerrain, applyView } from './camera';
import { VIEWS } from './heroes';
import { installAtmosphere, setFogEnabled } from './atmosphere';
import { createTerrain } from './terrain';
import { installHud } from './hud';
import { buildVegetation, loadVegetation, type VegetationBuild } from './vegetation';
import { loadBuildings } from './buildings';
import { createRoads } from './roads';
import { createSea, createFloodPlane } from './water';
import { createOverlays } from './overlays';
import { createPost, setPostDistance } from './post';
import type { EffectComposer } from 'postprocessing';

const capture = new URLSearchParams(location.search).get('capture') === '1';
if (capture) document.body.classList.add('capture');

const MAX_VISIBLE_TREE_INSTANCES = 150_000;

async function start() {
  const data = await loadSpikeData();
  const sample = createHeightSampler(data.grid, data.height);
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.info.autoReset = false; renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight); document.body.appendChild(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 120000);
  const controls = new MapControls(camera, renderer.domElement); controls.maxPolarAngle = 80 * Math.PI / 180; controls.minDistance = 20; controls.maxDistance = 90000; controls.enableDamping = true; controls.dampingFactor = 0.08;
  const { sun } = installAtmosphere(scene, VIEWS.overview.distance);
  const terrain = createTerrain(data.grid, data.height, data.landcover.ok ? data.landcover.value : undefined); scene.add(terrain);
  const vegetationData = await loadVegetation();
  const vegetation: VegetationBuild = buildVegetation(vegetationData.tiles, vegetationData.instances, data.grid, data.height); scene.add(vegetation.group);
  const [buildings, roads, overlays] = await Promise.all([loadBuildings(), createRoads(sample, data.grid), createOverlays(sample)]);
  scene.add(buildings, roads, overlays);
  const sea = createSea(data.sea.ok ? data.sea.value : undefined, Math.floor(data.grid.width), Math.floor(data.grid.height)); scene.add(sea);
  // Keep a shallow flood visible in the default capture state; the HUD slider can still set it to 0.
  const flood = createFloodPlane(2); scene.add(flood);
  const target = new THREE.Vector3();
  const frames: number[] = []; let previous = performance.now();
  let post: EffectComposer | undefined;
  const setView = async (name: string) => { const view = VIEWS[name as keyof typeof VIEWS]; if (!view) throw new Error(`Unknown view: ${name}`); const pose = applyView(camera, view, sample(0, 0)); target.set(...pose); controls.target.copy(target); controls.update(); if (post) setPostDistance(post, camera.position.distanceTo(target)); await idle(); };
  const idle = async () => { await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); };
  await setView('overview');
  post = createPost(renderer, scene, camera);
  const loading = document.getElementById('loading'); if (loading) loading.remove();
  installHud({ renderer, camera, target: controls.target, frameTimes: () => frames, instances: () => vegetation.meshes.reduce((sum, mesh) => sum + mesh.count, 0), terrain, sea, buildings, vegetation: vegetation.group, roads, overlays, flood, onFog: (enabled) => setFogEnabled(scene, enabled) });
  const missing = [data.landcover.ok ? '' : 'landcover', data.sea.ok ? '' : 'sea'].filter(Boolean);
  if (missing.length && !capture) { const hud = document.getElementById('hud'); if (hud) hud.insertAdjacentHTML('beforeend', `<div style="color:#ff7f71">missing optional: ${missing.join(', ')}</div>`); }
  const updateVegetation = () => { const total = vegetation.update(camera); if (total <= MAX_VISIBLE_TREE_INSTANCES) return total; const scale = MAX_VISIBLE_TREE_INSTANCES / total; let visible = 0; for (const mesh of vegetation.meshes) { mesh.count = Math.floor(mesh.count * scale); visible += mesh.count; } return visible; };
  const render = (now: number) => { const dt = now - previous; previous = now; if (dt > 0) frames.push(dt); controls.update(); updateVegetation(); const seaMaterial = sea.material as THREE.ShaderMaterial; if (seaMaterial.uniforms?.uTime) seaMaterial.uniforms.uTime.value = now * 0.0002; const clamped = clampAboveTerrain([camera.position.x, camera.position.y, camera.position.z], sample); camera.position.set(...clamped); const above = Math.max(0.5, camera.position.y - sample(camera.position.x, camera.position.z)); camera.near = THREE.MathUtils.clamp(0.05 * above, 0.5, 50); camera.updateProjectionMatrix(); if (post) { renderer.info.reset(); setPostDistance(post, camera.position.distanceTo(controls.target)); post.render(); } requestAnimationFrame(render); };
  requestAnimationFrame(render);
  const api = { ready: Promise.resolve(), views: () => Object.keys(VIEWS), setView, idle, measure: async (ms: number): Promise<FrameMetrics> => { const start = frames.length; await new Promise((resolve) => setTimeout(resolve, ms)); const summary = summarizeFrameTimes(frames.slice(start)); return { ...summary, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, instances: vegetation.meshes.reduce((sum, mesh) => sum + mesh.count, 0) }; } };
  installVisualCheck(api);
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); post?.setSize(innerWidth, innerHeight); });
}

start().catch((error) => { const loading = document.getElementById('loading'); if (loading) loading.textContent = `Unable to load terrain: ${error instanceof Error ? error.message : String(error)}`; console.error(error); });
