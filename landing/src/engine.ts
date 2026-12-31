import * as THREE from 'three';
import { BLOCK } from './block';
import { heightTextures, Land, createLand, paintPlan, readRoads, BASE_Y } from './land';
import { createHouses, readFootprints } from './houses';
import { SANTA_RITA } from './block';
import type { Pack } from './pack';
import { G, Pass, PLACE_GLSL } from './shading';
import { Storm } from './storm';
import { createTrees, treeSpots } from './trees';
import { Life } from './life';
import { Marks, TOUR } from './marks';
import { buildQuarter, buildStreet, Garden, quarterKit } from './near';
import type { LandmarkSite } from '../../src/city/landmarks/build';
import { Water } from './water';

export interface Tier {
  name: string;
  /** Pixels drawn for each pixel of the page, at most. */
  dpr: number;
  /** Size of the cloud picture, as a share of the whole. */
  cloud: number;
  steps: number;
  shadow: number;
  /** Rounds of the water calculation in a frame. */
  water: number;
  blur: boolean;
}

export const TIERS: Tier[] = [
  { name: 'high', dpr: 2, cloud: 0.42, steps: 44, shadow: 4096, water: 7, blur: true },
  { name: 'good', dpr: 1.5, cloud: 0.4, steps: 38, shadow: 4096, water: 6, blur: true },
  { name: 'medium', dpr: 1.15, cloud: 0.38, steps: 32, shadow: 2048, water: 4, blur: true },
  { name: 'light', dpr: 1, cloud: 0.3, steps: 24, shadow: 2048, water: 3, blur: false },
  { name: 'least', dpr: 0.75, cloud: 0.34, steps: 22, shadow: 1024, water: 2, blur: false },
];

/** Side of the sharp street plan, in metres. */
const NEAR_SPAN = 640;

/** A place that the camera comes close to. */
interface Corner { x: number; z: number; r: number; detail: number; prints: ReturnType<typeof readFootprints>; plain: THREE.Group; full?: THREE.Group }

