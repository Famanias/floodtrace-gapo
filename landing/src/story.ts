import * as THREE from 'three';
import { SANTA_RITA } from './block';
import type { Mood } from './engine';

/** A camera position, as a photographer would describe it. */
export interface Shot {
  at: [x: number, y: number, z: number];
  /** Side that the camera stands on, in degrees clockwise from north. */
  bearing: number;
  /** Degrees above the ground. */
  pitch: number;
  distance: number;
  fov: number;
  /** Moves the model across the screen, as a share of its width and height. */
  shift: [x: number, y: number];
  /** How much of the picture goes soft. */
  soft: number;
  /** Another shift for tall screens, and how much farther back the camera steps there. */
  tall?: { shift?: [x: number, y: number]; back?: number };
}

/** Light and weather. Colours of the page behind the model are here too. */
export interface Look extends Mood {
  high: THREE.Color;
  low: THREE.Color;
  /** Direction to the sun: degrees clockwise from north, and above the ground. */
  sunBearing: number;
  sunHeight: number;
  /** The storm: how solid it is, how much of its place the story decides, and where that is. */
  cloud: number;
  led: number;
  stormX: number;
  stormZ: number;
  /** Radius of the eye in metres. */
  eye: number;
  closeRain: number;
  /** 1 shows saved floods, 0 the live water. */
  saved: number;
  /** 1 colours the flood like a map. */
  mark: number;
  traffic: number;
  wet: number;
}

const c = (hex: string) => new THREE.Color(hex);

const DAY: Look = {
  high: c('#2f69dc'), low: c('#1b4cb6'), sun: c('#ffe3b8'), sunPower: 4.2, sky: c('#a9c9ff'), skyPower: 1.6, sunBearing: 228, sunHeight: 49,
  night: 0, overcast: 0, air: 0, airColor: c('#6d8fc0'), exposure: 1, floor: 1,
  cloud: 1, led: 0, stormX: 0, stormZ: 0, eye: 235, closeRain: 0, saved: 0, mark: 0.8, traffic: 1, wet: 0,
};
const GREY: Look = {
  ...DAY, high: c('#6c7a85'), low: c('#4a5760'), sun: c('#e8ecf2'), sunPower: 3.1, sky: c('#b9c8d4'), skyPower: 2.6, sunBearing: 200, sunHeight: 55,
  overcast: 0.62, air: 0.0002, airColor: c('#56636d'), exposure: 1.08, floor: 0.6,
  cloud: 0, led: 1, stormX: SANTA_RITA.x - 100, stormZ: SANTA_RITA.z, closeRain: 0.45, saved: 1, mark: 0, traffic: 0, wet: 1,
};
const PEAK: Look = { ...GREY, high: c('#525f6a'), low: c('#37424b'), sunPower: 2.8, skyPower: 2.2, overcast: 0.86, air: 0.00042, airColor: c('#424e58'), closeRain: 1 };
const PAPER: Look = {
  ...DAY, high: c('#eef2f6'), low: c('#c9d5e0'), sun: c('#fff0d8'), sunPower: 4, sky: c('#cfdef2'), skyPower: 1.8, floor: 0.55, cloud: 0, led: 1, stormX: 1500, stormZ: -800, saved: 1, mark: 1, traffic: 0,
};
const EYE: Look = { ...DAY, high: c('#4b9be8'), low: c('#2a6fd0'), sun: c('#ffeccb'), sunPower: 4.4, sky: c('#b8d6ff'), skyPower: 1.7, sunBearing: 200, sunHeight: 80, led: 1, stormX: -215, stormZ: -20, eye: 300, mark: 0 };
const SUNNY: Look = { ...EYE, high: c('#3f93e6'), low: c('#9fd0f7'), cloud: 0, sunBearing: 236, sunHeight: 44, air: 0.00004, airColor: c('#8fc4f2') };
const NIGHT: Look = {
  ...DAY, high: c('#070f2b'), low: c('#14234f'), sun: c('#92b4ff'), sunPower: 0.4, sky: c('#5878c8'), skyPower: 0.34, sunBearing: 210, sunHeight: 42, night: 1, exposure: 1.2, floor: 0.6,
  cloud: 0, led: 1, stormX: -3400, stormZ: 2600, mark: 0,
};

/** A moment in the story: a section of the page, and how many screens past its top. */
interface Key<T> { section: string; screens: number; value: T }

const model = (over: Partial<Shot>): Shot => ({ at: [-100, 0, 300], bearing: 199, pitch: 40, distance: 9400, fov: 32, shift: [0.115, -0.2], soft: 1.2, tall: { shift: [0, -0.02] }, ...over });

export const RIVER_SCREENS = 3.4;
export const EYE_SCREENS = 2.4;

