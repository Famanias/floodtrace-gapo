import { limitRain, mostRainMm, RAIN_LIMITS, type CustomRain, type GroundState } from '../../hydrology/customStorm';
import type { Monsoon } from '../../hydrology/typhoon';
import { TRACKS, TYPHOON_LIMITS, type LngLat, type TyphoonSettings } from '../../hydrology/typhoonStorm';
import { createOutlook } from './outlook';
import type { CustomStorm } from './simulate';
import { createStormMap } from './stormMap';

/** The controls for rain, or a whole typhoon, that a person sets by hand. */

export interface CustomForm {
  element: HTMLElement;
  /** Show or hide the form. The quick estimate is only worked out once it shows. */
  setOpen: (open: boolean) => void;
  /** Share of the calculation done, or undefined when none is running. */
  setProgress: (done: number | undefined) => void;
}

export interface CustomFormHandlers { onRun: (storm: CustomStorm) => void; onCancel: () => void }

export type Part = <T extends HTMLElement>(name: string) => T;

const slider = (name: string, label: string, min: number, max: number, step: number, value: number) => `
    <label>${label} <output data-part="${name}-text"></output>
      <input type="range" data-part="${name}" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;

const GROUND = `
    <label>Ground before the rain
      <select data-part="ground">
        <option value="dry">Dry</option>
        <option value="wet" selected>Wet, as in monsoon months</option>
        <option value="soaked">Soaked by a day of rain</option>
      </select></label>`;

const FOOT = `
  <div class="flood-custom-foot" data-part="foot">
    <button type="submit" data-part="run">Calculate this flood</button>
    <button type="button" data-part="cancel" hidden>Stop</button>
    <progress data-part="bar" max="1" value="0" aria-label="Flood calculation" hidden></progress>
    <span data-part="note" role="status"></span>
  </div>`;

const inWords = (seconds: number) => (seconds < 50 ? 'less than a minute' : seconds < 100 ? 'about a minute' : `about ${Math.round(seconds / 60)} minutes`);

/** @param fill Sets up the fields, and gives a function that reads the storm from them, or nothing while there is none yet. */
export function createForm(id: string, fields: string, fill: (part: Part, changed: () => void) => () => CustomStorm | undefined, handlers: CustomFormHandlers): CustomForm {
  const element = document.createElement('form');
  element.className = 'flood-custom';
  element.id = id;
  element.hidden = true;
  element.innerHTML = fields + FOOT;
  const part: Part = <T extends HTMLElement>(name: string): T => {
    const found = element.querySelector<T>(`[data-part="${name}"]`);
    if (!found) throw new Error(`${id} has no part "${name}"`);
    return found;
  };
  const outlook = createOutlook();
  part('foot').before(outlook.element);
  const changed = () => {
    if (element.hidden !== false) return;
    const storm = read();
    // A forecast shows its own outlook, day by day.
    if (storm && storm.kind !== 'forecast') outlook.show(storm);
  };
  const read = fill(part, changed);
  element.addEventListener('input', changed);
  let startedMs = 0;
  element.addEventListener('submit', (event) => {
    event.preventDefault();
    const storm = read();
    if (storm) handlers.onRun(storm);
  });
  part('cancel').addEventListener('click', handlers.onCancel);

  return {
    element,
    setOpen: (open) => {
      element.hidden = !open;
      changed();
    },
    setProgress: (done) => {
      const running = done !== undefined;
      if (done === 0) startedMs = performance.now();
      part<HTMLButtonElement>('run').disabled = running;
      part('cancel').hidden = !running;
      part('bar').hidden = !running;
      part<HTMLProgressElement>('bar').value = done ?? 0;
      const passed = (performance.now() - startedMs) / 1000;
      // Dry hours are quicker to work out than wet ones, so an early guess would be far off.
      part('note').textContent = !running ? '' : done < 0.1 ? 'Calculating. You can keep looking around.'
        : `${Math.round(done * 100)}%, ${inWords(passed * (1 - done) / done)} left`;
    },
  };
}

export function createRainForm(handlers: CustomFormHandlers): CustomForm {
  const fields = `
  <div class="flood-custom-fields">
    ${slider('total', 'Rain in total', RAIN_LIMITS.minMm, RAIN_LIMITS.maxMm, 10, 300)}
    ${slider('hours', 'Falls over', RAIN_LIMITS.minHours, RAIN_LIMITS.maxHours, 1, 24)}
    ${GROUND}
    <label>Sea level
      <select data-part="surge">
        <option value="0" selected>Normal tide</option>
        <option value="0.5">0.5 m higher</option>
        <option value="2.5">2.5 m higher, a severe storm surge</option>
      </select></label>
  </div>`;
  return createForm('flood-custom', fields, (part) => {
    const total = part<HTMLInputElement>('total');
    const hours = part<HTMLInputElement>('hours');
    const read = (): CustomRain => limitRain({
      totalMm: Number(total.value), hours: Number(hours.value),
      ground: part<HTMLSelectElement>('ground').value as GroundState, surgeM: Number(part<HTMLSelectElement>('surge').value),
    });
    const show = () => {
      // The slider moves its own handle back when its end comes nearer.
      total.max = String(mostRainMm(Number(hours.value)));
      const rain = read();
      part('total-text').textContent = `${rain.totalMm} mm`;
      part('hours-text').textContent = rain.hours === 1 ? '1 hour' : `${rain.hours} hours`;
    };
    show();
    total.addEventListener('input', show);
    hours.addEventListener('input', show);
    return () => ({ kind: 'rain', settings: read() });
  }, handlers);
}

/** PAGASA's names for a storm's strength. */
export function strengthName(windKph: number): string {
  return windKph < 62 ? 'tropical depression' : windKph < 89 ? 'tropical storm' : windKph < 118 ? 'severe tropical storm' : windKph < 185 ? 'typhoon' : 'super typhoon';
}

const OWN_TRACK = 'own';

export function createTyphoonForm(handlers: CustomFormHandlers): CustomForm {
  const fields = `
  <div class="flood-typhoon">
    <div class="flood-typhoon-map">
      <div data-part="map"></div>
      <p class="flood-note">Drag the points to change the track. The storm moves from right to left.</p>
    </div>
    <div class="flood-custom-fields">
      <label>Track
        <select data-part="track">${TRACKS.map(({ id, name }) => `<option value="${id}">${name}</option>`).join('')}
          <option value="${OWN_TRACK}" hidden>Your own track</option>
        </select></label>
      ${slider('wind', 'Wind near the centre', TYPHOON_LIMITS.windKph[0], TYPHOON_LIMITS.windKph[1], 5, 155)}
      ${slider('travel', 'Moves at', TYPHOON_LIMITS.travelKph[0], TYPHOON_LIMITS.travelKph[1], 1, 22)}
      ${slider('radius', 'Strongest wind is', TYPHOON_LIMITS.radiusKm[0], TYPHOON_LIMITS.radiusKm[1], 5, 35)}
      <label>Southwest monsoon
        <select data-part="monsoon">
          <option value="none">None</option>
          <option value="normal" selected>Normal</option>
          <option value="strong">Strong, as in August 2026</option>
        </select></label>
      ${GROUND}
      <label>Sea level
        <select data-part="surge">
          <option value="0" selected>From the storm</option>
          <option value="0.5">0.5 m higher still</option>
          <option value="2.5">2.5 m higher still</option>
        </select></label>
    </div>
  </div>`;
  return createForm('flood-typhoon', fields, (part, changed) => {
    const track = part<HTMLSelectElement>('track');
    let path: LngLat[] = TRACKS[0].path;
    const read = (): TyphoonSettings => ({
      path, windKph: Number(part<HTMLInputElement>('wind').value), travelKph: Number(part<HTMLInputElement>('travel').value),
      radiusKm: Number(part<HTMLInputElement>('radius').value), monsoon: part<HTMLSelectElement>('monsoon').value as Monsoon,
      ground: part<HTMLSelectElement>('ground').value as GroundState, surgeM: Number(part<HTMLSelectElement>('surge').value),
    });
    const map = createStormMap((next) => { path = next; track.value = OWN_TRACK; changed(); });
    part('map').append(map.element);
    const show = () => {
      const { windKph, travelKph, radiusKm } = read();
      part('wind-text').textContent = `${windKph} km/h, ${strengthName(windKph)}`;
      part('travel-text').textContent = `${travelKph} km/h`;
      part('radius-text').textContent = `${radiusKm} km from the centre`;
    };
    show();
    map.setPath(path, read().radiusKm);
    for (const name of ['wind', 'travel', 'radius']) part(name).addEventListener('input', show);
    track.addEventListener('change', () => {
      path = TRACKS.find(({ id }) => id === track.value)?.path ?? path;
      map.setPath(path, read().radiusKm);
      changed();
    });
    return () => {
      const settings = read();
      const passing = TRACKS.find(({ id }) => id === track.value)?.name ?? 'your own track';
      return { kind: 'typhoon', settings, name: `${settings.windKph} km/h, ${passing[0].toLowerCase()}${passing.slice(1)}` };
    };
  }, handlers);
}
