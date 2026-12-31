import * as THREE from 'three';
import { BLOCK, FLOOD_CELLS } from './block';
import { Engine, TIERS } from './engine';
import { TOUR } from './marks';
import { openPack, type Pack } from './pack';
import { G } from './shading';
import { RIVER_SCREENS, Story, mixShot, type Look, type Shot } from './story';

const $ = <T extends Element = HTMLElement>(q: string) => document.querySelector<T>(q)!;
const root = document.documentElement;
const canvas = $<HTMLCanvasElement>('#model');
const query = new URLSearchParams(location.search);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const pause = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** Rain under the toy storm. Far more than a real one brings, so that a minute of play is enough to see a flood. */
const TOY_RAIN_MM_H = 640;
const FIRST_PEAK = 19;

// The app is served next to this page. Opened from a disk, the page links to the code instead.
if (location.protocol === 'file:') for (const a of document.querySelectorAll<HTMLAnchorElement>('.app')) a.href = 'https://github.com/Famanias/floodtrace-gapo';

splitWords();
const watch = new IntersectionObserver((entries) => { for (const e of entries) e.target.classList.toggle('seen', e.isIntersecting); }, { rootMargin: '-34% 0px -34% 0px' });
for (const section of document.querySelectorAll('main > section')) watch.observe(section);

/** Headlines come up word by word. Screen readers get the plain words. */
function splitWords(): void {
  for (const h of document.querySelectorAll<HTMLElement>('.told h2, #night h2')) {
    const words = h.textContent!.trim().split(/\s+/);
    h.replaceChildren(...words.flatMap((word, i) => {
      const [outer, inner] = [document.createElement('span'), document.createElement('span')];
      outer.className = 'w';
      outer.style.setProperty('--i', String(i));
      inner.textContent = word;
      outer.append(inner);
      return [outer, ' '];
    }));
  }
}

function flat(): void {
  root.classList.add('flat');
  $('.sky').classList.remove('wait');
}

/** What kind of machine this is, as far as a page can know. */
function choose(): { tier: number; small: boolean } | undefined {
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe || !('DecompressionStream' in window)) return undefined;
  const info = probe.getExtension('WEBGL_debug_renderer_info');
  const name = info ? String(probe.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  const floats = probe.getExtension('EXT_color_buffer_float') ?? probe.getExtension('EXT_color_buffer_half_float');
  const size = probe.getParameter(probe.MAX_TEXTURE_SIZE) as number;
  probe.getExtension('WEBGL_lose_context')?.loseContext();
  if (!floats || size < 4096) return undefined;
  const asked = query.get('tier');
  const small = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 700 || query.has('small');
  const slow = /swiftshader|llvmpipe|software|basic render/i.test(name);
  return { tier: asked ? clamp(Number(asked), 0, TIERS.length - 1) : slow ? 4 : small ? 2 : 1, small };
}

class Toy {
  readonly at = new THREE.Vector2(-1500, 1500);
  readonly goal = new THREE.Vector2(-1500, 1500);
  readonly speed = new THREE.Vector2();
  touched = false;
  held = false;

  move(x: number, z: number): void {
    this.goal.set(clamp(x, BLOCK.x0 - 300, BLOCK.x0 + BLOCK.size + 200), clamp(z, BLOCK.z0 - 200, BLOCK.z0 + BLOCK.size + 300));
  }

  update(seconds: number, time: number, still: boolean): void {
    // Until someone takes it, the storm comes in from the sea by itself.
    if (!this.touched && !still) this.move(-1250 + 1250 * smooth(0, 9, time) + Math.sin(time * 0.35) * 380, 1500 - 1500 * smooth(0, 10, time) + Math.sin(time * 0.23) * 420);
    // A spring with a little weight in it.
    const pull = 26;
    this.speed.x += ((this.goal.x - this.at.x) * pull - this.speed.x * 8.6) * seconds;
    this.speed.y += ((this.goal.y - this.at.y) * pull - this.speed.y * 8.6) * seconds;
    if (still) { this.at.copy(this.goal); this.speed.set(0, 0); }
    this.at.addScaledVector(this.speed, seconds);
  }
}

