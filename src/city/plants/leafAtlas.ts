import { createRandom } from './random';

/**
 * Leaves, fronds, grass and bark, painted in code. Nothing here is a photo.
 *
 * All pictures share one square texture of 4 by 4 cells. Red, green and blue multiply the plant's own colour, and alpha
 * is where the leaf is. Rows run upwards, the way the graphics card counts them, so twigs grow from the bottom of a cell.
 */
export const ATLAS_CELLS = 4;

export const LEAF_CELL = {
  /** A twig of broad leaves: mango, narra, and most forest trees. */
  sprig: 0,
  /** Feathered twigs of tiny leaflets: rain tree and flame tree. */
  feather: 1,
  /** A thick mass of leaves, for cards that stand for many twigs. */
  mass: 2,
  /** A rosette of big rounded leaves: talisay. */
  rosette: 3,
  /** A coconut frond along the cell, stalk to the left. */
  frond: 4,
  /** A banana leaf along the cell, stalk to the left. */
  banana: 5,
  /** Narrow hanging leaves: bamboo. */
  bamboo: 6,
  /** Short grass. */
  grass: 7,
  /** Tall cogon grass with pale plumes. */
  cogon: 8,
  /** Papery flowers with a few leaves: bougainvillea and flame tree. */
  flowers: 9,
  /** Bark, without gaps. */
  bark: 10,
  /** Large leaves on stalks: gabi and other undergrowth. */
  taro: 11,
} as const;
export type LeafCell = (typeof LEAF_CELL)[keyof typeof LEAF_CELL];

type Rgb = readonly [number, number, number];

const EMPTY_SHADE = 0.62;
const TWIG: Rgb = [0.62, 0.42, 0.26];

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/** One cell to paint on. Positions run from 0 to 1, with 0, 0 at the bottom left. */
class Cell {
  readonly rgb: Float32Array;
  readonly alpha: Float32Array;

  constructor(readonly size: number) {
    this.rgb = new Float32Array(size * size * 3).fill(EMPTY_SHADE);
    this.alpha = new Float32Array(size * size);
  }

  private blend(i: number, color: Rgb, shade: number, cover: number): void {
    const under = this.alpha[i]!;
    for (let k = 0; k < 3; k++) {
      const at = i * 3 + k;
      // Colour runs a little past the edge, so that smaller copies of the picture have no pale rim.
      this.rgb[at] = under > 0 || cover >= 1 ? this.rgb[at]! * (1 - cover) + color[k]! * shade * cover : color[k]! * shade;
    }
    this.alpha[i] = Math.max(under, cover);
  }

  /** Visit the pixels of a shape that lies along a line, in its own directions: along (0 to 1) and across, in cells. */
  private along(
    x: number, y: number, angle: number, length: number, reach: number,
    paint: (i: number, along: number, across: number) => void,
  ): void {
    const { size } = this;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const endX = x + dx * length;
    const endY = y + dy * length;
    const pad = reach + 2 / size;
    const from = (a: number, b: number) => Math.max(0, Math.floor((Math.min(a, b) - pad) * size));
    const to = (a: number, b: number) => Math.min(size - 1, Math.ceil((Math.max(a, b) + pad) * size));
    for (let row = from(y, endY); row <= to(y, endY); row++) {
      for (let col = from(x, endX); col <= to(x, endX); col++) {
        const px = (col + 0.5) / size - x;
        const py = (row + 0.5) / size - y;
        paint(row * size + col, (px * dx + py * dy) / length, px * -dy + py * dx);
      }
    }
  }

