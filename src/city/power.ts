import * as THREE from 'three';

/** Which blocks of the city have electricity. Everything that shines at night reads this one small picture. */

function picture(powered: Uint8Array<ArrayBuffer>, columns: number, rows: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(powered, columns, rows, THREE.RedFormat, THREE.UnsignedByteType);
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
const EVERYWHERE = picture(new Uint8Array([255]), 1, 1);

/** Shared by every material that has lamps, so that one change reaches them all. */
export const POWER_UNIFORMS = {
  uPower: { value: EVERYWHERE },
  /** Scene x and z of the first corner, then one over the size along both. */
  uPowerRect: { value: new THREE.Vector4(0, 0, 0, 0) },
};

export const POWER_GLSL = /* glsl */ `
uniform sampler2D uPower;
uniform vec4 uPowerRect;
/** 1 where the lamps at this scene x and z have power, and 0 in a blackout. */
float powered(vec2 spot) { return texture2D(uPower, (spot - uPowerRect.xy) * uPowerRect.zw).r; }
`;

export interface PowerPicture { powered: Uint8Array; columns: number; rows: number; west: number; north: number; blockM: number }

/** Show this blackout, or light everything again. */
export function showPower(next?: PowerPicture): void {
  const before = POWER_UNIFORMS.uPower.value;
  if (!next) {
    POWER_UNIFORMS.uPower.value = EVERYWHERE;
  } else {
    const { powered, columns, rows, west, north, blockM } = next;
    POWER_UNIFORMS.uPower.value = picture(powered.slice(), columns, rows);
    POWER_UNIFORMS.uPowerRect.value.set(west, north, 1 / (columns * blockM), 1 / (rows * blockM));
  }
  if (before !== EVERYWHERE) before.dispose();
}
