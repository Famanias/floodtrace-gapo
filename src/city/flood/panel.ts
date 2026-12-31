import './panel.css';
import { gaugeStatus, keyMoments, type FloodRun } from '../../hydrology/floodRun';
import { createCharts, GAUGE_COLOURS } from './charts';
import type { StormChoice } from './load';
import { createRainForm, createTyphoonForm } from './customForm';
import { createForecastForm } from './forecastForm';
import type { CustomStorm } from './simulate';
import { CUSTOM_ID } from '../../hydrology/customStorm';
import { SLOPE_COLOUR, type DamageNow } from './damageView';
import { buildingsInWater, clockAt, damageInWords, floodedBarangays, rainInWords, rainSoFar, valueAt, weatherAt } from './playback';
import { friendlyTime } from '../ui/clock';
import { DEPTH_CLASSES } from './water';

/** The storm player: pick a storm, play or drag through it, and read what the water is doing. */

const SPEEDS = [0.5, 1, 2, 4] as const;
const MAX_BARANGAY_ROWS = 8;
const STATUS_ICONS: Record<string, string> = { Normal: '●', Critical: '▲', Evacuation: '◆', Spilling: '≋' };

export interface PlaceButton { id: string; label: string }

export interface PanelHandlers {
  onStorm: (id: string) => void;
  /** A quick preset opens and plays at once. */
  onPreset: (id: string) => void;
  /** Calculate a flood from the rain or the typhoon that the person set. */
  onCustom: (storm: CustomStorm) => void;
  onCustomCancel: () => void;
  onPlay: () => void;
  onSeek: (frame: number) => void;
  onSpeed: (hoursPerSecond: number) => void;
  onClear: () => void;
  onDepthColours: (enabled: boolean) => void;
  onFollowClock: (enabled: boolean) => void;
  onPlace: (id: string) => void;
}

export interface FloodPanel {
  element: HTMLElement;
  setChoices: (choices: readonly StormChoice[], selected: string) => void;
  setRun: (run: FloodRun) => void;
  setFrame: (frame: number) => void;
  setPlaying: (playing: boolean) => void;
  /** Whether the storm shows in the 3D view, as opposed to calm weather. */
  setActive: (active: boolean) => void;
  /** What the storm has broken so far, or undefined in calm weather. */
  setDamage: (damage: DamageNow | undefined) => void;
  setMessage: (message: string) => void;
  /** Share of a custom flood that is calculated, or undefined when none is running. */
  setCustomProgress: (done: number | undefined) => void;
}

const TEMPLATE = `
  <div class="flood-presets" data-part="presets" role="group" aria-label="Quick presets" hidden></div>
  <div class="flood-bar">
    <button type="button" class="flood-play" data-part="play" aria-label="Play the storm" disabled></button>
    <div class="flood-heading">
      <label class="flood-storm"><span class="flood-hidden">Storm</span><select data-part="storm"></select></label>
      <div class="flood-clock"><strong data-part="time">–</strong> <span data-part="day"></span></div>
      <div class="flood-happening" data-part="happening">Press play to watch the storm</div>
    </div>
    <div class="flood-now">
      <div><strong data-part="rain">–</strong><span data-part="rain-rate">rain now</span></div>
      <div><strong data-part="fallen">–</strong><span>rain so far</span></div>
      <div><strong data-part="buildings">–</strong><span>buildings in water</span></div>
    </div>
    <div class="flood-buttons">
      <button type="button" data-part="clear" title="Back to calm weather" hidden>End storm</button>
      <button type="button" data-part="more" aria-expanded="false" aria-controls="flood-details"></button>
    </div>
  </div>
  <input class="flood-scrubber" data-part="scrubber" type="range" min="0" max="1" step="0.1" value="0" aria-label="Time in the storm" disabled>
  <div class="flood-damage" data-part="damage" role="group" aria-label="Storm damage" hidden></div>
  <div class="flood-foot">
    <div class="flood-gauges" data-part="gauges" role="group" aria-label="River level at the bridges"></div>
    <div class="flood-places" data-part="places" role="group" aria-label="Look at"></div>
  </div>
  <div class="flood-legend" data-part="legend" hidden></div>
  <div class="flood-details" id="flood-details">
    <div class="flood-main">
      <div data-part="charts"></div>
      <p class="flood-note" data-part="chart-note"></p>
      <div class="flood-options">
        <button type="button" data-part="speed" title="Playback speed"></button>
        <label><input type="checkbox" data-part="depth"> Colour water by depth</label>
        <label><input type="checkbox" data-part="follow"> Follow day and night</label>
      </div>
    </div>
    <div class="flood-side">
      <h3>Barangays in water now</h3>
      <table class="flood-barangays"><thead><tr><th>Barangay</th><th>Buildings</th><th>Share</th></tr></thead><tbody data-part="barangays"></tbody></table>
      <h3>What happens</h3>
      <ol class="flood-moments" data-part="moments"></ol>
      <details data-part="check"><summary>Model against reported levels</summary>
        <table class="flood-check"><thead><tr><th>Time</th><th>Bridge</th><th>Reported</th><th>Model</th></tr></thead><tbody data-part="check-rows"></tbody></table>
      </details>
      <details><summary>How this works and what is assumed</summary>
        <p>Rain falls on the real shape of the land. The hills send it into the rivers, and the model moves the water from street to street every few seconds, in 30 m squares, with the tide holding it back at the river mouth. Nothing is painted onto places known to flood.</p>
        <p>In water means at least 30 cm deep where the building stands. The levels use the city's own scale, where the river spills at 4.0 m.</p>
        <p>Fallen trees, blackouts and landslides are rough estimates. They use the strength of the gusts and the amount of rain, with published tables. Which tree or block goes first is made up. A block also goes dark when a quarter of its buildings stand in water. Orange stripes mark steep slopes beside buildings where the rain could start a landslide. They don't mean that one will happen there, and other slopes can slide too.</p>
        <ul data-part="assumptions"></ul>
        <p>This is an estimate for learning and planning, not a flood warning. In a real storm, follow PAGASA and the city disaster office.</p>
        <p data-part="sources"></p>
      </details>
    </div>
  </div>
  <p class="flood-message" data-part="message" role="status">Loading the storms…</p>
`;

