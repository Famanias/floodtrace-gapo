import type * as THREE from 'three';
import type { Ground } from '../../geo/ground';
import type { ViewSpec } from '../../geo/view';
import { CUSTOM_ID } from '../../hydrology/customStorm';
import type { FloodRun } from '../../hydrology/floodRun';
import type { AtmosphereState } from '../atmosphere';
import { damageAt, stormDamage, type StormDamage } from '../../hydrology/damage';
import { createDamageView, type DamageView } from './damageView';
import { createFloodLabels } from './labels';
import { loadFloodCells, loadHomes, loadRun, loadStormChoices, type LoadedRun, type StormChoice } from './load';
import { createSimulator, type CustomStorm } from './simulate';
import { createFloodPanel } from './panel';
import { clockAt, peakFrame, stormInWords, valueAt, weatherAt, type StormWeather } from './playback';
import { createStormEffects } from './rain';
import { createStormMap } from './stormMap';
import { CLEAR_SKY, type StormSky } from './stormLight';
import { createFloodWater, type FloodLevels, type FloodWater } from './water';

/** The typhoon simulation in the 3D view: water, rain, storm light, labels and the player that drives them. */

const DEFAULT_STORM = 'monsoon-2026-08-28';
/** Soft afternoon light that shows the water well when the view does not follow the storm's own clock. */
const DAYLIGHT_HOURS = 15;
/** Smallest change worth relighting the scene for. */
const LIGHT_STEP = 0.02;
const CLOCK_STEP_HOURS = 0.1;

const PLACES: { id: string; label: string; view: ViewSpec }[] = [
  { id: 'city', label: 'Whole city', view: { target: [120.2905, 14.8425], distance: 5200, pitchDeg: 48, bearingDeg: 20 } },
  { id: 'santa-rita', label: 'Santa Rita', view: { target: [120.2948, 14.8497], distance: 1300, pitchDeg: 58, bearingDeg: 60 } },
  { id: 'market', label: 'City market', view: { target: [120.2875, 14.8425], distance: 1000, pitchDeg: 58, bearingDeg: 340 } },
  { id: 'mouth', label: 'River mouth', view: { target: [120.2768, 14.8312], distance: 1700, pitchDeg: 55, bearingDeg: 235 } },
];

export interface FloodViewOptions {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  ground: Ground;
  seaMask?: Uint8Array;
  /** Raised and lowered with the tide while a storm is showing. */
  sea: THREE.Object3D;
  setStorm: (sky: StormSky) => void;
  /** The storm's wind at the time shown, or undefined in calm weather. */
  setWind?: (wind: Pick<StormWeather, 'windKph' | 'windFromDeg'> | undefined) => void;
  /** Lay this share of the trees down. The wind that did it came from this direction. */
  setFallen?: (share: number, windFromDeg: number) => void;
  landcover?: Uint8Array;
  /** Light the scene for a clock time. */
  setClock: (hours: number, dayOfYear?: number) => void;
  goTo: (view: ViewSpec) => void;
  /** Asks for smooth full-speed drawing while the storm plays. */
  noteActivity: () => void;
  /** Called when the storm starts showing, with its name, and when the view returns to calm weather. */
  onActive?: (active: boolean, storm?: string) => void;
  /** Raindrops in a downpour. Lower it for phones. */
  rainDrops?: number;
  /** Keep the light as it is when a storm starts, for pictures taken at a chosen hour. */
  keepClock?: boolean;
  /** Storm id and storm hour to open with, for links and pictures. */
  open?: { storm?: string; hour?: number; depthColours?: boolean };
}

export interface FloodView {
  ready: Promise<void>;
  /** The storm player, for the page to place. */
  element: HTMLElement;
  /** Return to calm weather. */
  end: () => void;
  update: (nowMs: number) => void;
  syncAtmosphere: (state: AtmosphereState, fogEnabled: boolean) => void;
  /** The water that is showing, with a mark that changes whenever the water does. Undefined in calm weather. */
  showing: () => { levels: FloodLevels; moment: string } | undefined;
}

