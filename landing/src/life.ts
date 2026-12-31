import * as THREE from 'three';
import { seeded } from '../../src/city/buildingStyle';
import { buildVehicleGeometry, createVehicleMaterial, VEHICLES, type VehicleKind } from '../../src/city/roadVehicles';
import { BLOCK, FLOOD_CELLS } from './block';
import { Kit, propMaterial } from './kit';
import { readRoads, type Land } from './land';
import type { Pack } from './pack';
import { dress, G } from './shading';

interface Bridge { x: number; z: number; dx: number; dz: number; length: number; width: number; high: (s: number) => number }

/** Where the bridges cross, and how high their decks stand: clear of the river on an ordinary day, with a ramp at each end. */
function planBridges(pack: Pack, land: Land): Bridge[] {
  const list = pack.u16('bridges');
  const saved = pack.i16('flood');
  const [ox, oz] = pack.floodOrigin;
  const river = new Int32Array(FLOOD_CELLS ** 2);
  for (let i = 0; i < river.length; i += 1) river[i] = saved[i]! + (i ? river[i - 1]! : 0);
  const bridges: Bridge[] = [];
  for (let i = 0; i < list.length; i += 5) {
    const [ax, az, bx, bz] = [list[i]! / 10 + BLOCK.x0, list[i + 1]! / 10 + BLOCK.z0, list[i + 2]! / 10 + BLOCK.x0, list[i + 3]! / 10 + BLOCK.z0];
    const span = Math.hypot(bx - ax, bz - az);
    const [dx, dz] = [(bx - ax) / span, (bz - az) / span];
    const [x, z] = [(ax + bx) / 2, (az + bz) / 2];
    const ramp = 13;
    const length = span + ramp * 2;
    const ground = (s: number) => land.sample(x + dx * s, z + dz * s);
    const [ya, yb] = [ground(-length / 2) + 0.08, ground(length / 2) + 0.08];
    const water = river[Math.round((z - oz) / 30) * FLOOD_CELLS + Math.round((x - ox) / 30)]! / 50;
    const deck = Math.max(water + 1.7, 1.8, ground(-span / 2) + 0.3, ground(span / 2) + 0.3);
    const ease = (t: number) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };
    const high = (s: number) => {
      const top = deck + 0.7 * (1 - (2 * s / length) ** 2);
      const [a, b] = [ease((s + length / 2) / (ramp + 5)), ease((length / 2 - s) / (ramp + 5))];
      return s < 0 ? ya + (top - ya) * a : yb + (top - yb) * b;
    };
    bridges.push({ x, z, dx, dz, length, width: Math.max(6, list[i + 4]! / 10 + 2.4), high });
  }
  return bridges;
}

/** Bridges, with a deck, rails and piers. */
function buildBridges(bridges: Bridge[]): Kit {
  const kit = new Kit();
  for (const { x, z, dx, dz, length, width, high: y } of bridges) {
    kit.place(x, 0, z, Math.atan2(-dz, dx));
    const parts = Math.max(8, Math.round(length / 5));
    const at = (k: number) => -length / 2 + (k / parts) * length;
    for (let k = 0; k < parts; k += 1) {
      const [s, t] = [at(k), at(k + 1)];
      const [p, q] = [y(s), y(t)];
      // The ramps stand on solid walls.
      const under = Math.abs(s + t) / 2 > length / 2 - 12 ? 7 : 1.3;
      const strip = (z0: number, z1: number, up: number, color: string) => kit.quad([s, p + up, z1], [t, q + up, z1], [t, q + up, z0], [s, p + up, z0], color);
      strip(-width / 2 + 1, width / 2 - 1, 0, '#4d4e50');
      if (k % 2) strip(-0.09, 0.09, 0.03, '#d9d4c2');
      for (const side of [-1, 1]) {
        strip(Math.min(side * width / 2, side * (width / 2 - 1)), Math.max(side * width / 2, side * (width / 2 - 1)), 0.2, '#aaa59a');
        const e = side * width / 2;
        const wall: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]] = [[s, p - under, e], [t, q - under, e], [t, q + 0.2, e], [s, p + 0.2, e]];
        kit.quad(...(side > 0 ? wall : [wall[1], wall[0], wall[3], wall[2]] as typeof wall), '#b9b3a4');
        for (const [h, thick] of [[1.15, 0.16], [0.72, 0.1]] as const) kit.bar([s, p + h, e], [t, q + h, e], thick, '#e8e2cf');
        for (const o of [0, 0.5]) kit.box(s + (t - s) * o, p + (q - p) * o + 0.7, e, 0.24, 1.05, 0.26, '#d8d1bd');
      }
      kit.quad([s, p - 1.3, -width / 2], [t, q - 1.3, -width / 2], [t, q - 1.3, width / 2], [s, p - 1.3, width / 2], '#7f7b72');
      if (under < 2 && k % 3 === 0) for (const o of [-width * 0.3, width * 0.3]) kit.post(s, -6, o, p - 1.2, 0.85, 0.8, '#98938a');
    }
  }
  return kit;
}