  /** A pointed leaf with a pale midrib and one half lighter than the other. `widest` is where it is broadest. */
  leaf(x: number, y: number, angle: number, length: number, width: number, shade: number, color: Rgb = [1, 1, 1], widest = 0.42): void {
    const power = Math.log(0.5) / Math.log(widest);
    this.along(x, y, angle, length, width / 2, (i, t, across) => {
      if (t < -0.02 || t > 1.02) return;
      const half = (width / 2) * Math.sin(Math.PI * clamp01(t) ** power) ** 0.75;
      const cover = clamp01((half - Math.abs(across)) * this.size + 0.5);
      if (cover <= 0) return;
      const rib = Math.exp(-((across * this.size) ** 2) / 1.6) * 0.16;
      const side = across > 0 ? 0.07 : -0.05;
      const vein = Math.sin((t * 9 + (Math.abs(across) / width) * 5) * Math.PI) * 0.025;
      this.blend(i, color, shade * (0.94 + side + rib + vein + t * 0.08), cover);
    });
  }

  stroke(x0: number, y0: number, x1: number, y1: number, width: number, color: Rgb, shade = 1): void {
    const length = Math.hypot(x1 - x0, y1 - y0);
    this.along(x0, y0, Math.atan2(y1 - y0, x1 - x0), length, width, (i, t, across) => {
      if (t < 0 || t > 1) return;
      const cover = clamp01(((width * (1 - 0.5 * t)) / 2 - Math.abs(across)) * this.size + 0.5);
      if (cover > 0) this.blend(i, color, shade, cover);
    });
  }

  /** A curved blade of grass that bends sideways towards its tip. */
  blade(x: number, height: number, bend: number, width: number, shade: number, color: Rgb = [1, 1, 1]): void {
    const { size } = this;
    for (let row = 0; row < Math.min(size, Math.ceil(height * size)); row++) {
      const t = (row + 0.5) / size / height;
      const center = x + bend * t * t;
      const half = (width / 2) * (1 - t) ** 0.6;
      for (let col = Math.max(0, Math.floor((center - half) * size - 1)); col <= Math.min(size - 1, Math.ceil((center + half) * size + 1)); col++) {
        const cover = clamp01((half - Math.abs((col + 0.5) / size - center)) * size + 0.5);
        if (cover > 0) this.blend(row * size + col, color, shade * (0.55 + 0.5 * t), cover);
      }
    }
  }

  fill(paint: (u: number, v: number) => Rgb): void {
    const { size } = this;
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const i = row * size + col;
        this.rgb.set(paint((col + 0.5) / size, (row + 0.5) / size), i * 3);
        this.alpha[i] = 1;
      }
    }
  }
}

/** Leaves of one twig, or of a few that spread like a fan. Many small leaves, each lit differently, read as foliage. */
function paintSprig(cell: Cell, random: () => number): void {
  const twigs = Array.from({ length: 9 }, (_, i) => {
    const angle = Math.PI / 2 + (((i * 0.618) % 1) - 0.5) * 2.3;
    const x = 0.5 + (random() - 0.5) * 0.12;
    const y = 0.06 + random() * 0.2;
    return { x, y, angle, length: 0.5 + random() * 0.16 - Math.abs(angle - Math.PI / 2) * 0.08 };
  });
  for (const { x, y, angle, length } of twigs) cell.stroke(x, y, x + Math.cos(angle) * length, y + Math.sin(angle) * length, 0.012, TWIG);
  const count = 170;
  for (let i = 0; i < count; i++) {
    const { x, y, angle, length } = twigs[i % twigs.length]!;
    const t = 0.2 + 0.85 * random();
    const turn = angle + (random() - 0.5) * 2.4;
    const light = random();
    cell.leaf(
      x + Math.cos(angle) * length * t + (random() - 0.5) * 0.1, y + Math.sin(angle) * length * t + (random() - 0.5) * 0.1,
      turn, 0.09 + random() * 0.05, 0.042 + random() * 0.012,
      (0.3 + 0.35 * (i / count) + 0.55 * light * light) * (0.7 + 0.4 * t), random() < 0.12 ? [1.1, 1.02, 0.7] : [1, 1, 1],
    );
  }
}

