/** Shop signs, drawn into one texture. All names are made up from what a shop sells; no real business is shown. */
import * as THREE from 'three';

export const SIGN_COLUMNS = 4;
export const SIGN_ROWS = 8;

export function createSignAtlas(): THREE.Texture {
  const texture = new THREE.CanvasTexture(document.createElement('canvas'));
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
