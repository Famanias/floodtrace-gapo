import * as THREE from 'three';

const RAD = Math.PI / 180;

/** Smooth bump that is 1 at its centre and fades out over about two widths. Angles are in degrees. */
function bump(lon: number, lat: number, atLon: number, atLat: number, lonWidth: number, latWidth: number): number {
  return Math.exp(-(((lon - atLon) / lonWidth) ** 2) - ((lat - atLat) / latWidth) ** 2);
}

/** The same bump on both sides of the face. */
function pair(lon: number, lat: number, atLon: number, atLat: number, lonWidth: number, latWidth: number): number {
  return bump(Math.abs(lon), lat, atLon, atLat, lonWidth, latWidth);
}

/** Smooth step from 0 at `from` to 1 at `to`. Unlike THREE's, it also works downwards. */
function smooth(from: number, to: number, value: number): number {
  const t = THREE.MathUtils.clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Headband, as a range of heights on the unit skull. */
const BAND: [low: number, high: number] = [0.5, 0.67];

/** 1 where the scalp is covered by hair, 0 on the face. lon 0 is the nose, lat 90 the crown. */
function hairCover(lon: number, lat: number): number {
  return Math.max(smooth(38, 42, lat), smooth(66, 76, Math.abs(lon)));
}

/** Distance of the surface from the head's centre, as a factor on the plain skull shape. */
function relief(lon: number, lat: number): number {
  const side = Math.abs(lon);
  let r = 1;
  r += 0.085 * pair(lon, lat + (Math.abs(lon) - 20) * 0.1, 20, 13, 17, 5); // brow
  r += 0.03 * bump(lon, lat, 0, 13, 9, 5);
  r -= 0.105 * pair(lon, lat, 19, 4, 9, 6); // eye sockets
  r += 0.055 * pair(lon, lat, 19.5, 3.5, 6, 3.2); // eyelids
  r -= 0.022 * pair(lon, lat, 19.5, 2.6, 7, 0.9);
  const down = smooth(12, -11, lat) * smooth(-17, -12.5, lat);
  r += (0.06 + 0.2 * down) * Math.exp(-((lon / (4.5 + 3.5 * down)) ** 2)) * smooth(15, 8, lat) * smooth(-17.5, -13, lat); // nose
  r += 0.075 * pair(lon, lat, 8.5, -11.5, 3.6, 3.4); // nostrils
  r += 0.065 * pair(lon, lat, 40, -3, 14, 8); // cheekbones
  r -= 0.045 * pair(lon, lat, 47, -25, 14, 11); // hollow cheeks
  r -= 0.02 * Math.exp(-(((side - (15 - (lat + 14) * 0.6)) / 3) ** 2)) * smooth(-30, -24, lat) * smooth(-11, -15, lat); // folds beside the mouth
  const mouth = lat + (side / 14) ** 2 * 1.6; // the corners turn down
  r += 0.075 * bump(lon, mouth, 0, -20.5, 13, 3); // lips
  r -= 0.05 * bump(lon, mouth, 0, -24, 14, 1.3);
  r += 0.08 * bump(lon, mouth, 0, -27.5, 11, 2.7);
  r -= 0.03 * bump(lon, lat, 0, -33, 12, 3);
  r += 0.085 * bump(lon, lat, 0, -42, 15, 8); // chin
  for (const line of [20, 25]) r -= 0.011 * bump(lon, lat + (side / 30) ** 2 * 1.5, 0, line, 30, 1.1); // forehead lines
  const hair = hairCover(lon, lat);
  if (hair > 0) {
    const strands = 0.016 * Math.sin(side * 0.42 + Math.sin(lat * 0.06) * 2.2) + 0.008 * Math.sin(side * 1.07 + lat * 0.05);
    r += hair * (0.075 + strands * smooth(88, 60, lat));
  }
  return r;
}

function paint(geometry: THREE.BufferGeometry, color: (x: number, y: number, z: number) => THREE.Color): THREE.BufferGeometry {
  const position = geometry.getAttribute('position');
  const values = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 1) color(position.getX(i), position.getY(i), position.getZ(i)).toArray(values, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(values, 3));
  return geometry;
}

