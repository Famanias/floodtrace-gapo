import * as THREE from 'three';

export function installAtmosphere(scene: THREE.Scene): { sun: THREE.DirectionalLight; hemisphere: THREE.HemisphereLight } {
  const azimuth = 250 * Math.PI / 180; const elevation = 32 * Math.PI / 180;
  // Scene frame: +X east, +Z south. Azimuth 0° is north (-Z).
  const sun = new THREE.DirectionalLight('#fff1dc', 2.0); sun.position.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation)); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.near = 1; sun.shadow.camera.far = 25000; sun.shadow.camera.left = -12000; sun.shadow.camera.right = 12000; sun.shadow.camera.top = 12000; sun.shadow.camera.bottom = -12000;
  const hemisphere = new THREE.HemisphereLight('#cfd6d8', '#5c5240', 0.8); scene.add(sun, hemisphere);
  scene.background = new THREE.Color('#b2b8b8'); scene.fog = new THREE.FogExp2('#b2b8b8', 1.1e-4);
  return { sun, hemisphere };
}

export function setFogEnabled(scene: THREE.Scene, enabled: boolean): void {
  if (!(scene.fog instanceof THREE.FogExp2)) scene.fog = new THREE.FogExp2('#b2b8b8', 1.1e-4);
  (scene.fog as THREE.FogExp2).density = enabled ? 1.1e-4 : 0;
}
