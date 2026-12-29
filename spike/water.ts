import * as THREE from 'three';
import type { GridInfo } from '../src/geo/grid';
import type { AtmosphereState } from './atmosphere';

const SEA_VERTEX_SHADER = `
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorldPosition = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const SEA_FRAGMENT_SHADER = `
  uniform sampler2D uMask;
  uniform sampler2D uHeight;
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSkyZenith;
  uniform float uNightFactor;
  uniform float uFogDensity;
  varying vec2 vUv;
  varying vec3 vWorldPosition;

  float waveHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  // Slope of smooth value noise, from its exact derivative.
  vec2 waveSlope(vec2 p) {
    vec2 i = floor(p);
    vec2 f = p - i;
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    float a = waveHash(i);
    float b = waveHash(i + vec2(1.0, 0.0));
    float c = waveHash(i + vec2(0.0, 1.0));
    float d = waveHash(i + vec2(1.0, 1.0));
    float k = a - b - c + d;
    return du * vec2(b - a + k * u.y, c - a + k * u.x);
  }

  float waveFade(float pixel, float wavelength) {
    return 1.0 - smoothstep(0.15, 0.5, pixel / wavelength);
  }

  void main() {
    // PlaneGeometry's +Y edge becomes scene -Z after the -90° X rotation.
    // The raster rows are north-to-south, so invert V to keep the grid aligned.
    vec2 gridUv = vec2(clamp(vUv.x, 0.0, 1.0), clamp(1.0 - vUv.y, 0.0, 1.0));
    float mask = texture2D(uMask, gridUv).r;
    // Run on under the land for one cell: the ground, which is above sea level there, draws the shoreline.
    if (mask < 0.004) discard;

    float bathymetry = texture2D(uHeight, gridUv).r;
    float waterDepth = max(0.0, -bathymetry);
    float depthT = smoothstep(0.5, 12.0, waterDepth);

    // Subic Bay from above: a thin green-blue edge over the shallows, then dark navy
    vec3 shallowDay = vec3(0.06, 0.24, 0.23);
    vec3 deepDay = vec3(0.012, 0.062, 0.105);
    vec3 shallowNight = vec3(0.02, 0.06, 0.10);
    vec3 deepNight = vec3(0.01, 0.03, 0.07);
    vec3 waterBody = mix(
      mix(shallowDay, deepDay, depthT),
      mix(shallowNight, deepNight, depthT),
      uNightFactor
    );

    // Swell and wind chop from moving noise, so the waves never line up into a grid.
    // Each size fades out once it is smaller than a pixel.
    vec2 p = vWorldPosition.xz;
    float pixel = max(length(dFdx(p)), length(dFdy(p)));
    vec2 slope = vec2(0.0);
    slope += waveSlope(p * 0.006 + vec2(uTime * 0.10, uTime * 0.06)) * 0.045 * waveFade(pixel, 166.0);
    slope += waveSlope(p * 0.027 + vec2(-uTime * 0.22, uTime * 0.17)) * 0.055 * waveFade(pixel, 37.0);
    slope += waveSlope(p * 0.11 + vec2(uTime * 0.45, -uTime * 0.38)) * 0.060 * waveFade(pixel, 9.0);
    slope += waveSlope(p * 0.47 + vec2(-uTime * 0.9, -uTime * 0.7)) * 0.050 * waveFade(pixel, 2.1);
    vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));

    vec3 viewDir = normalize(cameraPosition - vWorldPosition);
    float ndotv = max(dot(n, viewDir), 0.0);
    float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.2);

    // Reflect sky gradient (horizon -> zenith)
    vec3 reflDir = reflect(-viewDir, n);
    float skyGrad = smoothstep(0.0, 0.55, max(reflDir.y, 0.0));
    vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, skyGrad);

    vec3 col = mix(waterBody, skyRefl, clamp(fresnel * 0.85, 0.06, 0.92));

    // Crisp sun specular sparkle path across Subic Bay
    vec3 sunDir = normalize(uSunDir);
    float sunAbove = smoothstep(-0.04, 0.08, sunDir.y);
    vec3 halfVec = normalize(sunDir + viewDir);
    float specBroad = pow(max(dot(n, halfVec), 0.0), 48.0) * 0.35;
    float specTight = pow(max(dot(n, halfVec), 0.0), 260.0) * 2.2;
    col += uSunColor * (specBroad + specTight) * sunAbove;

    // Gentle coastal shoreline foam near beaches & piers
    float shoreFoam = (1.0 - smoothstep(0.0, 2.8, waterDepth)) * smoothstep(-0.02, 0.05, slope.x + slope.y);
    col = mix(col, mix(vec3(0.88, 0.93, 0.95), uSkyHorizon * 0.6, uNightFactor), shoreFoam * 0.42);

    // Match scene exponential aerial perspective
    float dist = length(cameraPosition - vWorldPosition);
    float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    col = mix(col, uSkyHorizon, clamp(fogFactor, 0.0, 0.88));

    float alpha = mix(0.76, 0.96, smoothstep(0.0, 3.0, waterDepth));
    gl_FragColor = vec4(col, alpha);
  }