export function tinted(geometry: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const value = new THREE.Color(color);
  return paint(geometry, () => value);
}

/** Give both copies of the vertices on a closed grid's seam the same normal, so no line shows. */
function joinSeam(geometry: THREE.BufferGeometry, columns: number, rows: number): void {
  const normal = geometry.getAttribute('normal');
  for (let row = 0; row < rows; row += 1) {
    const [a, b] = [row * columns, row * columns + columns - 1];
    const joined = new THREE.Vector3().fromBufferAttribute(normal, a).add(new THREE.Vector3().fromBufferAttribute(normal, b)).normalize();
    normal.setXYZ(a, joined.x, joined.y, joined.z);
    normal.setXYZ(b, joined.x, joined.y, joined.z);
  }
}

/** The face and scalp, sculpted from a sphere. The chin is at y = 0, the crown near y = size, and it looks along +x. */
function skull(size: number, skin: THREE.Color, hair: THREE.Color): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, 144, 108);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const [gold, dark] = [new THREE.Color('#cdb98a'), new THREE.Color('#5d3a26')];
  const color = new THREE.Color();
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    p.fromBufferAttribute(position, i).normalize();
    const lon = Math.atan2(p.z, p.x) / RAD;
    const lat = Math.asin(THREE.MathUtils.clamp(p.y, -1, 1)) / RAD;
    const r = relief(lon, lat);
    const band = smooth(BAND[0] - 0.012, BAND[0] + 0.012, p.y) * smooth(BAND[1] + 0.012, BAND[1] - 0.012, p.y);
    const zigzag = Math.abs((((lon / 9) % 1) + 1) % 1 - 0.5) * 2;
    const stitch = Math.abs((p.y - BAND[0]) / (BAND[1] - BAND[0]) - 0.2 - 0.6 * zigzag) < 0.16;
    const y = p.y;
    // The jaw narrows below the mouth; the back of the skull is rounder than the face.
    const jaw = 1 - 0.24 * smooth(-12, -62, lat) * smooth(110, 60, Math.abs(lon));
    const back = p.x < 0 ? 1.08 : 1;
    p.set(p.x * 0.42 * back, y * 0.5, p.z * 0.36 * jaw).multiplyScalar((band > 0.02 ? Math.max(r, 1.02 + 0.06 * band) : r) * size);
    position.setXYZ(i, p.x, p.y + size * 0.48, p.z);
    const cover = hairCover(lon, lat);
    color.copy(skin).lerp(hair, cover);
    // Cavities collect grime, which keeps the face readable from far away.
    color.multiplyScalar(THREE.MathUtils.clamp(1 + (r - 1 - cover * 0.075) * 3.4, 0.42, 1.2));
    if (band > 0.5) color.copy(stitch ? dark : gold);
    color.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  joinSeam(geometry, 145, 109);
  return geometry;
}

