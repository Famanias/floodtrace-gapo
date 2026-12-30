import * as THREE from 'three';

/** The wind as people report it. */
export interface Wind {
  /** Average speed. Gusts are half as fast again: see GUST_SHARE. */
  windKph: number;
  /** Direction the wind comes from, in degrees clockwise from north. */
  windFromDeg: number;
}

/** A light breeze from the bay, for every day without a storm. */
export const CALM_WIND: Wind = { windKph: 10, windFromDeg: 245 };

/**
 * How much faster than the average a gust blows, and how much slower a lull. The storm records only have hourly
 * averages, so this is an estimate: over rough ground such as a city, gusts reach about one and a half times the average.
 */
export const GUST_SHARE = 0.5;

/** Seconds in which the trees take up most of a new wind. */
const EASE_S = 2.5;
/** After a pause the wind goes on where it stopped, instead of jumping. */
const LONGEST_STEP_S = 0.25;

/** Metres per second towards east (x) and south (y), the ground axes of the scene. */
export function windVelocity({ windKph, windFromDeg }: Wind): THREE.Vector2 {
  const towards = ((windFromDeg + 180) * Math.PI) / 180;
  const speed = windKph / 3.6;
  return new THREE.Vector2(Math.sin(towards) * speed, -Math.cos(towards) * speed);
}

/** Turns the reported wind into a smooth one, and carries the gusts along with it. */
export class PlantWind {
  /** Average wind now, in m/s. */
  readonly velocity = windVelocity(CALM_WIND);
  /** How far the wind has carried the pattern of gusts, in metres. */
  readonly travelled = new THREE.Vector2();
  private readonly wanted = this.velocity.clone();
  private lastSeconds = Number.NaN;

  set(wind: Wind, atOnce = false): void {
    this.wanted.copy(windVelocity(wind));
    if (atOnce) this.velocity.copy(this.wanted);
  }

  update(seconds: number): void {
    const step = Number.isFinite(this.lastSeconds) ? Math.min(LONGEST_STEP_S, Math.max(0, seconds - this.lastSeconds)) : 0;
    this.lastSeconds = seconds;
    this.velocity.lerp(this.wanted, 1 - Math.exp(-step / EASE_S));
    // Adding up the way, not multiplying time by speed, keeps gusts from leaping when the wind changes.
    this.travelled.addScaledVector(this.velocity, step);
  }
}
