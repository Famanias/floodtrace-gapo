import { createRandom } from '../plants/random';
import { tileFbm } from '../groundTextures';

/**
 * The small things that lie or grow on the ground, seen from straight above: blades of grass, fallen leaves, twigs and
 * stones. Each is one stroke, drawn with its own height, so blades cross over and under each other like real ones.
 */

export const STROKE = { blade: 0, leaf: 1, twig: 2, stone: 3 } as const;
export type StrokeKind = (typeof STROKE)[keyof typeof STROKE];

type Rgb = readonly [number, number, number];

export interface Stroke {
  /** Foot of the stroke in metres, from the corner of the tile. */
  x: number;
  y: number;
  /** Direction it points, in radians. */
  angle: number;
  /** Metres. */
  length: number;
  width: number;
  /** Sideways bow at the tip, in metres. */
  bend: number;
  /** Height of the foot and of the highest point above it, in metres. */
  base: number;
  lift: number;
  /** Colour in linear light. */
  color: Rgb;
  kind: StrokeKind;
}

export const FLOATS_PER_STROKE = 12;

/** Colours are written as they look on screen, from 0 to 255. */
export function screenColor(r: number, g: number, b: number): Rgb {
  return [(r / 255) ** 2.2, (g / 255) ** 2.2, (b / 255) ** 2.2];
}

/** Collects strokes on a square tile that repeats without a seam. */
export class StrokeList {
  private readonly values: number[] = [];

  constructor(readonly metres: number) {}

  get count(): number {
    return this.values.length / FLOATS_PER_STROKE;
  }

  /** Whatever crosses an edge of the tile is drawn again at the opposite edge. */
  add(stroke: Stroke): void {
    const { metres } = this;
    const x = ((stroke.x % metres) + metres) % metres;
    const y = ((stroke.y % metres) + metres) % metres;
    const reach = stroke.length + Math.abs(stroke.bend) + stroke.width;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const px = x + dx * metres;
        const py = y + dy * metres;
        if (px < -reach || py < -reach || px > metres + reach || py > metres + reach) continue;
        this.values.push(
          px / metres, py / metres, stroke.angle, stroke.length / metres,
          stroke.width / metres, stroke.bend / metres, stroke.base, stroke.lift,
          ...stroke.color, stroke.kind,
        );
      }
    }
  }

  toArray(): Float32Array {
    return new Float32Array(this.values);
  }
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const shade = (a: Rgb, by: number): Rgb => [a[0] * by, a[1] * by, a[2] * by];

const FRESH = screenColor(104, 142, 52);
const DEEP = screenColor(58, 98, 36);
const YELLOW = screenColor(168, 172, 78);
const STRAW = screenColor(196, 176, 118);
const LITTER_TONES = [
  screenColor(122, 82, 48), screenColor(158, 112, 66), screenColor(96, 66, 44), screenColor(176, 136, 82), screenColor(134, 74, 44), screenColor(142, 128, 74),
] as const;
const STONE_TONES = [
  screenColor(148, 142, 132), screenColor(118, 112, 104), screenColor(172, 164, 150), screenColor(136, 118, 98), screenColor(98, 94, 90),
] as const;

type Random = () => number;
const pick = <T>(random: Random, from: readonly T[]): T => from[Math.floor(random() * from.length)]!;

