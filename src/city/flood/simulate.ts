import type { CustomRain } from '../../hydrology/customStorm';
import type { CityStorm } from '../../hydrology/cityFlood';
import type { RunLabel, StormResult } from '../../hydrology/stormRun';
import type { TyphoonSettings } from '../../hydrology/typhoonStorm';

/** A storm that a person set up: only its rain, or a whole typhoon with a name for its track. */
export type OwnStorm = { kind: 'rain'; settings: CustomRain } | { kind: 'typhoon'; settings: TyphoonSettings; name: string };
/** Any storm to calculate in the browser. A forecast comes with its weather. */
export type CustomStorm = OwnStorm | { kind: 'forecast'; storm: CityStorm; label: RunLabel };

export type WorkerReply = { kind: 'progress'; done: number } | ({ kind: 'done' } & StormResult) | { kind: 'failed'; message: string };

export interface Simulator {
  /** Settles when the flood is ready. Starting another one, or cancelling, ends this one without an answer. */
  run: (storm: CustomStorm, onProgress: (done: number) => void) => Promise<StormResult | undefined>;
  cancel: () => void;
}

export function createSimulator(startWorker: () => Worker = () => new Worker(new URL('./simulate.worker.ts', import.meta.url), { type: 'module' })): Simulator {
  let worker: Worker | undefined;
  let giveUp: (() => void) | undefined;
  const cancel = () => {
    if (!giveUp) return;
    // The calculation never pauses to listen, so the only way to stop it is to end its worker.
    worker?.terminate();
    worker = undefined;
    giveUp();
    giveUp = undefined;
  };
  return {
    cancel,
    run: (storm, onProgress) => {
      cancel();
      const running = worker ??= startWorker();
      return new Promise((resolve, reject) => {
        const fail = (message: string) => {
          giveUp = undefined;
          running.terminate();
          worker = undefined;
          reject(new Error(message));
        };
        giveUp = () => resolve(undefined);
        running.onerror = (event) => fail(event.message || 'the calculation stopped');
        running.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
          if (data.kind === 'progress') { onProgress(data.done); return; }
          if (data.kind === 'failed') { fail(data.message); return; }
          giveUp = undefined;
          resolve({ run: data.run, frames: data.frames });
        };
        running.postMessage(storm);
      });
    },
  };
}
