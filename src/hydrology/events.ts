import type { BasinModel, HydroStep, KeyEvent } from '../types/flood';
import { ETA_REF_M } from './depth';

export const RAIN_ONSET_MM_3H = 10;

const levels = [
  ['monitor', 'Monitor'] as const,
  ['alert', 'Alert'] as const,
  ['critical', 'Critical'] as const,
];

export function deriveKeyEvents(steps: readonly HydroStep[], basins: readonly BasinModel[], etaRef = ETA_REF_M): KeyEvent[] {
  const events: KeyEvent[] = [];
  for (let index = 0; index < steps.length; index += 1) {
    const start = Math.max(0, index - 2);
    if (steps.slice(start, index + 1).reduce((sum, step) => sum + step.rainfallMm, 0) >= RAIN_ONSET_MM_3H) {
      events.push({ id: 'rain-onset', t: index, kind: 'rain-onset', label: 'Heavy rain begins' });
      break;
    }
  }
  for (const basin of basins) {
    const stages = steps.map((step) => step.basins[basin.id].stageM);
    for (const [level, label] of levels) {
      const threshold = basin.thresholds[level];
      let count = 0;
      for (let index = 1; index < stages.length; index += 1) {
        if (stages[index - 1] < threshold && stages[index] >= threshold) {
          const t = (index - 1) + (threshold - stages[index - 1]) / (stages[index] - stages[index - 1]);
          count += 1;
          events.push({
            id: `threshold-${basin.id}-${level}-${count}`,
            t,
            kind: 'threshold',
            label: `${basin.name} reaches ${label} stage (${threshold.toFixed(1)} m)`,
          });
        }
      }
    }
    const peak = stages.reduce((best, stage, index) => stage > stages[best] ? index : best, 0);
    events.push({ id: `peak-${basin.id}`, t: peak, kind: 'peak', label: `${basin.name} peaks at ${stages[peak].toFixed(2)} m` });
    for (let index = peak + 1; index < stages.length; index += 1) {
      if (stages[index - 1] >= basin.thresholds.monitor && stages[index] < basin.thresholds.monitor) {
        const t = (index - 1) + (stages[index - 1] - basin.thresholds.monitor) / (stages[index - 1] - stages[index]);
        events.push({ id: `recession-${basin.id}`, t, kind: 'recession', label: `${basin.name} falls below Monitor stage` });
        break;
      }
    }
  }
  for (let index = 1; index < steps.length - 1; index += 1) {
    const tide = steps[index].tideM;
    const localMaximum = tide >= steps[index - 1].tideM && tide >= steps[index + 1].tideM
      && (tide > steps[index - 1].tideM || tide > steps[index + 1].tideM);
    const active = basins.some((basin) => steps[index].basins[basin.id].alarm !== 'normal');
    if (localMaximum && tide >= etaRef && active) {
      events.push({ id: `tide-${index}`, t: index, kind: 'tide', label: `High tide +${tide.toFixed(2)} m` });
    }
  }
  return events;
}

export function mergeKeyEvents(derived: readonly KeyEvent[], authored: readonly KeyEvent[]): KeyEvent[] {
  return [...derived, ...authored].sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
}