class Page {
  private readonly story = new Story();
  private readonly toy = new Toy();
  private readonly ray = new THREE.Raycaster();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -900);
  private readonly flash = { next: 5, age: 9 };
  private readonly mouse = new THREE.Vector2();
  private readonly lean = new THREE.Vector2();
  private readonly letters: Array<{ el: HTMLElement; x: number; y: number }> = [];
  private readonly labels = new Map<number, { el: HTMLElement; x: number; z: number; on: boolean; depth: string }>();
  private y = scrollY;
  private time = 0;
  private spin = 0;
  private last = 0;
  private awake = 0;
  private readonly frames: number[] = [];
  private settled = 0;
  private slow = false;
  private shot!: Shot;
  private deep?: Uint8Array;
  private nextMeasure = 0;
  private storm = 1;
  private mark = 0;
  private flight = { from: undefined as Shot | undefined, t: 1 };
  private readonly orbit = { yaw: 0, tilt: 0, speed: 0 };
  private rivers = { shown: -1 };
  private news = '';

  constructor(private readonly engine: Engine, private readonly pack: Pack) {
    this.controls();
    this.storms();
    this.resize();
    this.pickMark(0, true);
  }

  /** True when nothing may move by itself. */
  get still(): boolean { return calm.matches || this.slow; }

  wake(seconds = 0.4): void { this.awake = Math.max(this.awake, performance.now() + seconds * 1000); }

  resize = (): void => {
    this.engine.resize(canvas.clientWidth, canvas.clientHeight, devicePixelRatio);
    this.story.measure(canvas.clientWidth / canvas.clientHeight, canvas.clientHeight);
    this.letters.length = 0;
    for (const el of document.querySelectorAll<HTMLElement>('h1 i')) {
      el.style.transform = '';
      const box = el.getBoundingClientRect();
      this.letters.push({ el, x: box.left + box.width / 2, y: box.top + scrollY + box.height / 2 });
    }
    this.wake();
  };

  // ---- Controls -------------------------------------------------------------------------------

  private get place(): 'storm' | 'marks' | 'other' {
    if (this.story.past('river', scrollY) < -0.45) return 'storm';
    const past = this.story.past('marks', scrollY);
    return past > -0.4 && past < 1.2 ? 'marks' : 'other';
  }

  private onPlane(x: number, y: number): THREE.Vector3 | null {
    const box = canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((x - box.left) / box.width) * 2 - 1, 1 - ((y - box.top) / box.height) * 2), this.engine.camera);
    return this.ray.ray.intersectPlane(this.plane, new THREE.Vector3());
  }

  private controls(): void {
    let start: { x: number; y: number; id: number; storm: THREE.Vector2; on: THREE.Vector3 | null; yaw: number; tilt: number; moved: boolean; place: string } | undefined;
    canvas.addEventListener('pointerdown', (e) => {
      if (start || e.button !== 0 || this.place === 'other') return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId, storm: this.toy.at.clone(), on: this.onPlane(e.clientX, e.clientY), yaw: this.orbit.yaw, tilt: this.orbit.tilt, moved: false, place: this.place };
      if (e.pointerType === 'mouse') canvas.setPointerCapture(e.pointerId);
      canvas.classList.add('held');
      this.wake(1);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const [dx, dy] = [e.clientX - start.x, e.clientY - start.y];
      if (!start.moved && Math.hypot(dx, dy) < 5) return;
      start.moved = true;
      if (start.place === 'storm') {
        const now = this.onPlane(e.clientX, e.clientY);
        if (now && start.on) this.takeStorm(start.storm.x + now.x - start.on.x, start.storm.y + now.z - start.on.z);
        this.toy.held = true;
      } else {
        const before = this.orbit.yaw;
        this.orbit.yaw = start.yaw + dx * 0.32;
        this.orbit.tilt = clamp(start.tilt + dy * 0.12, -8, 40);
        this.orbit.speed = (this.orbit.yaw - before) * 0.6;
      }
      this.wake(start.place === 'storm' ? 6 : 0.5);
    });
    const end = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      // A tap calls the storm to that place.
      if (e.type === 'pointerup' && !start.moved && start.place === 'storm' && start.on) this.takeStorm(start.on.x, start.on.z);
      start = undefined;
      this.toy.held = false;
      canvas.classList.remove('held');
      this.wake(this.still ? 6 : 1);
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') this.mouse.set(e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5); }, { passive: true });

    canvas.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      const { place } = this;
      if (!step || place === 'other') return;
      e.preventDefault();
      if (place === 'storm') this.takeStorm(this.toy.goal.x + step[0]! * 260, this.toy.goal.y + step[1]! * 260);
      else { this.orbit.yaw -= step[0]! * 14; this.orbit.tilt = clamp(this.orbit.tilt - step[1]! * 6, -8, 40); }
      this.wake(place === 'storm' ? 6 : 0.6);
    });
    $('#prev').addEventListener('click', () => this.pickMark(this.mark - 1));
    $('#next').addEventListener('click', () => this.pickMark(this.mark + 1));
    addEventListener('scroll', () => this.wake(0.6), { passive: true });
    addEventListener('resize', this.resize);
    document.addEventListener('visibilitychange', () => { this.last = 0; this.wake(); });
    calm.addEventListener('change', () => this.wake());
    canvas.addEventListener('webglcontextlost', () => { this.dead = true; flat(); });
  }

  private dead = false;

  private takeStorm(x: number, z: number): void {
    this.toy.touched = true;
    this.toy.move(x, z);
    $('#hint').classList.remove('on');
  }

  private storms(): void {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.storms button')];
    const count = $('#count');
    const bars = $('#rain');
    const most = Math.max(...this.pack.storms.flatMap((s) => s.rain));
    const longest = Math.max(...this.pack.storms.map((s) => s.hours));
    bars.replaceChildren(...Array.from({ length: longest }, (_, k) => { const i = document.createElement('i'); i.style.setProperty('--k', String(k)); return i; }));
    let shown = 0;
    let run = 0;
    const show = (n: number) => {
      this.storm = n;
      const storm = this.pack.storms[n]!;
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === n)));
      [...bars.children].forEach((bar, k) => { (bar as HTMLElement).style.setProperty('--h', String((storm.rain[k] ?? 0) / most)); bar.classList.toggle('none', k >= storm.hours); });
      $('#rainfall').textContent = `${storm.totalMm} mm of rain in ${storm.hours} hours`;
      const [from, began, mine] = [shown, performance.now(), ++run];
      const tick = () => {
        if (mine !== run) return;
        const t = this.still ? 1 : clamp((performance.now() - began) / 700);
        shown = Math.round(from + (storm.buildings - from) * (1 - (1 - t) ** 3));
        count.textContent = shown.toLocaleString('en');
        if (t < 1) requestAnimationFrame(tick);
      };
      tick();
      if (this.story.past('six', scrollY) > -0.6) this.engine.water.crossTo(FIRST_PEAK + n, FIRST_PEAK + n, 0);
      this.wake(2);
    };
    buttons.forEach((b, i) => b.addEventListener('click', () => show(i)));
    show(buttons.findIndex((b) => b.getAttribute('aria-pressed') === 'true'));
  }

  private markShot(n: number): Shot {
    const t = TOUR[n]!;
    const p = this.engine.marks.places.get(t.id) ?? new THREE.Vector3(-233, 6, -35);
    const wide = this.story.aspect;
    return { at: [p.x, p.y + t.lift, p.z], bearing: t.bearing, pitch: t.pitch, distance: t.distance * (wide < 1 ? 1.12 : 1), fov: wide < 1 ? 46 : 34, shift: [0, wide < 1 ? 0 : -0.06], soft: 0.5 };
  }

  private pickMark(n: number, first = false): void {
    const next = (n + TOUR.length) % TOUR.length;
    if (!first) {
      this.flight.from = { ...this.markView() };
      this.flight.t = this.still ? 1 : 0;
      const name = $('#name');
      if (!this.still) name.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(30%) scaleX(.6)', opacity: 0 }], { duration: 260, easing: 'ease-in', fill: 'forwards' }).finished.then((a) => {
        this.nameMark();
        a.cancel();
        name.animate([{ transform: 'translateY(45%) scaleX(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 800, delay: 500, easing: 'cubic-bezier(.2,.9,.2,1)', fill: 'backwards' });
      }, () => undefined);
      this.mark = next;
      if (this.still) this.nameMark();
      this.orbit.yaw = this.orbit.tilt = this.orbit.speed = 0;
    }
    this.mark = next;
    this.wake(2.4);
  }

  private nameMark(): void {
    const t = TOUR[this.mark]!;
    const name = $('#name');
    name.textContent = $('#spoken').textContent = t.name;
    name.style.fontSize = t.name.length > 12 ? 'min(9vw, 10rem)' : '';
    $('#line').textContent = t.line;
  }

  private markView(): Shot {
    const to = this.markShot(this.mark);
    const { from, t } = this.flight;
    let shot = to;
    if (from && t < 1) {
      // Up, over the roofs, and down again.
      const k = t * t * (3 - 2 * t);
      const far = Math.hypot(to.at[0] - from.at[0], to.at[2] - from.at[2]);
      const arc = Math.sin(Math.PI * k);
      shot = mixShot(from, to, k);
      shot.distance *= 1 + arc * clamp(far / 260, 0.5, 9);
      shot.pitch += arc * 26;
    }
    return { ...shot, bearing: shot.bearing - this.orbit.yaw, pitch: clamp(shot.pitch + this.orbit.tilt, 5, 78) };
  }

  // ---- Every frame ----------------------------------------------------------------------------

  frame = (now: number): void => {
    if (this.dead) return;
    requestAnimationFrame(this.frame);
    if (document.hidden) return;
    if (this.still && now > this.awake) { this.last = 0; return; }
    const elapsed = this.last ? (now - this.last) / 1000 : 1 / 60;
    const seconds = Math.min(0.05, elapsed);
    if (this.last) this.pace(now - this.last);
    this.last = now;
    const began = performance.now();
    this.draw(seconds, elapsed);
    this.engine.frameMs = performance.now() - began;
  };

  /** Step the quality down when the machine can't keep up. It never goes back up, so it can't flicker. */
  private pace(ms: number): void {
    if (this.still || query.has('tier') || ms > 8000) return;
    // Very slow machines are found out after a few pictures.
    const crawling = ms > 250;
    this.settled += 1;
    if (this.settled < (crawling ? 5 : 25)) return;
    this.frames.push(ms);
    if (this.frames.length < (crawling ? 7 : 36)) return;
    const typical = this.frames.sort((a, b) => a - b)[this.frames.length >> 1]!;
    this.frames.length = 0;
    if (typical < 21) return;
    const { engine } = this;
    let at = TIERS.indexOf(engine.tier);
    if (at === TIERS.length - 1) { if (typical > 90) { this.slow = true; this.wake(1); } return; }
    at = Math.min(TIERS.length - 1, at + (typical > 45 ? 2 : 1));
    engine.tier = TIERS[at]!;
    engine.resize(canvas.clientWidth, canvas.clientHeight, devicePixelRatio);
    this.settled = 0;
  }

  draw(seconds: number, elapsed = seconds): void {
    const { engine, story, toy, still } = this;
    const { water, storm } = engine;
    engine.patient = still;
    const cut = still;
    this.y = cut ? scrollY : this.y + (scrollY - this.y) * (1 - Math.exp(-seconds * 7));
    const { y } = this;
    if (!still) this.time += seconds;
    G.gTime.value = this.time;

    // The camera.
    this.flight.t = Math.min(1, this.flight.t + seconds / 2.1);
    if (!canvas.classList.contains('held')) { this.orbit.yaw += this.orbit.speed; this.orbit.speed *= Math.exp(-seconds * 3.4); if (!still) this.orbit.yaw -= seconds * 1.4 * Number(this.flight.t >= 1); }
    story.setMark(this.markView());
    const shot = (this.shot = story.shotAt(y, cut));
    this.lean.lerp(this.mouse, 1 - Math.exp(-seconds * 3));
    const sway = still ? 0 : 1;
    const [bearing, pitch] = [THREE.MathUtils.degToRad(shot.bearing - this.lean.x * 5 * sway), THREE.MathUtils.degToRad(clamp(shot.pitch + this.lean.y * 3 * sway, 3, 88))];
    const { camera, target } = engine;
    target.fromArray(shot.at);
    camera.position.set(
      target.x + Math.sin(bearing) * Math.cos(pitch) * shot.distance,
      target.y + Math.sin(pitch) * shot.distance,
      target.z - Math.cos(bearing) * Math.cos(pitch) * shot.distance,
    );
    // Never below the ground.
    camera.position.y = Math.max(camera.position.y, engine.land.sample(camera.position.x, camera.position.z) + 3);
    camera.fov = shot.fov;
    camera.lookAt(target);
    camera.setViewOffset(engine.width, engine.height, -shot.shift[0] * engine.width, shot.shift[1] * engine.height, engine.width, engine.height);
    if (engine.garden) engine.paintNear(target.x, target.z, shot.distance);

    // Light, weather and the page behind the model.
    const look = story.lookAt(y, cut);
    if (story.arrive(y, Math.min(0.2, elapsed), !calm.matches) && still) this.wake(0.6);
    engine.setMood(look);
    const [sunB, sunH] = [THREE.MathUtils.degToRad(look.sunBearing), THREE.MathUtils.degToRad(look.sunHeight)];
    G.gSun.value.set(Math.sin(sunB) * Math.cos(sunH), Math.sin(sunH), -Math.cos(sunB) * Math.cos(sunH));
    G.gWet.value = look.wet;
    root.style.setProperty('--high', `#${look.high.getHexString()}`);
    root.style.setProperty('--low', `#${look.low.getHexString()}`);

    // The storm.
    toy.update(seconds, this.time, still);
    const fast = Math.min(1, toy.speed.length() / 2600) * (1 - look.led);
    if (!still) this.spin += seconds * (0.16 + 0.5 * fast);
    G.gStorm.value.set(toy.at.x + (look.stormX - toy.at.x) * look.led, toy.at.y + (look.stormZ - toy.at.y) * look.led, look.cloud, this.spin);
    G.gStormSize.value.y = look.eye;
    storm.cloud.uniforms.uSpin!.value = this.spin;
    storm.hold.value += (Number(toy.held) * 0.9 - storm.hold.value) * (1 - Math.exp(-seconds * 8));
    storm.rainy.value = look.cloud;
    const falling = storm.rain.material as THREE.ShaderMaterial;
    falling.uniforms.uAmount!.value = look.cloud;
    falling.uniforms.uCenter!.value.set(G.gStorm.value.x, 0, G.gStorm.value.y);
    storm.rain.visible = look.cloud > 0.02;
    const close = storm.closeRain.material as THREE.ShaderMaterial;
    close.uniforms.uAmount!.value = look.closeRain;
    close.uniforms.uCenter!.value.copy(camera.position);
    storm.closeRain.visible = look.closeRain > 0.02;
    this.strike(seconds, look);

    // The water.
    const river = story.past('river', y);
    const six = story.past('six', y);
    const live = look.saved < 1 && river < 0.2;
    if (live) {
      // A slow machine takes fewer, wetter steps, so the flood comes just as soon.
      const pace = clamp(elapsed * 60, 0.5, 9);
      const rounds = Math.min(14, Math.max(2, Math.round(engine.tier.water * Math.min(pace, 3))));
      water.run(rounds, Math.min(6000, (TOY_RAIN_MM_H * look.cloud * 6 * pace) / rounds), 1.3e-5, 0.4);
      water.rained = Math.min(1, water.rained + seconds / 14);
    } else if (river > 0.2 && water.rained > 0) { water.reset(); this.clearLabels(); }
    water.playback = look.saved;
    water.mark.value = look.mark;
    if (six > -0.5) water.crossTo(FIRST_PEAK + this.storm, FIRST_PEAK + this.storm, 0);
    else this.readRiver(clamp(river / (RIVER_SCREENS - 0.25)) * (this.pack.river.minutes.length - 1));
    water.update(seconds);

    // Life in the streets.
    engine.life.open = look.traffic;
    engine.life.update(still ? 0.0001 : seconds, (engine.height * Math.min(devicePixelRatio, engine.tier.dpr)) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))), live ? this.deep : undefined);
    engine.garden?.update(camera, still ? 0 : look.overcast);
    engine.marks.update();
    engine.seed = (engine.seed + 1) % 64;
    engine.render(shot.distance, still ? 0 : shot.soft);

    this.overlay(live, seconds);
    if (live && performance.now() > this.nextMeasure) { this.nextMeasure = performance.now() + 380; void this.measure(); }
  }

  /** Lightning, now and then. One slow pulse at a time. */
  private strike(seconds: number, look: Look): void {
    const { flash } = this;
    flash.age += seconds;
    flash.next -= seconds;
    if (flash.next < 0 && !this.still && look.cloud > 0.8 && look.sunHeight < 70) {
      flash.next = 3.5 + Math.random() * 6;
      flash.age = 0;
      const [a, r] = [Math.random() * 6.28, 380 + Math.random() * 620];
      G.gFlash.value.set(G.gStorm.value.x + Math.cos(a) * r, 800, G.gStorm.value.y + Math.sin(a) * r, 0);
    }
    G.gFlash.value.w = 2.2 * Math.exp(-flash.age * 7) * smooth(0, 0.05, flash.age);
  }

  private readRiver(at: number): void {
    const { river } = this.pack;
    const a = Math.min(river.minutes.length - 2, Math.floor(at));
    const t = at - a;
    const { water } = this.engine;
    water.showFrame(a, a + 1, t);
    if (Math.abs(at - this.rivers.shown) < 0.004) return;
    this.rivers.shown = at;
    const mix = (list: number[]) => list[a]! + (list[a + 1]! - list[a]!) * t;
    const minutes = Math.round((18 * 60 + mix(river.minutes)) / 10) * 10;
    const hour = Math.floor(minutes / 60) % 24;
    $('#clock').textContent = `${hour % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
    $('#wet').textContent = Math.round(mix(river.santaRita)).toLocaleString('en');
    const level = mix(river.levelM);
    $('#metres').textContent = `${level.toFixed(1)} m`;
    $('#level').style.setProperty('--l', `${((level - 2) / 3.2) * 100}%`);
  }

  // ---- What the page says about the flood -----------------------------------------------------

  private async measure(): Promise<void> {
    const bytes = await this.engine.water.measure();
    if (!bytes) return;
    this.deep = bytes;
    const where = this.pack.u8('barangay');
    const [ox, oz] = this.pack.floodOrigin;
    const sums = this.pack.barangays.map(() => ({ n: 0, x: 0, z: 0, d: 0, all: 0 }));
    for (let i = 0; i < where.length; i += 1) {
      const s = sums[where[i]!];
      if (!s) continue;
      s.all += 1;
      const d = bytes[i * 4]!;
      if (d < 38) continue;
      s.n += 1; s.d += d; s.x += i % FLOOD_CELLS; s.z += Math.floor(i / FLOOD_CELLS);
    }
    const shown = [...this.labels.values()].filter((l) => l.on).length;
    let room = (innerWidth < 760 ? 2 : 4) - shown;
    sums.forEach((s, i) => {
      let label = this.labels.get(i);
      const share = s.n / Math.max(60, s.all);
      const on = label?.on ? share > 0.03 && s.n > 8 : share > 0.055 && s.n > 14 && room > 0;
      if (on && !label) {
        const el = document.createElement('p');
        el.append(document.createElement('span'));
        $('#labels').append(el);
        label = { el, x: 0, z: 0, on: false, depth: '' };
        this.labels.set(i, label);
      }
      if (!label) return;
      if (on) {
        // The middle of the flooded cells may be dry, or in the bay. The label goes to the flooded cell closest to it.
        const [mx, mz] = [s.x / s.n, s.z / s.n];
        let [best, col, row] = [Infinity, mx, mz];
        for (let c = 0; c < where.length; c += 1) if (where[c] === i && bytes[c * 4]! >= 38) {
          const [cx, cz] = [c % FLOOD_CELLS, Math.floor(c / FLOOD_CELLS)];
          const d = (cx - mx) ** 2 + (cz - mz) ** 2;
          if (d < best) [best, col, row] = [d, cx, cz];
        }
        const [x, z] = [ox + col * 30, oz + row * 30];
        const k = label.on ? 0.3 : 1;
        label.x += (x - label.x) * k;
        label.z += (z - label.z) * k;
        const depth = `${(s.d / s.n / 127.5).toFixed(1)} m`;
        if (depth !== label.depth) {
          label.depth = depth;
          const b = document.createElement('b');
          b.textContent = depth;
          label.el.firstElementChild!.replaceChildren(this.pack.barangays[i]!.name, b);
        }
        if (!label.on) { room -= 1; this.say(this.pack.barangays[i]!.name); }
      }
      label.on = on;
      label.el.classList.toggle('on', on);
    });
  }

  private say(name: string): void {
    if (this.news.includes(name)) return;
    this.news = this.news ? `${this.news}, then ${name}` : `First under water in this toy storm: ${name}`;
    $('#news').textContent = `${this.news}.`;
    if (this.toy.touched) $('#state').textContent = `${this.news}. The real storms are further down.`;
  }

  private clearLabels(): void {
    for (const label of this.labels.values()) { label.on = false; label.el.classList.remove('on'); }
    this.news = '';
  }

  private overlay(live: boolean, seconds: number): void {
    const { engine, story, y } = this;
    const { width, height } = engine;
    const put = (v: THREE.Vector3): [number, number] => { v.project(engine.camera); return [(v.x * 0.5 + 0.5) * width, (0.5 - v.y * 0.5) * height]; };
    const hero = story.past('river', scrollY) < -0.75;
    for (const label of this.labels.values()) if (label.on) {
      const [px, py] = put(new THREE.Vector3(label.x, engine.land.sample(label.x, label.z), label.z));
      label.el.style.transform = `translate(${clamp(px, 70, width - 70).toFixed(1)}px, ${(py - 26).toFixed(1)}px)`;
    }
    $('#labels').style.opacity = live && hero ? '1' : '0';
    const [sx, sy] = put(new THREE.Vector3(G.gStorm.value.x, 1150, G.gStorm.value.y));
    const hint = $('#hint');
    hint.classList.toggle('on', hero && !this.toy.touched && this.time > 1.2);
    hint.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
    const { place } = this;
    canvas.classList.toggle('grab', place !== 'other');
    $('.bar').classList.toggle('on', story.past('storm', scrollY) > 0.6 && story.past('night', scrollY) < -0.4);
    root.classList.toggle('end', story.past('night', scrollY) > 0.06);
    root.classList.toggle('paper', (story.past('six', scrollY) > -0.12 && story.past('eye', scrollY) < -0.3) || (story.past('eye', scrollY) > 0.42 && story.past('eye', scrollY) < 1.15));

    $('.foot').style.opacity = (1 - smooth(0.12, 0.5, story.past('storm', scrollY))).toFixed(3);

    // The wind gets into the headline: letters near the storm lean the way it turns.
    if (hero && !this.still) {
      const reach = height * 0.3;
      for (const l of this.letters) {
        const [dx, dy] = [l.x - sx, l.y - y - sy];
        const near = Math.exp(-(dx * dx + dy * dy) / (reach * reach)) * G.gStorm.value.z;
        const gust = near * (0.8 + 0.35 * Math.sin(this.time * 6 + l.x * 0.02));
        const d = Math.hypot(dx, dy) || 1;
        l.el.style.transform = near < 0.02 ? '' : `translate(${((-dy / d) * -16 * gust).toFixed(1)}px, ${((dx / d) * -16 * gust).toFixed(1)}px) rotate(${(-13 * gust * (dx / d)).toFixed(1)}deg) skewX(${(17 * gust * (dy / d)).toFixed(1)}deg) scaleX(${(1 - 0.16 * near).toFixed(3)})`;
      }
    }
    // Words leave before the picture behind them changes.
    $('#river .stage').style.opacity = (1 - smooth(RIVER_SCREENS - 0.05, RIVER_SCREENS + 0.25, story.past('river', scrollY))).toFixed(3);
    $('#six .stage').style.opacity = (1 - smooth(1.2, 1.5, story.past('six', scrollY))).toFixed(3);
    const marks = story.past('marks', scrollY);
    const here = (smooth(-0.3, 0, marks) * (1 - smooth(0.85, 1.1, marks))).toFixed(3);
    $('#name').style.opacity = $('#marks .stage').style.opacity = here;
    // The two lines about the eye take turns.
    const eye = story.past('eye', scrollY);
    const lines = document.querySelectorAll<HTMLElement>('.calm');
    [smooth(0.32, 0.55, eye) * (1 - smooth(1.02, 1.2, eye)), smooth(1.35, 1.55, eye) * (1 - smooth(2.1, 2.35, eye))].forEach((o, i) => {
      lines[i]!.style.opacity = o.toFixed(3);
      if (!this.still) lines[i]!.style.transform = `scaleX(${(0.72 + 0.28 * o).toFixed(3)})`;
    });
    void seconds;
  }
}

async function start(): Promise<void> {
  const machine = choose();
  if (!machine) { flat(); return; }
  $('.sky').classList.add('wait');
  // Letters that the wind can move. The heading keeps its words for screen readers.
  const h1 = $('h1');
  h1.setAttribute('aria-label', h1.textContent!.replace(/\s+/g, ' ').trim());
  for (const line of h1.querySelectorAll('.line')) line.replaceChildren(...line.textContent!.split(/(\s+)/).map((word) => {
    if (!word.trim()) return ' ';
    const box = document.createElement('span');
    box.style.cssText = 'display:inline-block;white-space:nowrap';
    box.setAttribute('aria-hidden', 'true');
    box.append(...[...word].map((ch) => Object.assign(document.createElement('i'), { textContent: ch })));
    return box;
  }));
  canvas.hidden = false;
  try {
    const pack = await openPack($('#pack').textContent!);
    const engine = new Engine(canvas, machine.tier, machine.small);
    const houses = pack.arrays.buildingTall!.length;
    const state = $('#state');
    const note = state.textContent;
    await engine.build(pack, (share) => { state.textContent = `Building ${Math.round(houses * share).toLocaleString('en')} houses`; });
    engine.bakeSky();
    await document.fonts.ready;
    const page = new Page(engine, pack);
    page.draw(1 / 60);
    state.textContent = note;
    canvas.classList.add('on');
    $('.sky').classList.remove('wait');
    requestAnimationFrame(page.frame);
    page.wake(1);
    const landing = Object.assign(window, { landing: { page, engine, ready: false } }).landing;
    await pause();
    await engine.finish();
    landing.ready = true;
    page.wake(1);
  } catch (error) {
    console.error(error);
    flat();
  }
}
void start();
