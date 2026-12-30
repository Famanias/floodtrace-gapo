import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { VEHICLES, buildVehicleGeometry, createVehicleMaterial, type VehicleKind } from './roadVehicles';

const KINDS = Object.keys(VEHICLES) as VehicleKind[];

function triangle(geometry: THREE.BufferGeometry, i: number) {
  const { position, normal } = geometry.attributes;
  const index = geometry.index!;
  const corners = [0, 1, 2].map((k) => index.getX(i * 3 + k));
  const [a, b, c] = corners.map((v) => new THREE.Vector3().fromBufferAttribute(position!, v)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  return { face: new THREE.Triangle(a, b, c).getNormal(new THREE.Vector3()), normals: corners.map((v) => new THREE.Vector3().fromBufferAttribute(normal!, v)) };
}

/** Share of rays from around and above the vehicle that meet the back of a face first, which would show as a hole. */
function holes(geometry: THREE.BufferGeometry): number {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const box = geometry.boundingBox!;
  const raycaster = new THREE.Raycaster();
  let hits = 0;
  let backs = 0;
  for (let i = 0; i < 1500; i++) {
    const fraction = (k: number) => (i * k) % 1;
    const target = new THREE.Vector3(fraction(0.754877), fraction(0.569840), fraction(0.362437)).multiply(box.getSize(new THREE.Vector3())).add(box.min);
    const [turn, height] = [fraction(0.618034) * Math.PI * 2, 0.15 + 0.85 * fraction(0.414214)];
    const from = new THREE.Vector3(Math.cos(turn), height, Math.sin(turn)).multiplyScalar(20).add(target);
    raycaster.set(from, target.sub(from).normalize());
    const hit = raycaster.intersectObject(mesh)[0];
    if (!hit) continue;
    hits++;
    if (hit.face!.normal.dot(raycaster.ray.direction) > 1e-3) backs++;
  }
  expect(hits).toBeGreaterThan(300);
  return backs / hits;
}

describe('riders', () => {
  it.each(['motorbike', 'tricycle'] as const)('sit on a %s that is driven, under its roof', (kind) => {
    for (const detail of ['near', 'far'] as const) {
      const [parked, driven] = [false, true].map((ridden) => buildVehicleGeometry(kind, detail, ridden));
      const extra = driven.index!.count - parked.index!.count;
      expect(extra).toBeGreaterThan(0);
      expect(extra / 3).toBeLessThan(detail === 'near' ? 450 : 110);
      if (kind === 'tricycle') expect(driven.boundingBox!.max.y).toBeCloseTo(parked.boundingBox!.max.y);
      else expect(driven.boundingBox!.max.y).toBeCloseTo(1.69, 1);
      expect(holes(driven)).toBeLessThan(0.02);
    }
  });

  it('leave other vehicles as they are', () => {
    expect(buildVehicleGeometry('car', 'far', true).index!.count).toBe(buildVehicleGeometry('car', 'far').index!.count);
  });
});

describe.each(KINDS)('%s', (kind) => {
  const near = buildVehicleGeometry(kind, 'near');
  const far = buildVehicleGeometry(kind, 'far');
  const size = VEHICLES[kind];

  it('stands on the road, centred, with the stated size', () => {
    const box = near.boundingBox!;
    expect(Math.abs(box.min.y)).toBeLessThan(0.01);
    expect(Math.abs(box.max.y - size.height)).toBeLessThan(0.05);
    expect(Math.abs(box.max.x - box.min.x - size.width)).toBeLessThan(0.05);
    expect(Math.abs(box.max.z - box.min.z - size.length)).toBeLessThan(0.05);
    expect(Math.abs(box.max.x + box.min.x)).toBeLessThan(0.02);
    expect(Math.abs(box.max.z + box.min.z)).toBeLessThan(0.02);
  });

  it('keeps the far version inside the near one', () => {
    const outer = near.boundingBox!.clone().expandByScalar(0.03);
    expect(outer.containsBox(far.boundingBox!)).toBe(true);
    const [a, b] = [near, far].map((g) => g.boundingBox!.getSize(new THREE.Vector3())) as [THREE.Vector3, THREE.Vector3];
    expect(b.z / a.z).toBeGreaterThan(0.93);
    expect(b.y / a.y).toBeGreaterThan(0.75);
  });

  it('keeps to the triangle budget', () => {
    expect(near.index!.count / 3).toBeGreaterThan(700);
    expect(near.index!.count / 3).toBeLessThan(1850);
    expect(far.index!.count / 3).toBeLessThan(120);
  });

  it.each([['near', near], ['far', far]] as const)('%s has clean attributes', (_, geometry) => {
    const count = geometry.attributes.position!.count;
    for (const [name, items] of [['position', 3], ['normal', 3], ['color', 3], ['aPaint', 1], ['aGloss', 1]] as const) {
      const attribute = geometry.getAttribute(name);
      expect([attribute.count, attribute.itemSize]).toEqual([count, items]);
      expect(attribute.array.every(Number.isFinite)).toBe(true);
    }
    const { color, aPaint, aGloss } = geometry.attributes;
    let painted = 0;
    for (let i = 0; i < count; i++) {
      const paint = aPaint!.getX(i);
      expect(paint === 0 || paint === 1).toBe(true);
      if (paint) expect([color!.getX(i), color!.getY(i), color!.getZ(i)]).toEqual([1, 1, 1]);
      expect(aGloss!.getX(i)).toBeGreaterThanOrEqual(0);
      expect(aGloss!.getX(i)).toBeLessThanOrEqual(1);
      painted += paint;
    }
    expect(painted).toBeGreaterThan(0);
  });

  it.each([['near', near], ['far', far]] as const)('%s faces outwards everywhere', (_, geometry) => {
    for (let i = 0; i < geometry.index!.count / 3; i++) {
      const { face, normals } = triangle(geometry, i);
      expect(face.length()).toBeCloseTo(1, 3);
      for (const n of normals) {
        expect(n.length()).toBeCloseTo(1, 3);
        expect(n.dot(face)).toBeGreaterThan(0);
      }
    }
    expect(holes(geometry)).toBeLessThan(0.002);
  });
});

describe('tricycle', () => {
  it('has its cab on the right-hand side, which is -x when the front is +z', () => {
    const { position, color } = buildVehicleGeometry('tricycle', 'near').attributes;
    // The bench is the only dark red part.
    const seat: number[] = [];
    for (let i = 0; i < position!.count; i++) if (color!.getX(i) > 0.035 && color!.getX(i) < 0.05 && color!.getY(i) < 0.02) seat.push(position!.getX(i));
    expect(seat.length).toBeGreaterThan(0);
    expect(seat.reduce((a, b) => a + b) / seat.length).toBeLessThan(-0.2);
  });
});

describe('material', () => {
  it('finds every shader line it replaces', () => {
    const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
    const shader = { vertexShader, fragmentShader, uniforms: {} } as unknown as THREE.WebGLProgramParametersWithUniforms;
    createVehicleMaterial().onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
    expect(shader.vertexShader).toContain('instanceColor.rgb, aPaint');
    expect(shader.fragmentShader).toContain('float roughnessFactor = mix(');
    expect(shader.fragmentShader).toContain('float metalnessFactor = 0.65');
    expect(shader.fragmentShader).toContain('diffuseColor.rgb = mix(diffuseColor.rgb * vColor.rgb');
  });
});
