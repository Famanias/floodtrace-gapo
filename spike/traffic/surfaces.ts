import { findRoadHeights } from '../roadDecks';
import type { RoadLine } from '../roadNetwork';
import { roadStations } from '../roadNetwork';
import type { PlacedVehicle } from '../roadside';
import { Track } from '../roadside';
import type { Ground } from '../../src/geo/ground';
import { VEHICLES } from '../roadVehicles';
import type { Lane, Stretch, TrafficNetwork } from './network';

/** Numbers per point of a surface: x, y, z, and how far the road falls to the right of the driver per metre. */
export const SURFACE_STRIDE = 4;
/** Motorbikes keep this much away from parked vehicles, before and behind them. */
const SWERVE_M = 2.5;

/** Lays the paths on the drawn road surface. A path is only worked out when a vehicle on it is about to be seen. */
export class PathSurfaces {
  private readonly surfaces: Array<Float32Array | undefined>;
  private readonly tracks = new Map<number, Track>();

  /** `parkedOn` tells what stands at the edge of a road, so that motorbikes in alleys can ride round it. */
  constructor(
    private readonly network: TrafficNetwork,
    private readonly lines: RoadLine[],
    private readonly ground: Ground,
    private readonly parkedOn: (line: number) => readonly PlacedVehicle[] = () => [],
  ) {
    this.surfaces = new Array(network.paths.length);
  }

  get(id: number): Float32Array {
    return (this.surfaces[id] ??= this.layOut(id));
  }

  private track(line: number): Track {
    let track = this.tracks.get(line);
    if (!track) {
      track = new Track(this.lines[line], roadStations(this.lines[line], this.ground, findRoadHeights(this.lines, this.ground)[line]));
      this.tracks.set(line, track);
    }
    return track;
  }

  /** Height of a road, and how much it falls to the right, at a point near a place along it. */
  private under({ line, from, to }: Stretch, x: number, z: number, near: number): { y: number; fall: number; s: number } {
    const track = this.track(line);
    const way = to >= from ? 1 : -1;
    let s = near;
    for (let i = 0; i < 2; i++) {
      const p = track.at(s);
      s = Math.max(0, Math.min(track.length, s + (x - p.x) * p.forward[0] + (z - p.z) * p.forward[1]));
    }
    const p = track.at(s);
    const across = ((x - p.x) * p.nx + (z - p.z) * p.nz) / Math.hypot(p.nx, p.nz);
    const y = track.point(s, across)[1];
    // Beyond the edge the height stays the same, so measure inwards from there.
    const inside = Math.max(-p.w + 0.6, Math.min(p.w - 0.6, across));
    return { y, fall: ((track.point(s, inside + 0.5)[1] - track.point(s, inside - 0.5)[1]) * way), s };
  }

  private layOut(id: number): Float32Array {
    const path = this.network.paths[id];
    const count = path.xz.length / 2;
    const out = new Float32Array(count * SURFACE_STRIDE);
    const xz = path.turn || !path.alley ? path.xz : this.roundParked(path);
    for (let i = 0; i < count; i++) {
      const [x, z] = [xz[i * 2], xz[i * 2 + 1]];
      let y: number;
      let fall: number;
      if (path.turn) {
        // Over the junction, pass from the surface of the first road to that of the second.
        const [a, b] = [this.network.lanes[path.from], this.network.lanes[path.to]];
        const last = a.places.s.length - 1;
        const first = this.under(a.stretches[a.places.stretch[last]], x, z, a.places.s[last]);
        const second = this.under(b.stretches[b.places.stretch[0]], x, z, b.places.s[0]);
        const t = i / (count - 1);
        const share = t * t * (3 - 2 * t);
        y = first.y + (second.y - first.y) * share;
        fall = first.fall + (second.fall - first.fall) * share;
      } else {
        ({ y, fall } = this.under(path.stretches[path.places.stretch[i]], x, z, path.places.s[i]));
      }
      out.set([x, y, z, fall], i * SURFACE_STRIDE);
    }
    return out;
  }

  /** The same path, led round whatever is parked along an alley. */
  private roundParked(lane: Lane): Float32Array {
    const parked = [...new Set(lane.stretches.map(({ line }) => line))].flatMap((line) => this.parkedOn(line));
    if (parked.length === 0) return lane.xz;
    const { xz } = lane;
    const count = xz.length / 2;
    const w = lane.halfWidth;
    let shift = new Float32Array(count);
    const heading = (i: number) => {
      const [a, b] = [Math.max(0, i - 1), Math.min(count - 1, i + 1)];
      const [dx, dz] = [xz[b * 2] - xz[a * 2], xz[b * 2 + 1] - xz[a * 2 + 1]];
      const length = Math.hypot(dx, dz) || 1;
      return [dx / length, dz / length];
    };
    for (let i = 1; i + 1 < count; i++) {
      const [fx, fz] = heading(i);
      // The road's edges, measured to the right of the path.
      let [left, right] = [-1.5 * w, 0.5 * w];
      for (const { at, kind } of parked) {
        const [dx, dz] = [at[0] - xz[i * 2], at[2] - xz[i * 2 + 1]];
        if (Math.abs(dx * fx + dz * fz) > VEHICLES[kind].length / 2 + SWERVE_M) continue;
        const aside = dz * fx - dx * fz;
        const half = VEHICLES[kind].width / 2;
        if (Math.abs(aside + w / 2) > w) continue;
        if (aside > -w / 2) right = Math.min(right, aside - half);
        else left = Math.max(left, aside + half);
      }
      shift[i] = left + 0.75 * (right - left);
    }
    for (let pass = 0; pass < 2; pass++) shift = shift.map((v, i) => (i === 0 || i === count - 1 ? 0 : (shift[i - 1] + 2 * v + shift[i + 1]) / 4));
    return xz.map((v, k) => {
      const i = k >> 1;
      const [fx, fz] = heading(i);
      return v + shift[i] * (k % 2 ? fx : -fz);
    });
  }
}
