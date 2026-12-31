import * as THREE from 'three';
import type { Ground } from '../../geo/ground';
import { cellCenterScene } from '../../geo/grid';
import type { DamageHour } from '../../hydrology/damage';
import type { FloodCells } from '../../hydrology/floodRun';
import type { AtmosphereState } from '../atmosphere';
import { showPower } from '../power';
import { BLOCK_CELLS, inCity, powerBlocks, poweredBlocks, shareWithoutPower, steepSlopes } from './damageMap';

/** Shows a storm's damage in the city: dark blocks, and an orange veil over steep slopes that may slide. */

/** Vertices per side of a 30 m cell, so that the veil follows the ground. */
const PARTS = 3;
/** Above the ground, so that grass and the simpler ground far away do not cut through. */
const LIFT_M = 1.5;
export const SLOPE_COLOUR = '#ff7a1a';

export interface DamageNow {
  /** Shares from 0 to 1. */
  treesDown: number;
  noPower: number;
  /** Buildings of the city on or beside steep slopes while landslides are possible there, and 0 otherwise. */
  nearSlides: number;
}

export interface DamageView {
  object: THREE.Object3D;
  show: (damage: DamageHour, depthCm: Int16Array, moment: string) => DamageNow;
  /** Back to a city without damage. */
  clear: () => void;
  syncAtmosphere: (state: AtmosphereState) => void;
}

/** A soft-edged sheet over the marked cells: corner heights from the ground, and corner strength from the cells around. */
function veil(mask: Uint8Array, ground: Ground): THREE.BufferGeometry {
  const { grid } = ground;
  const strengthAt = (row: number, column: number) => {
    // The marks blend into each other between the middles of neighbouring cells.
    const [r, c] = [Math.floor(row), Math.floor(column)];
    const [v, u] = [row - r, column - c];
    const at = (dr: number, dc: number) => mask[(r + dr) * grid.width + c + dc] ?? 0;
    return (at(0, 0) * (1 - u) + at(0, 1) * u) * (1 - v) + (at(1, 0) * (1 - u) + at(1, 1) * u) * v;
  };
  const position: number[] = [];
  const strength: number[] = [];
  const index: number[] = [];
  const corners = new Map<number, number>();
  const wide = grid.width * PARTS + 1;
  const [west, north] = cellCenterScene(grid, 0, 0);
  const corner = (row: number, column: number) => {
    const key = row * wide + column;
    const known = corners.get(key);
    if (known !== undefined) return known;
    const x = west + (column / PARTS - 0.5) * grid.cellSize;
    const z = north + (row / PARTS - 0.5) * grid.cellSize;
    position.push(x, ground.sample(x, z) + LIFT_M, z);
    strength.push(strengthAt(row / PARTS - 0.5, column / PARTS - 0.5));
    corners.set(key, corners.size);
    return corners.size - 1;
  };
  const covered = new Set<number>();
  mask.forEach((marked, cell) => {
    if (marked) for (const step of [-1, 0, 1]) for (const across of [-1, 0, 1]) covered.add(cell + step * grid.width + across);
  });
  for (const cell of covered) {
    const [row, column] = [Math.floor(cell / grid.width) * PARTS, cell % grid.width * PARTS];
    for (let r = row; r < row + PARTS; r += 1) {
      for (let c = column; c < column + PARTS; c += 1) {
        const [a, b, d, e] = [corner(r, c), corner(r, c + 1), corner(r + 1, c), corner(r + 1, c + 1)];
        if (strength[a] + strength[b] + strength[d] + strength[e] > 0) index.push(a, d, b, b, d, e);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('aStrength', new THREE.Float32BufferAttribute(strength, 1));
  geometry.setIndex(index);
  return geometry;
}

function veilMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'landslide-slopes',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uColour: { value: new THREE.Color(SLOPE_COLOUR) }, uShown: { value: 0 }, uLight: { value: 1 } },
    vertexShader: `
      attribute float aStrength;
      varying float vStrength;
      varying vec3 vSpot;
      void main() {
        vStrength = aStrength;
        vSpot = position;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        // Distant ground is drawn with fewer triangles, so pull the veil slightly forward along the line of sight.
        view.xyz *= 1.0 - min(0.004, 6.0 / max(1.0, -view.z));
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      uniform vec3 uColour;
      uniform float uShown;
      uniform float uLight;
      varying float vStrength;
      varying vec3 vSpot;
      void main() {
        // Stripes across the slope tell it from water, roofs and bare soil, also without colour.
        float across = fract((vSpot.x + vSpot.z + vSpot.y * 0.6) / 14.0);
        float wide = fwidth(vSpot.x + vSpot.z + vSpot.y * 0.6) / 14.0;
        float stripe = mix(smoothstep(0.5 - wide, 0.5 + wide, abs(across - 0.5) * 2.0), 0.5, smoothstep(0.25, 0.6, wide));
        float alpha = smoothstep(0.25, 0.6, vStrength) * mix(0.3, 0.72, stripe) * uShown;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(uColour * uLight, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

export function createDamageView(ground: Ground, cells: FloodCells, allBuildings: Uint8Array, barangays: Uint8Array, landcover?: Uint8Array): DamageView {
  const { grid } = ground;
  const buildingCount = inCity(allBuildings, barangays);
  const blocks = powerBlocks(grid, buildingCount);
  const slopes = steepSlopes(grid, ground.heights, allBuildings, landcover, buildingCount);
  const material = veilMaterial();
  const mesh = new THREE.Mesh(veil(slopes.mask, ground), material);
  mesh.name = 'landslide-slopes';
  mesh.visible = false;
  mesh.renderOrder = 3;
  const [middleX, middleZ] = cellCenterScene(grid, 0, 0);
  const [west, north] = [middleX - grid.cellSize / 2, middleZ - grid.cellSize / 2];
  let shownMoment = '';
  let noPower = 0;
  let before = '';

  return {
    object: mesh,
    show: (damage, depthCm, moment) => {
      if (moment !== shownMoment) {
        shownMoment = moment;
        const powered = poweredBlocks(blocks, damage.noPower, grid, cells, depthCm, buildingCount);
        const now = powered.join();
        if (now !== before) {
          before = now;
          noPower = shareWithoutPower(blocks, powered);
          showPower({ powered, columns: blocks.columns, rows: blocks.rows, west, north, blockM: BLOCK_CELLS * grid.cellSize });
        }
      }
      const possible = damage.landslideRain >= 1;
      material.uniforms.uShown.value = THREE.MathUtils.smoothstep(damage.landslideRain, 0.92, 1.04);
      mesh.visible = material.uniforms.uShown.value > 0;
      return { treesDown: damage.treesDown, noPower, nearSlides: possible ? slopes.buildings : 0 };
    },
    clear: () => {
      mesh.visible = false;
      shownMoment = before = '';
      noPower = 0;
      showPower();
    },
    syncAtmosphere: ({ lighting }) => { material.uniforms.uLight.value = 1 - 0.75 * lighting.nightFactor; },
  };
}
