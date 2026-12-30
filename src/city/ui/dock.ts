import './ui.css';
import { createAbout } from './about';
import { button, el, icon } from './dom';

/** The bar along the bottom: three things to do in the city, each with its own sheet of controls above the bar. */

export type Mode = 'explore' | 'landmarks' | 'storms';

const MODES: ReadonlyArray<{ mode: Mode; label: string }> = [
  { mode: 'explore', label: 'Explore' },
  { mode: 'landmarks', label: 'Landmarks' },
  { mode: 'storms', label: 'Storms' },
];

export interface DockOptions {
  sheets: Record<Mode, HTMLElement>;
  start: Mode;
  /** Go back to calm weather, from the note that says a storm is showing. */
  onEndStorm: () => void;
}

export interface Dock {
  /** Tell the dock whether a storm shows, so that it can be ended from any of the three. */
  setStorm: (name: string | undefined) => void;
}

export function createDock({ sheets, start, onEndStorm }: DockOptions): Dock {
  let current = start;
  let open = true;
  let storm: string | undefined;

  const stormName = el('span');
  const stormNote = el('div', 'storm-note ui-card', stormName, button('ui-button', onEndStorm, 'End storm'));

  const tabs = new Map(MODES.map(({ mode, label }) => [mode, button('dock-tab', () => {
    // A second tap on the same tab folds its sheet away, for a clear view of the city.
    open = mode === current ? !open : true;
    current = mode;
    refresh();
  }, icon(mode), label)]));
  const holders = new Map(MODES.map(({ mode, label }) => {
    const holder = el('section', 'dock-sheet ui-card', sheets[mode]);
    holder.id = `sheet-${mode}`;
    holder.setAttribute('aria-label', label);
    tabs.get(mode)?.setAttribute('aria-controls', holder.id);
    return [mode, holder] as const;
  }));

  const refresh = () => {
    for (const { mode } of MODES) {
      const shown = mode === current && open;
      const tab = tabs.get(mode)!;
      tab.classList.toggle('current', mode === current);
      tab.setAttribute('aria-expanded', String(shown));
      holders.get(mode)!.hidden = !shown;
    }
    stormName.textContent = storm ?? '';
    // The storm player has its own button for this.
    stormNote.hidden = storm === undefined || (current === 'storms' && open);
  };
  refresh();

  const bar = el('nav', 'dock-bar ui-card', ...tabs.values());
  bar.setAttribute('aria-label', 'What to do');
  const dock = el('div', '', ...holders.values(), bar, createAbout());
  dock.id = 'dock';
  document.body.append(stormNote, dock);

  return {
    setStorm: (name) => {
      storm = name;
      refresh();
    },
  };
}