const SHOTS: Array<Key<Shot>> = [
  { section: 'storm', screens: 0, value: model({}) },
  { section: 'storm', screens: 0.35, value: model({ distance: 8300, bearing: 193, shift: [0.07, -0.1] }) },
  { section: 'river', screens: 0, value: { at: [1790, 4, -1440], bearing: 152, pitch: 27, distance: 470, fov: 40, shift: [0, -0.04], soft: 0.5 } },
  { section: 'river', screens: 1.7, value: { at: [1780, 4, -1440], bearing: 166, pitch: 19, distance: 330, fov: 42, shift: [0, -0.02], soft: 0.4 } },
  { section: 'river', screens: 2.8, value: { at: [1800, 4, -1480], bearing: 176, pitch: 24, distance: 330, fov: 42, shift: [0, 0], soft: 0.4 } },
  { section: 'river', screens: RIVER_SCREENS, value: { at: [1800, 4, -1480], bearing: 180, pitch: 30, distance: 460, fov: 42, shift: [0, 0], soft: 0.4 } },
  { section: 'six', screens: 0, value: { at: [250, 0, -100], bearing: 163, pitch: 48, distance: 8900, fov: 32, shift: [0.235, -0.03], soft: 0.9, tall: { shift: [0, 0.215], back: 0.86 } } },
  { section: 'six', screens: 1, value: { at: [250, 0, -100], bearing: 155, pitch: 50, distance: 8600, fov: 32, shift: [0.235, -0.03], soft: 0.9, tall: { shift: [0, 0.215], back: 0.86 } } },
  { section: 'eye', screens: 0, value: { at: [-205, 0, -20], bearing: 190, pitch: 80, distance: 4300, fov: 44, shift: [0, 0], soft: 0 } },
  { section: 'eye', screens: 0.9, value: { at: [-215, 0, -20], bearing: 204, pitch: 86, distance: 1750, fov: 58, shift: [0, 0], soft: 0 } },
  { section: 'eye', screens: 1.7, value: { at: [-225, 0, -30], bearing: 208, pitch: 74, distance: 560, fov: 58, shift: [0, 0], soft: 0.2 } },
  { section: 'marks', screens: 0, value: { at: [-233, 12, -35], bearing: 208, pitch: 14, distance: 52, fov: 34, shift: [0, 0], soft: 0.6 } },
  { section: 'marks', screens: 1, value: { at: [-233, 12, -35], bearing: 208, pitch: 14, distance: 52, fov: 34, shift: [0, 0], soft: 0.6 } },
  { section: 'night', screens: -0.1, value: { at: [-100, 0, 0], bearing: 152, pitch: 17, distance: 1900, fov: 32, shift: [0, -0.1], soft: 1.1 } },
  { section: 'night', screens: 1, value: { at: [-100, 0, 0], bearing: 164, pitch: 20, distance: 2300, fov: 32, shift: [0, -0.16], soft: 1.1 } },
];

const LOOKS: Array<Key<Look>> = [
  { section: 'storm', screens: 0, value: DAY },
  { section: 'river', screens: -0.8, value: DAY },
  // The camera falls through the cloud here, which hides the change from the toy flood to the real one.
  { section: 'river', screens: -0.42, value: { ...GREY, cloud: 1, closeRain: 0, saved: 0, overcast: 0.2 } },
  { section: 'river', screens: -0.08, value: GREY },
  { section: 'river', screens: 1.5, value: GREY },
  { section: 'river', screens: 2.5, value: PEAK },
  { section: 'river', screens: RIVER_SCREENS, value: PEAK },
  { section: 'six', screens: -0.45, value: { ...PAPER, high: c('#aab6c1'), low: c('#8694a1'), mark: 0.4 } },
  { section: 'six', screens: -0.1, value: PAPER },
  { section: 'six', screens: 1.05, value: PAPER },
  // The storm itself comes in by `Story.arrive`, so only the light changes here.
  { section: 'eye', screens: -0.6, value: { ...PAPER, stormX: EYE.stormX, stormZ: EYE.stormZ, eye: 300 } },
  { section: 'eye', screens: 0, value: EYE },
  { section: 'eye', screens: 1.75, value: EYE },
  { section: 'marks', screens: -0.35, value: SUNNY },
  { section: 'marks', screens: 1.1, value: SUNNY },
  { section: 'night', screens: -0.15, value: NIGHT },
  { section: 'night', screens: 1, value: NIGHT },
];

const ease = (t: number) => t * t * (3 - 2 * t);

export function copyLook(from: Look): Look {
  return Object.fromEntries(Object.entries(from).map(([k, v]) => [k, v instanceof THREE.Color ? v.clone() : v])) as unknown as Look;
}

/** `out` becomes the look between two others. */
export function mixLook(a: Look, b: Look, t: number, out: Look): void {
  for (const key of Object.keys(a) as Array<keyof Look>) {
    const [p, q] = [a[key], b[key]];
    if (p instanceof THREE.Color) (out[key] as THREE.Color).copy(p).lerp(q as THREE.Color, t);
    else (out as unknown as Record<string, number>)[key] = p + ((q as number) - p) * t;
  }
}

