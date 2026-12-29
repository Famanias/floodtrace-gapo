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

/** 1 where the scalp is covered by hair, 0 on the face. lon 0 is the nose, lat 90 the crown. */
function hairCover(lon: number, lat: number): number {
  const side = Math.abs(lon);
  // The hairline runs over the forehead, down past the temples and behind the ears.
  const hairline = side < 62 ? 47 - (side / 62) ** 3 * 14 : 33 - smooth(62, 84, side) * 115;
  return smooth(hairline - 3, hairline + 3, lat);
}

/** Distance of the surface from the head's centre, as a factor on the plain skull shape. */
function relief(lon: number, lat: number): number {
  const side = Math.abs(lon);
  let r = 1;
  r += 0.07 * pair(lon, lat, 20, 14, 17, 5.5); // brow
  r += 0.03 * bump(lon, lat, 0, 13, 9, 5);
  r -= 0.105 * pair(lon, lat, 19, 4, 9, 6); // eye sockets
  r += 0.055 * pair(lon, lat, 19.5, 3.5, 6, 3.2); // eyelids
  r -= 0.022 * pair(lon, lat, 19.5, 2.6, 7, 0.9);
  const down = smooth(12, -11, lat) * smooth(-17, -12.5, lat);
  r += (0.06 + 0.2 * down) * Math.exp(-((lon / (4.5 + 3.5 * down)) ** 2)) * smooth(15, 8, lat) * smooth(-17.5, -13, lat); // nose
  r += 0.075 * pair(lon, lat, 8.5, -11.5, 3.6, 3.4); // nostrils
  r += 0.05 * pair(lon, lat, 40, -5, 15, 9); // cheekbones
  r -= 0.045 * pair(lon, lat, 47, -25, 14, 11); // hollow cheeks
  r -= 0.022 * Math.exp(-(((side - (13 - (lat + 14) * 0.75)) / 2.6) ** 2)) * smooth(-34, -28, lat) * smooth(-11, -15, lat); // smile folds
  r += 0.055 * bump(lon, lat, 0, -20.5, 13, 3); // lips
  r -= 0.05 * bump(lon, lat, 0, -24, 14, 1.3);
  r += 0.055 * bump(lon, lat, 0, -27.5, 11, 2.7);
  r -= 0.03 * bump(lon, lat, 0, -33, 12, 3);
  r += 0.085 * bump(lon, lat, 0, -42, 15, 8); // chin
  for (const line of [22, 27.5, 33]) r -= 0.011 * bump(lon, lat + (side / 30) ** 2 * 1.5, 0, line, 30, 1.1); // forehead lines
  const hair = hairCover(lon, lat);
  if (hair > 0) {
    const strands = 0.016 * Math.sin(side * 0.42 + Math.sin(lat * 0.06) * 2.2) + 0.008 * Math.sin(side * 1.07 + lat * 0.05);
    r += hair * (0.075 + strands * smooth(88, 60, lat));
  }
  return r;
}

/**
 * An elder's head sculpted from a sphere, looking along +u, with its chin at y = 0 and its crown near y = height.
 * The real monument's features are not documented in the sources used, so this face is an interpretation.
 */
export function elderHead(height: number, skin: string, hair: string): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, 144, 108);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const skinColor = new THREE.Color(skin);
  const hairColor = new THREE.Color(hair);
  const color = new THREE.Color();
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    p.fromBufferAttribute(position, i).normalize();
    const lon = Math.atan2(p.z, p.x) / RAD;
    const lat = Math.asin(THREE.MathUtils.clamp(p.y, -1, 1)) / RAD;
    const r = relief(lon, lat);
    // The jaw narrows below the mouth; the back of the skull is rounder than the face.
    const jaw = 1 - 0.3 * smooth(-12, -62, lat) * smooth(110, 60, Math.abs(lon));
    const back = p.x < 0 ? 1.08 : 1;
    p.set(p.x * 0.43 * back, p.y * 0.5, p.z * 0.355 * jaw).multiplyScalar(r * height);
    position.setXYZ(i, p.x, p.y + height * 0.48, p.z);
    const cover = hairCover(lon, lat);
    color.copy(skinColor).lerp(hairColor, cover);
    // Cavities collect grime, which keeps the face readable from far away.
    color.multiplyScalar(THREE.MathUtils.clamp(1 + (r - 1 - cover * 0.075) * 3.2, 0.5, 1.18));
    colors.set([color.r, color.g, color.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  // The sphere's seam has two copies of each vertex; give both the same normal so no line shows.
  const normal = geometry.getAttribute('normal');
  const columns = 145;
  for (let row = 0; row <= 108; row += 1) {
    const [a, b] = [row * columns, row * columns + columns - 1];
    const joined = new THREE.Vector3().fromBufferAttribute(normal, a).add(new THREE.Vector3().fromBufferAttribute(normal, b)).normalize();
    normal.setXYZ(a, joined.x, joined.y, joined.z);
    normal.setXYZ(b, joined.x, joined.y, joined.z);
  }
  return geometry;
}

/** One ear, centred on the origin, for the side given by its sign. */
export function ear(size: number, side: 1 | -1, skin: string): THREE.BufferGeometry {
  const geometry = new THREE.TorusGeometry(size * 0.36, size * 0.14, 10, 22);
  geometry.scale(0.72, 1.25, 1);
  const lobe = new THREE.SphereGeometry(size * 0.34, 14, 10);
  lobe.scale(0.75, 1.2, 0.35);
  const parts = [geometry.toNonIndexed(), lobe.toNonIndexed()];
  const merged = new THREE.BufferGeometry();
  for (const name of ['position', 'normal'] as const) {
    const values = parts.flatMap((part) => Array.from(part.getAttribute(name).array as Float32Array));
    merged.setAttribute(name, new THREE.Float32BufferAttribute(values, 3));
  }
  const { r, g, b } = new THREE.Color(skin);
  const count = merged.getAttribute('position').count;
  merged.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3));
  merged.rotateY(side * -0.35);
  return merged;
}
