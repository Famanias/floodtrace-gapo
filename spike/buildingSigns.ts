/** Shop signs, drawn into one texture. All names are made up from what a shop sells; no real business is shown. */
import * as THREE from 'three';
import { SIGN_COLORS } from './buildingOpenings';
import { seeded } from './buildingStyle';

export const SIGN_COLUMNS = 4;
export const SIGN_ROWS = 8;
export const SIGN_COUNT = SIGN_COLUMNS * SIGN_ROWS;
/** The picture at the left end of every sign ends here. Hanging signs show only that part. */
export const SIGN_ICON_U = 0.1875;
/** Signs with names that suit a large building. */
export const MALL_SIGNS = [9, 26, 29] as const;

const CELL_W = 512;
const CELL_H = 128;
/** Signs are drawn in a wider space than their cell, because boards on walls are longer than the cells. */
const W = CELL_H / SIGN_ICON_U;
const H = CELL_H;

const INK = '#17161a';
const PAPER = '#f4ecd8';
const YELLOW = '#ffc928';
const RED = '#c4231b';

type Draw = (g: CanvasRenderingContext2D) => void;
/** Pictures fill a square from -40 to 40. The caller sets the fill and stroke colors. */
const PICTURES = {
  basket: (g) => { g.fillRect(-32, -4, 64, 34); g.beginPath(); g.arc(0, -4, 24, Math.PI, 0); g.stroke(); },
  bread: (g) => { g.beginPath(); g.ellipse(0, 4, 36, 20, -0.35, 0, 7); g.fill(); slashes(g, 3); },
  bowl: (g) => { g.beginPath(); g.arc(0, -2, 34, 0, Math.PI); g.fill(); for (const x of [-14, 0, 14]) line(g, x, -12, x + 5, -34); },
  drop: (g) => { g.beginPath(); g.moveTo(0, -38); g.bezierCurveTo(34, 2, 28, 34, 0, 34); g.bezierCurveTo(-28, 34, -34, 2, 0, -38); g.fill(); },
  shirt: (g) => shape(g, [-14, -32, 14, -32, 38, -14, 26, 4, 18, -2, 18, 34, -18, 34, -18, -2, -26, 4, -38, -14]),
  hammer: (g) => { g.save(); g.rotate(0.6); g.fillRect(-5, -14, 10, 50); g.fillRect(-26, -34, 50, 20); g.restore(); },
  barber: (g) => { g.fillRect(-14, -36, 28, 72); g.save(); g.globalCompositeOperation = 'source-atop'; g.strokeStyle = RED; g.lineWidth = 9; g.beginPath(); g.rect(-14, -30, 28, 60); g.clip(); for (let y = -40; y < 60; y += 24) line(g, -20, y + 14, 20, y - 14); g.restore(); },
  cross: (g) => { g.fillRect(-12, -36, 24, 72); g.fillRect(-36, -12, 72, 24); },
  tire: (g) => { g.lineWidth = 15; circle(g, 0, 0, 27); g.lineWidth = 5; circle(g, 0, 0, 9); },
  screen: (g) => { g.fillRect(-36, -30, 72, 46); g.fillRect(-7, 16, 14, 12); g.fillRect(-22, 27, 44, 8); },
  phone: (g) => { g.fillRect(-18, -36, 36, 72); g.lineWidth = 5; for (const r of [28, 38]) { g.beginPath(); g.arc(8, -18, r, -0.8, 0.5); g.stroke(); } },
  meat: (g) => { g.beginPath(); g.ellipse(-4, -4, 32, 25, -0.4, 0, 7); g.fill(); g.lineWidth = 9; line(g, 16, 16, 34, 32); },
  egg: (g) => { for (const x of [-17, 17]) { g.beginPath(); g.ellipse(x, 6, 16, 24, 0, 0, 7); g.fill(); } },
  scissors: (g) => { g.lineWidth = 7; line(g, -26, -34, 14, 18); line(g, 26, -34, -14, 18); circle(g, 20, 26, 9); circle(g, -20, 26, 9); },
  flame: (g) => { g.beginPath(); g.moveTo(4, -38); g.bezierCurveTo(10, -14, 32, -6, 26, 16); g.bezierCurveTo(22, 38, -22, 38, -26, 14); g.bezierCurveTo(-28, -4, -10, -8, 4, -38); g.fill(); },
  fish: (g) => { g.beginPath(); g.ellipse(-6, 0, 28, 17, 0, 0, 7); g.fill(); shape(g, [16, 0, 38, -18, 38, 18]); },
  cup: (g) => { g.fillRect(-26, -16, 40, 42); g.lineWidth = 7; g.beginPath(); g.arc(16, 4, 12, -1.5, 1.5); g.stroke(); line(g, -14, -24, -10, -38); line(g, 2, -24, 6, -38); },
  bolt: (g) => shape(g, [8, -40, -24, 6, -2, 6, -10, 40, 26, -10, 4, -10]),
  leaf: (g) => { g.beginPath(); g.moveTo(-32, 32); g.quadraticCurveTo(-36, -32, 34, -34); g.quadraticCurveTo(36, 30, -32, 32); g.fill(); },
  key: (g) => { g.lineWidth = 10; circle(g, -18, 0, 14); line(g, -4, 0, 36, 0); line(g, 22, 0, 22, 15); line(g, 34, 0, 34, 13); },
  chair: (g) => { g.fillRect(-24, -36, 9, 72); g.fillRect(-24, 0, 48, 10); g.fillRect(15, 6, 9, 30); },
  book: (g) => { shape(g, [-36, -24, -2, -16, -2, 30, -36, 22]); shape(g, [36, -24, 2, -16, 2, 30, 36, 22]); },
} satisfies Record<string, Draw>;