/** Long hair that falls behind the ears onto the shoulders, as one closed body. */
function longHair(size: number, hair: THREE.Color): THREE.BufferGeometry {
  const [steps, rows, from, to] = [72, 26, 74, 286];
  const columns = steps * 2 + 3;
  const position: number[] = [];
  const index: number[] = [];
  for (let row = 0; row <= rows; row += 1) {
    const t = row / rows;
    const y = size * (0.79 - 1.11 * t);
    const flare = 0.9 + 0.2 * Math.min(1, t * 5) + 0.28 * t ** 3;
    for (let i = 0; i < columns; i += 1) {
      const outer = i <= steps;
      const s = outer ? i / steps : 1 - (i - steps - 1) / steps;
      const lon = from + (to - from) * Math.min(1, Math.max(0, s));
      const edge = smooth(0.09, 0, Math.min(s, 1 - s));
      const strand = 1 + 0.02 * Math.sin(lon * 0.75 + Math.sin(t * 5) * 1.5) + 0.011 * Math.sin(lon * 1.9 + t * 3);
      const k = size * flare * (outer ? strand * (1 - 0.1 * edge) : 0.72);
      position.push(Math.cos(lon * RAD) * 0.46 * k, y, Math.sin(lon * RAD) * 0.4 * k);
      if (row < rows && i < columns - 1) {
        const a = row * columns + i;
        index.push(a, a + 1, a + columns, a + 1, a + columns + 1, a + columns);
      }
    }
    // Close the loop back to the first point.
    position.splice(-3, 3, ...position.slice(row * columns * 3, row * columns * 3 + 3));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  joinSeam(geometry, columns, rows + 1);
  const color = new THREE.Color();
  return paint(geometry, (x, _y, z) => color.copy(hair).multiplyScalar(0.8 + 0.5 * Math.abs(Math.sin(Math.atan2(z, x) * 21))));
}

/** Painted eye set into the socket on the side given by its sign. */
function eye(size: number, side: 1 | -1): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, 28, 20);
  const [white, dark] = [new THREE.Color('#b3a48c'), new THREE.Color('#1d1613')];
  paint(geometry, (_x, y, z) => (Math.hypot(z * 1.9, y) < 0.72 || y > 0.55 || y < -0.72 ? dark : white));
  const [lon, lat] = [19.5 * RAD, 3.2 * RAD];
  const r = relief(19.5, 3.2) - 0.035;
  return geometry.scale(size * 0.034, size * 0.021, size * 0.052).rotateY(-side * lon * 1.1)
    .translate(Math.cos(lat) * Math.cos(lon) * 0.42 * r * size, (Math.sin(lat) * 0.5 * r + 0.48) * size, side * Math.cos(lat) * Math.sin(lon) * 0.36 * r * size);
}

/** Round ear ornament with rings and a spoked rim, facing along +z for side 1 and -z for side -1. */
function earDisc(radius: number, side: 1 | -1): THREE.BufferGeometry {
  const profile = [[0, 0.3], [0.2, 0.3], [0.26, 0.2], [0.5, 0.2], [0.56, 0.3], [0.68, 0.3], [0.74, 0.2], [0.92, 0.22], [1, 0.12], [1, -0.1], [0, -0.1]] as const;
  const geometry = new THREE.LatheGeometry([...profile].reverse().map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001) * radius, y * radius)), 48);
  geometry.rotateX((side * Math.PI) / 2);
  const [pale, dark] = [new THREE.Color('#c9bb93'), new THREE.Color('#4b3b2c')];
  return paint(geometry, (x, y) => {
    const r = Math.hypot(x, y) / radius;
    const spoke = r > 0.7 && r < 0.95 && Math.sin(Math.atan2(y, x) * 16) > 0.2;
    return (r > 0.22 && r < 0.54) || spoke ? dark : pale;
  });
}

/**
 * The Ulo ng Apo bust: long black hair, patterned headband, round ear ornaments and a bead necklace.
 * It stands on y = 0, looks along +x, and its crown is at y = 1.55 * size, where size is chin to crown.
 */
export function apoBust(size: number): THREE.BufferGeometry[] {
  const [skin, hair, cloth] = [new THREE.Color('#744a37'), new THREE.Color('#2b2320'), '#96604f'];
  const chin = 0.55 * size;
  const parts = [skull(size, skin, hair).translate(0, chin, 0), longHair(size, hair).translate(0, chin, 0)];
  for (const side of [1, -1] as const) parts.push(eye(size, side).translate(0, chin, 0), earDisc(size * 0.17, side).rotateY(side * -0.3).translate(size * 0.05, chin + size * 0.2, side * size * 0.41));
  const shoulders = new THREE.LatheGeometry([[0.66, 0], [0.6, 0.1], [0.5, 0.22], [0.36, 0.31], [0.24, 0.38], [0.21, 0.5], [0.21, 0.75]].map(([r, y]) => new THREE.Vector2(r! * size, y! * size)), 48);
  shoulders.scale(0.86, 1, 1);
  parts.push(paint(shoulders, (_x, y) => (y > 0.33 * size ? skin : new THREE.Color(cloth))));
  for (let i = 0; i < 26; i += 1) {
    const angle = (i / 26) * Math.PI * 2;
    // Beads hang lower over the chest.
    const y = 0.3 - 0.07 * Math.cos(angle);
    const r = 0.43 + 0.05 * Math.cos(angle);
    parts.push(tinted(new THREE.IcosahedronGeometry(size * 0.056, 1).translate(Math.cos(angle) * r * size * 0.88, y * size, Math.sin(angle) * r * size), i % 2 ? '#c3bba6' : '#9d937d'));
  }
  return parts;
}

