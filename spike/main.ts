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
const OPTIONAL_LAYERS = ['landcover', 'sea', 'buildings', 'vegetation', 'roads', 'overlays'] as const;
type OptionalLayer = typeof OPTIONAL_LAYERS[number];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function moveChildren(target: THREE.Group, source: THREE.Object3D): void {
  while (source.children.length > 0) {
    const child = source.children[0];
    if (!child) break;
    target.add(child);
  }
}

async function start() {
  // Grid and height are required for the base scene. Every other asset is
  // loaded independently below so one missing optional layer never prevents
  // the terrain, HUD, or visual-check API from coming up.
  const data = await loadSpikeData();
  const sample = createHeightSampler(data.grid, data.height);
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false;
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  document.body.appendChild(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 120000);
  const controls = new MapControls(camera, renderer.domElement);
  controls.maxPolarAngle = 80 * Math.PI / 180;
  controls.minDistance = 20;
  controls.maxDistance = 90000;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  installAtmosphere(scene, VIEWS.overview.distance);

  const terrain = createTerrain(data.grid, data.height, data.landcover.ok ? data.landcover.value : undefined);
  scene.add(terrain);
  // Keep stable layer groups in the scene. Successful optional loads are
  // attached to these groups so HUD toggles remain valid while assets arrive.
  const buildings = new THREE.Group(); buildings.name = 'buildings'; scene.add(buildings);
  const vegetation = buildVegetation([], new Float32Array()); scene.add(vegetation.group);
  let vegetationRuntime: VegetationBuild = vegetation;
  const roads = new THREE.Group(); roads.name = 'roads'; scene.add(roads);
  const overlays = new THREE.Group(); overlays.name = 'overlays'; scene.add(overlays);
  const sea = createSea(data.sea.ok ? data.sea.value : undefined, data.height, data.grid); scene.add(sea);
  // Keep a shallow flood visible in the default capture state; the HUD slider can still set it to 0.
  const flood = createFloodPlane(2); scene.add(flood);

  const layerStatus: Record<string, string> = {
    terrain: 'loaded',
    landcover: data.landcover.ok ? 'loaded' : `missing (${data.landcover.error})`,
    sea: data.sea.ok ? 'loaded' : `missing (${data.sea.error})`,
    buildings: 'loading',
    vegetation: 'loading',
    roads: 'loading',
    overlays: 'loading',
  };
  const pendingLoads: Promise<void>[] = [];
  const loadLayer = <T>(name: OptionalLayer, loader: () => Promise<T>, apply: (value: T) => void): void => {
    const task = Promise.resolve().then(loader).then((value) => {
      apply(value);
      layerStatus[name] = 'loaded';
    }).catch((error: unknown) => {
      layerStatus[name] = `missing (${errorMessage(error)})`;
      console.warn(`optional ${name} layer unavailable`, error);
    });
    pendingLoads.push(task);
  };

  const frames: number[] = [];
  let previous = performance.now();
  let post: EffectComposer | undefined;
  try {
    post = createPost(renderer, scene, camera);
  } catch (error) {
    // Rendering still works without postprocessing on constrained GPUs, and
    // the HUD reports the actual state instead of a stale hard-coded label.
    console.warn('post-processing unavailable', error);
  }

  const waitFrames = async (count: number): Promise<void> => {
    if (count <= 0) return;
    await new Promise<void>((resolve) => {
      let remaining = count;
      const tick = () => {
        remaining -= 1;
        if (remaining <= 0) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  };
  const idle = async () => {
    await Promise.allSettled(pendingLoads);
    // Wait for a full settle window after asynchronous layers and view changes.
    await waitFrames(30);
  };
  const target = new THREE.Vector3();
  const setView = async (name: string) => {
    const view = VIEWS[name as keyof typeof VIEWS];
    if (!view) throw new Error(`Unknown view: ${name}`);
    const pose = applyView(camera, view, sample(0, 0));
    target.set(...pose);
    controls.target.copy(target);
    controls.update();
    if (post) setPostDistance(post, camera.position.distanceTo(target));
    await idle();
  };

  const loading = document.getElementById('loading');
  if (loading) loading.remove();
  installHud({
    renderer,
    camera,
    target: controls.target,
    frameTimes: () => frames,
    instances: () => vegetationRuntime.meshes.reduce((sum, mesh) => sum + mesh.count, 0),
    terrain,
    sea,
    buildings,
    vegetation: vegetation.group,
    roads,
    overlays,
    flood,
    postProcessingEnabled: Boolean(post),
    aoEnabled: Boolean(post),
    layerStatus: () => ({ ...layerStatus }),
    onFog: (enabled) => setFogEnabled(scene, enabled),
  });

  // Kick off each optional layer independently. A failed fetch or malformed
  // layer is visible in the HUD while the rest of the scene keeps rendering.
  loadLayer('vegetation', async () => {
    const loaded = await loadVegetation();
    return buildVegetation(loaded.tiles, loaded.instances, data.grid, data.height);
  }, (loaded) => {
    moveChildren(vegetation.group, loaded.group);
    vegetationRuntime = loaded;
  });
  loadLayer('buildings', loadBuildings, (loaded) => moveChildren(buildings, loaded));
  loadLayer('roads', () => createRoads(sample, data.grid), (loaded) => roads.add(loaded));
  loadLayer('overlays', () => createOverlays(sample), (loaded) => moveChildren(overlays, loaded));

  const updateVegetation = () => {
    const total = vegetationRuntime.update(camera);
    if (total <= MAX_VISIBLE_TREE_INSTANCES) return total;
    const scale = MAX_VISIBLE_TREE_INSTANCES / total;
    let visible = 0;
    for (const mesh of vegetationRuntime.meshes) {
      mesh.count = Math.floor(mesh.count * scale);
      visible += mesh.count;
    }
    return visible;
  };
  const render = (now: number) => {
    const dt = now - previous;
    previous = now;
    if (dt > 0) frames.push(dt);
    controls.update();
    updateVegetation();
    const seaMaterial = sea.material as THREE.ShaderMaterial;
    if (seaMaterial.uniforms?.uTime) seaMaterial.uniforms.uTime.value = now * 0.0002;
    const clamped = clampAboveTerrain([camera.position.x, camera.position.y, camera.position.z], sample);
    camera.position.set(...clamped);
    const above = Math.max(0.5, camera.position.y - sample(camera.position.x, camera.position.z));
    camera.near = THREE.MathUtils.clamp(0.05 * above, 0.5, 50);
    camera.updateProjectionMatrix();
    renderer.info.reset();
    if (post) {
      setPostDistance(post, camera.position.distanceTo(controls.target));
      post.render();
    } else {
      renderer.render(scene, camera);
    }
    requestAnimationFrame(render);
  };
  requestAnimationFrame(render);

  const api = {
    ready: idle(),
    views: () => Object.keys(VIEWS),
    setView,
    idle,
    measure: async (ms: number): Promise<FrameMetrics> => {
      const start = frames.length;
      await new Promise((resolve) => setTimeout(resolve, ms));
      const summary = summarizeFrameTimes(frames.slice(start));
      return {
        ...summary,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        instances: vegetationRuntime.meshes.reduce((sum, mesh) => sum + mesh.count, 0),
      };
    },
  };
  installVisualCheck(api);
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    post?.setSize(innerWidth, innerHeight);
  });
}

start().catch((error) => {
  const loading = document.getElementById('loading');
  if (loading) loading.textContent = `Unable to load terrain: ${errorMessage(error)}`;
  console.error(error);
});