function line(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
}
function circle(g: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  g.beginPath(); g.arc(x, y, radius, 0, Math.PI * 2); g.stroke();
}
function shape(g: CanvasRenderingContext2D, points: readonly number[]): void {
  g.beginPath();
  for (let i = 0; i < points.length; i += 2) g.lineTo(points[i]!, points[i + 1]!);
  g.fill();
}
function slashes(g: CanvasRenderingContext2D, count: number): void {
  g.save(); g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 4;
  for (let i = 0; i < count; i++) line(g, -20 + i * 16, 12 - i * 5, -10 + i * 16, -6 - i * 5);
  g.restore();
}

/** Name, small line below it, and picture. A sign's background is SIGN_COLORS[number % 6]. */
const SIGNS: readonly (readonly [string, string, keyof typeof PICTURES])[] = [
  ['SARI-SARI STORE', 'COLD DRINKS • SNACKS • LOAD', 'basket'], ['WATER REFILLING', 'PURIFIED • MINERAL • DELIVERY', 'drop'], ['BAKERY', 'HOT PANDESAL EVERY MORNING', 'bread'], ['PHARMACY', 'GENERIC MEDICINES', 'cross'],
  ['BARBER SHOP', 'HAIRCUT • SHAVE • MASSAGE', 'barber'], ['LAUNDRY', 'WASH • DRY • FOLD', 'shirt'], ['MEAT SHOP', 'FRESH PORK • BEEF • CHICKEN', 'meat'], ['COMPUTER SHOP', 'PRINT • SCAN • INTERNET', 'screen'],
  ['CARINDERIA', 'LUTONG BAHAY • OPEN DAILY', 'bowl'], ['PUBLIC MARKET', 'WET & DRY GOODS', 'basket'], ['RICE & EGGS', 'WHOLESALE • RETAIL', 'egg'], ['LOADING STATION', 'ALL NETWORKS • BILLS', 'phone'],
  ['HARDWARE', 'CEMENT • STEEL • PAINT • TOOLS', 'hammer'], ['AUTO SUPPLY', 'PARTS • OIL • BATTERY', 'bolt'], ['LUGAWAN', 'GOTO • TOKWA • ITLOG', 'bowl'], ['PLANTS & POTS', 'GARDEN SOIL • SEEDS', 'leaf'],
  ['TAILORING', 'UNIFORMS • REPAIR • ALTERATION', 'scissors'], ['DENTAL CLINIC', 'WALK-INS WELCOME', 'cross'], ['VULCANIZING', 'TIRE REPAIR • 24 HOURS', 'tire'], ['ICE & FROZEN FOODS', 'TUBE ICE • CRUSHED ICE', 'drop'],
  ['LPG CENTER', 'REFILL • FREE DELIVERY', 'flame'], ['SCHOOL SUPPLIES', 'BOOKS • PAPER • PHOTOCOPY', 'book'], ['KEY DUPLICATE', 'LOCKS • STAMPS', 'key'], ['FISH DEALER', 'FRESH CATCH DAILY', 'fish'],
  ['LITSON MANOK', 'ROASTED CHICKEN', 'flame'], ['FURNITURE', 'SALA SETS • BEDS • CABINETS', 'chair'], ['SHOPPING CENTER', 'OPEN 9 AM TO 9 PM', 'basket'], ['COFFEE & PANCIT', 'MERIENDA ALL DAY', 'cup'],
  ['BEAUTY SALON', 'HAIR • NAILS • MAKE-UP', 'scissors'], ['DEPARTMENT STORE', 'CLOTHES • SHOES • HOME', 'shirt'], ['WELDING SHOP', 'GATES • GRILLES • TRUSSES', 'bolt'], ['ELECTRONICS REPAIR', 'TV • FAN • CELLPHONE', 'screen'],
];