/** A warrior with a spear and a tall shield, standing on y = 0 and looking along +x. */
export function warrior(height: number): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const [skin, hair, wood] = ['#7d4a38', '#2b2320', '#8d5546'];
  const limb = (from: [number, number, number], to: [number, number, number], radius: number, color: string, end = radius) => {
    const [a, b] = [new THREE.Vector3(...from).multiplyScalar(height), new THREE.Vector3(...to).multiplyScalar(height)];
    const along = b.clone().sub(a);
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize());
    const shaft = new THREE.CylinderGeometry(end * height, radius * height, along.length(), 10, 1, true).applyQuaternion(turn).translate(...a.clone().add(b).multiplyScalar(0.5).toArray());
    parts.push(tinted(shaft, color));
    for (const [at, r] of [[a, radius], [b, end]] as const) parts.push(tinted(new THREE.SphereGeometry(r * height, 10, 8).translate(...at.toArray()), color));
  };
  for (const s of [-1, 1]) {
    limb([0.02 * s, 0.03, 0.075 * s], [0.02, 0.26, 0.07 * s], 0.026, skin, 0.036);
    limb([0.02, 0.26, 0.07 * s], [0, 0.5, 0.05 * s], 0.038, skin, 0.052);
    limb([0.02 * s, 0.018, 0.075 * s], [0.02 * s + 0.07, 0.015, 0.085 * s], 0.022, skin);
  }
  const cloth = new THREE.CylinderGeometry(0.088 * height, 0.125 * height, 0.2 * height, 14, 1);
  parts.push(tinted(cloth.scale(0.8, 1, 1).translate(0, 0.45 * height, 0), '#3f5563'));
  const chest = new THREE.LatheGeometry([[0.082, 0.53], [0.08, 0.6], [0.1, 0.7], [0.112, 0.77], [0.07, 0.82], [0.034, 0.84], [0.032, 0.88]].map(([r, y]) => new THREE.Vector2(r! * height, y! * height)), 16);
  parts.push(tinted(chest.scale(0.68, 1, 1.12), skin));
  parts.push(tinted(new THREE.SphereGeometry(0.06 * height, 14, 12).scale(1, 1.25, 0.88).translate(0.012 * height, 0.925 * height, 0), skin));
  parts.push(tinted(new THREE.SphereGeometry(0.066 * height, 14, 12).scale(0.95, 1.22, 1).translate(-0.012 * height, 0.94 * height, 0), hair));
  parts.push(tinted(new THREE.CylinderGeometry(0.05 * height, 0.07 * height, 0.12 * height, 12).translate(-0.03 * height, 0.86 * height, 0), hair));
  limb([0, 0.785, 0.125], [0.03, 0.63, 0.165], 0.033, skin, 0.027);
  limb([0.03, 0.63, 0.165], [0.13, 0.66, 0.13], 0.026, skin, 0.02);
  limb([0, 0.785, -0.125], [0.02, 0.62, -0.17], 0.033, skin, 0.027);
  limb([0.02, 0.62, -0.17], [0.12, 0.56, -0.2], 0.026, skin, 0.02);
  limb([0.1, 0.05, 0.15], [0.16, 1.12, 0.11], 0.009, '#4a3527');
  parts.push(tinted(new THREE.ConeGeometry(0.022 * height, 0.1 * height, 6).translate(0.163 * height, 1.16 * height, 0.107 * height), '#b9b6ab'));
  const shield = new THREE.CylinderGeometry(0.075 * height, 0.075 * height, 0.36 * height, 14).scale(0.32, 1, 1);
  parts.push(tinted(shield.translate(0.15 * height, 0.54 * height, -0.22 * height), wood));
  for (const s of [-1, 1]) parts.push(tinted(new THREE.SphereGeometry(0.075 * height, 14, 10).scale(0.32, 0.9, 1).translate(0.15 * height, (0.54 + 0.18 * s) * height, -0.22 * height), wood));
  return parts;
}
