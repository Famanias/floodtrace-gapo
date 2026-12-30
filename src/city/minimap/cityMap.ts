import type { Ground } from '../../geo/ground';
import { sceneToGrid } from '../../geo/grid';
import { lngLatToScene, type LngLat } from '../../geo/projection';
import type { Footprint } from '../buildingData';
import type { RoadClass, RoadLine } from '../roadNetwork';

/** The flat map of the city, drawn from the same data as the 3D view, north up. */

export interface MapArea {
  /** Scene position of the middle. */
  x: number;
  z: number;
  /** Metres per CSS pixel. */
  scale: number;
  /** Size in CSS pixels. */
  width: number;
  height: number;
  /** Leave out the names, where there is no room for them. */
  nameless?: boolean;
}

export interface MapLabel { name: string; kind: 'landmark' | 'barangay' | 'river' | 'peak'; x: number; z: number }
export interface MapRiver { points: Array<[number, number]>; small: boolean }

type Rgb = readonly [number, number, number];
const WATER: Rgb = [146, 197, 232];
const LAND: Rgb = [240, 237, 230];
/** Past the edge of the data. */
const NOTHING: Rgb = [214, 217, 220];
/** ESA WorldCover classes. Everything else is plain land. */
const COVER: Record<number, Rgb> = {
  10: [196, 222, 184], 20: [213, 228, 196], 30: [222, 233, 205], 40: [232, 235, 205], 90: [200, 224, 204], 95: [188, 218, 190],
};
const ROADS: ReadonlyArray<{ roadClass: RoadClass; fill: string; edge: string; minPx: number; maxScale: number }> = [
  { roadClass: 'local', fill: '#ffffff', edge: '#cfcac0', minPx: 1, maxScale: 9 },
  { roadClass: 'minor', fill: '#ffffff', edge: '#bdb7aa', minPx: 1.8, maxScale: 30 },
  { roadClass: 'major', fill: '#fbd873', edge: '#d79f2e', minPx: 2.6, maxScale: Infinity },
];
const LABELS = {
  landmark: { font: '600 12px', color: '#a8322a', maxScale: 14 },
  barangay: { font: '600 12px', color: '#4d5560', maxScale: 20 },
  river: { font: 'italic 12px', color: '#2a6a9c', maxScale: 14 },
  peak: { font: '11px', color: '#55704a', maxScale: 24 },
} as const;
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
/** Buildings are kept by squares of this size, so that only those in view are drawn. */
const CELL_M = 500;
const BUILDINGS_MAX_SCALE = 3;
const BUILDINGS_PER_PATH = 40;
const ROAD_NAMES_MAX_SCALE = 5;
/** Farther out than this the river lines show the rivers, because they are thinner than a pixel. */
const RIVER_BEDS_MAX_SCALE = 8;
/** The ground is worked out for one in this many pixels each way. */
const GROUND_STEP = 1.5;

interface Road { line: RoadLine; box: [x0: number, z0: number, x1: number, z1: number] }

const boxOf = (points: ReadonlyArray<readonly [number, number]>): Road['box'] => {
  const box: Road['box'] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, z] of points) {
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], z);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], z);
  }
  return box;
};

/** The middle of a line and its direction there, over the given length. Undefined where it is too short or too bent for a name. */
export function straightMiddle(points: ReadonlyArray<readonly [number, number]>, length: number): { x: number; z: number; angle: number } | undefined {
  const steps = [0];
  for (let i = 1; i < points.length; i++) steps.push(steps[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]));
  const total = steps[steps.length - 1]!;
  if (total < length) return undefined;
  const at = (s: number): [number, number] => {
    let i = 1;
    while (i < points.length - 1 && steps[i]! < s) i++;
    const share = (s - steps[i - 1]!) / (steps[i]! - steps[i - 1]! || 1);
    const [a, b] = [points[i - 1]!, points[i]!];
    return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
  };
  const from = at((total - length) / 2);
  const to = at((total + length) / 2);
  if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 0.97 * length) return undefined;
  let angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  // Never upside down.
  if (angle > Math.PI / 2) angle -= Math.PI;
  else if (angle <= -Math.PI / 2) angle += Math.PI;
  return { x: (from[0] + to[0]) / 2, z: (from[1] + to[1]) / 2, angle };
}

