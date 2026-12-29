import type { ViewSpec } from '../geo/view';

export interface FrameMetrics {
  fpsAvg: number;
  fpsP5: number;
  frameMsP95: number;
  drawCalls: number;
  triangles: number;
  instances: number;
}

export interface VisualCheckApi {
  ready: Promise<void>;
  views(): string[];
  setView(name: string): Promise<void>;
  /** Look at any place at once, without waiting for it to load. */
  look?(view: ViewSpec): void;
  idle(): Promise<void>;
  measure(ms: number): Promise<FrameMetrics>;
}

declare global {
  interface Window {
    __visualCheck?: VisualCheckApi;
  }
}

export function summarizeFrameTimes(
  frameMs: number[],
): Pick<FrameMetrics, 'fpsAvg' | 'fpsP5' | 'frameMsP95'> {
  const samples = frameMs.filter((value) => Number.isFinite(value) && value > 0);
  if (samples.length === 0) {
    return { fpsAvg: 0, fpsP5: 0, frameMsP95: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(0.95 * sorted.length));
  const frameMsP95 = sorted[rank - 1];
  const averageMs = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  return {
    fpsAvg: 1000 / averageMs,
    fpsP5: 1000 / frameMsP95,
    frameMsP95,
  };
}

export function installVisualCheck(api: VisualCheckApi): void {
  window.__visualCheck = api;
}

export {};