`;

/** The sea raster stores 0 and 1, but a byte texture reads 255 as 1.0, so stretch it before it is sampled. */
export function seaMaskTexels(seaBytes: Uint8Array): Uint8Array {
  return seaBytes.map((value) => (value > 0 ? 255 : 0));
}

function textureSettings(texture: THREE.DataTexture): THREE.DataTexture {
  texture.needsUpdate = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

/**
 * Build the sea from two aligned rasters: the byte mask controls coverage and
 * the float height/bathymetry controls shallow/deep colour.
 */
export function createSea(seaBytes: Uint8Array | undefined, bathymetry: Float32Array, grid: GridInfo): THREE.Mesh;
export function createSea(seaBytes: Uint8Array | undefined, width?: number, height?: number): THREE.Mesh;
export function createSea(
  seaBytes: Uint8Array | undefined,
  bathymetryOrWidth: Float32Array | number = 584,
  gridOrHeight: GridInfo | number = 746,
): THREE.Mesh {
  const hasGrid = typeof bathymetryOrWidth !== 'number';
  const width = hasGrid ? Math.max(1, Math.floor((gridOrHeight as GridInfo).width)) : Math.max(1, Math.floor(bathymetryOrWidth as number));
  const height = hasGrid ? Math.max(1, Math.floor((gridOrHeight as GridInfo).height)) : Math.max(1, Math.floor(gridOrHeight as number));
  const count = width * height;
  const maskData = seaBytes && seaBytes.length >= count ? seaMaskTexels(seaBytes.subarray(0, count)) : new Uint8Array(count);
  const heightData =
    hasGrid && (bathymetryOrWidth as Float32Array).length >= count
      ? (bathymetryOrWidth as Float32Array).subarray(0, count)
      : new Float32Array(count);
  const maskTexture = textureSettings(new THREE.DataTexture(maskData, width, height, THREE.RedFormat, THREE.UnsignedByteType));
  const heightTexture = textureSettings(new THREE.DataTexture(heightData, width, height, THREE.RedFormat, THREE.FloatType));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: {
      uMask: { value: maskTexture },
      uHeight: { value: heightTexture },
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.7, -0.5).normalize() },
      uSunColor: { value: new THREE.Color('#fff5e6') },
      uSkyHorizon: { value: new THREE.Color('#b8cde0') },
      uSkyZenith: { value: new THREE.Color('#4d83c4') },
      uNightFactor: { value: 0 },
      uFogDensity: { value: 1.2e-5 },
    },
    vertexShader: SEA_VERTEX_SHADER,
    fragmentShader: SEA_FRAGMENT_SHADER,
  });

  const geometryWidth = hasGrid ? (gridOrHeight as GridInfo).width * (gridOrHeight as GridInfo).cellSize : 60000;
  const geometryHeight = hasGrid ? (gridOrHeight as GridInfo).height * (gridOrHeight as GridInfo).cellSize : 60000;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(geometryWidth, geometryHeight, 1, 1), material);
  mesh.rotation.x = -Math.PI / 2;
  if (hasGrid) {
    const grid = gridOrHeight as GridInfo;
    mesh.position.x = grid.west + (grid.width * grid.cellSize) / 2 - grid.originE;
    mesh.position.z = grid.originN - (grid.north - (grid.height * grid.cellSize) / 2);
  }
  mesh.position.y = 0;
  mesh.name = 'sea';
  mesh.receiveShadow = true;
  return mesh;
}

export function updateSeaAtmosphere(sea: THREE.Mesh, state: AtmosphereState, fogEnabled = true): void {
  const material = sea.material as THREE.ShaderMaterial;
  if (!material?.uniforms?.uSunDir) return;
  (material.uniforms.uSunDir.value as THREE.Vector3).copy(state.sunDirection);
  (material.uniforms.uSunColor.value as THREE.Color).set(state.lighting.sunColor);
  (material.uniforms.uSkyHorizon.value as THREE.Color).set(state.lighting.fogColor);
  (material.uniforms.uSkyZenith.value as THREE.Color).set(state.lighting.hemiSkyColor);
  material.uniforms.uNightFactor.value = state.lighting.nightFactor;
  material.uniforms.uFogDensity.value = fogEnabled ? state.lighting.fogDensity : 0;
}

export function createFloodPlane(level = 0, seaBytes?: Uint8Array, grid?: GridInfo): THREE.Mesh {
  const width = grid ? grid.width * grid.cellSize : 60000;
  const height = grid ? grid.height * grid.cellSize : 60000;
  const material = new THREE.MeshStandardMaterial({
    color: '#6b5c47',
    roughness: 0.25,
    metalness: 0.15,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });

  // Mask out Subic Bay sea cells so flood level never paints brown mud over the ocean
  if (seaBytes && grid && seaBytes.length >= grid.width * grid.height) {
    const seaTex = textureSettings(
      new THREE.DataTexture(seaMaskTexels(seaBytes.subarray(0, grid.width * grid.height)), grid.width, grid.height, THREE.RedFormat, THREE.UnsignedByteType),
    );
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uSeaMask = { value: seaTex };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vFloodUv;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvFloodUv = uv;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uSeaMask;\nvarying vec2 vFloodUv;')
        .replace(
          '#include <color_fragment>',
          '#include <color_fragment>\nvec2 fUv = vec2(clamp(vFloodUv.x, 0.0, 1.0), clamp(1.0 - vFloodUv.y, 0.0, 1.0));\nif (texture2D(uSeaMask, fUv).r > 0.5) discard;',
        );
    };
  }

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  mesh.rotation.x = -Math.PI / 2;
  if (grid) {
    mesh.position.x = grid.west + width / 2 - grid.originE;
    mesh.position.z = grid.originN - (grid.north - height / 2);
  } else {
    mesh.position.z = 10000;
  }
  mesh.position.y = level;
  mesh.name = 'flood-plane';
  mesh.visible = level > 0;
  return mesh;
}