/** Read the river lines and the place names. Broken entries are left out, since the map works without them. */
export function readRivers(raw: unknown): MapRiver[] {
  const features = (raw as { features?: Array<{ geometry?: { type?: string; coordinates?: LngLat[] }; properties?: { kind?: string } }> }).features ?? [];
  return features.flatMap(({ geometry, properties }) => (geometry?.type === 'LineString' && geometry.coordinates
    ? [{ small: properties?.kind !== 'river', points: geometry.coordinates.map((p): [number, number] => { const [x, , z] = lngLatToScene(p); return [x, z]; }) }]
    : []));
}

export function readLabels(raw: unknown): MapLabel[] {
  return (raw as Array<{ kind: string; name: string; lngLat: LngLat }>).flatMap(({ kind, name, lngLat }) => {
    if (!name || (kind !== 'barangay' && kind !== 'river' && kind !== 'peak')) return [];
    const [x, , z] = lngLatToScene(lngLat);
    return [{ name, kind, x, z }];
  });
}

export class CityMap {
  /** Goes up whenever the map has more to show, so that pictures of it know they are old. */
  version = 0;
  private readonly tint: Uint8Array;
  private readonly roads: Road[];
  private rivers: MapRiver[] = [];
  private labels: MapLabel[] = [];
  private landmarks: MapLabel[] = [];
  /** Rings of x and z one after another, each closed by NaN. */
  private readonly buildings = new Map<string, Float32Array[]>();
  private readonly groundCanvas = document.createElement('canvas');

  constructor(private readonly ground: Ground, landcover: Uint8Array | undefined, private readonly sea: Uint8Array | undefined, roads: readonly RoadLine[]) {
    this.roads = roads.map((line) => ({ line, box: boxOf(line.points) }));
    this.tint = this.paintLand(landcover);
  }

  setRivers(rivers: MapRiver[]): void { this.rivers = rivers; this.version += 1; }
  setLabels(labels: MapLabel[]): void { this.labels = labels; this.version += 1; }
  setLandmarks(landmarks: MapLabel[]): void { this.landmarks = landmarks; this.version += 1; }

  addBuildings(footprints: Iterable<Pick<Footprint, 'outer'>>): void {
    const cells = new Map<string, Float32Array[]>();
    for (const { outer } of footprints) {
      const key = `${Math.floor(outer[0]! / CELL_M)}_${Math.floor(outer[1]! / CELL_M)}`;
      const cell = cells.get(key);
      if (cell) cell.push(outer);
      else cells.set(key, [outer]);
    }
    // Copied, so that the map does not keep the whole downloaded file in memory.
    for (const [key, rings] of cells) {
      const packed = new Float32Array(rings.reduce((sum, ring) => sum + ring.length + 2, 0));
      let at = 0;
      for (const ring of rings) {
        packed.set(ring, at);
        at += ring.length;
        packed.fill(Number.NaN, at, (at += 2));
      }
      const known = this.buildings.get(key);
      if (known) known.push(packed);
      else this.buildings.set(key, [packed]);
    }
    this.version += 1;
  }

  /** The nearest middle and scale that show nothing past the edge of the mapped land and sea. */
  fit(x: number, z: number, scale: number, width: number, height: number): { x: number; z: number; scale: number } {
    const { grid } = this.ground;
    const across = grid.width * grid.cellSize;
    const down = grid.height * grid.cellSize;
    const west = grid.west - grid.originE;
    const north = grid.originN - grid.north;
    const fitted = Math.min(scale, across / width, down / height);
    const halfW = (width * fitted) / 2;
    const halfH = (height * fitted) / 2;
    return {
      x: Math.min(west + across - halfW, Math.max(west + halfW, x)),
      z: Math.min(north + down - halfH, Math.max(north + halfH, z)),
      scale: fitted,
    };
  }

