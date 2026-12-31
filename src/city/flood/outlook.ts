import { fetchData } from '../../data/fetchData';
import { parseTideConstants } from '../../data/parse';
import { customStorm } from '../../hydrology/customStorm';
import { floodOutlook, type EstimateModel, type FloodOutlook } from '../../hydrology/estimate';
import { typhoonStorm, type LngLat } from '../../hydrology/typhoonStorm';
import type { CityStorm } from '../../hydrology/cityFlood';
import type { TideConstants } from '../../types/flood';
import type { OwnStorm } from './simulate';

/** A flood estimate at once, before the real calculation, with how likely each part of it is. */

/** How far off a storm usually turns out, from one storm to the next. Rain is a factor, the track a distance. */
const RAIN_MISS = { rain: 0.15, typhoon: 0.35 } as const;
const TRACK_MISS_KM = 40;
const LEAST_CHANCE = 0.1;
const MOST_ROWS = 6;
/** Long enough not to work on every step of a slider that is still moving. */
const WAIT_MS = 120;

/** The same storm, a little wetter or drier and, for a typhoon, on a slightly different track. */
export function varyStorm(chosen: OwnStorm, tide: TideConstants): (rain: number, north: number, east: number) => CityStorm {
  return (rain, north, east) => {
    const factor = Math.exp(RAIN_MISS[chosen.kind] * rain);
    const wetter = (storm: CityStorm): CityStorm => ({ ...storm, rainfallMm: storm.rainfallMm.map((mm) => mm * factor) });
    if (chosen.kind === 'rain') return wetter(customStorm(chosen.settings, tide).storm);
    const path = chosen.settings.path.map(([lng, lat]): LngLat => [lng + east * TRACK_MISS_KM / 107.6, lat + north * TRACK_MISS_KM / 110.6]);
    return wetter(typhoonStorm({ ...chosen.settings, path }, tide, { id: 'outlook', name: '' }).storm);
  };
}

export const roundCount = (value: number) => (value < 20 ? 0 : value < 1000 ? Math.round(value / 10) * 10 : Math.round(value / 100) * 100);

/** The estimate in a sentence: how many buildings, and between which numbers it probably lies. */
export function buildingsInWords({ estimate, range }: FloodOutlook): string {
  const [low, middle, high] = [range[0], estimate.all, range[1]].map(roundCount);
  if (high === 0) return 'Almost no buildings in water';
  const about = middle === 0 ? 'Few buildings in water' : `About ${middle.toLocaleString('en-US')} buildings in water`;
  return `${about}, probably ${low === 0 ? `fewer than ${high.toLocaleString('en-US')}` : `between ${low.toLocaleString('en-US')} and ${high.toLocaleString('en-US')}`}`;
}

export function chanceInWords(share: number): string {
  const tenths = Math.round(share * 10);
  return tenths >= 10 ? 'almost certain' : `${tenths} in 10`;
}

export interface OutlookView {
  element: HTMLElement;
  /** Work out the estimate for these settings soon. */
  show: (storm: OwnStorm) => void;
}

interface Estimator { model: EstimateModel; tide: TideConstants }
let loading: Promise<Estimator> | undefined;
/** The small model and the tide, fetched once. A failed try is forgotten, so that the next one starts again. */
export function loadEstimator(): Promise<Estimator> {
  loading ??= fetchEstimator().catch((error: unknown) => { loading = undefined; throw error; });
  return loading;
}
async function fetchEstimator(): Promise<Estimator> {
  const [model, tide] = await Promise.all(['flood/estimate.json', 'hydro/tide-constants.json'].map(async (path) => {
    const response = await fetchData(path);
    if (!response.ok) throw new Error(`${response.status} ${path}`);
    return response.json() as Promise<unknown>;
  }));
  return { model: model as EstimateModel, tide: parseTideConstants(tide) };
}

export function createOutlook(): OutlookView {
  const element = document.createElement('div');
  element.className = 'flood-outlook';
  element.hidden = true;
  let timer = 0;
  const line = (label: string, items: readonly [string, string][]) => {
    const row = document.createElement('div');
    const name = document.createElement('span');
    name.textContent = label;
    row.append(name, ...items.map(([what, value]) => {
      const item = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = value;
      item.append(`${what} `, strong);
      return item;
    }));
    return row;
  };
  const render = (model: EstimateModel, outlook: FloodOutlook) => {
    const title = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = 'Quick estimate: ';
    title.append(strong, `${buildingsInWords(outlook)}.`);
    const likely = model.barangays.map(({ name }, index) => ({ name, share: outlook.floods[index] }))
      .filter(({ share }) => share >= LEAST_CHANCE).sort((a, b) => b.share - a.share);
    const rows = [
      line('Highest at', model.bridges.map((name, index) => [name.replace(' Bridge', ''), `${outlook.estimate.bridgesM[index].toFixed(1)} m`])),
      line('Chance of a spill', model.bridges.map((name, index) => [name.replace(' Bridge', ''), chanceInWords(outlook.spills[index])])),
    ];
    rows.push(likely.length === 0 ? line('No barangay is likely to flood', [])
      : line('Chance of a flood', likely.slice(0, MOST_ROWS).map(({ name, share }) => [name, chanceInWords(share)])));
    if (likely.length > MOST_ROWS) rows[2].append(`and ${likely.length - MOST_ROWS} more`);
    const note = document.createElement('p');
    note.className = 'flood-note';
    note.textContent = 'Chances count how often it happens in this simulation when the storm turns out slightly different.';
    element.replaceChildren(title, ...rows, note);
    element.hidden = false;
  };
  return {
    element,
    show: (storm) => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        loadEstimator().then(({ model, tide }) => render(model, floodOutlook(model, varyStorm(storm, tide)))).catch((error: unknown) => {
          element.hidden = true; // the full calculation still works without it
          console.warn('quick estimate unavailable', error);
        });
      }, WAIT_MS);
    },
  };
}
