import { limitRain, mostRainMm, RAIN_LIMITS, type CustomRain, type GroundState } from '../../hydrology/customStorm';

/** The controls for rain that a person sets by hand. */

export interface CustomForm {
  element: HTMLElement;
  /** Share of the calculation done, or undefined when none is running. */
  setProgress: (done: number | undefined) => void;
}

export interface CustomFormHandlers { onRun: (settings: CustomRain) => void; onCancel: () => void }

const TEMPLATE = `
  <div class="flood-custom-fields">
    <label>Rain in total <output data-part="total-text"></output>
      <input type="range" data-part="total" min="${RAIN_LIMITS.minMm}" max="${RAIN_LIMITS.maxMm}" step="10" value="300"></label>
    <label>Falls over <output data-part="hours-text"></output>
      <input type="range" data-part="hours" min="${RAIN_LIMITS.minHours}" max="${RAIN_LIMITS.maxHours}" step="1" value="24"></label>
    <label>Ground before the rain
      <select data-part="ground">
        <option value="dry">Dry</option>
        <option value="wet" selected>Wet, as in monsoon months</option>
        <option value="soaked">Soaked by a day of rain</option>
      </select></label>
    <label>Sea level
      <select data-part="surge">
        <option value="0" selected>Normal tide</option>
        <option value="0.5">0.5 m higher</option>
        <option value="2.5">2.5 m higher, a severe storm surge</option>
      </select></label>
  </div>
  <div class="flood-custom-foot">
    <button type="submit" data-part="run">Calculate this flood</button>
    <button type="button" data-part="cancel" hidden>Stop</button>
    <progress data-part="bar" max="1" value="0" aria-label="Flood calculation" hidden></progress>
    <span data-part="note" role="status"></span>
  </div>
`;

const inWords = (seconds: number) => (seconds < 50 ? 'less than a minute' : seconds < 100 ? 'about a minute' : `about ${Math.round(seconds / 60)} minutes`);

export function createCustomForm(handlers: CustomFormHandlers): CustomForm {
  const element = document.createElement('form');
  element.className = 'flood-custom';
  element.id = 'flood-custom';
  element.hidden = true;
  element.innerHTML = TEMPLATE;
  const part = <T extends HTMLElement>(name: string): T => {
    const found = element.querySelector<T>(`[data-part="${name}"]`);
    if (!found) throw new Error(`custom rain form has no part "${name}"`);
    return found;
  };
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
  let startedMs = 0;
  element.addEventListener('submit', (event) => {
    event.preventDefault();
    startedMs = performance.now();
    handlers.onRun(read());
  });
  part('cancel').addEventListener('click', handlers.onCancel);

  return {
    element,
    setProgress: (done) => {
      const running = done !== undefined;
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
