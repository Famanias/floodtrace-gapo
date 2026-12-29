import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createGroundMaterial, setGroundChannel } from './ground';

const grid = { crs: 'EPSG:32651', cellSize: 30, width: 2, height: 3, west: 100, north: 190, originE: 130, originN: 130 };

describe('ground material', () => {
  const material = createGroundMaterial(grid, new Float32Array(6), new Uint8Array(6).fill(10));

  it('patches every three.js shader chunk it relies on', () => {
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    material.onBeforeCompile(shader as never, undefined as never);
    expect(shader.vertexShader).toContain('vGroundPos =');
    for (const part of ['diffuseColor.rgb = ground', 'roughnessFactor = groundRough', 'mat3(viewMatrix) * groundTilt', 'groundFog']) {
      expect(shader.fragmentShader).toContain(part);
    }
    // Declared uniforms and supplied uniforms must match, or a surface silently renders black.
    const declared = [...shader.fragmentShader.matchAll(/uniform \w+ (u[A-Z]\w*);/g)].map((m) => m[1]);
    expect(declared.sort()).toEqual(Object.keys(shader.uniforms).sort());
  });

  it('places the maps over the grid, with rows running north to south', () => {
    expect(material.userData.groundUniforms.uGridRect.value.toArray()).toEqual([-30, -60, 60, 90]);
  });

  it('takes a river mask later, and rejects one of the wrong size', () => {
    const uniforms = material.userData.groundUniforms;
    expect(uniforms.uHasChannel.value).toBe(0);
    expect(() => setGroundChannel(material, { data: new Uint8Array(3), size: 2, minX: 0, minZ: 0, extent: 10 })).toThrow(/3 samples/);
    setGroundChannel(material, { data: new Uint8Array(4), size: 2, minX: -5, minZ: 7, extent: 10 });
    expect(uniforms.uHasChannel.value).toBe(1);
    expect(uniforms.uChannelRect.value.toArray()).toEqual([-5, 7, 10, 10]);
  });
});
