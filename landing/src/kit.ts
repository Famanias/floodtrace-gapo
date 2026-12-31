import * as THREE from 'three';
import { dress } from './shading';

type V3 = readonly [number, number, number];

/** Collects simple coloured solids into one mesh. */
export class Kit {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly color: number[] = [];
  private readonly at = new THREE.Matrix4();
  private readonly tint = new THREE.Color();

  /** Draw what follows at this place, turned around the vertical. */
  place(x: number, y: number, z: number, turn = 0, size = 1): this {
    this.at.makeRotationY(turn).scale(new THREE.Vector3(size, size, size)).setPosition(x, y, z);
    return this;
  }

  tri(a: V3, b: V3, c: V3, color: string): void {
    const [p, q, r] = [a, b, c].map((v) => new THREE.Vector3(...v).applyMatrix4(this.at)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const n = q.clone().sub(p).cross(r.clone().sub(p));
    if (n.lengthSq() < 1e-9) return;
    n.normalize();
    this.tint.set(color);
    for (const v of [p, q, r]) {
      this.position.push(v.x, v.y, v.z);
      this.normal.push(n.x, n.y, n.z);
      this.color.push(this.tint.r, this.tint.g, this.tint.b);
    }
  }

  quad(a: V3, b: V3, c: V3, d: V3, color: string): void { this.tri(a, b, c, color); this.tri(a, c, d, color); }

  /** A box by its middle and full size. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: string, top = color): void {
    const [x0, x1, y0, y1, z0, z1] = [x - w / 2, x + w / 2, y - h / 2, y + h / 2, z - d / 2, z + d / 2];
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], top);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color);
  }

  /** A bar between two points. */
  bar(a: V3, b: V3, width: number, color: string): void {
    const [p, q] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
    const along = q.clone().sub(p).normalize();
    const side = new THREE.Vector3(0, 1, 0).cross(along);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize().multiplyScalar(width / 2);
    const up = along.clone().cross(side).normalize().multiplyScalar(width / 2);
    const corner = (v: THREE.Vector3, s: number, u: number): V3 => [v.x + side.x * s + up.x * u, v.y + side.y * s + up.y * u, v.z + side.z * s + up.z * u];
    const around = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
    around.forEach(([s, u], i) => {
      const [t, w] = around[(i + 1) % 4]!;
      this.quad(corner(p, t, w), corner(p, s, u), corner(q, s, u), corner(q, t, w), color);
    });
  }

  /** A round post, wide at the foot or not. */
  post(x: number, y0: number, z: number, y1: number, r0: number, r1: number, color: string, sides = 10): void {
    for (let i = 0; i < sides; i += 1) {
      const [a, b] = [(i / sides) * Math.PI * 2, ((i + 1) / sides) * Math.PI * 2];
      const p = (t: number, r: number, y: number): V3 => [x + Math.cos(t) * r, y, z + Math.sin(t) * r];
      this.quad(p(b, r0, y0), p(a, r0, y0), p(a, r1, y1), p(b, r1, y1), color);
      this.tri([x, y1, z], p(b, r1, y1), p(a, r1, y1), color);
    }
  }

  /** A hull along x from outlines at several stations: half beam at the deck, half beam at the keel, deck height. */
  hull(stations: ReadonlyArray<readonly [x: number, beam: number, keel: number, deck: number]>, draught: number, color: string, deckColor: string, boot = color): void {
    for (let i = 0; i + 1 < stations.length; i += 1) {
      const [x0, b0, k0, d0] = stations[i]!;
      const [x1, b1, k1, d1] = stations[i + 1]!;
      for (const s of [1, -1]) {
        const face = (a: V3, b: V3, c: V3, d: V3, tone: string) => (s > 0 ? this.quad(a, b, c, d, tone) : this.quad(d, c, b, a, tone));
        const w = 0.35;
        const m0 = k0 + (b0 - k0) * w;
        const m1 = k1 + (b1 - k1) * w;
        const y = -draught * 0.1 + 0.6;
        face([x0, -draught, k0 * s], [x1, -draught, k1 * s], [x1, y, m1 * s], [x0, y, m0 * s], boot);
        face([x0, y, m0 * s], [x1, y, m1 * s], [x1, d1, b1 * s], [x0, d0, b0 * s], color);
        face([x0, d0 - 0.5, 0], [x0, d0 - 0.5, b0 * s], [x1, d1 - 0.5, b1 * s], [x1, d1 - 0.5, 0], deckColor);
      }
    }
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    return geometry;
  }
}

/** Paint, concrete and steel for everything made with the kit. */
export const propMaterial = (): THREE.MeshLambertMaterial => dress(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), {
  key: 'props',
  color: 'diffuseColor.rgb *= 0.86 + 0.24 * vnoise(vWorld.xz * 0.9 + vWorld.y * 0.7);',
});