function paintFeather(cell: Cell, random: () => number): void {
  for (let i = 0; i < 15; i++) {
    const depth = i / 15;
    const angle = Math.PI / 2 + ((i * 0.618) % 1 - 0.5) * 2.5;
    const length = 0.42 + random() * 0.14;
    const x = 0.5 + (random() - 0.5) * 0.24;
    const y = 0.06 + random() * 0.32;
    const shade = 0.36 + depth * 0.55;
    cell.stroke(x, y, x + Math.cos(angle) * length, y + Math.sin(angle) * length, 0.008, TWIG);
    for (let k = 2; k < 17; k++) {
      const t = k / 17;
      for (const side of [-1, 1]) {
        cell.leaf(x + Math.cos(angle) * length * t, y + Math.sin(angle) * length * t, angle + side * 1.05, 0.085 * Math.sin(Math.PI * (0.25 + t * 0.6)), 0.03, shade + random() * 0.15);
      }
    }
  }
}

function paintMass(cell: Cell, random: () => number): void {
  const count = 300;
  for (let i = 0; i < count; i++) {
    const depth = i / count;
    const angle = random() * Math.PI * 2;
    // A ragged outline: the reach differs from one direction to the next.
    const reach = 0.36 + 0.05 * Math.sin(angle * 3 + 1) + 0.04 * Math.sin(angle * 7);
    const r = Math.sqrt(random()) * reach * (1.05 - depth * 0.15);
    const turn = angle + (random() - 0.5) * 2.4;
    const x = 0.5 + Math.cos(angle) * r - Math.cos(turn) * 0.05;
    const y = 0.5 + Math.sin(angle) * r - Math.sin(turn) * 0.05;
    cell.leaf(x, y, turn, 0.09 + random() * 0.05, 0.045 + random() * 0.015, 0.26 + depth * 0.4 + (y - 0.5) * 0.3 + random() ** 2 * 0.55, random() < 0.1 ? [1.1, 1.02, 0.7] : [1, 1, 1]);
  }
}

function paintRosette(cell: Cell, random: () => number): void {
  for (let i = 0; i < 26; i++) {
    const depth = i / 26;
    const angle = i * 2.39996;
    const start = 0.02 + (1 - depth) * 0.07;
    cell.leaf(0.5 + Math.cos(angle) * start, 0.5 + Math.sin(angle) * start, angle, 0.41 - depth * 0.2, 0.19 - depth * 0.05, 0.42 + depth * 0.5 + random() * 0.18, random() < 0.05 ? [1.3, 0.85, 0.5] : [1, 1, 1], 0.66);
  }
}

function paintFrond(cell: Cell, random: () => number): void {
  const pairs = 46;
  for (let k = 0; k < pairs; k++) {
    const t = 0.05 + 0.85 * (k / pairs);
    const length = 0.5 * Math.min(1, 0.45 + t * 2.2) * Math.sqrt(Math.max(0.06, 1 - ((t - 0.35) / 0.56) ** 2));
    for (const side of [-1, 1]) {
      const angle = side * (1.05 - t * 0.45 + (random() - 0.5) * 0.14);
      cell.leaf(t, 0.5, angle, length, 0.02, 0.5 + random() * 0.55, random() < 0.06 ? [1.3, 1.05, 0.6] : [1, 1, 1], 0.3);
    }
  }
  cell.stroke(0, 0.5, 0.95, 0.5, 0.026, [1.15, 1.05, 0.7]);
}

