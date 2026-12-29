import { gaugeStatus, type FloodRun } from '../../src/hydrology/floodRun';
import { clockAt, valueAt } from './playback';

/** Rain and river-level charts that share one time axis. Dragging on them moves through the storm. */

const SVG = 'http://www.w3.org/2000/svg';
/** Checked for colour-blind separation on the panel's dark surface; each line also carries its name. */
export const GAUGE_COLOURS = ['#3987e5', '#199e70', '#c98500'] as const;
const LEFT = 30;
const RIGHT = 74;
const RAIN_TOP = 14;
const RAIN_HEIGHT = 38;
const LEVEL_TOP = 74;
const LEVEL_HEIGHT = 92;
const HEIGHT = LEVEL_TOP + LEVEL_HEIGHT + 18;
const LABEL_GAP = 12;
export const SPILL_M = 4;

export interface Charts {
  element: HTMLElement;
  setRun: (run: FloodRun) => void;
  setFrame: (frame: number) => void;
}

function node<K extends keyof SVGElementTagNameMap>(parent: SVGElement, tag: K, attributes: Record<string, string | number>, text?: string): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  if (text !== undefined) element.textContent = text;
  parent.append(element);
  return element;
}

/** Push labels apart until none is closer than the gap, keeping their order. */
export function spreadLabels(positions: readonly number[], gap: number, bottom: number): number[] {
  const order = positions.map((_, index) => index).sort((a, b) => positions[a] - positions[b]);
  const out = [...positions];
  order.forEach((index, rank) => { if (rank > 0) out[index] = Math.max(out[index], out[order[rank - 1]] + gap); });
  const overshoot = Math.max(0, out[order[order.length - 1]] - bottom);
  return out.map((position) => position - overshoot);
}

