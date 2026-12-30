/** Lowers the resolution in steps while frames take too long. It never raises it again, so the picture cannot flicker. */
const SLOW_MS = 45;
const FRAMES = 24;
const STEP = 0.25;
const LOWEST = 0.75;

export class ResolutionGovernor {
  private readonly recent: number[] = [];

  constructor(private ratio: number) {}

  /** Report one frame time. Returns the new pixel ratio when it should change. */
  frame(ms: number): number | undefined {
    this.recent.push(ms);
    if (this.recent.length < FRAMES) return undefined;
    // The middle value ignores single hiccups.
    const middle = this.recent.sort((a, b) => a - b)[FRAMES >> 1]!;
    this.recent.length = 0;
    if (middle <= SLOW_MS || this.ratio <= LOWEST) return undefined;
    this.ratio = Math.max(LOWEST, this.ratio - STEP);
    return this.ratio;
  }
}