function cell(text: string, tag: 'td' | 'th' = 'td'): HTMLTableCellElement {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

export function createFloodPanel(places: readonly PlaceButton[], handlers: PanelHandlers): FloodPanel {
  const element = document.createElement('section');
  element.id = 'flood-panel';
  element.setAttribute('aria-label', 'Typhoon flood simulation');
  element.innerHTML = TEMPLATE;
  const part = <T extends HTMLElement>(name: string): T => {
    const found = element.querySelector<T>(`[data-part="${name}"]`);
    if (!found) throw new Error(`flood panel has no part "${name}"`);
    return found;
  };
  const play = part<HTMLButtonElement>('play');
  const storm = part<HTMLSelectElement>('storm');
  const scrubber = part<HTMLInputElement>('scrubber');
  const speed = part<HTMLButtonElement>('speed');
  const clear = part<HTMLButtonElement>('clear');
  const more = part<HTMLButtonElement>('more');
  const presets = part('presets');
  const gauges = part('gauges');
  const legend = part('legend');
  const barangayRows = part('barangays');
  const moments = part('moments');
  const custom = { onRun: handlers.onCustom, onCancel: handlers.onCustomCancel };
  const customs = [
    { label: 'Next days', form: createForecastForm(custom) }, { label: 'Set your own rain', form: createRainForm(custom) },
    { label: 'Set your own typhoon', form: createTyphoonForm(custom) },
  ];
  presets.after(...customs.map(({ form }) => form.element));
  /** Open one form and close the other. */
  const openCustom = (open: number | undefined) => customs.forEach(({ form }, index) => {
    form.setOpen(index === open);
    customButtons[index].setAttribute('aria-expanded', String(index === open));
  });
  const customButtons = customs.map(({ label, form }, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-controls', form.element.id);
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => openCustom(form.element.hidden === false ? undefined : index));
    return button;
  });
  const charts = createCharts(handlers.onSeek);
  part('charts').append(charts.element);

  let run: FloodRun | undefined;
  let speedIndex = 1;
  let shownAt = Number.NaN;

  const showSpeed = () => { speed.textContent = `Speed ${SPEEDS[speedIndex]}×`; speed.setAttribute('aria-label', `Speed: ${SPEEDS[speedIndex]} storm hours each second`); };
  const setExpanded = (expanded: boolean) => {
    element.classList.toggle('collapsed', !expanded);
    more.setAttribute('aria-expanded', String(expanded));
    more.textContent = expanded ? 'Hide details' : 'Details';
  };
  const setPlaying = (playing: boolean) => {
    play.dataset.playing = String(playing);
    play.setAttribute('aria-label', playing ? 'Pause the storm' : 'Play the storm');
  };
  showSpeed();
  setPlaying(false);
  setExpanded(false);

  play.addEventListener('click', handlers.onPlay);
  storm.addEventListener('change', () => handlers.onStorm(storm.value));
  scrubber.addEventListener('input', () => handlers.onSeek(Number(scrubber.value)));
  speed.addEventListener('click', () => {
    speedIndex = (speedIndex + 1) % SPEEDS.length;
    showSpeed();
    handlers.onSpeed(SPEEDS[speedIndex]);
  });
  clear.addEventListener('click', handlers.onClear);
  more.addEventListener('click', () => setExpanded(element.classList.contains('collapsed')));
  part<HTMLInputElement>('follow').addEventListener('change', (event) => handlers.onFollowClock((event.target as HTMLInputElement).checked));
  part<HTMLInputElement>('depth').addEventListener('change', (event) => {
    const { checked } = event.target as HTMLInputElement;
    legend.hidden = !checked;
    handlers.onDepthColours(checked);
  });
  for (const place of places) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = place.label;
    button.addEventListener('click', () => handlers.onPlace(place.id));
    part('places').append(button);
  }
  legend.append('Water depth', ...DEPTH_CLASSES.map(({ label, color, fromM }) => {
    const item = document.createElement('span');
    const swatch = document.createElement('i');
    swatch.style.background = color;
    item.append(swatch, `${label}${fromM > 0 ? `, from ${fromM} m` : ''}`);
    return item;
  }));

  const gaugeChips = new Map<string, { chip: HTMLElement; level: HTMLElement; status: HTMLElement }>();
  const buildGauges = (next: FloodRun) => {
    gaugeChips.clear();
    gauges.replaceChildren(...next.gauges.map((gauge, index) => {
      const chip = document.createElement('div');
      const line = document.createElement('i');
      line.style.background = GAUGE_COLOURS[index % GAUGE_COLOURS.length];
      const name = document.createElement('span');
      name.textContent = gauge.name.replace(' Bridge', '');
      name.title = gauge.name;
      const level = document.createElement('strong');
      const status = document.createElement('em');
      chip.append(line, name, level, status);
      gaugeChips.set(gauge.id, { chip, level, status });
      return chip;
    }));
  };
  const buildMoments = (next: FloodRun) => {
    moments.replaceChildren(...keyMoments(next).map((moment) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.frame = String(moment.frame);
      const time = document.createElement('time');
      const clock = clockAt(next, moment.frame);
      time.textContent = `${clock.day.split(' ').slice(0, 2).join(' ')}, ${friendlyTime(clock.hours)}`;
      button.append(time, moment.text);
      button.addEventListener('click', () => handlers.onSeek(moment.frame));
      item.append(button);
      return item;
    }));
  };
  const buildCheck = (next: FloodRun) => {
    const rows = next.gauges.flatMap((gauge) => gauge.reported.map((reading) => ({ gauge, reading }))).sort((a, b) => a.reading.frame - b.reading.frame);
    part('check').hidden = rows.length === 0;
    part('check-rows').replaceChildren(...rows.map(({ gauge, reading }) => {
      const row = document.createElement('tr');
      row.append(
        cell(friendlyTime(clockAt(next, reading.frame).hours)), cell(gauge.name.replace(' Bridge', '')),
        cell(`${reading.levelM.toFixed(1)} m`), cell(`${valueAt(gauge.levelM, reading.frame).toFixed(1)} m`),
      );
      return row;
    }));
    part('chart-note').textContent = rows.length > 0
      ? 'Circles mark the levels reported at the time. Drag the chart to move through the storm.'
      : 'Drag the chart to move through the storm.';
  };
  const buildAbout = (next: FloodRun) => {
    part('assumptions').replaceChildren(...next.assumptions.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
    const links = next.sources.map((source) => {
      const link = document.createElement('a');
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.textContent = source.name;
      return link;
    });
    part('sources').hidden = links.length === 0;
    part('sources').replaceChildren('Sources: ', ...links.flatMap((link, index) => (index === 0 ? [link] : ['; ', link])));
  };

  const showNumbers = (frame: number) => {
    if (!run) return;
    const clock = clockAt(run, frame);
    part('time').textContent = friendlyTime(clock.hours);
    part('day').textContent = clock.day;
    const { rainMmPerHour } = weatherAt(run, frame);
    part('rain').textContent = rainInWords(rainMmPerHour);
    part('rain-rate').textContent = `${rainMmPerHour.toFixed(0)} mm an hour`;
    part('fallen').textContent = `${rainSoFar(run, frame).toFixed(0)} mm`;
    part('buildings').textContent = buildingsInWater(run, frame).toLocaleString('en-US');
    for (const gauge of run.gauges) {
      const chip = gaugeChips.get(gauge.id);
      const level = valueAt(gauge.levelM, frame);
      const status = gaugeStatus(level);
      if (!chip) continue;
      chip.level.textContent = `${level.toFixed(1)} m`;
      chip.status.textContent = `${STATUS_ICONS[status]} ${status}`;
      chip.chip.dataset.status = status.toLowerCase();
    }
    const flooded = floodedBarangays(run, frame).slice(0, MAX_BARANGAY_ROWS);
    barangayRows.replaceChildren(...(flooded.length > 0 ? flooded.map((barangay) => {
      const row = document.createElement('tr');
      const share = barangay.inWater / Math.max(1, barangay.buildings);
      const shareCell = cell(share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`);
      shareCell.style.setProperty('--share', `${Math.min(100, share * 100)}%`);
      row.append(cell(barangay.name), cell(barangay.inWater.toLocaleString('en-US')), shareCell);
      return row;
    }) : [(() => {
      const row = document.createElement('tr');
      const none = cell('None yet');
      none.colSpan = 3;
      row.append(none);
      return row;
    })()]));
    let current: Element | undefined;
    for (const button of moments.querySelectorAll<HTMLButtonElement>('button')) {
      const past = Number(button.dataset.frame) <= frame;
      button.classList.toggle('past', past);
      button.removeAttribute('aria-current');
      if (past) current = button;
    }
    current?.setAttribute('aria-current', 'true');
    // Tell the story in words as the storm plays: the last thing that happened.
    if (current) part('happening').textContent = current.lastChild?.textContent ?? '';
    else part('happening').textContent = frame > 0 ? 'The rivers are still low' : 'Press play to watch the storm';
  };

  return {
    element,
    setChoices: (choices, selected) => {
      const group = (label: string, members: readonly StormChoice[]) => {
        const element = document.createElement('optgroup');
        element.label = label;
        element.append(...members.map(({ id, name }) => new Option(name, id, id === selected, id === selected)));
        return element;
      };
      const own = choices.filter(({ id }) => id === CUSTOM_ID);
      const quick = choices.filter(({ id, preset }) => id !== CUSTOM_ID && preset !== undefined);
      storm.replaceChildren(group('Real storms', choices.filter(({ id, preset }) => id !== CUSTOM_ID && preset === undefined)));
      if (quick.length > 0) storm.append(group('Quick presets', quick));
      if (own.length > 0) storm.append(group('Your storm', own));
      presets.hidden = false;
      presets.replaceChildren(...quick.map(({ id, name, preset }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.storm = id;
        const amount = document.createElement('span');
        amount.textContent = preset ?? '';
        button.append(name, amount);
        button.addEventListener('click', () => handlers.onPreset(id));
        return button;
      }), ...customButtons);
    },
    setRun: (next) => {
      run = next;
      storm.value = next.id;
      for (const button of presets.querySelectorAll<HTMLElement>('[data-storm]')) button.setAttribute('aria-pressed', String(button.dataset.storm === next.id));
      shownAt = Number.NaN;
      scrubber.max = String(next.frames - 1);
      scrubber.disabled = false;
      play.disabled = false;
      buildGauges(next);
      buildMoments(next);
      buildCheck(next);
      buildAbout(next);
      charts.setRun(next);
      // The settings have done their work, and would cover the flood they made.
      if (next.id === CUSTOM_ID) openCustom(undefined);
    },
    setFrame: (frame) => {
      scrubber.value = String(frame);
      charts.setFrame(frame);
      // The numbers change slowly enough that a sixth of a frame, five storm minutes, is plenty.
      const step = Math.round(frame * 6) / 6;
      if (step === shownAt) return;
      shownAt = step;
      showNumbers(step);
    },
    setPlaying,
    setActive: (active) => {
      element.classList.toggle('active', active);
      clear.hidden = !active;
    },
    setDamage: (damage) => {
      const words = damage ? damageInWords(damage) : [];
      const target = part('damage');
      if (words.join() === target.dataset.words) return;
      target.dataset.words = words.join();
      target.hidden = words.length === 0;
      target.replaceChildren(...words.map((text) => {
        const item = document.createElement('span');
        if (text.startsWith('Landslides')) {
          const swatch = document.createElement('i');
          swatch.style.background = `repeating-linear-gradient(135deg, ${SLOPE_COLOUR} 0 3px, rgba(255, 122, 26, 0.35) 3px 6px)`;
          item.append(swatch);
        }
        item.append(text);
        return item;
      }));
    },
    setMessage: (message) => {
      const target = part('message');
      target.textContent = message;
      target.hidden = message === '';
    },
    setCustomProgress: (done) => { for (const { form } of customs) form.setProgress(done); },
  };
}