/** Bold letters squeezed to the given width at most. */
function lettering(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, width: number, shadow?: string): void {
  g.font = `900 ${size}px Impact, "Arial Black", "Helvetica Neue", Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const scale = Math.min(1.25, width / g.measureText(text).width);
  g.save();
  g.translate(x, y);
  g.scale(scale, 1);
  if (shadow) {
    const front = g.fillStyle;
    g.fillStyle = shadow;
    g.fillText(text, 4, 4);
    g.fillStyle = front;
  }
  g.fillText(text, 0, 0);
  g.restore();
}

/** One sign in a space of W by H. */
function drawSign(g: CanvasRenderingContext2D, k: number): void {
  const [name, line2, picture] = SIGNS[k]!;
  const [r, green, b] = SIGN_COLORS[k % SIGN_COLORS.length]!;
  const ground = `#${new THREE.Color(r, green, b).getHexString()}`;
  const pale = k % SIGN_COLORS.length === 4;
  const strong = pale ? RED : k % 6 === 2 ? INK : YELLOW;
  const text = pale ? '#1f2f63' : k % 6 === 2 ? INK : PAPER;
  const layout = (k * 5 + (k >> 2)) % 4;
  g.fillStyle = ground;
  g.fillRect(0, 0, W, H);
  g.save();
  if (layout === 0) {
    // Slanted stripes at the far end.
    g.fillStyle = strong;
    for (let i = 0; i < 3; i++) shape(g, [W - 96 + i * 34, 0, W - 78 + i * 34, 0, W - 112 + i * 34, H, W - 130 + i * 34, H]);
  } else if (layout === 1) {
    // A second color along the foot, behind the small line.
    g.fillStyle = pale ? '#1f2f63' : PAPER;
    g.fillRect(0, H * 0.7, W, H * 0.3);
  } else if (layout === 2) {
    // Rays from the picture.
    g.globalAlpha = 0.16;
    g.fillStyle = pale ? INK : '#ffffff';
    for (let i = 0; i < 24; i += 2) {
      const [a, z] = [(i / 24) * Math.PI * 2, ((i + 1) / 24) * Math.PI * 2];
      shape(g, [H / 2, H / 2, H / 2 + 900 * Math.cos(a), H / 2 + 900 * Math.sin(a), H / 2 + 900 * Math.cos(z), H / 2 + 900 * Math.sin(z)]);
    }
  } else {
    // Checks along the top and bottom.
    g.fillStyle = strong;
    for (let x = H; x < W; x += 24) {
      g.fillRect(x, 5, 12, 9);
      g.fillRect(x + 12, H - 14, 12, 9);
    }
  }
  g.restore();

  // The picture, on its own panel.
  g.fillStyle = layout === 2 ? PAPER : strong;
  g.fillRect(0, 0, H, H);
  g.save();
  g.translate(H / 2, H / 2);
  if (layout === 2 || layout === 3) {
    g.fillStyle = layout === 2 ? strong : PAPER;
    g.beginPath(); g.arc(0, 0, 54, 0, 7); g.fill();
  }
  const ink = layout === 3 ? '#1f2f63' : strong === INK ? YELLOW : INK;
  g.fillStyle = ink;
  g.strokeStyle = ink;
  g.lineWidth = 6;
  g.lineCap = 'round';
  g.scale(1.05, 1.05);
  PICTURES[picture](g);
  g.restore();

  const right = layout === 0 ? W - 108 : W - 18;
  const center = (H + 14 + right) / 2;
  const width = right - H - 30;
  g.fillStyle = text;
  lettering(g, name, center, H * (layout === 1 ? 0.37 : 0.42), 66, width, pale ? '#d8c9a4' : k % 6 === 2 ? '#ffe9a8' : 'rgba(0,0,0,0.55)');
  g.fillStyle = layout === 1 ? (pale ? PAPER : ground) : pale ? RED : k % 6 === 2 ? '#5c1408' : YELLOW;
  lettering(g, line2, center, H * (layout === 1 ? 0.85 : 0.8), 24, width * 0.9);

  g.strokeStyle = pale ? '#1f2f63' : PAPER;
  g.lineWidth = 5;
  g.strokeRect(4, 4, W - 8, H - 8);
  wear(g, k);
}

