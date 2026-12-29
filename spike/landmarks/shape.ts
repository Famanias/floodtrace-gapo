import * as THREE from 'three';
import type { ModelBuilder, Surface } from './kit';

/** Color every corner of a mesh by its position. */
export function paint(geometry: THREE.BufferGeometry, color: (x: number, y: number, z: number) => THREE.Color): THREE.BufferGeometry {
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
export function joinSeam(geometry: THREE.BufferGeometry, columns: number, rows: number): void {
  const normal = geometry.getAttribute('normal');
  for (let row = 0; row < rows; row += 1) {
    const [a, b] = [row * columns, row * columns + columns - 1];
    const joined = new THREE.Vector3().fromBufferAttribute(normal, a).add(new THREE.Vector3().fromBufferAttribute(normal, b)).normalize();
    normal.setXYZ(a, joined.x, joined.y, joined.z);
    normal.setXYZ(b, joined.x, joined.y, joined.z);
  }
}

/** Add finished meshes to a model: turned by angleDeg around their own middle, then moved to (u, v, y). */
export function place(m: ModelBuilder, surface: Surface, parts: THREE.BufferGeometry[], angleDeg: number, u: number, v: number, y: number): void {
  for (const part of parts) m.mesh(surface, part.rotateY((angleDeg * Math.PI) / 180).translate(u, y, -v));
}