export function createCharts(onSeek: (frame: number) => void): Charts {
  const element = document.createElement('div');
  element.className = 'flood-charts';
  const tooltip = document.createElement('div');
  tooltip.className = 'flood-tooltip';
  tooltip.hidden = true;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('height', String(HEIGHT));
  svg.setAttribute('aria-hidden', 'true');
  element.append(svg, tooltip);

  let run: FloodRun | undefined;
  let frame = 0;
  let width = 0;
  let cursor: SVGGElement | undefined;
  let hover: SVGLineElement | undefined;

  const x = (at: number) => LEFT + (width - LEFT - RIGHT) * at / Math.max(1, (run?.frames ?? 2) - 1);
  const placeCursor = () => cursor?.setAttribute('transform', `translate(${x(frame).toFixed(1)} 0)`);

  const draw = () => {
    svg.replaceChildren();
    width = element.clientWidth;
    if (!run || width < 160) return;
    svg.setAttribute('width', String(width));
    const right = width - RIGHT;
    const framesPerHour = 60 / run.frameMinutes;
    const last = run.frames - 1;

    const rainMax = Math.max(10, ...run.rainfallMm);
    const rainY = (mm: number) => RAIN_TOP + RAIN_HEIGHT * (1 - mm / rainMax);
    node(svg, 'text', { x: LEFT, y: 9, class: 'flood-chart-title' }, 'Rain, mm in each hour');
    node(svg, 'line', { x1: LEFT, x2: right, y1: rainY(0), y2: rainY(0), class: 'flood-axis' });
    node(svg, 'text', { x: LEFT - 5, y: rainY(rainMax) + 7, class: 'flood-tick', 'text-anchor': 'end' }, String(Math.round(rainMax)));
    node(svg, 'text', { x: LEFT - 5, y: rainY(0) + 3, class: 'flood-tick', 'text-anchor': 'end' }, '0');
    run.rainfallMm.forEach((mm, hour) => {
      const from = x(hour * framesPerHour) + 1;
      const to = Math.min(right, x((hour + 1) * framesPerHour)) - 1;
      if (mm < 0.1 || hour * framesPerHour >= last) return;
      const top = Math.min(rainY(mm), rainY(0) - 1);
      const radius = Math.min(3, (to - from) / 2, rainY(0) - top);
      node(svg, 'path', {
        class: 'flood-rain-bar',
        d: `M${from} ${rainY(0)}V${top + radius}q0 ${-radius} ${radius} ${-radius}H${to - radius}q${radius} 0 ${radius} ${radius}V${rainY(0)}Z`,
      });
    });

    const levelMax = Math.max(5, Math.ceil(Math.max(...run.gauges.flatMap((gauge) => gauge.levelM))));
    const levelY = (m: number) => LEVEL_TOP + LEVEL_HEIGHT * (1 - m / levelMax);
    node(svg, 'text', { x: LEFT, y: LEVEL_TOP - 7, class: 'flood-chart-title' }, 'River level at the bridges, m');
    for (let level = 0; level <= levelMax; level += 2) {
      if (level !== SPILL_M) node(svg, 'line', { x1: LEFT, x2: right, y1: levelY(level), y2: levelY(level), class: level === 0 ? 'flood-axis' : 'flood-grid' });
      node(svg, 'text', { x: LEFT - 5, y: levelY(level) + 3, class: 'flood-tick', 'text-anchor': 'end' }, String(level));
    }
    node(svg, 'line', { x1: LEFT, x2: right, y1: levelY(SPILL_M), y2: levelY(SPILL_M), class: 'flood-spill' });
    node(svg, 'text', { x: LEFT + 3, y: levelY(SPILL_M) - 4, class: 'flood-tick' }, 'River spills');

    const ends = spreadLabels(run.gauges.map((gauge) => levelY(gauge.levelM[last])), LABEL_GAP, levelY(0));
    run.gauges.forEach((gauge, index) => {
      const colour = GAUGE_COLOURS[index % GAUGE_COLOURS.length];
      node(svg, 'polyline', {
        points: gauge.levelM.map((level, at) => `${x(at).toFixed(1)},${levelY(level).toFixed(1)}`).join(' '), fill: 'none', stroke: colour, 'stroke-width': 2, 'stroke-linejoin': 'round',
      });
      node(svg, 'line', { x1: right + 2, x2: right + 9, y1: levelY(gauge.levelM[last]), y2: ends[index], stroke: colour, 'stroke-width': 2 });
      node(svg, 'text', { x: right + 12, y: ends[index] + 3.5, class: 'flood-line-label' }, gauge.name.replace(' Bridge', ''));
      for (const reading of gauge.reported) {
        node(svg, 'circle', { cx: x(reading.frame), cy: levelY(reading.levelM), r: 4.5, class: 'flood-reported', stroke: colour });
      }
    });

    for (let hour = 0; hour * framesPerHour <= last; hour += 1) {
      const clock = clockAt(run, hour * framesPerHour);
      if (clock.hours % 6 !== 0) continue;
      const at = x(hour * framesPerHour);
      node(svg, 'line', { x1: at, x2: at, y1: levelY(0), y2: levelY(0) + 4, class: 'flood-axis' });
      if (at > right - 14) continue;
      node(svg, 'text', { x: at, y: HEIGHT - 3, class: 'flood-tick', 'text-anchor': 'middle' }, clock.hours === 0 ? clock.day.split(' ').slice(1, 3).join(' ') : clock.time);
    }

    hover = node(svg, 'line', { y1: RAIN_TOP, y2: levelY(0), class: 'flood-hover', visibility: 'hidden' });
    cursor = node(svg, 'g', {});
    node(cursor, 'line', { y1: RAIN_TOP - 4, y2: levelY(0), class: 'flood-cursor' });
    node(cursor, 'circle', { cy: RAIN_TOP - 4, r: 4, class: 'flood-cursor-head' });
    placeCursor();
  };

  const frameFrom = (event: PointerEvent) => {
    const box = svg.getBoundingClientRect();
    const share = (event.clientX - box.left - LEFT) / Math.max(1, width - LEFT - RIGHT);
    return Math.min(1, Math.max(0, share)) * ((run?.frames ?? 1) - 1);
  };
  const showTooltip = (event: PointerEvent) => {
    if (!run) return;
    const at = frameFrom(event);
    hover?.setAttribute('x1', String(x(at)));
    hover?.setAttribute('x2', String(x(at)));
    hover?.setAttribute('visibility', 'visible');
    const clock = clockAt(run, Math.round(at));
    const rows = [
      ['Rain', `${Math.round(run.rainfallMm[Math.min(run.rainfallMm.length - 1, Math.floor(at * run.frameMinutes / 60))])} mm/h`],
      ...run.gauges.map((gauge) => {
        const level = valueAt(gauge.levelM, at);
        return [gauge.name.replace(' Bridge', ''), `${level.toFixed(1)} m, ${gaugeStatus(level).toLowerCase()}`];
      }),
    ];
    const title = document.createElement('strong');
    title.textContent = `${clock.time}, ${clock.day.slice(0, -5)}`;
    tooltip.replaceChildren(title, ...rows.map(([name, value]) => {
      const row = document.createElement('div');
      const label = document.createElement('span');
      label.textContent = name;
      row.append(label, value);
      return row;
    }));
    tooltip.hidden = false;
    const left = x(at) + 12;
    tooltip.style.left = `${left + tooltip.offsetWidth > width ? x(at) - 12 - tooltip.offsetWidth : left}px`;
  };
  const hideTooltip = () => {
    tooltip.hidden = true;
    hover?.setAttribute('visibility', 'hidden');
  };
  svg.addEventListener('pointerdown', (event) => {
    svg.setPointerCapture(event.pointerId);
    onSeek(frameFrom(event));
    showTooltip(event);
  });
  svg.addEventListener('pointermove', (event) => {
    if (event.buttons > 0) onSeek(frameFrom(event));
    showTooltip(event);
  });
  svg.addEventListener('pointerleave', hideTooltip);
  svg.addEventListener('pointerup', (event) => { if (event.pointerType !== 'mouse') hideTooltip(); });
  new ResizeObserver(() => { if (element.clientWidth !== width) draw(); }).observe(element);

  return {
    element,
    setRun: (next) => { run = next; frame = 0; width = 0; draw(); },
    setFrame: (next) => { frame = next; placeCursor(); },
  };
}
