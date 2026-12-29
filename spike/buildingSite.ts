/** Answers what stands around a building: how far the road is, whether a neighbor covers a point and where water is. */
import type { Footprint } from './buildingData';
import { OPEN_SITE, type Site } from './buildingPlan';

/** About the size of a house, so that most footprints touch one to four squares and a square holds few of them. */
const SQUARE_M = 12;
/** Squares share this many lists. Squares that meet in one list are told apart by the bounding boxes. */
const LISTS = 1 << 17;

const listOf = (column: number, row: number): number => ((Math.imul(column, 73856093) ^ Math.imul(row, 19349663)) >>> 0) & (LISTS - 1);
const square = (value: number): number => Math.floor(value / SQUARE_M);

/** Same rule as insideRing, for the flat [x0, z0, x1, z1, ...] rings of the footprints. */
function insideFlatRing(x: number, z: number, ring: Float32Array): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const az = ring[i + 1]!;
    const bz = ring[j + 1]!;
    if (az > z !== bz > z && x < ((ring[j]! - ring[i]!) * (z - az)) / (bz - az) + ring[i]!) inside = !inside;
  }
  return inside;
}

export function createSite(
  footprints: readonly Footprint[], roads?: { edgeDistance(x: number, z: number): number }, water: Site['water'] = OPEN_SITE.water,
): Site {
  // Smallest and largest x and z of each footprint.
  const boxes = new Float32Array(footprints.length * 4);
  footprints.forEach(({ outer }, i) => {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let k = 0; k < outer.length; k += 2) {
      const x = outer[k]!;
      const z = outer[k + 1]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    boxes[4 * i] = minX;
    boxes[4 * i + 1] = minZ;
    boxes[4 * i + 2] = maxX;
    boxes[4 * i + 3] = maxZ;
  });
  const eachList = (visit: (list: number, footprint: number) => void): void => {
    for (let i = 0; i < footprints.length; i++) {
      const lastColumn = square(boxes[4 * i + 2]!);
      const lastRow = square(boxes[4 * i + 3]!);
      for (let column = square(boxes[4 * i]!); column <= lastColumn; column++) {
        for (let row = square(boxes[4 * i + 1]!); row <= lastRow; row++) visit(listOf(column, row), i);
      }
    }
  };

  // All lists lie one after the other in `members`; list n runs from starts[n] to starts[n + 1].
  const starts = new Uint32Array(LISTS + 1);
  eachList((list) => { starts[list + 1]!++; });
  for (let n = 0; n < LISTS; n++) starts[n + 1]! += starts[n]!;
  const members = new Uint32Array(starts[LISTS]!);
  const filled = starts.slice(0, LISTS);
  eachList((list, footprint) => { members[filled[list]!++] = footprint; });

  return {
    water,
    roadDistance: roads ? (x, z) => roads.edgeDistance(x, z) : OPEN_SITE.roadDistance,
    occupied(x, z, id) {
      const list = listOf(square(x), square(z));
      for (let k = starts[list]!; k < starts[list + 1]!; k++) {
        const i = members[k]!;
        const box = 4 * i;
        if (x < boxes[box]! || x > boxes[box + 2]! || z < boxes[box + 1]! || z > boxes[box + 3]!) continue;
        const footprint = footprints[i]!;
        if (footprint.id !== id && insideFlatRing(x, z, footprint.outer) && !footprint.holes.some((hole) => insideFlatRing(x, z, hole))) return true;
      }
      return false;
    },
  };
}
