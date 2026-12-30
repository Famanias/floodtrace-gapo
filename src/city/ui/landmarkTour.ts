import type { LandmarkId } from '../landmarks/models';
import { button, el, icon } from './dom';
import { LANDMARK_NOTES } from './landmarkNotes';

/** The landmarks: a list to pick from, then a small card for the one in view with the way to the next. */

export interface LandmarkChoice { id: LandmarkId; name: string }

export interface LandmarkTour {
  element: HTMLElement;
  setLandmarks: (landmarks: readonly LandmarkChoice[]) => void;
  /** The landmarks could not be loaded. */
  setFailed: () => void;
}

/** The place after or before this one, going around at both ends. */
export function stepAround(index: number, step: number, count: number): number {
  return (((index + step) % count) + count) % count;
}

export function createLandmarkTour(onVisit: (id: LandmarkId) => void): LandmarkTour {
  let landmarks: readonly LandmarkChoice[] = [];
  let at = -1;

  const list = el('div', 'landmark-list', el('p', 'ui-soft', 'The landmarks are still loading…'));
  const name = el('strong');
  const note = el('span', 'ui-soft');
  const title = el('div', 'landmark-title', name, note);
  title.setAttribute('aria-live', 'polite');
  const all = button('ui-button', () => showList(), 'All landmarks');
  const step = (label: string, by: number) => {
    const element = button('ui-button landmark-step', () => visit(stepAround(at, by, landmarks.length)), icon(by < 0 ? 'previous' : 'next'), el('span', '', label));
    element.setAttribute('aria-label', `${label} landmark`);
    return element;
  };
  const card = el('div', 'landmark-card', title, el('div', 'ui-row', step('Previous', -1), step('Next', 1), all));
  card.hidden = true;

  const showList = () => {
    card.hidden = true;
    list.hidden = false;
    // Keep the keyboard where it was: on the landmark that was in view.
    list.querySelectorAll('button')[at]?.focus();
  };
  const visit = (index: number) => {
    const landmark = landmarks[index];
    if (!landmark) return;
    const fromList = card.hidden;
    at = index;
    name.textContent = landmark.name;
    note.textContent = [LANDMARK_NOTES[landmark.id], `${index + 1} of ${landmarks.length}`].filter(Boolean).join(' · ');
    list.hidden = true;
    card.hidden = false;
    if (fromList) all.focus({ preventScroll: true });
    onVisit(landmark.id);
  };

  return {
    element: el('div', 'landmarks', list, card),
    setLandmarks: (next) => {
      landmarks = next;
      list.replaceChildren(...next.map((landmark, index) => {
        const about = LANDMARK_NOTES[landmark.id];
        return button('landmark-choice', () => visit(index), el('strong', '', landmark.name), ...(about ? [el('span', 'ui-soft', about)] : []));
      }));
    },
    setFailed: () => list.replaceChildren(el('p', 'ui-soft', 'The landmarks could not be loaded. Reload the page to try again.')),
  };
}