function buildBoats(): Kit {
  const kit = new Kit();
  // A container ship on its way in.
  const ship = (x: number, z: number, turn: number, hull: string, seed: number) => {
    kit.place(x, 0, z, turn);
    kit.hull([[-92, 12, 6, 12], [-80, 15, 11, 11], [-30, 15.5, 14, 10.5], [45, 15.5, 13, 10.5], [72, 12, 6, 12], [88, 6, 1.5, 14], [98, 0.4, 0.2, 15.5]], 8, hull, '#7a4a3b', '#7b2a22');
    const colors = ['#b8412c', '#2f6db0', '#d8a12b', '#3f7f5a', '#c9c6bd', '#7c3f63', '#e0692c'];
    for (let bay = 0; bay < 9; bay += 1) for (let row = -2; row <= 2; row += 1) {
      const high = 2 + Math.floor(seeded(seed + bay * 7 + row, 3) * 4);
      for (let k = 0; k < high; k += 1) kit.box(-50 + bay * 13.4, 12 + k * 2.75, row * 5.4, 12.4, 2.6, 5, colors[Math.floor(seeded(seed + bay * 31 + row * 5 + k, 4) * 7)]!);
    }
    kit.box(-76, 22, 0, 13, 24, 25, '#e9e6dc');
    kit.box(-75, 35.5, 0, 9, 3.4, 29, '#e9e6dc');
    for (let f = 0; f < 5; f += 1) kit.box(-69.4, 15.5 + f * 4, 0, 0.5, 1.5, 21, '#24323d');
    kit.box(-70.4, 35.6, 0, 0.6, 1.8, 26, '#24323d');
    kit.box(-86, 28, 0, 6, 14, 7, hull);
    kit.post(-75, 37, 0, 47, 0.5, 0.2, '#d8d5ca');
    kit.post(84, 14, 0, 26, 0.5, 0.3, '#d8d5ca');
  };
  ship(-1310, 2520, 0.28, '#1f3f67', 5);
  ship(900, 2330, 1.35, '#7d2f28', 60);
  // Bancas, the outrigger boats of the bay.
  const paints = ['#e8e4d6', '#f0b92f', '#3d8fc2', '#d24e33', '#e8e4d6', '#58a06c'];
  const spots: Array<[number, number, number]> = [[-2230, 1290, 0.5], [-2170, 1420, 1.2], [-2290, 980, -0.4], [-2080, 1950, 0.2], [-1800, 2180, 0.9], [-2350, 420, 1.4], [-2280, 330, 0.7], [-2400, 1700, 0.1], [470, 1980, 0.6], [-1500, 2140, -0.3]];
  spots.forEach(([x, z, turn], i) => {
    kit.place(x, 0.1, z, turn, 1.5);
    const paint = paints[i % paints.length]!;
    kit.hull([[-7, 0.35, 0.1, 1.5], [-4, 0.95, 0.3, 1.1], [2, 1, 0.35, 1.1], [5.5, 0.55, 0.15, 1.4], [8, 0.05, 0.03, 2.3]], 0.5, paint, '#a5825a', '#26425c');
    for (const s of [-1, 1]) {
      kit.bar([-5.5, 0.25, s * 4.2], [5.5, 0.35, s * 4.2], 0.24, '#d9c796');
      for (const u of [-3, 0, 3]) kit.bar([u, 1.35, 0], [u, 0.35, s * 4.2], 0.13, '#c9b47e');
    }
    kit.box(-1.2, 2.7, 0, 4.4, 0.12, 2.2, i % 2 ? '#2e6fc0' : '#e7e2d2');
    for (const [u, v] of [[-3.2, -0.9], [-3.2, 0.9], [0.8, -0.9], [0.8, 0.9]]) kit.bar([u!, 1, v!], [u!, 2.7, v!], 0.09, '#8d7a58');
  });
  return kit;
}

interface Route { x: Float32Array; y: Float32Array; z: Float32Array; s: Float32Array; length: number; half: number; major: boolean }
interface Ride { route: number; s: number; speed: number; dir: 1 | -1; mesh: number; slot: number; size: number }

/** Traffic, street light and boats. */
export class Life {
  readonly group = new THREE.Group();
  private readonly routes: Route[] = [];
  private readonly rides: Ride[] = [];
  private readonly meshes: THREE.InstancedMesh[] = [];
  private readonly lights: THREE.Points;
  private readonly lamps: number;
  private readonly matrix = new THREE.Matrix4();
  private readonly glow = { value: 0 };
  /** 1 lets the traffic through, 0 clears the streets. */
  open = 1;

