import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createSea, seaMaskTexels, widenSea } from './water';

const grid = {
  crs: 'EPSG:32651',
  cellSize: 30,
  width: 2,
  height: 2,
  west: 100,
  north: 160,
  originE: 130,
  originN: 130,
};

describe('sea layer raster mapping', () => {
  it('keeps the mask and bathymetry in separate textures', () => {
    const sea = createSea(new Uint8Array([1, 0, 0, 1]), new Float32Array([-2, -40, -4, -20]), grid);
    const material = sea.material as THREE.ShaderMaterial;
    expect(material.uniforms.uMask.value).toBeInstanceOf(THREE.DataTexture);
    expect(material.uniforms.uHeight.value).toBeInstanceOf(THREE.DataTexture);
    expect(material.uniforms.uMask.value.type).toBe(THREE.UnsignedByteType);
    expect(material.uniforms.uHeight.value.type).toBe(THREE.HalfFloatType);
    expect(material.fragmentShader).toContain('1.0 - vUv.y');
    expect(material.fragmentShader).toContain('if (mask < 0.004) discard');
  });

  it('stretches the 0/1 mask, so sea cells pass the 0.5 test in the shader', () => {
    expect([...seaMaskTexels(new Uint8Array([1, 0, 0, 1]))]).toEqual([255, 0, 0, 255]);
  });

  it('runs the sheet on under the land beside the sea, but not farther', () => {
    const mask = new Uint8Array(7 * 5);
    mask[2 * 7 + 1] = 255;
    const wide = widenSea(mask, 7, 5, 1);
    const cells = [...wide].flatMap((value, i) => (value ? [[Math.floor(i / 7), i % 7]] : []));
    expect(cells).toEqual([[1, 0], [1, 1], [1, 2], [2, 0], [2, 1], [2, 2], [3, 0], [3, 1], [3, 2]]);
  });

  it('gives that part a depth, so mapped basins are not drawn as foam', () => {
    const sea = createSea(new Uint8Array([1, 0, 0, 0]), new Float32Array([-9, 3, 3, 3]), grid);
    const depth = (sea.material as THREE.ShaderMaterial).uniforms.uHeight.value as THREE.DataTexture;
    expect([...(depth.image.data as Uint16Array)].map((v) => THREE.DataUtils.fromHalfFloat(v))).toEqual([-9, -1.5, -1.5, -1.5]);
  });

  it('sizes the plane to the shared grid bounds', () => {
    const sea = createSea(undefined, new Float32Array(4), grid);
    const bounds = new THREE.Box3().setFromObject(sea);
    expect(bounds.getSize(new THREE.Vector3()).x).toBeCloseTo(60);
    expect(bounds.getSize(new THREE.Vector3()).z).toBeCloseTo(60);
    expect(sea.position.x).toBeCloseTo(0);
    expect(sea.position.z).toBeCloseTo(0);
  });
});