/** A lawn of broad, short tropical grass, as people keep it in gardens and parks. */
export function lawn(metres: number, seed: number): StrokeList {
  const random = createRandom(seed);
  const list = new StrokeList(metres);
  const area = metres * metres;
  for (let i = 0; i < area * 5200; i++) {
    const x = random() * metres;
    const y = random() * metres;
    const thick = tileFbm(x / metres, y / metres, 5, 3, seed + 1);
    if (random() > 0.55 + thick * 1.1) continue;
    const layer = random();
    const fresh = tileFbm(x / metres, y / metres, 7, 2, seed + 2);
    let color = mix(DEEP, FRESH, Math.min(1, layer * 0.75 + (fresh - 0.5) * 0.9 + 0.1));
    const age = random();
    if (age > 0.965) color = STRAW;
    else if (age > 0.87) color = mix(color, YELLOW, 0.65);
    list.add({
      x, y, angle: random() * Math.PI * 2, length: 0.045 + random() * 0.075, width: 0.0042 + random() * 0.0046,
      bend: (random() - 0.5) * 0.05, base: 0.004 + layer * 0.02, lift: 0.012 + random() * 0.03, color: shade(color, 0.85 + random() * 0.4), kind: STROKE.blade,
    });
  }
  // Creeping weeds with small round leaves, in a few patches.
  for (let patch = 0; patch < area * 2.2; patch++) {
    const cx = random() * metres;
    const cy = random() * metres;
    const radius = 0.05 + random() * 0.13;
    const tone = mix(screenColor(74, 118, 48), screenColor(120, 150, 70), random());
    for (let i = 0; i < 26 + radius * 260; i++) {
      const away = Math.sqrt(random()) * radius;
      const turn = random() * Math.PI * 2;
      list.add({
        x: cx + Math.cos(turn) * away, y: cy + Math.sin(turn) * away, angle: random() * Math.PI * 2, length: 0.012 + random() * 0.014, width: 0.009 + random() * 0.008,
        bend: 0, base: 0.034 + random() * 0.012, lift: 0.003, color: shade(tone, 0.75 + random() * 0.45), kind: STROKE.leaf,
      });
    }
  }
  return list;
}

/** Rough grass that nobody cuts: long blades in clumps, half of them dry, with broad weeds between. */
export function meadow(metres: number, seed: number): StrokeList {
  const random = createRandom(seed);
  const list = new StrokeList(metres);
  const area = metres * metres;
  for (let clump = 0; clump < area * 48; clump++) {
    const cx = random() * metres;
    const cy = random() * metres;
    if (random() > 0.35 + tileFbm(cx / metres, cy / metres, 4, 3, seed + 1) * 1.2) continue;
    const dry = Math.max(0, Math.min(1, (tileFbm(cx / metres, cy / metres, 3, 2, seed + 2) - 0.42) * 3.2 + (random() - 0.5) * 0.5));
    const reach = 0.12 + random() * 0.2;
    const height = 0.05 + random() * 0.09;
    const blades = 22 + Math.floor(random() * 26);
    for (let i = 0; i < blades; i++) {
      const angle = random() * Math.PI * 2;
      const layer = random();
      const green = mix(DEEP, FRESH, random());
      const color = random() < dry * 0.8 ? mix(STRAW, YELLOW, random() * 0.6) : mix(green, YELLOW, random() * 0.35 + dry * 0.25);
      list.add({
        x: cx + (random() - 0.5) * 0.06, y: cy + (random() - 0.5) * 0.06, angle, length: reach * (0.55 + random() * 0.75), width: 0.005 + random() * 0.007,
        bend: (random() - 0.5) * 0.14, base: layer * 0.03, lift: height * (0.5 + layer), color: shade(color, 0.7 + random() * 0.5), kind: STROKE.blade,
      });
    }
  }
  for (let weed = 0; weed < area * 3; weed++) {
    const x = random() * metres;
    const y = random() * metres;
    const tone = mix(screenColor(70, 112, 46), screenColor(128, 152, 74), random());
    const leaves = 6 + Math.floor(random() * 7);
    const size = 0.05 + random() * 0.08;
    for (let i = 0; i < leaves; i++) {
      list.add({
        x, y, angle: (i / leaves) * Math.PI * 2 + random() * 0.6, length: size * (0.7 + random() * 0.6), width: size * 0.42,
        bend: 0, base: 0.05 + random() * 0.03, lift: 0.03, color: shade(tone, 0.75 + random() * 0.4), kind: STROKE.leaf,
      });
    }
  }
  return list;
}

