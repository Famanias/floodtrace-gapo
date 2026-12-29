import * as THREE from 'three';
import { joinSeam, paint, tinted } from './shape';

/**
 * Bronze woman in a long robe and veil with both arms raised, standing on y = 0 and looking along +x.
 * height is from the feet to the top of the head; the hands reach a little higher.
 */
export function robedWoman(height: number, detailed = true): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const [bronze, light, dark] = [new THREE.Color('#7c5c36'), '#8f6c40', '#5a4226'];
  const color = new THREE.Color();
  /** Cloth: a turned profile with folds that deepen towards the hem. */
  const cloth = (profile: ReadonlyArray<readonly [radius: number, y: number, fold: number]>, folds: number, squash: number) => {
    const [columns, rows] = [detailed ? 66 : 32, profile.length];
    const position: number[] = [];
    const index: number[] = [];
    profile.forEach(([radius, y, fold], row) => {
      for (let i = 0; i <= columns; i += 1) {
        const angle = (i / columns) * Math.PI * 2;
        const wave = Math.sin(angle * folds + row * 0.35) * 0.6 + Math.sin(angle * (folds * 2 - 3) + row * 0.5) * 0.4;
        const r = radius * (1 + fold * wave) * height;
        position.push(Math.cos(angle) * r * squash, y * height, Math.sin(angle) * r);
        if (row < rows - 1 && i < columns) {
          const a = row * (columns + 1) + i;
          index.push(a, a + columns + 1, a + 1, a + 1, a + columns + 1, a + columns + 2);
        }
      }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    joinSeam(geometry, columns + 1, rows);
    // Hollows between the folds stay darker.
    parts.push(paint(geometry, (x, _y, z) => color.copy(bronze).multiplyScalar(0.72 + 0.5 * (0.5 + 0.5 * Math.sin(Math.atan2(z, x / squash) * folds)))));
  };
  cloth([[0.17, 0, 0.14], [0.155, 0.08, 0.13], [0.135, 0.22, 0.11], [0.12, 0.38, 0.08], [0.108, 0.5, 0.05], [0.085, 0.595, 0.02], [0.082, 0.62, 0.01], [0.098, 0.68, 0.02], [0.108, 0.74, 0.02], [0.1, 0.785, 0.01], [0.06, 0.825, 0], [0.034, 0.85, 0], [0.032, 0.88, 0]], 11, 0.8);
  // Loose overskirt below the belt.
  cloth([[0.13, 0.36, 0.12], [0.118, 0.5, 0.07], [0.092, 0.6, 0.02], [0.08, 0.625, 0]], 7, 0.82);
  const ball = (radius: number, x: number, y: number, z: number, tint: string, scale: [number, number, number] = [1, 1, 1]) =>
    parts.push(tinted(new THREE.SphereGeometry(radius * height, detailed ? 14 : 10, detailed ? 10 : 8).scale(...scale).translate(x * height, y * height, z * height), tint));
  ball(0.052, 0.012, 0.93, 0, light, [0.9, 1.25, 0.84]); // face
  ball(0.011, 0.058, 0.925, 0, light, [1, 1.7, 0.75]); // nose
  for (const s of [-1, 1]) {
    ball(0.012, 0.047, 0.938, 0.02 * s, '#3a2a18', [0.6, 0.5, 1]); // eyes
    ball(0.016, 0.043, 0.95, 0.02 * s, light, [0.7, 0.35, 1.1]); // brows
  }
  ball(0.012, 0.05, 0.9, 0, '#4d3820', [0.7, 0.45, 1.3]); // lips
  ball(0.06, -0.01, 0.945, 0, dark, [0.95, 1.12, 0.98]); // hair
  // Veil that falls from the head down the back.
  const veil = new THREE.CylinderGeometry(0.062 * height, 0.105 * height, 0.42 * height, detailed ? 26 : 10, 6, false, Math.PI * 1.08, Math.PI * 0.84);
  parts.push(tinted(veil.translate(-0.02 * height, 0.75 * height, 0), dark));
  const limb = (from: [number, number, number], to: [number, number, number], r0: number, r1: number, tint: string) => {
    const [a, b] = [new THREE.Vector3(...from).multiplyScalar(height), new THREE.Vector3(...to).multiplyScalar(height)];
    const along = b.clone().sub(a);
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize());
    parts.push(tinted(new THREE.CylinderGeometry(r1 * height, r0 * height, along.length(), detailed ? 10 : 7, 1).applyQuaternion(turn).translate(...a.add(b).multiplyScalar(0.5).toArray()), tint));
  };
  for (const s of [-1, 1]) {
    limb([0, 0.775, 0.085 * s], [0.03, 0.74, 0.2 * s], 0.036, 0.034, light); // upper arm in its sleeve
    ball(0.035, 0.03, 0.74, 0.2 * s, light);
    limb([0.03, 0.735, 0.2 * s], [0.055, 0.98, 0.225 * s], 0.03, 0.02, light);
    limb([-0.004, 0.79, 0.07 * s], [0.03, 0.725, 0.205 * s], 0.044, 0.05, dark); // wide sleeve that has slipped down to the elbow
    limb([0.03, 0.725, 0.2 * s], [0.04, 0.8, 0.21 * s], 0.05, 0.036, dark);
    ball(0.024, 0.057, 1, 0.227 * s, light, [0.6, 1.2, 1]);
    if (detailed) for (let f = 0; f < 4; f += 1) limb([0.057, 1.01, (0.213 + f * 0.0105) * s], [0.062, 1.062 - Math.abs(f - 1.4) * 0.006, (0.206 + f * 0.0165) * s], 0.0062, 0.0045, light);
    limb([0.057, 0.995, 0.21 * s], [0.068, 1.03, 0.19 * s], 0.0065, 0.005, light);
  }
  parts.push(tinted(new THREE.CylinderGeometry(0.2 * height, 0.21 * height, 0.03 * height, detailed ? 32 : 14).translate(0, 0.01 * height, 0), dark));
  return parts;
}
