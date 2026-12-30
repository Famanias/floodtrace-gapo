import type { ViewSpec } from '../../src/geo/view';
import { friendlyTime, timeOfDayAt, TIMES_OF_DAY } from './clock';
import { button, el } from './dom';

/** Free exploring: where to look from, the time of day, and how to move around. */

export interface ExploreHandlers {
  onView: (view: ViewSpec, street: boolean) => void;
  /** Undefined stands for the time it is now in Olongapo. */
  onTime: (hours: number | undefined) => void;
}

export interface Explore {
  element: HTMLElement;
  setClock: (hours: number, live: boolean) => void;
}

/** The street is Rizal Avenue, looking north. */
const PLACES: ReadonlyArray<{ label: string; view: ViewSpec; street?: boolean }> = [
  { label: 'Whole city', view: { target: [120.2865, 14.8386], distance: 7000, pitchDeg: 60, bearingDeg: 45 } },
  { label: 'Downtown', view: { target: [120.2838, 14.8322], distance: 1100, pitchDeg: 58, bearingDeg: 30 } },
  { label: 'Street level', view: { target: [120.28116, 14.8340], distance: 55, pitchDeg: 82, bearingDeg: 14 }, street: true },
];

const HINT_MOUSE = 'Drag to move · Right-drag to turn · Scroll to zoom';
const HINT_TOUCH = 'Drag to move · Two fingers to turn · Pinch to zoom';

export function createExplore({ onView, onTime }: ExploreHandlers): Explore {
  const places = PLACES.map(({ label, view, street }) => button('ui-button', () => onView(view, street === true), label));
  const now = button('ui-button', () => onTime(undefined), 'Now');
  const times = TIMES_OF_DAY.map(({ label, hours }) => ({ label, element: button('ui-button', () => onTime(hours), label) }));
  const clock = el('strong');
  const group = (heading: Node, name: string, buttons: HTMLElement[]) => {
    const row = el('div', 'ui-row', ...buttons);
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', name);
    return el('div', 'explore-group', heading, row);
  };
  const touch = matchMedia('(pointer: coarse)').matches;
  const element = el(
    'div', 'explore',
    group(el('div', 'ui-heading', 'Look at'), 'Look at', places),
    group(el('div', 'ui-heading', 'Time of day ', clock), 'Time of day', [now, ...times.map((time) => time.element)]),
    el('p', 'explore-hint', touch ? HINT_TOUCH : HINT_MOUSE),
  );
  return {
    element,
    setClock: (hours, live) => {
      clock.textContent = friendlyTime(hours);
      const chosen = live ? undefined : timeOfDayAt(hours);
      now.setAttribute('aria-pressed', String(live));
      for (const time of times) time.element.setAttribute('aria-pressed', String(time.label === chosen));
    },
  };
}