/** A stretch of grass from a few steps up: tufts, broad weeds and worn spots instead of single blades. */
export function field(metres: number, seed: number): StrokeList {
  const random = createRandom(seed);
  const list = new StrokeList(metres);
  const area = metres * metres;
  for (let tuft = 0; tuft < area * 70; tuft++) {
    const x = random() * metres;
    const y = random() * metres;
    const thick = tileFbm(x / metres, y / metres, 6, 4, seed + 1);
    if (random() > (thick - 0.24) * 3.4) continue;
    const fresh = tileFbm(x / metres, y / metres, 9, 3, seed + 2);
    const size = 0.06 + random() ** 2 * 0.17;
    const tone = mix(mix(DEEP, FRESH, Math.max(0, Math.min(1, (fresh - 0.25) * 1.9))), YELLOW, random() ** 2 * 0.55);
    const lit = 0.7 + random() * 0.45;
    const blades = 5 + Math.floor(random() * 5);
    const turn = random() * Math.PI * 2;
    for (let i = 0; i < blades; i++) {
      list.add({
        x, y, angle: turn + (i / blades) * Math.PI * 2 + random() * 0.7, length: size * (0.6 + random() * 0.7), width: size * (0.2 + random() * 0.16),
        bend: (random() - 0.5) * size, base: 0.01 + random() * 0.05, lift: size * 0.3, color: shade(tone, lit * (0.75 + random() * 0.5)), kind: STROKE.blade,
      });
    }
  }
  // Taller, darker clumps of weeds.
  for (let weed = 0; weed < area * 0.35; weed++) {
    const cx = random() * metres;
    const cy = random() * metres;
    const radius = 0.12 + random() * 0.32;
    const tone = mix(screenColor(48, 82, 34), screenColor(98, 126, 52), random());
    for (let i = 0; i < 20 + radius * 170; i++) {
      const away = Math.sqrt(random()) * radius;
      const turn = random() * Math.PI * 2;
      list.add({
        x: cx + Math.cos(turn) * away, y: cy + Math.sin(turn) * away, angle: turn + (random() - 0.5), length: 0.05 + random() * 0.08, width: 0.03 + random() * 0.04,
        bend: 0, base: 0.08 + (1 - away / radius) * 0.16, lift: 0.04, color: shade(tone, 0.65 + random() * 0.6), kind: STROKE.leaf,
      });
    }
  }
  return list;
}

/** Fallen leaves in many browns, some curled, with twigs and a few seedlings. */
export function litter(metres: number, seed: number): StrokeList {
  const random = createRandom(seed);
  const list = new StrokeList(metres);
  const area = metres * metres;
  for (let i = 0; i < area * 420; i++) {
    const layer = random();
    const x = random() * metres;
    const y = random() * metres;
    if (random() > 0.35 + tileFbm(x / metres, y / metres, 4, 3, seed + 1) * 1.15) continue;
    const size = 0.035 + random() ** 1.5 * 0.1;
    const color = random() < 0.07 ? mix(DEEP, YELLOW, random()) : pick(random, LITTER_TONES);
    list.add({
      x, y, angle: random() * Math.PI * 2, length: size, width: size * (0.3 + random() * 0.25),
      bend: (random() - 0.5) * size * 0.5, base: 0.004 + layer * 0.022, lift: 0.004 + random() * 0.014, color: shade(color, (0.45 + layer * 0.55) * (0.75 + random() * 0.5)), kind: STROKE.leaf,
    });
  }
  for (let i = 0; i < area * 14; i++) {
    list.add({
      x: random() * metres, y: random() * metres, angle: random() * Math.PI * 2, length: 0.08 + random() ** 2 * 0.4, width: 0.004 + random() * 0.006,
      bend: (random() - 0.5) * 0.08, base: 0.026, lift: 0.006, color: shade(screenColor(104, 82, 60), 0.6 + random() * 0.7), kind: STROKE.twig,
    });
  }
  for (let i = 0; i < area * 5; i++) {
    const x = random() * metres;
    const y = random() * metres;
    const leaves = 4 + Math.floor(random() * 5);
    const size = 0.05 + random() * 0.09;
    const tone = mix(screenColor(62, 104, 42), screenColor(116, 148, 64), random());
    for (let k = 0; k < leaves; k++) {
      list.add({
        x, y, angle: (k / leaves) * Math.PI * 2 + random() * 0.5, length: size * (0.7 + random() * 0.6), width: size * 0.34,
        bend: 0, base: 0.045 + random() * 0.02, lift: 0.02, color: shade(tone, 0.75 + random() * 0.4), kind: STROKE.leaf,
      });
    }
  }
  return list;
}

