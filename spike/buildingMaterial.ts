/** Walls, windows, shopfronts and roof sheets, all drawn in the shader. No image textures. */
import * as THREE from 'three';
import { UV_STEPS } from './buildingShapes';

export interface BuildingUniforms {
  uNightFactor: { value: number };
}

const VERTEX_HEAD = `
attribute vec4 info;
varying vec2 vWall;
varying vec3 vSpot;
flat varying vec4 vInfo;
`;

const FRAGMENT_HEAD = `
uniform float uNightFactor;
varying vec2 vWall;
varying vec3 vSpot;
flat varying vec4 vInfo; // surface, seed, storeys, wall style

float bHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float bNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(bHash(i), bHash(i + vec2(1.0, 0.0)), f.x), mix(bHash(i + vec2(0.0, 1.0)), bHash(i + vec2(1.0)), f.x), f.y);
}
// 1 between lo and hi, with edges as soft as one pixel.
float bBand(float x, float lo, float hi, float w) {
  return smoothstep(lo - w, lo + w, x) * (1.0 - smoothstep(hi - w, hi + w, x));
}
float bBox(vec2 p, vec2 lo, vec2 hi, vec2 w) {
  return bBand(p.x, lo.x, hi.x, w.x) * bBand(p.y, lo.y, hi.y, w.y);
}

struct BuildingLook {
  vec3 color;
  float roughness;
  float metalness;
  vec3 glow;
};

const float GLASS_ROUGHNESS = 0.22;

void bWall(inout BuildingLook look, float seed, float storeys, float style) {
  vec2 cell = floor(vWall);
  vec2 f = fract(vWall);
  vec2 px = max(fwidth(vWall), vec2(1e-4));
  vec2 w = px * 0.75;
  // Windows smaller than a couple of pixels fade into their average so that far walls do not flicker.
  float detail = 1.0 - smoothstep(0.22, 0.6, max(px.x, px.y));
  float roll = bHash(cell + seed * 7.31);
  float roll2 = bHash(cell * 1.7 + seed * 3.17);
  bool ground = cell.y < 0.5;
  bool above = vWall.y >= 0.0 && vWall.y < storeys;

  vec3 wall = look.color;
  // Rain streaks, blotches, and dirt that splashes up from the street.
  float streak = bNoise(vec2(vWall.x * 7.0 + seed, vWall.y * 0.5));
  float blotch = bNoise(vSpot.xz * 0.35 + vSpot.y * 0.3);
  wall *= 0.9 + 0.1 * blotch + 0.06 * streak;
  wall *= mix(0.74, 1.0, smoothstep(-0.05, 0.4, vWall.y));
  // Shade below the eave.
  wall *= mix(1.0, 0.8, smoothstep(storeys - 0.22, storeys, vWall.y) * step(vWall.y, storeys + 0.02));
  if (vWall.y < 0.0) wall = mix(wall, vec3(0.24, 0.23, 0.21), 0.75);

  float window = 0.0;
  float frame = 0.0;
  float shutter = 0.0;
  float average = 0.0;
  vec3 frameColor = seed < 90.0 ? vec3(0.7) : seed < 170.0 ? vec3(0.09, 0.07, 0.06) : vec3(0.32, 0.33, 0.34);
  vec3 shutterColor = vec3(0.4);

  if (above && style < 0.5) {
    // House: jalousie windows, some blank bays, a door here and there.
    float present = step(0.3, roll);
    vec2 lo = vec2(0.24 + 0.08 * fract(seed * 0.37), 0.36);
    vec2 hi = vec2(1.0 - lo.x, 0.74 + 0.05 * fract(seed * 0.71));
    bool door = ground && roll2 < 0.24;
    if (door) {
      shutter = bBox(f, vec2(0.33, 0.0), vec2(0.67, 0.68), w);
      shutterColor = seed < 128.0 ? vec3(0.13, 0.07, 0.04) : vec3(0.24, 0.25, 0.26);
    } else {
      window = present * bBox(f, lo, hi, w);
      frame = present * bBox(f, lo - vec2(0.03, 0.035), hi + vec2(0.03, 0.035), w) - window;
      // The ledge above throws a thin shadow.
      wall *= 1.0 - 0.3 * present * bBox(f, vec2(lo.x - 0.06, hi.y + 0.03), vec2(hi.x + 0.06, hi.y + 0.1), w);
      float louver = smoothstep(0.35, 0.5, abs(fract(f.y * 14.0) - 0.5)) * (1.0 - smoothstep(0.02, 0.05, px.y));
      frame += window * louver * 0.3;
    }
    average = 0.15;
  } else if (above && style < 1.5) {
    if (ground) {
      // Shop: roll-up doors, dark openings, and a sign band above them.
      float opening = bBox(f, vec2(0.05, 0.0), vec2(0.95, 0.7), w);
      bool closed = roll < 0.45;
      if (closed) {
        shutter = opening;
        float slat = 0.88 + 0.12 * step(0.5, fract(f.y * 22.0)) * (1.0 - smoothstep(0.01, 0.03, px.y));
        shutterColor = (roll2 < 0.5 ? vec3(0.36, 0.37, 0.37) : roll2 < 0.7 ? vec3(0.1, 0.2, 0.36) : roll2 < 0.85 ? vec3(0.09, 0.24, 0.16) : vec3(0.42, 0.38, 0.28)) * slat;
      } else {
        window = opening;
      }
      float sign = bBand(f.y, 0.76, 0.96, w.y);
      float hue = bHash(vec2(floor(vWall.x / 2.0), seed));
      vec3 signColor = hue < 0.2 ? vec3(0.52, 0.05, 0.04) : hue < 0.38 ? vec3(0.04, 0.14, 0.42) : hue < 0.52 ? vec3(0.72, 0.42, 0.03)
        : hue < 0.64 ? vec3(0.05, 0.28, 0.12) : hue < 0.8 ? vec3(0.62) : look.color;
      wall = mix(wall, signColor * (0.9 + 0.1 * streak), sign * 0.85);
      average = 0.4;
    } else {
      window = step(0.12, roll) * bBox(f, vec2(0.16, 0.32), vec2(0.84, 0.78), w);
      frame = window * bBand(abs(f.x - 0.5), -1.0, 0.018, w.x);
      average = 0.27;
    }
  } else if (above && style < 2.5) {
    // School, office, apartments: rows of wide windows between floor slabs.
    window = bBox(f, vec2(0.08, 0.34), vec2(0.92, 0.8), w);
    frame = window * max(bBand(abs(f.x - 0.36), -1.0, 0.014, w.x), bBand(abs(f.x - 0.64), -1.0, 0.014, w.x));
    wall *= 1.0 - 0.16 * bBand(f.y, 0.0, 0.05, w.y);
    average = 0.38;
  } else if (above && style > 3.5 && style < 4.5) {
    // Mall: plain panels, shop glass at street level, and a colored band near the top.
    vec2 panel = abs(fract(vWall * vec2(0.5, 1.0)) - 0.5);
    float joint = max(smoothstep(0.5 - 0.012 - px.x, 0.5, panel.x), smoothstep(0.5 - 0.02 - px.y, 0.5, panel.y));
    wall *= 1.0 - 0.16 * joint * detail;
    float band = bBand(vWall.y, storeys - 1.05, storeys - 0.55, px.y);
    wall = mix(wall, seed < 128.0 ? vec3(0.05, 0.13, 0.36) : vec3(0.42, 0.06, 0.05), band);
    if (ground) {
      window = bBox(f, vec2(0.04, 0.05), vec2(0.96, 0.82), w);
      average = 0.6;
    } else {
      window = step(0.86, bHash(vec2(floor(vWall.x / 6.0), seed))) * bBox(f, vec2(0.03, 0.05), vec2(0.97, 0.95), w) * (1.0 - band);
      average = 0.05;
    }
  } else if (above && style < 3.5) {
    // Warehouse: ribbed steel, high strip windows, a few tall doors.
    float rib = sin(vWall.x * 2.7 * 6.2832 / 0.6) * (1.0 - smoothstep(0.08, 0.2, px.x));
    wall *= 1.0 + 0.07 * rib;
    window = step(0.45, roll2) * bBox(f, vec2(0.06, 0.8), vec2(0.94, 0.89), w);
    if (roll < 0.16) {
      shutter = bBox(f, vec2(0.02, 0.0), vec2(0.98, 0.55), w);
      shutterColor = look.color * 0.45;
    }
    average = 0.05;
  }

  vec3 glass = mix(vec3(0.025, 0.035, 0.045), vec3(0.09, 0.12, 0.15), f.y * 0.6 + 0.4 * roll2);
  vec3 near = mix(wall, shutterColor, shutter);
  near = mix(near, glass, clamp(window, 0.0, 1.0));
  near = mix(near, frameColor, clamp(frame, 0.0, 1.0));
  vec3 far = mix(wall, glass, above ? average : 0.0);
  look.color = mix(far, near, detail);
  look.roughness = mix(0.9, GLASS_ROUGHNESS, window * detail);

  if (uNightFactor > 0.01 && above) {
    float lit = step(style < 0.5 ? 0.55 : style > 2.5 ? 0.9 : 0.62, bHash(cell * 2.3 + seed * 1.9));
    vec3 lamp = fract(roll2 * 7.0) < 0.65 ? vec3(1.0, 0.68, 0.36) : vec3(0.82, 0.92, 1.0);
    // Curtains and furniture make every room a little different, brighter near the ceiling.
    float room = (0.35 + 0.65 * f.y) * (0.75 + 0.5 * bNoise(vWall * vec2(5.0, 3.0) + seed)) * (1.0 - 0.75 * clamp(frame, 0.0, 1.0));
    look.glow = lamp * lit * mix(average * 0.35, window * room, detail) * uNightFactor * (0.25 + 0.75 * roll2);
  }
}

void bMetalRoof(inout BuildingLook look, float seed) {
  vec2 px = max(fwidth(vWall), vec2(1e-4));
  // Corrugation, then the overlap of one sheet on the next.
  float rib = sin(vWall.x * 6.2832 / 0.38) * (1.0 - smoothstep(0.06, 0.17, px.x));
  float seam = (1.0 - smoothstep(0.0, 0.06 + px.y, abs(fract(vWall.y / 2.4 + 0.5) - 0.5) * 2.4)) * (1.0 - smoothstep(0.2, 0.8, px.y));
  // Neighboring sheets differ a little in shade. This stays within one color per roof.
  float sheet = bHash(vec2(floor(vWall.x / 0.9), floor(vWall.y / 2.4)) + seed) - 0.5;
  sheet *= 1.0 - smoothstep(0.3, 0.9, max(px.x, px.y));
  float worn = bNoise(vSpot.xz * 0.45 + seed);
  float streak = bNoise(vec2(vWall.x * 2.2 + seed, vWall.y * 0.25));
  float age = fract(seed * 0.618);
  look.color *= 1.0 + 0.1 * rib - 0.14 * seam + 0.1 * sheet;
  look.color *= 0.9 + 0.12 * worn + 0.08 * streak;
  // Rust, on older roofs only.
  float rust = smoothstep(0.62, 0.95, worn * 0.55 + streak * 0.5) * smoothstep(0.55, 1.0, age);
  look.color = mix(look.color, vec3(0.19, 0.085, 0.045), rust * 0.55);
  look.roughness = mix(0.5, 0.85, age);
  look.metalness = 0.12;
}

BuildingLook buildingLook(vec3 base) {
  BuildingLook look = BuildingLook(base, 0.88, 0.0, vec3(0.0));
  float surface = vInfo.x;
  if (surface < 0.5) bWall(look, vInfo.y, vInfo.z, vInfo.w);
  else if (surface < 1.5) bMetalRoof(look, vInfo.y);
  else if (surface < 2.5) {
    // Concrete deck with damp stains.
    float stain = bNoise(vSpot.xz * 0.5 + vInfo.y) * 0.6 + bNoise(vSpot.xz * 1.9) * 0.4;
    look.color *= 0.72 + 0.4 * stain;
    look.roughness = 0.95;
  } else {
    look.color *= 0.9 + 0.12 * bNoise(vSpot.xz * 0.8 + vSpot.y);
  }
  return look;
}
`;

export function createBuildingMaterial(uniforms: BuildingUniforms): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vWall = uv / ${UV_STEPS.toFixed(1)};
vSpot = position;
vInfo = info;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`)
      .replace('#include <color_fragment>', 'BuildingLook building = buildingLook(vColor.rgb);\ndiffuseColor.rgb = building.color;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = building.roughness;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = building.metalness;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += building.glow;');
  };
  return material;
}