  paint(ctx: CanvasRenderingContext2D, area: MapArea, pixelRatio: number): void {
    const { width, height, scale } = area;
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    this.paintGround(ctx, area);
    const px = (x: number) => (x - area.x) / scale + width / 2;
    const py = (z: number) => (z - area.z) / scale + height / 2;
    const halfW = (width / 2) * scale;
    const halfH = (height / 2) * scale;
    const view: Road['box'] = [area.x - halfW, area.z - halfH, area.x + halfW, area.z + halfH];
    const inView = (box: Road['box']) => box[0] < view[2] && box[2] > view[0] && box[1] < view[3] && box[3] > view[1];
    const trace = (points: ReadonlyArray<readonly [number, number]>) => points.forEach(([x, z], i) => (i ? ctx.lineTo(px(x), py(z)) : ctx.moveTo(px(x), py(z))));

    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.strokeStyle = `rgb(${WATER.join()})`;
    for (const small of [true, false]) {
      if (small && scale > 12) continue;
      ctx.lineWidth = Math.max(small ? 1 : 1.8, (small ? 3 : 7) / scale);
      ctx.beginPath();
      for (const river of this.rivers) if (river.small === small) trace(river.points);
      ctx.stroke();
    }

    if (scale <= BUILDINGS_MAX_SCALE) {
      ctx.fillStyle = '#d8d1c4';
      ctx.strokeStyle = '#bdb4a4';
      ctx.lineWidth = 0.6;
      const flush = () => {
        ctx.fill();
        if (scale < 1.6) ctx.stroke();
        ctx.beginPath();
      };
      ctx.beginPath();
      let count = 0;
      // One square more on the west and north, because a building is kept in the square of its first corner.
      for (let c = Math.floor(view[0] / CELL_M) - 1; c <= view[2] / CELL_M + 1; c++) {
        for (let r = Math.floor(view[1] / CELL_M) - 1; r <= view[3] / CELL_M + 1; r++) {
          for (const rings of this.buildings.get(`${c}_${r}`) ?? []) {
            let start = true;
            for (let i = 0; i < rings.length; i += 2) {
              if (Number.isNaN(rings[i])) {
                ctx.closePath();
                start = true;
                // One path with every building in it takes seconds to fill.
                if (++count % BUILDINGS_PER_PATH === 0) flush();
                continue;
              }
              if (start) ctx.moveTo(px(rings[i]!), py(rings[i + 1]!));
              else ctx.lineTo(px(rings[i]!), py(rings[i + 1]!));
              start = false;
            }
          }
        }
      }
      flush();
    }

    const roads = this.roads.filter(({ box }) => inView(box));
    for (const style of ROADS) {
      if (scale > style.maxScale) continue;
      const lines = roads.filter(({ line }) => line.roadClass === style.roadClass);
      const widthOf = ({ line }: Road) => Math.max(style.minPx, (2 * line.halfWidth) / scale);
      // All the edges come first, so that no edge crosses a junction.
      if (scale < 9) {
        ctx.strokeStyle = style.edge;
        for (const road of lines) { ctx.lineWidth = widthOf(road) + 1.4; ctx.beginPath(); trace(road.line.points); ctx.stroke(); }
      }
      ctx.strokeStyle = scale < 9 || style.roadClass === 'major' ? style.fill : style.edge;
      for (const road of lines) { ctx.lineWidth = widthOf(road); ctx.beginPath(); trace(road.line.points); ctx.stroke(); }
    }

    this.paintNames(ctx, area, roads, px, py);
  }

