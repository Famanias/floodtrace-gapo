import { watchProgress } from '../src/data/fetchData';

/** Words for the layers that take long enough to notice. */
const NAMES: Record<string, string> = {
  buildings: 'buildings', vegetation: 'trees', roads: 'roads', landmarks: 'landmarks', flood: 'storms',
};

export interface LoadingNote {
  waitFor: (layer: string) => void;
  done: (layer: string) => void;
  /** The layer is not coming. Say so if the person would miss it. */
  failed: (layer: string) => void;
  /** The ground can be seen, so shrink the cover to a small note. */
  sceneReady: () => void;
}

/** Tell the person what is still on its way, first over the whole page and then in a corner. */
export function showLoading(): LoadingNote {
  const element = document.getElementById('loading');
  const waiting = new Set<string>();
  const missing = new Set<string>();
  let downloaded = '';
  let scene = false;
  const refresh = () => {
    if (!element) return;
    const wordsFor = (layers: Set<string>) => [...layers].map((layer) => NAMES[layer]).filter(Boolean).join(', ');
    element.hidden = scene && waiting.size === 0 && missing.size === 0;
    if (scene && waiting.size === 0 && missing.size > 0) {
      element.textContent = `Could not load: ${wordsFor(missing)}. Reload the page to try again.`;
      return;
    }
    element.textContent = !scene ? `Loading Olongapo 3D${downloaded || '…'}` : `Adding ${wordsFor(waiting) || 'details'}${downloaded || '…'}`;
  };
  watchProgress(({ received, total }) => {
    const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1);
    downloaded = received < total ? `, ${megabytes(received)} of ${megabytes(total)} MB` : '';
    refresh();
  });
  return {
    waitFor: (layer) => { waiting.add(layer); refresh(); },
    done: (layer) => { waiting.delete(layer); refresh(); },
    failed: (layer) => {
      waiting.delete(layer);
      if (NAMES[layer]) missing.add(layer);
      refresh();
    },
    sceneReady: () => { scene = true; element?.classList.add('note'); refresh(); },
  };
}
