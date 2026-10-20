import * as THREE from 'three';
import { shadowExtentForDistance } from './tuning';

export function installAtmosphere(scene: THREE.Scene, cameraDistanceM = 9000): { sun: THREE.DirectionalLight; hemisphere: THREE.HemisphereLight } {
  const azimuth = 230 * Math.PI / 180; const elevation = 32 * Math.PI / 180;
  // Scene frame: +X east, +Z south. Azimuth 0° is north (-Z).
  const shadowExtent = shadowExtentForDistance(cameraDistanceM);
  const sun = new THREE.DirectionalLight('#fff1dc', 1.6); sun.position.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation)); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.camera.near = 1; sun.shadow.camera.far = Math.max(25000, shadowExtent * 4); sun.shadow.camera.left = -shadowExtent; sun.shadow.camera.right = shadowExtent; sun.shadow.camera.top = shadowExtent; sun.shadow.camera.bottom = -shadowExtent;
  const hemisphere = new THREE.HemisphereLight('#cfd6d8', '#5c5240', 0.6); scene.add(sun, hemisphere);
  scene.background = new THREE.Color('#b2b8b8'); scene.fog = new THREE.FogExp2('#b2b8b8', 4e-5);
  return { sun, hemisphere };
}

export function setFogEnabled(scene: THREE.Scene, enabled: boolean): void {
  if (!(scene.fog instanceof THREE.FogExp2)) scene.fog = new THREE.FogExp2('#b2b8b8', 4e-5);
  (scene.fog as THREE.FogExp2).density = enabled ? 4e-5 : 0;
}