function paintBanana(cell: Cell, random: () => number): void {
  const { size } = cell;
  // Wind tears the leaf between its side veins.
  const tears = Array.from({ length: 15 }, () => ({ t: 0.12 + random() * 0.8, side: random() < 0.5 ? -1 : 1, deep: 0.25 + random() * 0.6 }));
  cell.leaf(0.02, 0.5, 0, 0.97, 0.86, 0.9, [1, 1, 1], 0.45);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const i = row * size + col;
      if (cell.alpha[i]! <= 0) continue;
      const t = (col + 0.5) / size;
      const across = (row + 0.5) / size - 0.5;
      const vein = t - Math.abs(across) * 0.35;
      const stripe = 0.9 + 0.1 * Math.sin(vein * 150) + (Math.abs(across) < 0.018 ? 0.45 : 0);
      const edge = 1 - Math.max(0, Math.abs(across) - 0.3) * 1.2;
      for (let k = 0; k < 3; k++) cell.rgb[i * 3 + k]! *= stripe * edge;
      for (const tear of tears) {
        const reach = Math.abs(across) - 0.42 * (1 - tear.deep);
        if (Math.sign(across) === tear.side && reach > 0 && Math.abs(vein - tear.t) < reach * 0.045) cell.alpha[i] = 0;
      }
    }
  }
}

function paintBamboo(cell: Cell, random: () => number): void {
  for (let twig = 0; twig < 11; twig++) {
    const x0 = 0.5;
    const y0 = 0.95;
    const x1 = 0.08 + 0.84 * ((twig * 0.618) % 1);
    const y1 = 0.22 + random() * 0.45;
    cell.stroke(x0, y0, x1, y1, 0.008, [1, 0.95, 0.5]);
    const toward = Math.atan2(y1 - y0, x1 - x0);
    for (let k = 0; k < 11; k++) {
      const t = 0.3 + 0.7 * (k / 10);
      cell.leaf(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, toward + (random() - 0.5) * 1.7, 0.15 + random() * 0.08, 0.027, 0.55 + (twig / 11) * 0.3 + random() * 0.18, random() < 0.12 ? [1.3, 1.1, 0.6] : [1, 1, 1], 0.3);
    }
  }
}

function paintGrass(cell: Cell, random: () => number, blades: number, plumes: number): void {
  for (let i = 0; i < blades; i++) {
    const x = 0.2 + random() * 0.6;
    const bend = (x - 0.5) * 0.9 + (random() - 0.5) * 0.35;
    const color: Rgb = random() < 0.22 ? [1.45, 1.15, 0.75] : [1, 1, 1];
    cell.blade(x, 0.45 + random() * (plumes ? 0.35 : 0.5), bend, 0.03 + random() * 0.012, 0.6 + (i / blades) * 0.35, color);
  }
  for (let i = 0; i < plumes; i++) {
    const x = 0.28 + (0.44 * i) / Math.max(1, plumes - 1);
    const tip = 0.86 + random() * 0.1;
    const lean = (x - 0.5) * 0.7;
    cell.stroke(x, 0.1, x + lean * 0.7, tip - 0.2, 0.01, [1.4, 1.2, 0.8]);
    cell.leaf(x + lean * 0.7, tip - 0.22, Math.PI / 2 - lean * 0.6, 0.24, 0.05, 1, [2.2, 1.9, 1.8], 0.4);
  }
}

function paintFlowers(cell: Cell, random: () => number): void {
  for (let i = 0; i < 24; i++) {
    const angle = random() * Math.PI * 2;
    const r = Math.sqrt(random()) * 0.32;
    cell.leaf(0.5 + Math.cos(angle) * r, 0.5 + Math.sin(angle) * r, angle, 0.15, 0.07, 0.5 + random() * 0.2, [0.2, 0.75, 0.35]);
  }
  for (let i = 0; i < 60; i++) {
    const angle = random() * Math.PI * 2;
    const r = Math.sqrt(random()) * 0.38;
    const x = 0.5 + Math.cos(angle) * r;
    const y = 0.5 + Math.sin(angle) * r;
    const turn = random() * 2;
    for (let petal = 0; petal < 3; petal++) cell.leaf(x, y, turn + petal * 2.09, 0.075, 0.06, 0.68 + (i / 60) * 0.25 + random() * 0.1, [1, 1, 1], 0.6);
  }
}