  private paintNames(ctx: CanvasRenderingContext2D, { width, height, scale, nameless }: MapArea, roads: Road[], px: (x: number) => number, py: (z: number) => number): void {
    const taken: Array<[x: number, y: number, halfW: number, halfH: number]> = [];
    const free = (x: number, y: number, halfW: number, halfH: number) => {
      if (taken.some((t) => Math.abs(t[0] - x) < t[2] + halfW && Math.abs(t[1] - y) < t[3] + halfH)) return false;
      taken.push([x, y, halfW, halfH]);
      return true;
    };
    const write = (text: string, x: number, y: number, color: string) => {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 3;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
    };
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const shown = [...this.landmarks, ...this.labels]
      .map((label) => ({ ...label, px: px(label.x), py: py(label.z) }))
      .filter((label) => scale <= LABELS[label.kind].maxScale && label.px > -80 && label.py > -20 && label.px < width + 80 && label.py < height + 20);
    for (const label of shown) {
      if (label.kind !== 'landmark') continue;
      taken.push([label.px, label.py, 6, 6]);
      ctx.beginPath();
      ctx.arc(label.px, label.py, 4.5, 0, 2 * Math.PI);
      ctx.fillStyle = '#d8453a';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    if (nameless) return;
    for (const label of shown) {
      const style = LABELS[label.kind];
      ctx.font = `${style.font} ${FONT}`;
      const y = label.kind === 'landmark' ? label.py + 14 : label.py;
      if (free(label.px, y, ctx.measureText(label.name).width / 2 + 3, 7)) write(label.name, label.px, y, style.color);
    }

    if (scale > ROAD_NAMES_MAX_SCALE) return;
    ctx.font = `11px ${FONT}`;
    const named = new Map<string, Array<[number, number]>>();
    for (const { line } of roads) {
      if (!line.name || (line.roadClass === 'local' && scale > 1.6)) continue;
      const textWidth = ctx.measureText(line.name).width;
      const middle = straightMiddle(line.points, (textWidth + 6) * scale);
      if (!middle) continue;
      const x = px(middle.x);
      const y = py(middle.z);
      if (x < 0 || y < 0 || x > width || y > height) continue;
      const others = named.get(line.name) ?? [];
      if (others.some(([ox, oy]) => Math.hypot(ox - x, oy - y) < 260)) continue;
      const halfW = (textWidth / 2) * Math.abs(Math.cos(middle.angle)) + 6;
      const halfH = (textWidth / 2) * Math.abs(Math.sin(middle.angle)) + 6;
      if (!free(x, y, halfW, halfH)) continue;
      named.set(line.name, [...others, [x, y]]);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(middle.angle);
      write(line.name, 0, 0, '#5b5140');
      ctx.restore();
    }
  }

  /** Colors of the 30 m land squares, with the hills shaded by a light from the north-west. */
  private paintLand(landcover: Uint8Array | undefined): Uint8Array {
    const { grid: { width, height, cellSize }, heights } = this.ground;
    const tint = new Uint8Array(width * height * 3);
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const i = row * width + col;
        const east = heights[i + (col < width - 1 ? 1 : 0)]! - heights[i - (col > 0 ? 1 : 0)]!;
        const south = heights[i + (row < height - 1 ? width : 0)]! - heights[i - (row > 0 ? width : 0)]!;
        const light = Math.min(1.06, Math.max(0.78, 1 + (0.22 * (east + south)) / (2 * cellSize)));
        const color = COVER[landcover?.[i] ?? 0] ?? LAND;
        for (let k = 0; k < 3; k++) tint[3 * i + k] = Math.min(255, color[k]! * light);
      }
    }
    return tint;
  }

  private paintGround(ctx: CanvasRenderingContext2D, { x, z, scale, width, height }: MapArea): void {
    const { grid, sample, channelAt, city } = this.ground;
    const { tint, sea } = this;
    const across = Math.ceil(width / GROUND_STEP);
    const down = Math.ceil(height / GROUND_STEP);
    const step = GROUND_STEP * scale;
    const image = new ImageData(across, down);
    const bed = scale <= RIVER_BEDS_MAX_SCALE ? city?.header.bedMask : undefined;
    const x0 = x - (width / 2) * scale + step / 2;
    const z0 = z - (height / 2) * scale + step / 2;
    for (let j = 0; j < down; j++) {
      const sceneZ = z0 + j * step;
      for (let i = 0; i < across; i++) {
        const sceneX = x0 + i * step;
        const at = sceneToGrid(grid, sceneX, sceneZ);
        const o = 4 * (j * across + i);
        image.data[o + 3] = 255;
        if (at.col < -0.5 || at.row < -0.5 || at.col > grid.width - 0.5 || at.row > grid.height - 0.5) {
          image.data.set(NOTHING, o);
          continue;
        }
        const col = Math.min(grid.width - 1.001, Math.max(0, at.col));
        const row = Math.min(grid.height - 1.001, Math.max(0, at.row));
        const c = Math.floor(col);
        const r = Math.floor(row);
        const fx = col - c;
        const fz = row - r;
        const a = r * grid.width + c;
        const b = a + grid.width;
        let water = 0;
        if (!sea || sea[a] || sea[a + 1] || sea[b] || sea[b + 1]) water = 0.5 - sample(sceneX, sceneZ) / 0.6;
        if (bed !== undefined && water < 1) water = Math.max(water, (channelAt(sceneX, sceneZ) - bed + 30) / 40);
        water = Math.min(1, Math.max(0, water));
        for (let k = 0; k < 3; k++) {
          const land = (tint[3 * a + k]! * (1 - fx) + tint[3 * a + 3 + k]! * fx) * (1 - fz) + (tint[3 * b + k]! * (1 - fx) + tint[3 * b + 3 + k]! * fx) * fz;
          image.data[o + k] = land + (WATER[k]! - land) * water;
        }
      }
    }
    this.groundCanvas.width = across;
    this.groundCanvas.height = down;
    this.groundCanvas.getContext('2d')!.putImageData(image, 0, 0);
    ctx.drawImage(this.groundCanvas, 0, 0, across * GROUND_STEP, down * GROUND_STEP);
  }
}