/** Whether a tree would stand in the middle of a landmark. */
function onGrounds(site: LandmarkSite, x: number, z: number): boolean {
  const angle = (site.angleDeg * Math.PI) / 180;
  const [dx, dz] = [x - site.x, z - site.z];
  const [u, v] = [dx * Math.cos(angle) - dz * Math.sin(angle), -dx * Math.sin(angle) - dz * Math.cos(angle)];
  const spread = 4;
  const us = site.outline.map((p) => p[0]);
  const vs = site.outline.map((p) => p[1]);
  const box = site.grounds ?? [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  return u > box[0]! - spread && u < box[1]! + spread && v > box[2]! - spread && v < box[3]! + spread;
}

/** Everything the story changes from chapter to chapter. */
export interface Mood {
  sun: THREE.Color;
  sunPower: number;
  sky: THREE.Color;
  skyPower: number;
  night: number;
  overcast: number;
  air: number;
  airColor: THREE.Color;
  exposure: number;
  floor: number;
}

const COMPOSITE = /* glsl */ `
uniform sampler2D uScene, uCloud, uSceneDepth;
uniform vec3 uEyeAt;
uniform mat4 uUnproject;
uniform float uExposure, uFloor, uBlur, uBloom, uSeed;
uniform vec4 gFlash;
uniform vec2 uCloudPx, uFocus;
out vec4 o;
${PLACE_GLSL}
vec3 film(vec3 x) {
  x *= uExposure;
  // A soft shoulder that keeps colours clean.
  const mat3 toFilm = mat3(0.76, 0.07, 0.03, 0.19, 0.87, 0.11, 0.05, 0.06, 0.86);
  const mat3 back = mat3(1.348, -0.105, -0.032, -0.289, 1.181, -0.14, -0.058, -0.076, 1.173);
  x = toFilm * x;
  x = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  return clamp(back * x, 0.0, 1.0);
}
vec3 screen(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float boxShadow(vec2 p, vec2 c, vec2 half0, float soft) {
  vec2 d = abs(p - c) - half0;
  float outside = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  return 1.0 - smoothstep(-soft * 0.35, soft, outside);
}
vec4 cloudAt(vec2 uv) {
  // Smooth the grain that the few samples along each ray leave.
  vec4 c = texture(uCloud, uv) * 0.36;
  c += (texture(uCloud, uv + uCloudPx * vec2(1.1, 0.35)) + texture(uCloud, uv + uCloudPx * vec2(-0.35, 1.1)) + texture(uCloud, uv - uCloudPx * vec2(1.1, 0.35)) + texture(uCloud, uv - uCloudPx * vec2(-0.35, 1.1))) * 0.16;
  return c;
}
void main() {
  vec4 scene = texture(uScene, vUv);
  if (uBlur > 0.0) {
    // The near and far edges go soft, as they do in a photograph of a small model.
    float z = texture(uSceneDepth, vUv).r;
    vec4 hit = uUnproject * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
    float far = z >= 1.0 ? uFocus.x : length(hit.xyz / hit.w - uEyeAt);
    float soft = clamp(abs(far / uFocus.x - 1.0) * uFocus.y - 0.35, 0.0, 1.0) * uBlur;
    if (soft > 0.02) {
      vec2 px = soft * 3.4 / vec2(textureSize(uScene, 0));
      vec4 sum = scene;
      for (int i = 0; i < 8; i++) { float a = float(i) * 2.399; float r = sqrt(float(i) + 0.7) / 2.8; sum += textureLod(uScene, vUv + vec2(cos(a), sin(a)) * r * px * 1.6, soft * 1.4); }
      scene = sum / 9.0;
    }
  }
  vec4 far = uUnproject * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 dir = normalize(far.xyz / far.w - uEyeAt);
  // The model stands on the page itself, so its shadow is drawn there and the rest stays clear.
  float shade = 0.0;
  if (dir.y < -0.001 && uFloor > 0.0) {
    float t = (${(BASE_Y - 30).toFixed(1)} - uEyeAt.y) / dir.y;
    vec2 p = uEyeAt.xz + dir.xz * t;
    vec2 c = vec2(BLOCK_X, BLOCK_Z) + BLOCK_SIZE * 0.5;
    shade = 0.5 * boxShadow(p, c + vec2(190.0, -120.0), vec2(BLOCK_SIZE * 0.5), 900.0) + 0.42 * boxShadow(p, c, vec2(BLOCK_SIZE * 0.5 - 40.0), 190.0);
    shade = shade * uFloor * 0.8 + (hash12(gl_FragCoord.xy + uSeed) - 0.5) / 90.0;
  }
  vec4 cloud = cloudAt(vUv);
  vec3 lit = scene.rgb * (1.0 - cloud.a) + cloud.rgb;
  float cover = 1.0 - (1.0 - scene.a) * (1.0 - cloud.a);
  if (uBloom > 0.0) {
    vec3 glow = textureLod(uScene, vUv, 3.0).rgb * 0.3 + textureLod(uScene, vUv, 4.5).rgb * 0.4 + textureLod(uScene, vUv, 6.0).rgb * 0.3;
    lit += glow * uBloom * (1.0 - cloud.a);
    cover = min(1.0, cover + dot(glow, vec3(0.4)) * uBloom);
  }
  vec3 picture = screen(film(lit / max(cover, 0.001)));
  picture += (hash12(gl_FragCoord.xy + uSeed) - 0.5) / 160.0;
  o = vec4(picture * cover, cover + max(shade, 0.0) * (1.0 - cover));
}`;

/** How much sky each spot of ground sees: rays over a height map of the whole town. */
const SKY = /* glsl */ `
uniform sampler2D uTops;
out vec4 o;
void main() {
  float metres = ${BLOCK.size.toFixed(1)}, h = texture(uTops, vUv).r + 0.4;
  float sum = 0.0;
  float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 0.3927;
  for (int a = 0; a < 16; a++) {
    float angle = float(a) * 0.3927 + turn;
    vec2 dir = vec2(cos(angle), sin(angle));
    float high = 0.0, reach = 2.4;
    for (int i = 0; i < 9; i++) {
      float top = texture(uTops, vUv + dir * reach / metres).r - h;
      high = max(high, top / sqrt(top * top + reach * reach) * smoothstep(420.0, 60.0, reach));
      reach *= 1.72;
    }
    sum += 1.0 - high * high * 0.35 - high * 0.65;
  }
  o = vec4(pow(sum / 16.0, 1.25), 0.0, 0.0, 1.0);
}`;

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1, 20, 40000);
  readonly sunLight = new THREE.DirectionalLight('#ffffff', 3);
  readonly skyLight = new THREE.HemisphereLight('#ffffff', '#8a8068', 1);
  readonly colors = { uSunColor: { value: new THREE.Color() }, uSkyColor: { value: new THREE.Color() } };
  readonly target = new THREE.Vector3();
  land!: Land;
  water!: Water;
  storm!: Storm;
  tier: Tier;
  small: boolean;
  private picture!: THREE.WebGLRenderTarget;
  private clouds!: THREE.WebGLRenderTarget;
  private composite!: Pass;
  private readonly unproject = new THREE.Matrix4();
  private shadowAt = new THREE.Vector3(1e9, 0, 0);
  private shadowSize = 0;
  private readonly shadowSun = new THREE.Vector3();
  /** How long the last picture took. Building work in between may take as long, and no longer. */
  frameMs = 0;
  /** True when pictures are drawn one at a time, so that each may take longer. */
  patient = false;
  width = 1;
  height = 1;
  seed = 0;

  constructor(readonly canvas: HTMLCanvasElement, tier: number, small: boolean) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'high-performance', stencil: false, depth: false });
    const { renderer } = this;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.autoClear = false;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.info.autoReset = false;
    renderer.setPixelRatio(1);
    this.tier = TIERS[tier]!;
    this.small = small;
    renderer.extensions.has('EXT_color_buffer_float');
    renderer.extensions.has('EXT_color_buffer_half_float');
    this.scene.add(this.sunLight, this.sunLight.target, this.skyLight);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.bias = -0.0006;
    this.sunLight.shadow.normalBias = 1.2;
  }

  /** Build the model in slices, so that the page stays alive. */
  async build(pack: Pack, onStep: (share: number) => void): Promise<void> {
    const rest = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    const { renderer, scene, small } = this;
    const land = (this.land = new Land(pack));
    const { exact, smooth } = heightTextures(land);
    G.gHeight.value = smooth;
    onStep(0.1);
    await rest();
    const prints = readFootprints(pack);
    const roads = readRoads(pack);
    const rings = prints.map((p) => p.outer);
    const plan = paintPlan(roads, rings, BLOCK.x0, BLOCK.z0, BLOCK.size, small ? 2048 : 4096, false);
    this.sites = pack.landmarks as LandmarkSite[];
    this.corners = [
      { ...SANTA_RITA, r: small ? 230 : 330, detail: small ? 62 : 118, prints: [], plain: new THREE.Group() },
      ...this.sites.filter((l) => TOUR.some((t) => t.id === l.id)).map(({ x, z }) => ({ x, z, r: small ? 80 : 150, detail: small ? 0 : 75, prints: [], plain: new THREE.Group() })),
    ];
    Object.assign(this, { prints, roads, rings });
    this.nearBox.set(0, 0, NEAR_SPAN, 0);
    this.paintNear(SANTA_RITA.x, SANTA_RITA.z);
    onStep(0.25);
    await rest();
    scene.add(createLand(land, plan, this.nearPlan!, this.nearBox));
    onStep(0.4);
    await rest();
    scene.add(createHouses(prints.filter((p) => {
      const near = this.corners.filter((c) => Math.hypot(p.outer[0]! - c.x, p.outer[1]! - c.z) < c.r).sort((a, b) => Math.hypot(p.outer[0]! - a.x, p.outer[1]! - a.z) - Math.hypot(p.outer[0]! - b.x, p.outer[1]! - b.z))[0];
      near?.prints.push(p);
      return !near;
    }), land));
    for (const c of this.corners) { c.plain = createHouses(c.prints, land); scene.add(c.plain); }
    onStep(0.6);
    await rest();
    const { far, near: fine } = treeSpots(land, small ? 9000 : 26000, (x, z) => this.corners.some((c) => Math.hypot(x - c.x, z - c.z) < c.r), (x, z) => this.sites.some((l) => onGrounds(l, x, z)));
    this.fine = fine;
    scene.add(createTrees(land, far));
    onStep(0.7);
    await rest();
    this.water = new Water(renderer, land, pack, exact, smooth, this.colors, small, !small);
    scene.add(this.water.mesh);
    onStep(0.8);
    await rest();
    this.storm = new Storm(renderer, smooth, this.colors, small ? 48 : 64, small ? 2600 : 7000);
    scene.add(this.storm.rain, this.storm.closeRain);
    this.composite = new Pass(COMPOSITE, {
      uScene: { value: null }, uCloud: { value: null }, uSceneDepth: { value: null }, uEyeAt: { value: this.camera.position },
      uUnproject: { value: this.unproject }, uExposure: { value: 1 }, uFloor: { value: 1 }, uBlur: { value: 0 }, uBloom: { value: 0 }, uSeed: { value: 0 }, gFlash: G.gFlash,
      uCloudPx: { value: new THREE.Vector2() }, uFocus: { value: new THREE.Vector2(4000, 1) },
    });
    this.storm.cloud.uniforms.uUnproject!.value = this.unproject;
    this.storm.cloud.uniforms.uEyeAt!.value = this.camera.position;
    this.life = new Life(pack, land, small ? 220 : 620);
    scene.add(this.life.group);
    onStep(0.9);
  }

  corners: Corner[] = [];
  private sites: LandmarkSite[] = [];
  private prints: ReturnType<typeof readFootprints> = [];
  private roads: ReturnType<typeof readRoads> = [];
  private rings: Float32Array[] = [];
  private nearPlan?: THREE.CanvasTexture;
  private readonly nearBox = new THREE.Vector4();
  private readonly lastNear = new THREE.Vector2();

  /** Paint a sharp plan of the streets around one place. There is one sheet, and it moves with the visitor. */
  paintNear(x: number, z: number, far = 0): void {
    // Only the place where the camera comes to rest is worth painting.
    if (this.nearPlan && (far > 700 || Math.hypot(x - this.lastNear.x, z - this.lastNear.y) > 4)) { this.lastNear.set(x, z); return; }
    const [x0, z0] = [x - NEAR_SPAN / 2, z - NEAR_SPAN / 2];
    if (Math.hypot(x0 - this.nearBox.x, z0 - this.nearBox.y) < 40) return;
    this.nearBox.x = x0;
    this.nearBox.y = z0;
    this.nearPlan = paintPlan(this.roads, this.rings, x0, z0, NEAR_SPAN, this.small ? 1024 : 2048, true, this.nearPlan);
  }

  /** Swap in the full houses where the camera comes close, and take them away again. */
  private showCorners(far: number): void {
    for (const c of this.corners) {
      if (!c.full) continue;
      const near = far < 900 && Math.hypot(this.target.x - c.x, this.target.z - c.z) < 420;
      if (c.full.visible === near) continue;
      c.full.visible = near;
      c.plain.visible = !near;
      this.redrawShadows();
    }
    const close = far < 1500;
    if (this.street.visible !== close) { this.street.visible = close; this.garden.group.visible = close; }
  }

  private fine: ReturnType<typeof treeSpots>['near'] = [];
  life!: Life;
  marks = new Marks();
  garden!: Garden;
  street = new THREE.Group();

  /** The parts that only close views need. They arrive while the visitor is still on the first screen. */
  async finish(): Promise<void> {
    const { land, scene, small } = this;
    const staffAt = { x: 1822, z: -1322 };
    this.garden = new Garden(land, this.fine, small ? 128 : 256, !small);
    scene.add(this.garden.group);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    await this.marks.build(this.sites, land, !small);
    scene.add(this.marks.group);
    const kit = quarterKit(this.prints, land);
    for (const c of this.corners) {
      const full = await buildQuarter(c.prints, kit, land, c, c.detail, () => Math.max(12, this.frameMs));
      full.visible = false;
      scene.add(full);
      c.full = full;
    }
    const roads = this.roads.filter((r) => r.kind < 3 && Math.hypot(r.points[0]! - SANTA_RITA.x, r.points[1]! - SANTA_RITA.z) < 420).map((r) => r.points);
    this.street = buildStreet(land, roads, { ...staffAt, foot: land.sample(staffAt.x, staffAt.z) - 4 });
    scene.add(this.street);
    this.bakeSky();
    this.redrawShadows();
  }

  /** Bake the light between the houses. Call it again when buildings were added. */
  bakeSky(): void {
    const { renderer, scene, small } = this;
    const size = small ? 1024 : 2048;
    const tops = new THREE.WebGLRenderTarget(size, size, { format: THREE.RedFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const camera = new THREE.OrthographicCamera(BLOCK.size / 2, -BLOCK.size / 2, BLOCK.size / 2, -BLOCK.size / 2, 1, 3000);
    // Row 0 of the picture is the north edge, as in every other map of the block. Seen from above that way up, east is on
    // the left, so left and right change places.
    camera.up.set(0, 0, 1);
    camera.position.set(BLOCK.x0 + BLOCK.size / 2, 1500, BLOCK.z0 + BLOCK.size / 2);
    camera.lookAt(camera.position.x, 0, camera.position.z);
    camera.updateMatrixWorld();
    const depth = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: 'varying float vY; void main() { vec4 p = vec4(position, 1.0);\n#ifdef USE_INSTANCING\np = instanceMatrix * p;\n#endif\np = modelMatrix * p; vY = p.y; gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: 'varying float vY; void main() { gl_FragColor = vec4(max(vY, -1.0), 0.0, 0.0, 1.0); }',
    });
    const hidden: THREE.Object3D[] = [];
    scene.traverse((o) => { if (o.visible && (o === this.water.mesh || o instanceof THREE.LineSegments || o.name === 'crown' || o.name === 'palm' || o.userData.noSky)) { hidden.push(o); o.visible = false; } });
    scene.overrideMaterial = depth;
    renderer.setRenderTarget(tops);
    renderer.setClearColor(0, 1);
    renderer.clear();
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
    for (const o of hidden) o.visible = true;
    const old = G.gSky.value;
    const sky = new THREE.WebGLRenderTarget(size, size, { format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: false });
    new Pass(SKY, { uTops: { value: tops.texture } }).render(renderer, sky);
    G.gSky.value = sky.texture;
    G.gTops.value?.dispose();
    G.gTops.value = tops.texture;
    old?.dispose();
    depth.dispose();
  }

  resize(width: number, height: number, ratio: number): void {
    this.width = width;
    this.height = height;
    const { tier } = this;
    const dpr = Math.min(ratio, tier.dpr);
    const [w, h] = [Math.max(2, Math.round(width * dpr)), Math.max(2, Math.round(height * dpr))];
    this.renderer.setSize(w, h, false);
    this.picture?.dispose();
    this.clouds?.dispose();
    this.picture = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType), minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
    const [cw, ch] = [Math.max(2, Math.round(w * tier.cloud)), Math.max(2, Math.round(h * tier.cloud))];
    this.clouds = new THREE.WebGLRenderTarget(cw, ch, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.camera.aspect = width / height;
    this.camera.clearViewOffset();
    const shadow = this.sunLight.shadow;
    if (shadow.mapSize.x !== tier.shadow) {
      shadow.mapSize.set(tier.shadow, tier.shadow);
      shadow.map?.dispose();
      shadow.map = null;
      this.shadowSize = 0;
    }
  }

  setMood(m: Mood): void {
    const u = this.composite.uniforms;
    u.uExposure!.value = m.exposure;
    u.uFloor!.value = m.floor;
    u.uBloom!.value = m.night * 0.55 * (this.tier.blur ? 1 : 0);
    this.sunLight.color.copy(m.sun);
    this.sunLight.intensity = m.sunPower;
    this.skyLight.color.copy(m.sky);
    this.skyLight.intensity = m.skyPower;
    this.skyLight.groundColor.copy(m.sky).lerp(new THREE.Color('#8a7a5c'), 0.6).multiplyScalar(0.6);
    this.colors.uSunColor.value.copy(m.sun).multiplyScalar(m.sunPower / Math.PI);
    this.colors.uSkyColor.value.copy(m.sky).multiplyScalar(m.skyPower / Math.PI);
    G.gNight.value = m.night;
    G.gOvercast.value = m.overcast;
    G.gAir.value.set(m.airColor.r, m.airColor.g, m.airColor.b, m.air);
  }

  /** Shadows are drawn again only when the view or the sun has moved on. */
  private aimShadows(size: number): void {
    const at = this.target;
    const sun = G.gSun.value;
    if (this.shadowSize === size && this.shadowAt.distanceTo(at) < size * 0.12 && this.shadowSun.distanceTo(sun) < 0.03) return;
    this.shadowSize = size;
    this.shadowAt.copy(at);
    this.shadowSun.copy(sun);
    const centre = size >= 3000 ? new THREE.Vector3(BLOCK.x0 + 2500, 0, BLOCK.z0 + 2500) : at;
    const { shadow, target } = this.sunLight;
    target.position.copy(centre);
    target.updateMatrixWorld();
    this.sunLight.position.copy(centre).addScaledVector(sun, 5000);
    const half = size / 2;
    Object.assign(shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1200, far: 9000 });
    shadow.camera.updateProjectionMatrix();
    shadow.normalBias = size / 2600;
    this.renderer.shadowMap.needsUpdate = true;
  }

  redrawShadows(): void { this.shadowSize = 0; }

  render(focus: number, soft: number): void {
    const { renderer, camera, scene, picture, clouds, storm, composite } = this;
    const far = camera.position.distanceTo(this.target);
    camera.near = Math.max(2, far * 0.03);
    camera.far = Math.max(9000, far * 3 + 6000);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    if (this.garden) this.showCorners(far);
    this.aimShadows(far > 1700 ? 7200 : far > 700 ? 2200 : 900);
    this.unproject.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    renderer.info.reset();
    renderer.setRenderTarget(picture);
    renderer.setClearColor(0, 0);
    renderer.clear();
    renderer.render(scene, camera);
    const c = storm.cloud.uniforms;
    c.uSceneDepth!.value = picture.depthTexture;
    storm.steps.value = this.patient ? 42 : this.tier.steps;
    storm.cloud.render(renderer, clouds);
    const u = composite.uniforms;
    u.uScene!.value = picture.texture;
    u.uCloud!.value = clouds.texture;
    u.uSceneDepth!.value = picture.depthTexture;
    u.uCloudPx!.value.set(1 / clouds.width, 1 / clouds.height);
    u.uFocus!.value.set(focus, soft);
    u.uBlur!.value = this.tier.blur ? 1 : 0;
    u.uSeed!.value = this.seed;
    renderer.setRenderTarget(null);
    composite.render(renderer, null);
  }
}
