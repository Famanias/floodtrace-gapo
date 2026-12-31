import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { getOlongapoLocalTime } from '../geo/solar';
import { installVisualCheck, summarizeFrameTimes, type FrameMetrics } from '../devtools/visualCheck';
import { loadCityData } from './data';
import { lngLatToScene } from '../geo/projection';
import { viewToCamera, type CameraPose, type ViewSpec } from '../geo/view';
import { applyView, clampAboveTerrain, flightMs, flightPose, groundShift } from './camera';
import { VIEWS } from './heroes';
import { installAtmosphere } from './atmosphere';
import { setGroundWet } from './ground';
import { paintSurfaces } from './surfaces/paint';
import { createClouds } from './clouds';
import { CloudShadows } from './clouds/shadows';
import { FAIR_WEATHER } from './clouds/weather';
import { createTerrain } from './terrain';
import { installHud } from './hud';
import { createDock } from './ui/dock';
import { createExplore } from './ui/explore';
import { createLandmarkTour } from './ui/landmarkTour';
import { buildVegetation, loadVegetation, type Vegetation } from './vegetation';
import { loadSite } from './plants/loadSite';
import { CALM_WIND, windVelocity } from './plants/wind';
import type { BuildingDetails } from './buildingDetails';
import { BUILDING_SETS, describeHeights, detailsOf, loadBuildings, setBuildingsNightFactor } from './buildings';
import { loadPiers } from './piers';
import { createRoads, setRoadsWeather } from './roads';
import { createRoadside, type Roadside } from './roadside';
import { loadOccupied } from './roadObstacles';
import { loadRoadLines, RoadIndex } from './roadNetwork';
import { findJunctions } from './roadJunctions';
import { createTraffic, drivenRoads, type Traffic } from './traffic';
import { buildTrafficNetwork } from './traffic/network';
import { createRivers, riverSurface } from './rivers';
import { buildCityWalls, loadBankRuns, pressGround } from './riverWallRuns';
import { settleTrees } from './settleTrees';
import { createSea, updateSeaAtmosphere } from './water';
import { installFlood, type FloodView } from './flood';
import { CLEAR_SKY } from './flood/stormLight';
import { createOverlays } from './overlays';
import { LANDMARK_OSM_IDS, landmarkClearings, loadLandmarks, loadLandmarkSites, siteToScene, type Landmarks } from './landmarks';
import type { LandmarkId } from './landmarks/models';
import { LandmarkNames } from './landmarks/names';
import { createPost, setPostAoEnabled, setPostDistance, setPostNight } from './post';
import { pickQuality, thisDevice } from './quality';
import { ResolutionGovernor } from './resolution';
import { showLoading } from './loading';
import { createMinimap } from './minimap';
import { CityMap, readLabels, readRivers } from './minimap/cityMap';
import { loadFootprints } from './buildingData';
import { fetchData } from '../data/fetchData';
import type { EffectComposer } from 'postprocessing';

const params = new URLSearchParams(location.search);
const capture = params.get('capture') === '1';
if (capture) document.body.classList.add('capture');

const quality = pickQuality(params.get('quality'), thisDevice());
// Shadows that wait for the view to rest are redrawn this long after it last moved.
const SHADOW_REST_MS = 180;
// While building details arrive, their shadows are drawn at most this often.
const DETAIL_SHADOW_MS = 250;
// Within this distance the view stays on the ground instead of sinking into a hill while the person moves along a street.
const STREET_M = 400;
// After this long without input or loading, only the sea and the traffic still move, so render at a lower rate.
const IDLE_AFTER_MS = 2_000;
const IDLE_FRAME_MS = 1_000 / 15;
/** Driving vehicles would jerk at that rate, so with any in sight the idle rate is this. */
const IDLE_TRAFFIC_FRAME_MS = 1_000 / 30;
/** How often traffic looks at where the flood stands. */
const FLOOD_CHECK_MS = 700;
// Accept a display tick that lands slightly early instead of waiting for the next one.
const IDLE_FRAME_TOLERANCE_MS = 4;
const READOUT_FRAMES = 120;
const OPTIONAL_LAYERS = ['landcover', 'sea', 'buildings', 'landmarks', 'vegetation', 'roads', 'riverWalls', 'overlays', 'flood', 'minimap'] as const;
type OptionalLayer = (typeof OPTIONAL_LAYERS)[number];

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