function paintTaro(cell: Cell, random: () => number): void {
  for (let i = 0; i < 13; i++) {
    const angle = Math.PI / 2 + ((i * 0.618) % 1 - 0.5) * 2.5;
    const reach = 0.24 + 0.24 * random();
    const x = 0.5 + Math.cos(angle) * reach;
    const y = 0.04 + Math.sin(angle) * reach * 1.3;
    cell.stroke(0.5, 0.02, x, y, 0.014, [0.9, 1, 0.7], 0.7);
    cell.leaf(x - Math.cos(angle) * 0.06, y - Math.sin(angle) * 0.06, angle - (angle - Math.PI / 2) * 0.3, 0.32, 0.23, 0.52 + (i / 13) * 0.4, [1, 1, 1], 0.36);
  }
}

function paintBark(cell: Cell, random: () => number): void {
  const ridges = Array.from({ length: 5 }, () => ({ wave: 3 + Math.floor(random() * 9), phase: random() * 6.3, wobble: random() * 0.5 }));
  const grain = Float32Array.from({ length: 64 * 64 }, random);
  cell.fill((u, v) => {
    let ridge = 0;
    for (const r of ridges) ridge += Math.sin(u * r.wave * Math.PI * 2 + r.phase + Math.sin(v * 9 + r.phase) * r.wobble);
    const speck = grain[Math.floor(v * 64) * 64 + Math.floor(u * 64)]!;
    const shade = 0.82 + ridge * 0.045 + (speck - 0.5) * 0.2;
    return [shade, shade * 0.98, shade * 0.95];
  });
}

/** The whole texture as RGBA bytes. */
export function paintLeafAtlas(cellSize = 256): { data: Uint8Array; size: number } {
  const size = cellSize * ATLAS_CELLS;
  const data = new Uint8Array(size * size * 4);
  const painters: Record<LeafCell, (cell: Cell, random: () => number) => void> = {
    [LEAF_CELL.sprig]: paintSprig,
    [LEAF_CELL.feather]: paintFeather,
    [LEAF_CELL.mass]: paintMass,
    [LEAF_CELL.rosette]: paintRosette,
    [LEAF_CELL.frond]: paintFrond,
    [LEAF_CELL.banana]: paintBanana,
    [LEAF_CELL.bamboo]: paintBamboo,
    [LEAF_CELL.grass]: (cell, random) => paintGrass(cell, random, 34, 0),
    [LEAF_CELL.cogon]: (cell, random) => paintGrass(cell, random, 30, 4),
    [LEAF_CELL.flowers]: paintFlowers,
    [LEAF_CELL.bark]: paintBark,
    [LEAF_CELL.taro]: paintTaro,
  };
  for (const [key, paint] of Object.entries(painters)) {
    const index = Number(key);
    const cell = new Cell(cellSize);
    paint(cell, createRandom(index * 7919 + 13));
    const left = (index % ATLAS_CELLS) * cellSize;
    const bottom = Math.floor(index / ATLAS_CELLS) * cellSize;
    for (let row = 0; row < cellSize; row++) {
      for (let col = 0; col < cellSize; col++) {
        const from = row * cellSize + col;
        const to = ((bottom + row) * size + left + col) * 4;
        // Halved, because a few leaves are brighter than the plant's own colour. The shaders double it again.
        for (let k = 0; k < 3; k++) data[to + k] = Math.round(clamp01(cell.rgb[from * 3 + k]! / 2) * 255);
        // Keep the cell's rim clear, so that neighbours never show in smaller copies.
        const rim = row === 0 || col === 0 || row === cellSize - 1 || col === cellSize - 1;
        data[to + 3] = rim && index !== LEAF_CELL.bark ? 0 : Math.round(clamp01(cell.alpha[from]!) * 255);
      }
    }
  }
  return { data, size };
}
