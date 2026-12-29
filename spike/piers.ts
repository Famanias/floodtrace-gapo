import * as THREE from 'three';
import { fetchData } from '../src/data/fetchData';
import type { Ground } from '../src/geo/ground';
import { lngLatToScene } from '../src/geo/projection';
import { BEHIND_ROADS } from './ground';
import { findRoadHeights } from './roadDecks';
import { roadStations, type RoadLine } from './roadNetwork';

/** Outline of a pier in scene metres: the outer ring, then any holes. */
export type PierShape = THREE.Vector2[][];

/** Lowest deck, above mean sea level. Houses over water stand as high, see PIER_FLOOR_M in buildingPlan.ts. */
const DECK_M = 1.6;
const SLAB_M = 0.35;
/** How far the ground under a deck counts. Where the shore rises more, the deck ends in the slope. */
const SHORE_REACH_M = 1;
const POST_GAP_M = 6;
const POST_M = 0.35;
const BURIED_M = 0.5;

function inside([outer]: PierShape, x: number, z: number): boolean {
  let odd = false;
  outer.forEach((a, i) => {
    const b = outer[(i + 1) % outer.length];
    if (a.y > z !== b.y > z && x < a.x + ((z - a.y) / (b.y - a.y)) * (b.x - a.x)) odd = !odd;
  });
  return odd;
}

/** Lowest point of the roads that run along a pier. Its deck lies just under them. */
function roadOver(shape: PierShape, lines: RoadLine[], ground: Ground): number | undefined {
  const heights = findRoadHeights(lines, ground);
  const box = new THREE.Box2().setFromPoints(shape[0]);
  const over = lines.flatMap((line, id) => {
    const near = line.points.some(([x, z], i) => i > 0 && box.intersectsBox(new THREE.Box2().setFromPoints([new THREE.Vector2(x, z), new THREE.Vector2(...line.points[i - 1])])));
    return near ? roadStations(line, ground, heights[id]).filter(({ x, z }) => inside(shape, x, z)).map(({ center }) => center) : [];
  });
  return over.length ? Math.min(...over) : undefined;
}

/** The outlines are mapped. Deck height, posts and material are guesses. */
export function pierGeometry(shapes: PierShape[], ground: Ground, lines: RoadLine[] = []): THREE.BufferGeometry {
  const positions: number[] = [];
  const face = (...points: Array<readonly [number, number, number]>) => {
    for (let i = 1; i + 1 < points.length; i++) positions.push(...points[0], ...points[i], ...points[i + 1]);
  };
  const wall = (ax: number, az: number, bx: number, bz: number, top: number, bottomA: number, bottomB = bottomA) =>
    face([ax, bottomA, az], [bx, bottomB, bz], [bx, top, bz], [ax, top, az]);

  for (const rings of shapes) {
    const [outer, ...holes] = rings.map((ring, i) => (THREE.ShapeUtils.isClockWise(ring) === (i === 0) ? [...ring].reverse() : ring));
    const under = outer.map(({ x, y }) => ground.sample(x, y)).filter((y) => y < DECK_M + SHORE_REACH_M);
    const top = roadOver(rings, lines, ground) ?? Math.max(DECK_M, ...under.map((y) => y + 0.1));
    const all = [outer, ...holes].flat();
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(outer, holes).map((t) => t.map((i) => all[i]))) {
      face([a.x, top, a.y], [c.x, top, c.y], [b.x, top, b.y]);
      face([a.x, top - SLAB_M, a.y], [b.x, top - SLAB_M, b.y], [c.x, top - SLAB_M, c.y]);
    }
    for (const ring of [outer, ...holes]) {
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length];
        wall(b.x, b.y, a.x, a.y, top, top - SLAB_M);
        // Posts along the edge, a little inside it.
        const length = a.distanceTo(b);
        const count = Math.max(1, Math.round(length / POST_GAP_M));
        const [dx, dz] = [(b.x - a.x) / length, (b.y - a.y) / length];
        for (let k = 0; k < count; k++) {
          const s = ((k + 0.5) / count) * length;
          const [x, z] = [a.x + dx * s - dz * POST_M, a.y + dz * s + dx * POST_M];
          const foot = ground.sample(x, z);
          if (foot > top - SLAB_M) continue;
          const h = POST_M / 2;
          const corners = [[x - h, z - h], [x - h, z + h], [x + h, z + h], [x + h, z - h]];
          corners.forEach(([px, pz], j) => {
            const [qx, qz] = corners[(j + 1) % 4];
            wall(px, pz, qx, qz, top - SLAB_M, foot - BURIED_M);
          });
        }
      });
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function toPierShapes(data: { features: Array<{ geometry: { coordinates: number[][][] } }> }): PierShape[] {
  return data.features.map(({ geometry }) => geometry.coordinates.map((ring) =>
    ring.slice(0, -1).map(([lng, lat]) => {
      const [x, , z] = lngLatToScene([lng, lat]);
      return new THREE.Vector2(x, z);
    })));
}

/** Piers that stand over water. The city also works without them. */
export async function loadPiers(ground: Ground, lines: RoadLine[]): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = 'piers';
  try {
    const response = await fetchData('osm/piers.geojson');
    if (!response.ok) throw new Error(`piers GeoJSON ${response.status}`);
    const mesh = new THREE.Mesh(
      pierGeometry(toPierShapes(await response.json()), ground, lines),
      new THREE.MeshStandardMaterial({ color: 0x9a958a, roughness: 0.95, metalness: 0, ...BEHIND_ROADS }),
    );
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  } catch (error) {
    console.warn('piers are not drawn', error);
  }
  return group;
}