/** Dirt along the edges, scratches down to the metal and rust that runs from the screws. */
function wear(g: CanvasRenderingContext2D, k: number): void {
  const roll = (n: number) => seeded(k + 1, 2000 + n);
  const dirt = g.createLinearGradient(0, 0, 0, H);
  dirt.addColorStop(0, 'rgba(40,30,20,0.35)');
  dirt.addColorStop(0.2, 'rgba(40,30,20,0)');
  dirt.addColorStop(0.75, 'rgba(60,45,30,0)');
  dirt.addColorStop(1, 'rgba(50,38,24,0.4)');
  g.fillStyle = dirt;
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 46; i++) {
    const edge = roll(i * 4) < 0.6;
    const x = roll(i * 4 + 1) * W;
    const y = edge ? (roll(i * 4 + 2) < 0.5 ? roll(i * 4 + 3) * 9 : H - roll(i * 4 + 3) * 9) : roll(i * 4 + 2) * H;
    g.fillStyle = roll(i + 400) < 0.5 ? 'rgba(120,112,100,0.75)' : 'rgba(96,52,28,0.7)';
    g.fillRect(x, y, 2 + roll(i + 500) * (edge ? 16 : 5), 1.5 + roll(i + 600) * 4);
  }
  for (const x of [14, W * 0.36, W * 0.68, W - 14]) {
    const long = 20 + 60 * roll(Math.round(x) + 700);
    const run = g.createLinearGradient(0, 10, 0, 10 + long);
    run.addColorStop(0, 'rgba(98,48,20,0.6)');
    run.addColorStop(1, 'rgba(98,48,20,0)');
    g.fillStyle = run;
    g.fillRect(x - 2, 10, 5, long);
    g.fillStyle = 'rgba(50,40,34,0.9)';
    g.beginPath(); g.arc(x, 11, 3, 0, 7); g.fill();
  }
}

/** All signs in one texture, numbered row by row from the top left. */
export function createSignAtlas(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = SIGN_COLUMNS * CELL_W;
  canvas.height = SIGN_ROWS * CELL_H;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('the browser cannot draw the shop signs');
  for (let k = 0; k < SIGN_COUNT; k++) {
    g.save();
    g.beginPath();
    g.rect((k % SIGN_COLUMNS) * CELL_W, Math.floor(k / SIGN_COLUMNS) * CELL_H, CELL_W, CELL_H);
    g.clip();
    g.translate((k % SIGN_COLUMNS) * CELL_W, Math.floor(k / SIGN_COLUMNS) * CELL_H);
    g.scale(CELL_W / W, 1);
    drawSign(g, k);
    g.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}