  constructor(pack: Pack, private readonly land: Land, cars: number) {
    const material = propMaterial();
    const decks = planBridges(pack, land);
    const bridges = new THREE.Mesh(buildBridges(decks).geometry(), material);
    bridges.castShadow = bridges.receiveShadow = true;
    const boats = new THREE.Mesh(buildBoats().geometry(), material);
    boats.castShadow = true;
    boats.userData.noSky = true;
    this.group.add(bridges, boats);

    const lamps: number[] = [];
    for (const road of readRoads(pack)) {
      const n = road.points.length / 2;
      let length = 0;
      const s = new Float32Array(n);
      for (let i = 1; i < n; i += 1) s[i] = length += Math.hypot(road.points[i * 2]! - road.points[i * 2 - 2]!, road.points[i * 2 + 1]! - road.points[i * 2 - 1]!);
      const steps = Math.max(1, Math.round(length / 7));
      const route: Route = { x: new Float32Array(steps + 1), y: new Float32Array(steps + 1), z: new Float32Array(steps + 1), s: new Float32Array(0), length, half: road.width / 2, major: road.kind === 0 };
      let k = 0;
      for (let i = 0; i <= steps; i += 1) {
        const at = (i / steps) * length;
        while (k < n - 2 && s[k + 1]! < at) k += 1;
        const t = Math.min(1, (at - s[k]!) / Math.max(0.01, s[k + 1]! - s[k]!));
        route.x[i] = road.points[k * 2]! + (road.points[k * 2 + 2]! - road.points[k * 2]!) * t;
        route.z[i] = road.points[k * 2 + 1]! + (road.points[k * 2 + 3]! - road.points[k * 2 + 1]!) * t;
        route.y[i] = land.sample(route.x[i]!, route.z[i]!);
      }
      // Over a river the road runs level from bank to bank.
      for (let i = 1; i < steps; i += 1) if (land.maskAt(route.x[i]!, route.z[i]!) >= 200 || route.y[i]! < 0.5) {
        let a = i - 1; let b = i + 1;
        while (b < steps && (land.maskAt(route.x[b]!, route.z[b]!) >= 200 || land.sample(route.x[b]!, route.z[b]!) < 0.5)) b += 1;
        a = Math.max(0, a - 1); b = Math.min(steps, b + 1);
        for (let j = a + 1; j < b; j += 1) { const t = (j - a) / (b - a); route.y[j] = Math.max(1.6, route.y[a]!) * (1 - t) + Math.max(1.6, route.y[b]!) * t + 0.5 + 0.9 * (1 - (2 * t - 1) ** 2); }
        i = b;
      }
      for (let i = 0; i <= steps; i += 1) for (const b of decks) {
        const [u, v] = [route.x[i]! - b.x, route.z[i]! - b.z];
        const [s, side] = [u * b.dx + v * b.dz, u * b.dz - v * b.dx];
        if (Math.abs(side) < b.width / 2 + 1 && Math.abs(s) < b.length / 2) route.y[i] = Math.max(route.y[i]!, b.high(s));
      }
      if (road.kind < 2) for (let i = 2; i < steps; i += 5) {
        const [dx, dz] = [route.x[i + 1]! - route.x[i]!, route.z[i + 1]! - route.z[i]!];
        const l = Math.hypot(dx, dz) || 1;
        const side = i % 2 ? 1 : -1;
        lamps.push(route.x[i]! - (dz / l) * side * (route.half + 0.5), route.y[i]! + 7.5, route.z[i]! + (dx / l) * side * (route.half + 0.5));
      } else for (let i = 3; i < steps; i += 9) if (seeded(i + lamps.length, 9) < 0.55) lamps.push(route.x[i]!, route.y[i]! + 6.2, route.z[i]!);
      if (road.kind < 2 && length > 90) this.routes.push(route);
    }
    this.lamps = lamps.length / 3;

    const kinds: Array<[VehicleKind, number]> = [['jeepney', 0.3], ['tricycle', 0.22], ['car', 0.2], ['suv', 0.12], ['van', 0.08], ['truck', 0.08]];
    const total = this.routes.reduce((sum, r) => sum + r.length * (r.major ? 2 : 1), 0);
    const picks: number[][] = kinds.map(() => []);
    for (let i = 0; i < cars; i += 1) {
      let at = seeded(i, 60) * total;
      const route = Math.max(0, this.routes.findIndex((r) => (at -= r.length * (r.major ? 2 : 1)) < 0));
      let roll = seeded(i, 61);
      const mesh = Math.max(0, kinds.findIndex(([, share]) => (roll -= share) < 0));
      this.rides.push({ route, s: seeded(i, 62) * this.routes[route]!.length, speed: (this.routes[route]!.major ? 11 : 7.5) * (0.75 + 0.5 * seeded(i, 63)), dir: seeded(i, 64) < 0.5 ? 1 : -1, mesh, slot: picks[mesh]!.length, size: 1.25 });
      picks[mesh]!.push(i);
    }
    const paint = dress(createVehicleMaterial(), { key: 'cars' });
    kinds.forEach(([kind], m) => {
      const mesh = new THREE.InstancedMesh(buildVehicleGeometry(kind, 'far', true), paint, Math.max(1, picks[m]!.length));
      const colors = VEHICLES[kind].paints;
      picks[m]!.forEach((i, slot) => mesh.setColorAt(slot, new THREE.Color(colors[Math.floor(seeded(i, 65) * colors.length)]!)));
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.userData.noSky = true;
      this.meshes.push(mesh);
      this.group.add(mesh);
    });

    // One point of light for each lamp, and one for each vehicle.
    const position = new Float32Array((this.lamps + cars) * 3);
    position.set(lamps);
    const tone = new Float32Array(this.lamps + cars);
    for (let i = 0; i < tone.length; i += 1) tone[i] = i < this.lamps ? (seeded(i, 70) < 0.75 ? 0 : 1) : 2;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('aTone', new THREE.BufferAttribute(tone, 1));
    this.lights = new THREE.Points(geometry, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      uniforms: { uGlow: this.glow, uScale: { value: 1 } },
      vertexShader: 'attribute float aTone; varying float vTone; uniform float uScale; void main() { vTone = aTone; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = clamp(uScale * (aTone > 1.5 ? 11.0 : 19.0) / -p.z, 1.6, 90.0); }',
      fragmentShader: 'varying float vTone; uniform float uGlow; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-d * d * 5.0) * 0.5 + smoothstep(0.34, 0.1, d) * 1.1; vec3 c = vTone < 0.5 ? vec3(1.0, 0.56, 0.2) : vTone < 1.5 ? vec3(0.72, 0.88, 1.0) : vec3(1.0, 0.86, 0.62); gl_FragColor = vec4(c * a * uGlow * 1.5, 1.0); }',
    }));
    this.lights.frustumCulled = false;
    this.lights.renderOrder = 4;
    this.lights.userData.noSky = true;
    this.group.add(this.lights);
  }

  update(seconds: number, pixels: number, deep: Uint8Array | undefined): void {
    const { matrix } = this;
    const e = matrix.elements;
    const position = this.lights.geometry.getAttribute('position') as THREE.BufferAttribute;
    const [ox, oz] = this.land.pack.floodOrigin;
    this.rides.forEach((ride, i) => {
      const r = this.routes[ride.route]!;
      ride.s += ride.speed * seconds;
      if (ride.s > r.length) ride.s -= r.length;
      const at = ride.dir > 0 ? ride.s : r.length - ride.s;
      const n = r.x.length - 1;
      const f = Math.min(n - 0.001, Math.max(0, (at / r.length) * n));
      const k = Math.floor(f);
      const t = f - k;
      let [dx, dz] = [r.x[k + 1]! - r.x[k]!, r.z[k + 1]! - r.z[k]!];
      const l = Math.hypot(dx, dz) || 1;
      dx = (dx / l) * ride.dir;
      dz = (dz / l) * ride.dir;
      const lane = r.half * 0.45;
      const x = r.x[k]! + (r.x[k + 1]! - r.x[k]!) * t - dz * lane;
      const z = r.z[k]! + (r.z[k + 1]! - r.z[k]!) * t + dx * lane;
      const y = r.y[k]! + (r.y[k + 1]! - r.y[k]!) * t + 0.12;
      let size = ride.size * Math.min(1, ride.s / 12, (r.length - ride.s) / 12) * this.open;
      if (deep) {
        const cell = Math.round((z - oz) / 30) * FLOOD_CELLS + Math.round((x - ox) / 30);
        if ((deep[cell * 4] ?? 0) > 38) size = 0;
      }
      size = Math.max(size, 0.0001);
      // The vehicles are modelled facing along x or z; see VEHICLES.
      e[0] = dz * size; e[1] = 0; e[2] = -dx * size; e[3] = 0;
      e[4] = 0; e[5] = size; e[6] = 0; e[7] = 0;
      e[8] = dx * size; e[9] = 0; e[10] = dz * size; e[11] = 0;
      e[12] = x; e[13] = y; e[14] = z; e[15] = 1;
      this.meshes[ride.mesh]!.setMatrixAt(ride.slot, matrix);
      position.setXYZ(this.lamps + i, x + dx * 3, size > 0.1 ? y + 1.1 : -900, z + dz * 3);
    });
    for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true;
    this.glow.value = G.gNight.value;
    this.lights.visible = this.glow.value > 0.02;
    if (this.lights.visible) position.needsUpdate = true;
    (this.lights.material as THREE.ShaderMaterial).uniforms.uScale!.value = pixels;
  }
}
