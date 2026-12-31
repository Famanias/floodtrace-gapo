import { dayOutlooks, FORECAST_DAYS, forecastStorm, forecastUrl, parseForecast, RAIN_RAISED, raiseRain, type DayOutlook, type Forecast, type RunChoice } from '../../hydrology/forecast';
import type { EstimateModel } from '../../hydrology/estimate';
import type { TideConstants } from '../../types/flood';
import { createForm, type CustomForm, type CustomFormHandlers } from './customForm';
import { chanceInWords, loadEstimator, roundCount } from './outlook';

/** The next days: what a live rain forecast would do to the city, day by day. */

/** The weather service makes a new forecast every six hours, so an hour-old answer is still good. */
const KEEP_MS = 3_600_000;
const GIVE_UP_MS = 20_000;
const LEAST_CHANCE = 0.1;
const MOST_NAMES = 6;

const dayName = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', weekday: 'short', day: 'numeric', month: 'short' });
const between = (low: string, high: string) => (low === high ? low : `${low} to ${high}`);

/** Buildings in water on one day, from the calmest to the worst of the likely runs. */
export function buildingsRange([least, most]: [number, number]): string {
  const [low, high] = [least, most].map(roundCount).map((count) => count.toLocaleString('en-US'));
  return high === '0' ? 'Almost none' : low === '0' ? `Up to ${high}` : between(low, high);
}

/** One line of the table: the day, its rain, the river, the chance of a spill and the buildings in water. */
export function dayInWords(day: DayOutlook, index: number): string[] {
  const highest = (edge: 0 | 1) => `${Math.max(...day.bridgeRanges.map((range) => range[edge])).toFixed(1)}`;
  return [
    index === 0 ? 'Today' : index === 1 ? 'Tomorrow' : dayName.format(day.date),
    `${between(...day.rainRange.map((mm) => mm.toFixed(0)) as [string, string])} mm`,
    `${between(highest(0), highest(1))} m`,
    chanceInWords(Math.max(...day.spills)),
    buildingsRange(day.range),
  ];
}

/** The barangays most likely to flood on their worst day, with that chance. */
export function likelyBarangays(days: readonly DayOutlook[], names: readonly string[]): string {
  const likely = names.map((name, index) => ({ name, share: Math.max(...days.map(({ floods }) => floods[index])) }))
    .filter(({ share }) => share >= LEAST_CHANCE).sort((a, b) => b.share - a.share);
  if (likely.length === 0) return `No barangay is likely to flood in the next ${FORECAST_DAYS} days.`;
  const more = likely.length > MOST_NAMES ? `, and ${likely.length - MOST_NAMES} more` : '';
  return `Most likely to flood on the worst day: ${likely.slice(0, MOST_NAMES).map(({ name, share }) => `${name} (${chanceInWords(share)})`).join(', ')}${more}.`;
}

const FIELDS = `
  <p data-part="state" role="status"></p>
  <div data-part="ready" hidden>
    <table class="flood-days">
      <thead><tr><th>Day</th><th>Rain</th><th>Highest bridge level</th><th>Chance of a spill</th><th>Buildings in water</th></tr></thead>
      <tbody data-part="days"></tbody>
    </table>
    <p data-part="likely"></p>
    <p class="flood-note"><span data-part="runs"></span> Weather data by <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo.com</a>.
      In the floods of July 2024 and August 2026 this forecast had less than half of the rain that was measured, so its rain is raised unless you pick "As forecast". This is not a flood warning. Follow PAGASA and the city disaster office.</p>
    <div class="flood-custom-fields">
      <label>Rain
        <select data-part="raised">
          <option value="${RAIN_RAISED}" selected>${RAIN_RAISED} times the forecast, as in past floods</option>
          <option value="1">As forecast</option>
        </select></label>
      <label>Show in 3D
        <select data-part="choice">
          <option value="middle" selected>The middle forecast</option>
          <option value="wet">A wet forecast, which 1 in 10 goes over</option>
        </select></label>
    </div>
  </div>`;

/** The free service allows each internet address a number of requests a day. */
class TooManyRequests extends Error {}

async function fetchForecast(): Promise<Forecast> {
  const response = await fetch(forecastUrl(), { referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(GIVE_UP_MS) });
  if (response.status === 429) throw new TooManyRequests('the weather service has had too many requests');
  if (!response.ok) throw new Error(`the weather service answered ${response.status}`);
  return parseForecast(await response.json());
}

export function createForecastForm(handlers: CustomFormHandlers): CustomForm {
  let loaded: { forecast: Forecast; model: EstimateModel; tide: TideConstants; atMs: number } | undefined;
  let loading = false;
  let load = () => {};
  const form = createForm('flood-forecast', FIELDS, (part) => {
    const state = part('state');
    const ready = part('ready');
    const foot = part('foot');
    const say = (message: string) => {
      state.textContent = message;
      state.hidden = message === '';
      ready.hidden = foot.hidden = message !== '';
    };
    const factor = () => Number(part<HTMLSelectElement>('raised').value);
    const show = () => {
      if (!loaded) return;
      const { forecast, model, tide } = loaded;
      const days = dayOutlooks(raiseRain(forecast, factor()), model, tide);
      part('days').replaceChildren(...days.map((day, index) => {
        const row = document.createElement('tr');
        row.append(...dayInWords(day, index).map((text, column) => {
          const cell = document.createElement(column === 0 ? 'th' : 'td');
          cell.textContent = text;
          return cell;
        }));
        return row;
      }));
      part('likely').textContent = likelyBarangays(days, model.barangays.map(({ name }) => name));
      part('runs').textContent = `Ranges leave out the driest and wettest tenth of ${forecast.runs.length} forecast runs. A chance is the share of runs that flood in this simulation.`;
    };
    part('raised').addEventListener('change', show);
    load = () => {
      if (loading || (loaded && Date.now() - loaded.atMs < KEEP_MS)) return;
      loading = true;
      loaded = undefined;
      say('Getting the rain forecast…');
      Promise.all([fetchForecast(), loadEstimator()]).then(([forecast, { model, tide }]) => {
        loaded = { forecast, model, tide, atMs: Date.now() };
        show();
        say('');
      }).catch((error: unknown) => {
        console.warn('forecast unavailable', error);
        say(error instanceof TooManyRequests ? 'The weather service has had too many requests from this internet connection. Try again later.'
          : 'The rain forecast could not be loaded. Check the internet connection, then close and open this again.');
      }).finally(() => { loading = false; });
    };
    return () => loaded && { kind: 'forecast', ...forecastStorm(loaded.forecast, part<HTMLSelectElement>('choice').value as RunChoice, loaded.tide, factor()) };
  }, handlers);
  return { ...form, setOpen: (open) => { form.setOpen(open); if (open) load(); } };
}