interface Scatter {
  /** How many per square metre, and their size range in metres. */
  stones?: [perM2: number, smallest: number, largest: number];
  twigs?: number;
  straws?: number;
  tufts?: number;
}

/** Stones, twigs, straws and a few tufts, scattered over soil, sand or gravel. */
export function scatter(metres: number, seed: number, what: Scatter): StrokeList {
  const random = createRandom(seed);
  const list = new StrokeList(metres);
  const area = metres * metres;
  const [stones, smallest, largest] = what.stones ?? [0, 0, 0];
  for (let i = 0; i < area * stones; i++) {
    const size = smallest + (largest - smallest) * random() ** 3;
    list.add({
      x: random() * metres, y: random() * metres, angle: random() * Math.PI * 2, length: size, width: size * (0.62 + random() * 0.38),
      bend: 0, base: -size * 0.12, lift: size * (0.28 + random() * 0.25), color: shade(pick(random, STONE_TONES), 0.7 + random() * 0.5), kind: STROKE.stone,
    });
  }
  for (let i = 0; i < area * (what.twigs ?? 0); i++) {
    list.add({
      x: random() * metres, y: random() * metres, angle: random() * Math.PI * 2, length: 0.04 + random() ** 2 * 0.2, width: 0.003 + random() * 0.004,
      bend: (random() - 0.5) * 0.05, base: 0.01, lift: 0.006, color: shade(screenColor(112, 90, 66), 0.6 + random() * 0.8), kind: STROKE.twig,
    });
  }
  for (let i = 0; i < area * (what.straws ?? 0); i++) {
    list.add({
      x: random() * metres, y: random() * metres, angle: random() * Math.PI * 2, length: 0.05 + random() * 0.12, width: 0.0025 + random() * 0.002,
      bend: (random() - 0.5) * 0.06, base: 0.012, lift: 0.004, color: shade(STRAW, 0.6 + random() * 0.5), kind: STROKE.blade,
    });
  }
  for (let tuft = 0; tuft < area * (what.tufts ?? 0); tuft++) {
    const x = random() * metres;
    const y = random() * metres;
    const size = 0.05 + random() * 0.12;
    const dry = random();
    for (let i = 0; i < 16 + random() * 18; i++) {
      const color = random() < dry * 0.6 ? STRAW : mix(DEEP, FRESH, random());
      list.add({
        x: x + (random() - 0.5) * 0.03, y: y + (random() - 0.5) * 0.03, angle: random() * Math.PI * 2, length: size * (0.5 + random() * 0.8), width: 0.0035 + random() * 0.004,
        bend: (random() - 0.5) * size * 0.6, base: 0.01 + random() * 0.02, lift: size * 0.4, color: shade(color, 0.7 + random() * 0.5), kind: STROKE.blade,
      });
    }
  }
  return list;
}

/** Tufts, stones and dark damp spots on open ground, from a few steps up. */
export function yard(metres: number, seed: number): StrokeList {
  const random = createRandom(seed);
  const list = new StrokeList(metres);
  const area = metres * metres;
  for (let i = 0; i < area * 9; i++) {
    const x = random() * metres;
    const y = random() * metres;
    if (random() > tileFbm(x / metres, y / metres, 5, 3, seed + 3) * 1.5 - 0.25) continue;
    const size = 0.03 + random() ** 3 * 0.17;
    list.add({
      x, y, angle: random() * Math.PI * 2, length: size, width: size * (0.6 + random() * 0.4),
      bend: 0, base: 0, lift: size * 0.4, color: shade(pick(random, STONE_TONES), 0.75 + random() * 0.5), kind: STROKE.stone,
    });
  }
  return list;
}