/** Between a wide and a close view the zoom sets the pace, so that the camera flies on a smooth arc. */
export function mixShot(a: Shot, b: Shot, t: number): Shot {
  const distance = Math.exp(Math.log(a.distance) + (Math.log(b.distance) - Math.log(a.distance)) * t);
  const travel = Math.abs(a.distance - b.distance) < 0.2 * a.distance ? t : (a.distance - distance) / (a.distance - b.distance);
  const mix = (p: number, q: number, k = t) => p + (q - p) * k;
  const turn = ((((b.bearing - a.bearing) % 360) + 540) % 360) - 180;
  return {
    at: [mix(a.at[0], b.at[0], travel), mix(a.at[1], b.at[1], travel), mix(a.at[2], b.at[2], travel)],
    bearing: a.bearing + turn * t, pitch: mix(a.pitch, b.pitch), distance, fov: mix(a.fov, b.fov),
    shift: [mix(a.shift[0], b.shift[0]), mix(a.shift[1], b.shift[1])], soft: mix(a.soft, b.soft),
  };
}

/** Finds the camera and the light for any scroll position. */
export class Story {
  private tops = new Map<string, number>();
  private screen = 1;
  aspect = 1.6;
  private mark?: Shot;
  readonly look = copyLook(DAY);

  /** Read the page again after its size changed. */
  measure(aspect: number, screen: number): void {
    this.aspect = aspect;
    this.screen = screen;
    for (const section of document.querySelectorAll<HTMLElement>('main > section')) this.tops.set(section.id, section.offsetTop);
  }

  /** The landmark that the visitor chose, as it is seen now. */
  setMark(shot: Shot): void { this.mark = shot; }

  /** Fit a shot to the shape of the screen. */
  private fit(key: Key<Shot>): Shot {
    if (key.section === 'marks' && this.mark) return this.mark;
    const { value } = key;
    if (this.aspect >= 1.35) return value;
    const tall = this.aspect < 1;
    const back = value.tall?.back ?? (value.distance > 1500 ? 0.62 : 0.2);
    // A tablet held upright has less room above and below the model than a phone.
    const wide = Math.max(0, this.aspect - 0.48);
    const [lower, away] = key.section === 'storm' ? [0.36 * wide, 1 + 0.8 * wide] : key.section === 'six' ? [0.1 * wide, 1 + 0.75 * wide] : [0, 1];
    const [x, y] = value.tall?.shift ?? [0, value.shift[1]];
    return { ...value, distance: value.distance * away * (1.45 / this.aspect) ** back, shift: tall ? [x, y - lower] : value.shift };
  }

  /** Screens scrolled past the top of a section. */
  past(section: string, y: number): number { return (y - (this.tops.get(section) ?? 0)) / this.screen; }

  private find<T>(keys: Array<Key<T>>, y: number): [Key<T>, Key<T>, number] {
    const at = (key: Key<T>) => (this.tops.get(key.section) ?? 0) + key.screens * this.screen;
    let i = keys.length - 1;
    while (i > 0 && at(keys[i]!) > y) i -= 1;
    const [a, b] = [keys[i]!, keys[Math.min(i + 1, keys.length - 1)]!];
    const span = at(b) - at(a);
    return [a, b, span > 0 ? Math.min(1, Math.max(0, (y - at(a)) / span)) : 0];
  }

  shotAt(y: number, cut: boolean): Shot {
    const [a, b, t] = this.find(SHOTS, y);
    return cut ? this.fit(t < 0.5 ? a : b) : mixShot(this.fit(a), this.fit(b), ease(t));
  }

  /** How far the storm has come in from the right before the chapter on its eye: 0 is outside the picture, 1 over the city. */
  private come = 0;

  /**
   * Bring the storm over the city from the right as the page scrolls, and out the same way when it scrolls back. It keeps
   * a speed limit, so that a quick turn of the wheel can't make it jump. Returns whether it still moves.
   */
  arrive(y: number, seconds: number, glide: boolean): boolean {
    const eye = this.past('eye', y);
    if (eye > 1.7 || this.past('six', y) < -0.6) { this.come = eye > 1.7 ? 1 : 0; return false; }
    const goal = Math.min(1, Math.max(0, (eye + 1.1) / 1.2));
    if (glide) {
      const step = (goal - this.come) * (1 - Math.exp(-seconds * 5));
      this.come += Math.min(0.7 * seconds, Math.max(-0.7 * seconds, step));
    } else this.come = goal < 0.5 ? 0 : 1;
    const { look, come } = this;
    look.cloud = come > 0.004 ? 1 : 0;
    look.led = 1;
    look.eye = EYE.eye;
    // It waits just outside the picture. Upright screens see the model from farther away, so there it waits farther out.
    const out = this.aspect >= 1.35 ? 3200 + 1100 * this.aspect : 4900;
    const away = out * (1 - ease(come));
    look.stormX = EYE.stormX + away;
    look.stormZ = EYE.stormZ - 0.25 * away;
    return Math.abs(goal - come) > 0.004;
  }

  lookAt(y: number, cut: boolean): Look {
    const [a, b, t] = this.find(LOOKS, y);
    mixLook(a.value, b.value, cut ? (t < 0.5 ? 0 : 1) : ease(t), this.look);
    return this.look;
  }
}
