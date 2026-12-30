/** Steps large buildings down steep hills, as they are built in the city, instead of drawing one tall block on a bare base. */
import type { Footprint } from './buildingData';
import { distance, lerp2, ringArea, splitIntoQuads, type GroundSampler, type Quad, type Vec2 } from './buildingMesh';

/** A part stays whole when the ground under it rises less than this. */
const STEP_M = 4;
/** Parts are not cut narrower than this. */
const MIN_DEPTH_M = 4.5;
const MAX_CUTS = 6;
/** Larger halls and malls stand on ground that was levelled for them, so they keep one floor and are cut into the hill. */
const LEVELLED_M2 = 1500;

/** Rise of the ground from the lowest to the highest point under the walls. */
function rise(ring: readonly Vec2[], ground: GroundSampler): number {
  let low = Infinity;
  let high = -Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const steps = Math.max(1, Math.ceil(distance(a, b) / 4));
    for (let k = 0; k < steps; k++) {
      const y = ground(...lerp2(a, b, k / steps));
      if (y < low) low = y;
      if (y > high) high = y;
    }
  });
  return high - low;
}

/** Halve a wing across its slope until the ground under each part is nearly level. */
function cut(q: Quad, ground: GroundSampler, left: number, out: Quad[]): void {
  if (left === 0 || rise(q, ground) <= STEP_M) {
    out.push(q);
    return;
  }
  const middles = q.map((a, i) => lerp2(a, q[(i + 1) % 4]!, 0.5));
  // Along the sides 0-1 and 2-3, and along the two others.
  const options = [0, 1].map((side) => ({
    side,
    length: Math.min(distance(q[side]!, q[side + 1]!), distance(q[side + 2]!, q[(side + 3) % 4]!)),
    drop: Math.abs(ground(...middles[(side + 1) % 4]!) - ground(...middles[(side + 3) % 4]!)),
  })).filter(({ length }) => length >= 2 * MIN_DEPTH_M);
  const best = options.sort((a, b) => b.drop - a.drop)[0];
  if (!best) {
    out.push(q);
    return;
  }
  const [a, b, c, d] = [0, 1, 2, 3].map((k) => q[(best.side + k) % 4]!) as unknown as Quad;
  const [m, n] = [lerp2(a, b, 0.5), lerp2(c, d, 0.5)];
  cut([a, m, n, d], ground, left - 1, out);
  cut([m, b, c, n], ground, left - 1, out);
}

/** The footprint as one or more parts, each on nearly level ground. Shapes that do not divide into plain wings stay whole. */
export function terraces(footprint: Footprint, ground: GroundSampler, water?: (x: number, z: number) => number): Footprint[] {
  const { outer, holes, kind } = footprint;
  if (holes.length > 0 || kind === 'canopy' || kind === 'tank') return [footprint];
  const ring: Vec2[] = [];
  for (let i = 0; i < outer.length; i += 2) ring.push([outer[i]!, outer[i + 1]!]);
  if (ringArea(ring) > LEVELLED_M2 || rise(ring, ground) <= STEP_M || (water && ring.some((p) => water(...p) >= 1))) return [footprint];
  const parts: Quad[] = [];
  for (const wing of splitIntoQuads(ring) ?? []) cut(wing, ground, MAX_CUTS, parts);
  if (parts.length < 2) return [footprint];
  const whole = { outer, areaM2: ringArea(ring) };
  return parts.map((part) => ({ ...footprint, outer: Float32Array.from(part.flat()), whole }));
}
