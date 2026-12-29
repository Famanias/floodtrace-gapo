import * as THREE from 'three';
import type { AtmosphereLighting } from '../../src/geo/solar';

export interface StormSky {
  /** 0 clear, 1 solid cloud. */
  overcast: number;
  rainMmPerHour: number;
}

export const CLEAR_SKY: StormSky = { overcast: 0, rainMmPerHour: 0 };

const CLOUD_DAY = new THREE.Color('#a3adb3');
/** Low cloud at night, lit from below by the city. */
const CLOUD_NIGHT = new THREE.Color('#2b3540');
const HEAVY_RAIN_MM_PER_HOUR = 40;

/** Grey, soften and thicken the clear-day light the way storm cloud and rain do. */
export function stormLighting(lighting: AtmosphereLighting, { overcast, rainMmPerHour }: StormSky): AtmosphereLighting {
  if (overcast <= 0 && rainMmPerHour <= 0) return lighting;
  const day = 1 - lighting.nightFactor;
  const rain = Math.min(1, rainMmPerHour / HEAVY_RAIN_MM_PER_HOUR);
  const cloud = CLOUD_DAY.clone().lerp(CLOUD_NIGHT, lighting.nightFactor).multiplyScalar(1 - 0.3 * rain);
  const towards = (colour: string, target: THREE.Color, amount: number) => `#${new THREE.Color(colour).lerp(target, amount).getHexString()}`;
  return {
    ...lighting,
    // Dark enough for some lit windows, and for the bay to lose its fair-weather blue.
    nightFactor: lighting.nightFactor + 0.35 * overcast * day,
    sunColor: towards(lighting.sunColor, new THREE.Color(0, 0, 0), 0.95 * overcast),
    hemiSkyColor: towards(lighting.hemiSkyColor, cloud, 0.85 * overcast),
    hemiGroundColor: towards(lighting.hemiGroundColor, cloud, 0.3 * overcast),
    hemiIntensity: lighting.hemiIntensity * (1 + (1.8 * day + 1.5 * lighting.nightFactor) * overcast),
    keyLightColor: towards(lighting.keyLightColor, cloud, 0.6 * overcast),
    keyLightIntensity: lighting.keyLightIntensity * (1 - (0.4 + 0.42 * day) * overcast),
    fogColor: towards(lighting.fogColor, cloud, 0.9 * overcast),
    // Real downpours hide more than this, but from high up the flood has to stay in sight.
    fogDensity: lighting.fogDensity + 1.5e-5 * overcast + 5.5e-5 * rain ** 0.7,
    exposure: lighting.exposure * (1 + 0.4 * overcast),
    starOpacity: lighting.starOpacity * (1 - overcast),
    skyGain: lighting.skyGain * (1 - 0.45 * overcast),
    environmentIntensity: lighting.environmentIntensity * (1 - 0.25 * overcast),
  };
}
