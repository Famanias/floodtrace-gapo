import type { Ground } from '../src/geo/ground';
import type { RoadIndex } from './roadNetwork';
import type { VegetationTile } from './vegetation';

const STRIDE = 6;
/** Trunks keep this far from the edge of a road, in metres. */
const ROADSIDE_M = 1;

/** Stand every tree on the drawn ground, and drop those that would grow in a river or on a road. */
export function settleTrees(
  tiles: VegetationTile[],
  instances: Float32Array,
  ground: Ground,
  roads?: RoadIndex,
): { tiles: VegetationTile[]; instances: Float32Array } {
  const out = new Float32Array(instances.length);
  let kept = 0;
  const settled = tiles.map((tile) => {
    const start = kept;
    for (let i = tile.start; i < tile.start + tile.count; i++) {
      const x = instances[i * STRIDE];
      const z = instances[i * STRIDE + 2];
      if (ground.channelAt(x, z) > 0) continue;
      if (roads && roads.edgeDistance(x, z) < ROADSIDE_M) continue;
      out.set(instances.subarray(i * STRIDE, (i + 1) * STRIDE), kept * STRIDE);
      out[kept * STRIDE + 1] = ground.sample(x, z);
      kept++;
    }
    return { ...tile, start, count: kept - start };
  });
  return { tiles: settled, instances: out.slice(0, kept * STRIDE) };
}
