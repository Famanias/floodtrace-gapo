import type { TideConstants, TideSeries } from '../types/flood';

export const TIDE_EPOCH_MS = Date.UTC(2000, 0, 1);

export function hoursSinceEpoch(isoWithOffset: string): number {
  return (Date.parse(isoWithOffset) - TIDE_EPOCH_MS) / 3_600_000;
}

export function harmonicTide(tc: TideConstants, tHours: number): number {
  return tc.constituents.reduce((sum, constituent) => (
    sum + constituent.amplitudeM * Math.cos(
      (constituent.speedDegPerHour * Math.PI / 180) * tHours
      - constituent.phaseDeg * Math.PI / 180,
    )
  ), 0);
}

export function buildTideSeries(
  times: readonly string[],
  marineMsl: readonly number[] | null,
  tc: TideConstants,
): TideSeries {
  if (marineMsl && marineMsl.length === times.length && marineMsl.every(Number.isFinite)) {
    return { source: 'marine-api', valuesMsl: [...marineMsl] };
  }
  return {
    source: 'harmonic',
    valuesMsl: times.map((time) => harmonicTide(tc, hoursSinceEpoch(time))),
  };
}
