import type { Fleet, TrafficNetwork, Turn } from './network';
import { FLEETS } from './network';

/** Where a trip ends: a lane, and how many metres along it. */
export interface Destination {
  lane: number;
  s: number;
}

/** Extra seconds for a turn, so that a route with fewer turns wins a tie. */
const TURN_S = 2;
/** Wide vehicles and cars keep to the bigger roads unless a side street is much shorter. */
const SIDE_STREET_COST: Record<Fleet, number> = { wide: 2.2, car: 1.3, bike: 1.1 };

/** Seconds that each lane and turn takes. */
export function travelTimes({ paths, lanes }: TrafficNetwork, fleet: Fleet): Float32Array {
  return Float32Array.from(paths, (path) => {
    const step = path.length / Math.max(1, path.limit.length - 1);
    let time = 0;
    for (let i = 0; i + 1 < path.limit.length; i++) time += step / Math.min(path.limit[i], path.limit[i + 1]);
    if (path.turn) return time + TURN_S * path.angle;
    return time * (lanes[path.id].roadClass === 'local' ? SIDE_STREET_COST[fleet] : 1);
  });
}

/**
 * Seconds from the start of every lane to one destination, over lanes that are open to the fleet. With this table a
 * driver only has to compare the turns ahead. Infinity where there is no way.
 */
export function timesTo(network: TrafficNetwork, times: Float32Array, destination: number, fleet: Fleet, closed?: Uint8Array): Float32Array {
  const { paths, lanes, arrivals } = network;
  const widest = FLEETS.indexOf(fleet);
  const best = new Float32Array(lanes.length).fill(Infinity);
  // A binary heap of lanes, nearest first. Outdated entries are skipped when they come up.
  const heapKey: number[] = [0];
  const heapLane: number[] = [destination];
  best[destination] = 0;
  const swap = (i: number, k: number) => {
    [heapKey[i], heapKey[k]] = [heapKey[k], heapKey[i]];
    [heapLane[i], heapLane[k]] = [heapLane[k], heapLane[i]];
  };
  while (heapKey.length > 0) {
    const key = heapKey[0];
    const lane = heapLane[0];
    const lastKey = heapKey.pop()!;
    const lastLane = heapLane.pop()!;
    if (heapKey.length > 0) {
      heapKey[0] = lastKey;
      heapLane[0] = lastLane;
      for (let i = 0; ;) {
        let least = i;
        for (const k of [2 * i + 1, 2 * i + 2]) if (k < heapKey.length && heapKey[k] < heapKey[least]) least = k;
        if (least === i) break;
        swap(i, least);
        i = least;
      }
    }
    if (key > best[lane]) continue;
    for (const id of arrivals[lane]) {
      const { from, widest: needs } = paths[id] as Turn;
      if (needs > widest || closed?.[from]) continue;
      const time = Math.fround(key + times[id] + times[from]);
      if (time >= best[from]) continue;
      best[from] = time;
      heapKey.push(time);
      heapLane.push(from);
      for (let i = heapKey.length - 1; i > 0;) {
        const parent = (i - 1) >> 1;
        if (heapKey[parent] <= heapKey[i]) break;
        swap(i, parent);
        i = parent;
      }
    }
  }
  return best;
}