/** Hand each mesh's arrays to the graphics card and let go of them here. Phones close pages that hold too much. */
function dropMeshCopies(root: THREE.Object3D): void {
  root.traverse((object) => {
    const geometry = (object as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!geometry) return;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    for (const attribute of [...Object.values(geometry.attributes), geometry.index]) {
      if (attribute instanceof THREE.BufferAttribute) attribute.onUpload(function release(this: { array: unknown }) { this.array = null; } as () => void);
    }
  });
}

async function start() {
  const loadingNote = showLoading();
  // Grid and height are required for the base scene. Every other asset is
  // loaded independently below so one missing optional layer never prevents
  // the terrain, HUD, or visual-check API from coming up.
  // The road lines come early because the ground mesh follows them closely.
  const roadLinesRequest = loadRoadLines().then(
    (lines) => ({ lines, error: undefined }),
    (error: unknown) => ({ lines: [], error }),
  );
  const [data, roadLines] = await Promise.all([loadCityData(), roadLinesRequest]);
  const { ground } = data;
  const { sample } = ground;
  const roadIndex = new RoadIndex(roadLines.lines);
  const scene = new THREE.Scene();

  const renderer = new THREE.WebGLRenderer({
    // The scene is drawn into the post-processing buffers, where SMAA smooths edges, so canvas MSAA is wasted.
    antialias: false,
    powerPreference: 'default',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // Redraw shadows only on request. Anything that moves, adds, or hides a shadow caster must call this;
  // sun and shadow-area changes are requested in atmosphere.ts.
  renderer.shadowMap.autoUpdate = false;
  const requestShadowUpdate = () => {
    renderer.shadowMap.needsUpdate = true;
  };
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    // Without copies of the meshes there is nothing to draw from, so start again.
    if (quality.dropMeshCopies) location.reload();
    else {
      requestShadowUpdate();
      clouds.redraw();
    }
  });
  // The arrays of the building details are gone once they are drawn, but they are quick to build again.
  renderer.domElement.addEventListener('webglcontextlost', () => buildingDetails?.clear());
  renderer.info.autoReset = false;
  const pixelRatio = Math.min(devicePixelRatio || 1, quality.maxPixelRatio);
  renderer.setPixelRatio(quality.maxPixelRatio > 1 ? pixelRatio : 1);
  renderer.setSize(innerWidth, innerHeight);
  document.body.appendChild(renderer.domElement);

  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 120000);
  const controls = new MapControls(camera, renderer.domElement);
  controls.maxPolarAngle = (82 * Math.PI) / 180;
  controls.minDistance = 6;
  controls.maxDistance = 65000;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;

  // Optional ?hour=16.75 query param overrides live Olongapo local time (e.g. for deterministic captures)
  const queryHour = params.get('hour');
  const parsedHour = queryHour !== null ? Number(queryHour) : Number.NaN;
  const liveClock = getOlongapoLocalTime();
  let useLiveTime = !Number.isFinite(parsedHour) && !capture;
  const initialHours = Number.isFinite(parsedHour) ? parsedHour : capture ? 16.5 : liveClock.hours;

  const atmosphere = installAtmosphere(scene, VIEWS.overview.distance, renderer, initialHours, liveClock.dayOfYear, quality.shadowMapSize);
  const cloudShadows = new CloudShadows(camera);
  const clouds = createClouds(renderer, quality.clouds, { shadows: cloudShadows, still: capture });
  scene.add(clouds.object);

  const surfaces = paintSurfaces(renderer, quality.surfaceSize, 4);
  renderer.domElement.addEventListener('webglcontextrestored', surfaces.paint);
  // Without the file there are no walls to fit the ground to; the layer below reports the failure.
  const bankRuns = await loadBankRuns().catch(() => []);
  const terrain = createTerrain(
    ground.city && bankRuns.length > 0
      ? { ...ground, city: { ...ground.city, heights: pressGround(ground.city.heights, ground.city.header, ground.grid, bankRuns) } }
      : ground,
    data.landcover.ok ? data.landcover.value : undefined,
    data.sea.ok ? data.sea.value : undefined,
    roadLines.lines,
    quality.groundError,
    surfaces,
  );
  if (quality.dropMeshCopies) dropMeshCopies(terrain);
  scene.add(terrain);

  // Keep stable layer groups in the scene so HUD toggles remain valid while assets arrive.
  const buildings = new THREE.Group();
  buildings.name = 'buildings';
  scene.add(buildings);

  const landmarks = new THREE.Group();
  landmarks.name = 'landmarks';
  scene.add(landmarks);
  const landmarkNames = new LandmarkNames(document.body);
  const namesWanted = !capture || params.get('names') === '1';
  landmarkNames.visible = namesWanted;
  let landmarkRuntime: Landmarks | undefined;
  let buildingDetails: BuildingDetails | undefined;

  const vegetation = new THREE.Group();
  vegetation.name = 'vegetation';
  scene.add(vegetation);
  let plants: Vegetation | undefined;

  const roads = new THREE.Group();
  roads.name = 'roads';
  scene.add(roads);

  let roadside: Roadside | undefined;
  let roadWetness = 0;
  let traffic: Traffic | undefined;
  let vehiclesInSight = 0;
  let floodMoment = '';
  let floodCheckMs = Number.NEGATIVE_INFINITY;

  const overlays = new THREE.Group();
  overlays.name = 'overlays';
  scene.add(overlays);

  const seaBytes = data.sea.ok ? data.sea.value : undefined;
  const sea = createSea(seaBytes, data.height, data.grid);
  scene.add(sea);
  const rivers = createRivers(ground, data.water);
  scene.add(rivers);
  const riverMesh = riverSurface(rivers);
  let stormShowing = false;
  // While a storm shows, the flood draws the rivers itself, at the height the storm gives them.
  const showRivers = () => {
    rivers.visible = sea.visible && !stormShowing;
  };

  let fogEnabled = true;
  let postEnabled = true;
  let aoEnabled = false;
  let flood: FloodView | undefined;

  const syncAtmosphereConsumers = () => {
    updateSeaAtmosphere(sea, atmosphere.state, fogEnabled);
    if (riverMesh) updateSeaAtmosphere(riverMesh, atmosphere.state, fogEnabled);
    setBuildingsNightFactor(buildings, atmosphere.state.lighting.nightFactor);
    landmarkRuntime?.setNightFactor(atmosphere.state.lighting.nightFactor);
    // Storm clouds darken the day a little, but not enough to switch the street lamps on.
    const lampsOn = THREE.MathUtils.smoothstep(atmosphere.state.lighting.nightFactor, 0.35, 0.85);
    setRoadsWeather(roads, { wet: roadWetness, night: lampsOn });
    setGroundWet(terrain.material, roadWetness);
    roadside?.setNight(lampsOn);
    // Drivers switch their lamps on in heavy rain too. Cloud takes the edge off every shadow.
    const { keyLightDirection, keyLightIntensity, hemiIntensity } = atmosphere.state.lighting;
    traffic?.setLight(Math.max(lampsOn, 0.5 * roadWetness), keyLightDirection, 0.75 * (keyLightIntensity / (keyLightIntensity + 1.6 * hemiIntensity)) * (1 - lampsOn));
    flood?.syncAtmosphere(atmosphere.state, fogEnabled);
    clouds.syncAtmosphere(atmosphere.state, fogEnabled);
    plants?.setSun(...atmosphere.state.lighting.keyLightDirection);
    renderer.toneMappingExposure = atmosphere.state.lighting.exposure;
  };
  syncAtmosphereConsumers();

  const layerStatus: Record<string, string> = {
    terrain: data.groundError ? `error (30 m only: ${data.groundError})` : 'loaded',
    landcover: data.landcover.ok ? 'loaded' : `missing (${data.landcover.error})`,
    sea: data.sea.ok ? 'loaded' : `missing (${data.sea.error})`,
    buildings: 'loading',
    landmarks: 'loading',
    vegetation: 'loading',
    roads: 'loading',
    riverWalls: 'loading',
    overlays: 'loading',
    flood: 'loading',
    minimap: 'loading',
  };
  let lastActivityMs = performance.now();
  const noteActivity = () => {
    lastActivityMs = performance.now();
  };
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'input', 'change']) {
    addEventListener(type, noteActivity, { capture: true, passive: true });
  }
  // Covers damping and view changes made from code.
  controls.addEventListener('change', noteActivity);

  const pendingLoads: Promise<void>[] = [];
  let loadsInFlight = 0;
  const loadLayer = <T>(name: OptionalLayer, loader: () => Promise<T>, apply: (value: T) => void, failed?: () => void): void => {
    loadsInFlight += 1;
    loadingNote.waitFor(name);
    const task = Promise.resolve()
      .then(loader)
      .then((value) => {
        apply(value);
        requestShadowUpdate();
        layerStatus[name] = 'loaded';
        loadingNote.done(name);
      })
      .catch((error: unknown) => {
        layerStatus[name] = `missing (${errorMessage(error)})`;
        failed?.();
        loadingNote.failed(name);
        console.warn(`optional ${name} layer unavailable`, error);
      })
      .finally(() => {
        loadsInFlight -= 1;
        noteActivity();
      });
    pendingLoads.push(task);
  };

  // Full-speed frame times, used by measure(). Idle frames are left out so they cannot skew it.
  const frames: number[] = [];
  // Recent frame times for the HUD, restarted whenever the pace changes so the two rates never mix.
  let readoutFrames: number[] = [];
  let measuring = 0;
  let fullSpeed = true;
  let intervalValid = true;
  let previous = performance.now();
  let post: EffectComposer | undefined;
  try {
    post = createPost(renderer, scene, camera, aoEnabled, quality.multisample, cloudShadows);
  } catch (error) {
    postEnabled = false;
    renderer.toneMapping = THREE.AgXToneMapping;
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
    await waitFrames(30);
    if (buildingDetails?.settled !== false) return;
    buildingDetails.update(camera, Infinity);
    await waitFrames(2);
  };
  const target = new THREE.Vector3();
  /** An upright phone sees a narrow strip, so step back to fit the same streets. */
  const fitView = (view: ViewSpec): ViewSpec => ({ ...view, distance: view.distance * Math.min(1.6, Math.max(1, 1.1 / camera.aspect)) });
  /** Ground under the point looked at in the last frame, so that street views follow it up and down. */
  let groundBelowTarget = Number.NaN;
  /** Look at a view at once, without a flight. */
  const jumpTo = (view: ViewSpec, targetY: number) => {
    target.set(...applyView(camera, fitView(view), targetY));
    // A jump is no walk: do not add the height between the old place and the new one.
    groundBelowTarget = Number.NaN;
    controls.target.copy(target);
    controls.update();
    const dist = camera.position.distanceTo(target);
    atmosphere.updateForCamera(controls.target, dist);
    if (post) setPostDistance(post, dist);
  };
  const setView = async (name: string) => {
    const landmark = landmarkRuntime?.views.get(name as LandmarkId);
    const view = landmark?.view ?? VIEWS[name as keyof typeof VIEWS];
    if (!view) throw new Error(`Unknown view: ${name}`);
    jumpTo(view, landmark?.targetY ?? sample(0, 0));
    await idle();
  };

  // A smooth move to a new view, stopped as soon as the person takes over.
  let flight: { startMs: number; ms: number; from: CameraPose; to: CameraPose } | undefined;
  const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const flyTo = (view: ViewSpec, lookAtY?: number) => {
    const [x, , z] = lngLatToScene(view.target);
    const from: CameraPose = { position: camera.position.toArray(), target: controls.target.toArray() };
    const to = viewToCamera(view, lookAtY ?? sample(x, z));
    flight = { startMs: performance.now(), ms: calmMotion.matches ? 0 : flightMs(from, to), from, to };
    noteActivity();
  };
  const continueFlight = () => {
    if (!flight) return;
    const share = flight.ms > 0 ? Math.min(1, (performance.now() - flight.startMs) / flight.ms) : 1;
    const pose = flightPose(flight.from, flight.to, share);
    camera.position.set(...pose.position);
    controls.target.set(...pose.target);
    noteActivity();
    if (share >= 1) flight = undefined;
  };
  controls.addEventListener('start', () => { flight = undefined; });

  // Start on a dramatic oblique overview of Olongapo & Subic Bay
  jumpTo(VIEWS.oblique, sample(0, 0));

  loadingNote.sceneReady();

  // The names step aside for a storm, which has labels of its own.
  let namesOn = namesWanted;
  const showNames = () => {
    landmarkNames.visible = namesOn && !stormShowing;
  };
  /** Light the scene for an hour of the clock, or for the time it is now. */
  const chooseTime = (hours: number | undefined, dayOfYear?: number) => {
    useLiveTime = hours === undefined;
    const now = getOlongapoLocalTime();
    atmosphere.setTime(hours ?? now.hours, hours === undefined ? now.dayOfYear : dayOfYear);
    syncAtmosphereConsumers();
    showClock();
  };
  const explore = createExplore({
    onView: (view, street) => flyTo(street ? view : fitView(view)),
    onTime: chooseTime,
  });
  const tour = createLandmarkTour((id) => {
    const landmark = landmarkRuntime?.views.get(id);
    if (landmark) flyTo(fitView(landmark.view), landmark.targetY);
  });

  const cityMap = new CityMap(ground, data.landcover.ok ? data.landcover.value : undefined, seaBytes, roadLines.lines);
  const minimap = createMinimap(cityMap, flyTo);

  const hud = installHud({
    renderer,
    camera,
    target: controls.target,
    frameTimes: () => readoutFrames,
    idle: () => !fullSpeed,
    instances: () => plants?.drawn() ?? 0,
    terrain,
    sea,
    clouds: clouds.object,
    buildings,
    landmarks,
    landmarkNames: {
      get visible() { return namesOn; },
      set visible(visible) { namesOn = visible; showNames(); },
    },
    minimap,
    vegetation,
    roads,
    overlays,
    postProcessingEnabled: Boolean(post),
    aoEnabled,
    getAtmosphereState: () => atmosphere.state,
    layerStatus: () => ({ ...layerStatus }),
    onFog: (enabled) => {
      fogEnabled = enabled;
      atmosphere.setFogEnabled(enabled);
      updateSeaAtmosphere(sea, atmosphere.state, fogEnabled);
      if (riverMesh) updateSeaAtmosphere(riverMesh, atmosphere.state, fogEnabled);
      flood?.syncAtmosphere(atmosphere.state, fogEnabled);
      clouds.syncAtmosphere(atmosphere.state, fogEnabled);
    },
    onLayerToggle: () => {
      showRivers();
      requestShadowUpdate();
    },
    onShadows: (enabled) => {
      renderer.shadowMap.enabled = enabled;
      atmosphere.setShadowsEnabled(enabled);
      requestShadowUpdate();
    },
    onPostProcessing: (enabled) => {
      postEnabled = enabled && Boolean(post);
      renderer.toneMapping = postEnabled ? THREE.NoToneMapping : THREE.AgXToneMapping;
    },
    onAo: (enabled) => {
      aoEnabled = enabled;
      if (post) setPostAoEnabled(post, enabled);
    },
    onTimeChange: chooseTime,
  });
  const showClock = () => {
    explore.setClock(atmosphere.state.localHours, useLiveTime);
    hud?.setClock(atmosphere.state.localHours);
  };
  showClock();

  const stormParam = params.get('storm');
  const stormHour = Number(params.get('stormHour') ?? Number.NaN);
  // Kept, because the trees may load after a storm has started.
  let wind = CALM_WIND;
  let stormSky = CLEAR_SKY;
  let fallen: [number, number] = [0, 0];
  const layTreesDown = () => {
    const { x, y } = windVelocity({ windKph: 1, windFromDeg: fallen[1] }).normalize();
    plants?.setFallen(fallen[0], { x, z: y });
  };
  const showWeather = () => clouds.setWeather({ ...FAIR_WEATHER, ...stormSky, ...wind });
  flood = installFlood({
    scene,
    camera,
    ground,
    seaMask: seaBytes,
    sea,
    setStorm: (sky) => {
      stormSky = sky;
      showWeather();
      atmosphere.setStorm(sky);
      // Streets shine in any real rain, and stay damp under storm cloud.
      roadWetness = Math.max(Math.min(1, sky.rainMmPerHour / 5), 0.45 * sky.overcast);
      syncAtmosphereConsumers();
    },
    setWind: (next) => {
      wind = next ?? CALM_WIND;
      plants?.setWind(wind);
      showWeather();
    },
    setFallen: (share, windFromDeg) => {
      fallen = [share, windFromDeg];
      layTreesDown();
    },
    landcover: data.landcover.ok ? data.landcover.value : undefined,
    setClock: chooseTime,
    goTo: flyTo,
    noteActivity,
    rainDrops: quality.rainDrops,
    onActive: (active, storm) => {
      stormShowing = active;
      dock.setStorm(active ? storm : undefined);
      showNames();
      showRivers();
    },
    keepClock: Number.isFinite(parsedHour) || capture,
    open: {
      storm: stormParam ?? undefined,
      hour: Number.isFinite(stormHour) ? stormHour : undefined,
      depthColours: params.get('depth') === '1',
    },
  });
  const dock = createDock({
    sheets: { explore: explore.element, landmarks: tour.element, storms: flood.element },
    start: stormParam ? 'storms' : 'explore',
    onEndStorm: flood.end,
  });
  flood.syncAtmosphere(atmosphere.state, fogEnabled);
  const floodReady = flood.ready;
  loadLayer('flood', () => floodReady, noteActivity);

  // Load vegetation, batched buildings, roads, and overlays independently
  loadLayer(
    'vegetation',
    async () => {
      const [raw, site] = await Promise.all([
        loadVegetation(),
        loadSite(ground, data.landcover.ok ? data.landcover.value : undefined, data.sea.ok ? data.sea.value : undefined, roadIndex),
      ]);
      const planting = await settleTrees(raw.tiles, raw.instances, site, { gardens: true, fillWithinM: quality.plants.fillForestM });
      return buildVegetation(renderer, planting, site, quality.plants, capture, terrain.material);
    },
    (loaded) => {
      vegetation.add(loaded.group);
      plants = loaded;
      plants.setWind(wind);
      layTreesDown();
      plants.setSun(...atmosphere.state.lighting.keyLightDirection);
    },
  );
  loadLayer('buildings', () => loadBuildings({
    ground: sample, hiddenIds: LANDMARK_OSM_IDS, simple: quality.simpleBuildings, roads: roadIndex,
    water: (x, z) => (sample(x, z) < 0 ? 255 : ground.channelAt(x, z)),
    detail: quality.buildingDetail && { range: quality.buildingDetail, onMesh: dropMeshCopies },
  }), (loaded) => {
    if (quality.dropMeshCopies) dropMeshCopies(loaded);
    buildingDetails = detailsOf(loaded);
    buildings.userData.buildingUniforms = loaded.userData.buildingUniforms;
    moveChildren(buildings, loaded);
    setBuildingsNightFactor(buildings, atmosphere.state.lighting.nightFactor);
    layerStatus['building heights'] = describeHeights(loaded);
  });
  loadLayer('landmarks', () => loadLandmarks(sample, !quality.simpleBuildings, surfaces), (loaded) => {
    landmarkRuntime = loaded;
    moveChildren(landmarks, loaded.models);
    landmarkNames.set(loaded.names);
    cityMap.setLandmarks(loaded.names.map(({ name, position: { x, z } }) => ({ name, kind: 'landmark', x, z })));
    loaded.setNightFactor(atmosphere.state.lighting.nightFactor);
    tour.setLandmarks([...loaded.views].map(([id, { name }]) => ({ id, name })));
  }, tour.setFailed);
  loadLayer(
    'roads',
    async () => {
      if (roadLines.error) throw roadLines.error;
      const landcover = data.landcover.ok ? data.landcover.value : undefined;
      // The roads must also load when the list of landmarks does not.
      const [occupied, sites, piers] = await Promise.all([
        loadOccupied(),
        loadLandmarkSites().catch(() => []),
        loadPiers(ground, roadLines.lines),
      ]);
      const { lines } = roadLines;
      const surface = createRoads(lines, roadIndex, ground, landcover, { ...quality.roads, occupied, surfaces });
      const junctions = findJunctions(lines, occupied).lines;
      const network = buildTrafficNetwork(lines, junctions);
      const furniture = createRoadside(lines, roadIndex, ground, landcover, {
        ...quality.roadside, occupied, clearings: landmarkClearings(sites), driven: drivenRoads(network, lines.length),
      });
      const driving = createTraffic(lines, ground, {
        ...quality.traffic, landcover, sights: sites.map(({ x, z }) => [x, z] as const), parkedOn: furniture.parkedOn,
      }, network);
      // Finding the routes takes a while, so let the picture move on in between.
      while (!driving.simulation.prepare(10)) await new Promise((resolve) => setTimeout(resolve));
      return { surface, furniture, piers, driving };
    },
    ({ surface, furniture, piers, driving }) => {
      if (quality.dropMeshCopies) [surface, piers].forEach(dropMeshCopies);
      roads.userData.roadMaterial = surface.userData.roadMaterial;
      roads.add(surface, furniture.group, piers, driving.group);
      roadside = furniture;
      traffic = driving;
      syncAtmosphereConsumers();
    },
  );
  loadLayer('riverWalls', async () => buildCityWalls(await loadBankRuns()), (loaded) => {
    if (quality.dropMeshCopies) dropMeshCopies(loaded);
    terrain.add(loaded);
  });
  loadLayer('overlays', () => createOverlays(sample), (loaded) => moveChildren(overlays, loaded));

  // The map shows the ground and the roads from the start; the rest joins it as it arrives.
  loadLayer('minimap', async () => {
    const read = async (path: string): Promise<unknown> => {
      const response = await fetchData(path);
      if (!response.ok) throw new Error(`${path} ${response.status}`);
      return response.json();
    };
    const parts = await Promise.allSettled([
      read('osm/waterways.geojson').then((raw) => cityMap.setRivers(readRivers(raw))),
      read('overlays/labels.json').then((raw) => cityMap.setLabels(readLabels(raw))),
      ...BUILDING_SETS.map(async (name) => cityMap.addBuildings((await loadFootprints(name)).filter(({ id }) => !LANDMARK_OSM_IDS.has(id)))),
      loadLandmarkSites().then((sites) => cityMap.addBuildings(sites.flatMap((site) => (
        site.outline.length > 0 ? [{ outer: new Float32Array(site.outline.flatMap((point) => siteToScene(site, point))) }] : [])))),
    ]);
    const failed = parts.find((part) => part.status === 'rejected');
    if (failed) throw failed.reason;
  }, () => undefined);

  let roadsideShadowsStale = false;
  const governor = quality.adaptResolution && !capture ? new ResolutionGovernor(pixelRatio) : undefined;
  const restingCamera = new THREE.Vector3(Number.NaN, 0, 0);
  let cameraMovedMs = Number.NEGATIVE_INFINITY;
  let detailShadowMs = Number.NEGATIVE_INFINITY;
  // Nearby trees change as the view moves, and their shadows follow when they may.
  let treeShadowsWait = false;
  let lastLiveSyncMs = performance.now();
  const render = (now: number) => {
    // Captures and measurements always run at full speed.
    const wantFullSpeed =
      capture || measuring > 0 || loadsInFlight > 0 || buildingDetails?.settled === false || performance.now() - lastActivityMs < IDLE_AFTER_MS;
    if (wantFullSpeed !== fullSpeed) {
      fullSpeed = wantFullSpeed;
      readoutFrames = [];
      intervalValid = false; // this interval is part idle, part full speed
    }
    const dt = now - previous;
    if (!fullSpeed && dt < (vehiclesInSight > 0 ? IDLE_TRAFFIC_FRAME_MS : IDLE_FRAME_MS) - IDLE_FRAME_TOLERANCE_MS) {
      requestAnimationFrame(render);
      return;
    }
    previous = now;
    if (dt > 0 && intervalValid) {
      if (fullSpeed) frames.push(dt);
      const lower = fullSpeed && loadsInFlight === 0 ? governor?.frame(dt) : undefined;
      if (lower !== undefined) {
        renderer.setPixelRatio(lower);
        post?.setSize(innerWidth, innerHeight);
      }
      readoutFrames.push(dt);
      if (readoutFrames.length > READOUT_FRAMES) readoutFrames.shift();
    }
    intervalValid = true;

    // Pause GPU work when tab is hidden so the system stays completely idle
    if (document.hidden) {
      requestAnimationFrame(render);
      return;
    }

    if (useLiveTime && now - lastLiveSyncMs > 15_000) {
      lastLiveSyncMs = now;
      const clock = getOlongapoLocalTime();
      atmosphere.setTime(clock.hours, clock.dayOfYear);
      syncAtmosphereConsumers();
      showClock();
    }

    continueFlight();
    controls.update();
    const below = !flight && camera.position.distanceTo(controls.target) < STREET_M ? sample(controls.target.x, controls.target.z) : Number.NaN;
    const shift = groundShift(controls.target.y, below, groundBelowTarget);
    controls.target.y += shift;
    camera.position.y += shift;
    groundBelowTarget = below;
    if (vegetation.visible && plants?.update(camera, now)) treeShadowsWait = true;
    // Rounding in the controls moves the camera by billionths of a meter even at rest.
    if (!(restingCamera.distanceToSquared(camera.position) < 1e-6)) {
      restingCamera.copy(camera.position);
      cameraMovedMs = now;
    }
    const shadowsMayMove = quality.shadowsWhileMoving || now - cameraMovedMs > SHADOW_REST_MS;
    if (roads.visible && roadside && (capture ? roadside.settle(camera) : roadside.update(camera))) roadsideShadowsStale = true;
    if (shadowsMayMove && (treeShadowsWait || roadsideShadowsStale)) {
      treeShadowsWait = false;
      roadsideShadowsStale = false;
      requestShadowUpdate();
    }
    landmarkNames.update(camera, innerWidth, innerHeight);
    if (!capture) minimap.update(camera, controls.target);

    const seaMaterial = sea.material as THREE.ShaderMaterial;
    if (seaMaterial.uniforms?.uTime) seaMaterial.uniforms.uTime.value = now * 0.0003;
    if (riverMesh) riverMesh.material.uniforms.uTime.value = now * 0.001;

    const clamped = clampAboveTerrain([camera.position.x, camera.position.y, camera.position.z], sample);
    camera.position.set(...clamped);
    const above = Math.max(0.5, camera.position.y - sample(camera.position.x, camera.position.z));
    camera.near = THREE.MathUtils.clamp(0.05 * above, 0.2, 50);
    camera.updateProjectionMatrix();

    // Pictures must be complete, so captures wait for the details.
    buildingDetails?.update(camera, capture ? Infinity : undefined);
    if (buildingDetails?.shadowsStale && shadowsMayMove && (buildingDetails.settled || now - detailShadowMs > DETAIL_SHADOW_MS)) {
      buildingDetails.shadowsStale = false;
      detailShadowMs = now;
      requestShadowUpdate();
    }

    const dist = camera.position.distanceTo(controls.target);
    if (shadowsMayMove) atmosphere.updateForCamera(controls.target, dist);
    flood?.update(now);
    if (traffic && now - floodCheckMs > FLOOD_CHECK_MS) {
      floodCheckMs = now;
      const water = flood?.showing();
      if ((water?.moment ?? '') !== floodMoment) {
        floodMoment = water?.moment ?? '';
        traffic.setFlood(water?.levels);
      }
    }
    // Pictures for comparison must always show the same, so nobody drives in them.
    vehiclesInSight = roads.visible && traffic ? traffic.update(camera, capture ? 0 : dt / 1000) : 0;

    clouds.update(now);
    renderer.info.reset();
    if (post && postEnabled) {
      setPostDistance(post, dist);
      setPostNight(post, atmosphere.state.lighting.nightFactor);
      post.render();
    } else {
      renderer.render(scene, camera);
    }
    requestAnimationFrame(render);
  };
  requestAnimationFrame(render);

  const api = {
    ready: idle(),
    views: () => [...Object.keys(VIEWS), ...(landmarkRuntime?.views.keys() ?? [])],
    setView,
    look: (view: ViewSpec) => {
      const [x, , z] = lngLatToScene(view.target);
      jumpTo(view, sample(x, z));
      noteActivity();
    },
    idle,
    measure: async (ms: number): Promise<FrameMetrics> => {
      const startIdx = frames.length;
      measuring += 1;
      try {
        await new Promise((resolve) => setTimeout(resolve, ms));
      } finally {
        measuring -= 1;
      }
      const summary = summarizeFrameTimes(frames.slice(startIdx));
      return {
        ...summary,
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        instances: plants?.drawn() ?? 0,
      };
    },
  };
  installVisualCheck(api);
  if (import.meta.env.DEV) Object.assign(window, { __goTo: flyTo, __traffic: () => traffic });

  addEventListener('resize', () => {
    noteActivity(); // resizing clears the canvas, so draw again on the next tick
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    post?.setSize(innerWidth, innerHeight);
  });
}

start().catch((error) => {
  const loading = document.getElementById('loading');
  if (loading) loading.textContent = `The city could not be loaded: ${errorMessage(error)}`;
  console.error(error);
});
