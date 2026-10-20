import * as THREE from 'three';
import type { GridInfo } from '../src/geo/grid';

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
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  void main() {
    // PlaneGeometry's +Y edge becomes scene -Z after the -90° X rotation.
    // The raster rows are north-to-south, so invert V to keep the grid aligned.
    vec2 gridUv = vec2(clamp(vUv.x, 0.0, 1.0), clamp(1.0 - vUv.y, 0.0, 1.0));
    float mask = texture2D(uMask, gridUv).r;
    if (mask < 0.5) discard;
    float bathymetry = texture2D(uHeight, gridUv).r;
    float depth = smoothstep(2.0, 40.0, max(0.0, -bathymetry));
    vec3 shallow = vec3(0.435, 0.561, 0.525);
    vec3 deep = vec3(0.243, 0.353, 0.4);
    vec3 base = mix(shallow, deep, depth);
    vec3 n = normalize(vec3(
      sin(vWorldPosition.x * 0.003 + uTime) * 0.07,
      1.0,
      cos(vWorldPosition.z * 0.004 + uTime) * 0.07
    ));
    vec3 viewDir = normalize(cameraPosition - vWorldPosition);
    float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);
    gl_FragColor = vec4(base + fresnel * 0.12, 0.82);
  }
`;

function textureSettings(texture: THREE.DataTexture): THREE.DataTexture {
  texture.needsUpdate = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

/**
 * Build the sea from two aligned rasters: the byte mask controls coverage and
 * the float height/bathymetry controls shallow/deep colour. The number-based
 * overload remains for small callers that only need a correctly shaped test
 * mesh; the spike passes the shared grid and real height.f32 values.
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
  const maskData = seaBytes && seaBytes.length >= count ? seaBytes.subarray(0, count) : new Uint8Array(count);
  const heightData = hasGrid && (bathymetryOrWidth as Float32Array).length >= count
    ? (bathymetryOrWidth as Float32Array).subarray(0, count)
    : new Float32Array(count);
  const maskTexture = textureSettings(new THREE.DataTexture(maskData, width, height, THREE.RedFormat, THREE.UnsignedByteType));
  const heightTexture = textureSettings(new THREE.DataTexture(heightData, width, height, THREE.RedFormat, THREE.FloatType));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { uMask: { value: maskTexture }, uHeight: { value: heightTexture }, uTime: { value: 0 } },
    vertexShader: SEA_VERTEX_SHADER,
    fragmentShader: SEA_FRAGMENT_SHADER,
  });
  const geometryWidth = hasGrid ? (gridOrHeight as GridInfo).width * (gridOrHeight as GridInfo).cellSize : 60000;
  const geometryHeight = hasGrid ? (gridOrHeight as GridInfo).height * (gridOrHeight as GridInfo).cellSize : 60000;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(geometryWidth, geometryHeight, 1, 1), material);
  mesh.rotation.x = -Math.PI / 2;
  if (hasGrid) {
    const grid = gridOrHeight as GridInfo;
    mesh.position.x = (grid.west + grid.width * grid.cellSize / 2) - grid.originE;
    mesh.position.z = grid.originN - (grid.north - grid.height * grid.cellSize / 2);
  }
  mesh.position.y = 0;
  mesh.name = 'sea';
  mesh.receiveShadow = true;
  return mesh;
}

export function createFloodPlane(level = 0): THREE.Mesh { const material = new THREE.MeshStandardMaterial({ color: '#8a7350', transparent: true, opacity: 0.85, depthWrite: false }); const mesh = new THREE.Mesh(new THREE.PlaneGeometry(60000, 60000), material); mesh.rotation.x = -Math.PI / 2; mesh.position.y = level; mesh.position.z = 10000; mesh.name = 'flood-plane'; mesh.visible = level > 0; return mesh; }