export function installFlood(options: FloodViewOptions): FloodView {
  const { scene, camera, ground, sea } = options;
  const effects = createStormEffects(options.rainDrops);
  effects.object.visible = false;
  scene.add(effects.object);
  const stormMap = createStormMap();
  const mapCard = document.createElement('div');
  mapCard.id = 'storm-card';
  const mapNote = document.createElement('p');
  mapCard.append(stormMap.element, mapNote);
  const labels = createFloodLabels(ground.sample);
  const runs = new Map<string, Promise<LoadedRun>>();
  const simulator = createSimulator();
  let choices: StormChoice[] = [];
  const calmSeaY = sea.position.y;

  let water: FloodWater | undefined;
  let cellCount = 0;
  let run: FloodRun | undefined;
  let frames: readonly Int16Array[] = [];
  let damage: StormDamage | undefined;
  let damageView: DamageView | undefined;
  let wantedStorm = '';
  let frame = 0;
  let playing = false;
  let active = false;
  let hoursPerSecond = 1;
  let followClock = false;
  let lastMs = Number.NaN;
  let sky = CLEAR_SKY;
  let litHours = Number.NaN;
  let latestAtmosphere: [AtmosphereState, boolean] | undefined;

  const lightFor = (next: StormSky) => {
    const changed = Math.abs(next.overcast - sky.overcast) + Math.abs(next.rainMmPerHour - sky.rainMmPerHour) / 40;
    if (changed < LIGHT_STEP && next !== CLEAR_SKY) return;
    sky = next;
    options.setStorm(next);
  };
  const show = () => {
    panel.setFrame(frame);
    if (!run || !water || !active) return;
    const first = Math.min(run.frames - 1, Math.floor(frame));
    const weather = weatherAt(run, frame);
    water.show(first, Math.min(run.frames - 1, first + 1), frame - first);
    water.setRain(weather.rainMmPerHour);
    const highest = Math.max(...run.gauges.map((gauge) => valueAt(gauge.levelM, frame)));
    water.setMud(Math.min(1, Math.max(0.3, (highest - 1) / 1.8)));
    sea.position.y = calmSeaY + valueAt(run.tideM, frame);
    labels.setFrame(frame);
    const hour = frame * run.frameMinutes / 60;
    if (damage && damageView) {
      const now = damageAt(damage, hour);
      panel.setDamage(damageView.show(now, frames[first], `${run.id} ${first} ${frames.length}`));
      options.setFallen?.(now.treesDown, damage.windFromDeg);
    }
    if (run.typhoon) {
      stormMap.setHour(run.typhoon, hour);
      mapNote.textContent = stormInWords(run.typhoon, hour);
    }
    lightFor(weather);
    options.setWind?.(weather);
    if (followClock) {
      const clock = clockAt(run, frame);
      if (!(Math.abs(clock.hours - litHours) < CLOCK_STEP_HOURS)) {
        litHours = clock.hours;
        options.setClock(clock.hours, clock.dayOfYear);
      }
    }
  };
  /** The storm's own map only makes sense while a moving storm shows. */
  const showMap = () => { mapCard.hidden = !active || !run?.typhoon; };
  const setActive = (next: boolean) => {
    if (active === next || !water) return;
    active = next;
    water.object.visible = next;
    effects.object.visible = next;
    labels.element.hidden = !next;
    showMap();
    panel.setActive(next);
    options.onActive?.(next, run?.name);
    if (next) {
      if (!followClock && !options.keepClock) options.setClock(DAYLIGHT_HOURS);
    } else {
      sea.position.y = calmSeaY;
      lightFor(CLEAR_SKY);
      options.setWind?.(undefined);
      damageView?.clear();
      options.setFallen?.(0, 0);
      panel.setDamage(undefined);
    }
  };
  const setPlaying = (next: boolean) => {
    playing = next;
    panel.setPlaying(next);
  };
  const seek = (next: number) => {
    if (!run) return;
    frame = Math.min(run.frames - 1, Math.max(0, next));
    setActive(true);
    show();
    options.noteActivity();
  };

  const selectStorm = async (id: string): Promise<void> => {
    wantedStorm = id;
    setPlaying(false);
    panel.setMessage('Loading the storm…');
    const loading = runs.get(id) ?? loadRun(id, cellCount);
    runs.set(id, loading);
    try {
      const loaded = await loading;
      if (wantedStorm !== id) return; // another storm was picked while this one loaded
      run = loaded.run;
      water?.setRun(loaded.frames, loaded.run.tideM);
      frames = loaded.frames;
      damage = stormDamage(loaded.run);
      damageView?.clear();
      labels.setRun(loaded.run);
      if (run.typhoon) stormMap.setPath(run.typhoon.path, run.typhoon.radiusKm);
      showMap();
      panel.setRun(loaded.run);
      if (active) options.onActive?.(true, loaded.run.name);
      frame = 0;
      panel.setMessage('');
      show();
      options.noteActivity();
    } catch (error) {
      runs.delete(id);
      panel.setMessage(`This storm could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  };

  /** Show a storm and play it from the start. */
  const playStorm = async (id: string) => {
    await selectStorm(id);
    if (run?.id !== id || wantedStorm !== id) return; // another storm was picked while this one loaded
    setActive(true);
    setPlaying(true);
    show();
  };
  const calculate = async (storm: CustomStorm) => {
    panel.setCustomProgress(0);
    panel.setMessage('');
    try {
      const result = await simulator.run(storm, panel.setCustomProgress);
      if (!result) return;
      if (result.frames[0]?.length !== cellCount) throw new Error('its map does not match the saved storms');
      runs.set(CUSTOM_ID, Promise.resolve(result));
      choices = [...choices.filter(({ id }) => id !== CUSTOM_ID), { id: CUSTOM_ID, name: result.run.name, preset: result.run.preset }];
      panel.setChoices(choices, CUSTOM_ID);
      await playStorm(CUSTOM_ID);
    } catch (error) {
      panel.setMessage(`This flood could not be calculated: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      panel.setCustomProgress(undefined);
    }
  };

  const end = () => {
    setPlaying(false);
    setActive(false);
    options.noteActivity();
  };

  const panel = createFloodPanel(PLACES, {
    onStorm: (id) => { void selectStorm(id).catch((error: unknown) => console.warn('storm unavailable', error)); },
    onPreset: (id) => { void playStorm(id).catch((error: unknown) => console.warn('storm unavailable', error)); },
    onCustom: (storm) => { void calculate(storm); },
    onCustomCancel: simulator.cancel,
    onPlay: () => {
      if (!run) return;
      if (!playing && frame >= run.frames - 1) frame = 0;
      setActive(true);
      setPlaying(!playing);
      show();
      options.noteActivity();
    },
    onSeek: seek,
    onSpeed: (speed) => { hoursPerSecond = speed; },
    onClear: end,
    onDepthColours: (enabled) => { water?.setDepthColours(enabled); options.noteActivity(); },
    onFollowClock: (enabled) => {
      followClock = enabled;
      litHours = Number.NaN;
      if (active) {
        if (enabled) show();
        else options.setClock(DAYLIGHT_HOURS);
      }
      options.noteActivity();
    },
    onPlace: (id) => {
      const place = PLACES.find((candidate) => candidate.id === id);
      // An upright phone sees a narrow strip, so step back to fit the same streets.
      const stepBack = Math.min(2, Math.max(1, 1.1 / camera.aspect));
      if (place) options.goTo({ ...place.view, distance: place.view.distance * stepBack });
    },
  });
  labels.element.hidden = true;
  mapCard.hidden = true;
  document.body.append(labels.element, mapCard);

  const start = async () => {
    const [saved, cells, [buildingCount, barangays]] = await Promise.all([loadStormChoices(), loadFloodCells(), loadHomes()]);
    choices = saved;
    cellCount = cells.cell.length;
    water = createFloodWater(cells, ground, options.seaMask);
    water.object.visible = false;
    scene.add(water.object);
    damageView = createDamageView(ground, cells, buildingCount, barangays, options.landcover);
    scene.add(damageView.object);
    if (latestAtmosphere) {
      water.syncAtmosphere(...latestAtmosphere);
      damageView.syncAtmosphere(latestAtmosphere[0]);
    }
    const { open } = options;
    const first = choices.find(({ id }) => id === open?.storm) ?? choices.find(({ id }) => id === DEFAULT_STORM) ?? choices[0];
    if (!first) throw new Error('no storms have been simulated');
    panel.setChoices(choices, first.id);
    await selectStorm(first.id);
    if (open?.depthColours) water.setDepthColours(true);
    if (open?.storm && run) seek(open.hour === undefined ? peakFrame(run) : open.hour * 60 / run.frameMinutes);
  };
  const ready = start().catch((error: unknown) => {
    panel.setMessage(`The flood simulation could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  });

  return {
    ready,
    showing: () => (active && run && water ? { levels: water.levels, moment: `${run.id} ${Math.floor(frame)}` } : undefined),
    element: panel.element,
    end,
    update: (nowMs) => {
      const seconds = nowMs / 1000;
      const elapsed = Number.isFinite(lastMs) ? Math.min(0.25, (nowMs - lastMs) / 1000) : 0;
      lastMs = nowMs;
      if (!active || !run || !water) return;
      if (playing) {
        frame += elapsed * hoursPerSecond * 60 / run.frameMinutes;
        if (frame >= run.frames - 1) {
          frame = run.frames - 1;
          setPlaying(false);
        }
        show();
        options.noteActivity();
      }
      water.setTime(seconds);
      effects.update(camera, seconds, weatherAt(run, frame));
      camera.updateMatrixWorld();
      labels.place(camera, innerWidth, innerHeight);
    },
    syncAtmosphere: (state, fogEnabled) => {
      latestAtmosphere = [state, fogEnabled];
      water?.syncAtmosphere(state, fogEnabled);
      damageView?.syncAtmosphere(state);
      effects.syncAtmosphere(state);
    },
  };
}
