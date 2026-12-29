import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createRoadMaterial, REPLACED_CHUNKS, setRoadWeather } from './roadMaterial';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

function compile(material: THREE.MeshStandardMaterial): Shader {
  const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
  const shader = { vertexShader, fragmentShader, uniforms: {} } as unknown as Shader;
  material.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
  return shader;
}

describe('road material', () => {
  it('builds on shader lines that three.js still has, exactly once each', () => {
    for (const chunk of REPLACED_CHUNKS.vertex) expect(THREE.ShaderLib.standard.vertexShader.split(chunk)).toHaveLength(2);
    for (const chunk of REPLACED_CHUNKS.fragment) expect(THREE.ShaderLib.standard.fragmentShader.split(chunk)).toHaveLength(2);
  });

  it('puts every part into the shader, after the three.js code it relies on', () => {
    const { vertexShader, fragmentShader } = compile(createRoadMaterial());
    for (const name of ['attribute vec4 aRoad', 'attribute vec4 aJunction', 'attribute float aLit']) expect(vertexShader).toContain(name);
    expect(vertexShader).not.toContain('aMarks');
    const order = ['uniform float uWet', 'void main()', 'diffuseColor.rgb = look.color', 'roughnessFactor = look.roughness', 'normal = normalize(normal - slope', 'totalEmissiveRadiance +='];
    const places = order.map((code) => fragmentShader.indexOf(code));
    expect(places.every((place) => place >= 0)).toBe(true);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
  });

  it('has balanced braces and brackets in both shaders', () => {
    const { vertexShader, fragmentShader } = compile(createRoadMaterial());
    for (const source of [vertexShader, fragmentShader]) {
      for (const [open, close] of ['{}', '()', '[]']) expect(source.split(open).length).toBe(source.split(close).length);
    }
  });

  it('shares the weather uniforms with the compiled shader and clamps them', () => {
    const material = createRoadMaterial();
    const { uniforms } = compile(material);
    expect([uniforms.uWet.value, uniforms.uNight.value]).toEqual([0, 0]);
    setRoadWeather(material, { wet: 0.4, night: 0.7 });
    expect([uniforms.uWet.value, uniforms.uNight.value]).toEqual([0.4, 0.7]);
    setRoadWeather(material, { wet: 3, night: -1 });
    expect([uniforms.uWet.value, uniforms.uNight.value]).toEqual([1, 0]);
  });

  it('keeps two materials independent', () => {
    const [a, b] = [createRoadMaterial(), createRoadMaterial()];
    setRoadWeather(a, { wet: 1, night: 1 });
    expect(compile(b).uniforms.uWet.value).toBe(0);
  });

  it('refuses a material it did not make', () => {
    expect(() => setRoadWeather(new THREE.MeshStandardMaterial(), { wet: 1, night: 0 })).toThrow(/createRoadMaterial/);
  });

  it('leaves the paint out when asked, and keeps the standard defines', () => {
    expect(createRoadMaterial().defines).toEqual({ STANDARD: '', ROAD_PAINT: '' });
    expect(createRoadMaterial({ paint: false }).defines).toEqual({ STANDARD: '' });
    expect(compile(createRoadMaterial()).fragmentShader).toContain('#ifdef ROAD_PAINT');
  });
});
