import { HARBOUR } from './groundCover';

/**
 * Decides which surfaces cover a spot of land and in what tone. The ground's shader paints with the answer, and the
 * grass blades ask the same function, so blades grow exactly where the ground shows grass, and in its colour.
 *
 * Needs SURFACE_GLSL before it, and GROUND_READ(texture, uv), because vertex shaders must name the size of the copy they read.
 */
export const GROUND_PLAN_PARS = /* glsl */ `
uniform sampler2D uCoverA;
uniform sampler2D uCoverB;
uniform sampler2D uSite;
uniform sampler2D uCanopy;
uniform sampler2D uDetail;
uniform sampler2D uChannel;
uniform vec4 uGridRect;
uniform vec4 uChannelRect;
uniform float uHasChannel;

const mat2 GROUND_TURN_A = mat2(0.7986, 0.6018, -0.6018, 0.7986);
const mat2 GROUND_TURN_B = mat2(0.3090, -0.9511, 0.9511, 0.3090);
// Lots line up with the streets of the city centre, which run north-west and north-east.
const mat2 LOT_TURN = mat2(0.7314, 0.6820, -0.6820, 0.7314);
const vec2 LOT_M = vec2(27.0, 19.0);

// Colours are written as they look on screen and converted to linear light here.
vec3 srgb(float r, float g, float b) {
  return pow(vec3(r, g, b) / 255.0, vec3(2.2));
}

float groundHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

struct GroundPlan {
  /** How much of the spot each surface wants. */
  float share[LAYERS];
  /** Average colour of each surface here. */
  vec3 lawn;
  vec3 meadow;
  vec3 soil;
  vec3 concrete;
  /** Tree crowns seen from high above, and how much of the spot they cover. */
  vec3 crown;
  float crowns;
  vec2 crownTilt;
  /** 0 is dry land and 1 is the bed of the bay or a river. */
  float bed;
  /** Damp ground, such as sand at the tide line. */
  float damp;
  /** Random offset of the lot, so that no two yards show the same cracks. */
  vec2 lot;
  float broken;
};

/** gx and gy say how fast p changes from pixel to pixel. Vertex shaders give zeros. */
GroundPlan groundPlan(vec2 p, float elevation, float steepness, float pixel, vec2 gx, vec2 gy) {
  GroundPlan plan;
  for (int i = 0; i < LAYERS; i++) plan.share[i] = 0.0;

  // The same noise read at several scales and angles, so repeats never line up.
  vec4 broad = GROUND_READ(uDetail, p / 2300.0);
  vec4 patches = GROUND_READ(uDetail, GROUND_TURN_A * p / 510.0);
  vec4 clumps = GROUND_READ(uDetail, GROUND_TURN_B * p / 118.0);
  vec4 near = GROUND_READ(uDetail, p / 24.0);
  vec4 fine = GROUND_READ(uDetail, GROUND_TURN_A * p / 5.3);
  float region = broad.r * 0.55 + patches.r * 0.45;
  // Patches a few steps wide with ragged edges.
  float spots = clumps.r * 0.42 + near.r * 0.34 + fine.r * 0.24;
  plan.broken = near.r * 7.0 + clumps.r * 5.0;

  // Bend the 30 m land cover cells so their edges look natural instead of stepped.
  vec2 bend = (vec2(clumps.r, GROUND_READ(uDetail, GROUND_TURN_A * p / 131.0 + 0.37).r) - 0.5) * 34.0
            + (vec2(near.r, fine.r) - 0.5) * 7.0;
  vec2 coverUv = (p + bend - uGridRect.xy) / uGridRect.zw;
  vec4 a = GROUND_READ(uCoverA, coverUv);
  vec4 b = GROUND_READ(uCoverB, coverUv);
  vec4 site = GROUND_READ(uSite, (p - uGridRect.xy) / uGridRect.zw);
  float relief = site.r;
  float dry = clamp(site.g + (region - 0.5) * 0.75 + (clumps.r - 0.5) * 0.25, 0.0, 1.0);

  // ---- Tones ----
  plan.lawn = mix(srgb(80.0, 108.0, 42.0), srgb(116.0, 134.0, 62.0), region * 0.6 + clumps.r * 0.4);
  plan.lawn = mix(plan.lawn, srgb(150.0, 140.0, 84.0), smoothstep(0.55, 0.95, dry) * 0.55);
  plan.meadow = mix(srgb(82.0, 100.0, 46.0), srgb(128.0, 132.0, 72.0), region * 0.5 + near.r * 0.5);
  plan.meadow = mix(plan.meadow, srgb(168.0, 148.0, 96.0), smoothstep(0.48, 0.88, dry) * 0.7);
  plan.soil = mix(srgb(116.0, 92.0, 68.0), srgb(158.0, 132.0, 102.0), clumps.r * 0.6 + patches.r * 0.4);
  plan.concrete = mix(srgb(134.0, 129.0, 120.0), srgb(168.0, 161.0, 148.0), patches.r * 0.5 + near.r * 0.5);
  plan.concrete *= 1.0 - smoothstep(0.62, 0.95, clumps.r) * 0.25;

  // ---- Which land cover wins ----
  // The taller one wins where two meet, which gives crisp, uneven borders instead of a blur.
  vec4 crowns = vec4(0.5);
  if (a.x + b.z > 0.02) {
    float t = smoothstep(0.42, 0.58, patches.r);
    if (t < 1.0) crowns = textureGrad(uCanopy, GROUND_TURN_A * p / 121.0, GROUND_TURN_A * gx / 121.0, GROUND_TURN_A * gy / 121.0);
    if (t > 0.0) crowns = mix(crowns, textureGrad(uCanopy, GROUND_TURN_B * p / 163.0, GROUND_TURN_B * gx / 163.0, GROUND_TURN_B * gy / 163.0), t);
  }
  vec4 liftA = vec4(crowns.r * 0.5, clumps.a * 0.2 + near.r * 0.3, 0.15, near.g * 0.25);
  vec4 liftB = vec4(clumps.r * 0.2 + near.g * 0.2, 0.1, crowns.r * 0.4, near.r * 0.2);
  vec4 scoreA = a + liftA * step(0.02, a);
  vec4 scoreB = b + liftB * step(0.02, b);
  float top = max(max(max(scoreA.x, scoreA.y), max(scoreA.z, scoreA.w)), max(max(scoreB.x, scoreB.y), max(scoreB.z, scoreB.w)));
  vec4 wa = max(scoreA - top + 0.22, 0.0) * step(0.02, a);
  vec4 wb = max(scoreB - top + 0.22, 0.0) * step(0.02, b);
  float total = max(1e-4, dot(wa, vec4(1.0)) + dot(wb, vec4(1.0)));
  wa /= total;
  wb /= total;

  // ---- Forest: crowns from above, and fallen leaves with undergrowth between the modelled trees ----
  vec3 leaf = mix(srgb(38.0, 66.0, 31.0), srgb(72.0, 98.0, 44.0), crowns.a * 0.65 + region * 0.35);
  leaf = mix(leaf, srgb(106.0, 118.0, 60.0), smoothstep(0.62, 1.0, dry) * 0.6);
  leaf = mix(leaf, srgb(26.0, 54.0, 30.0), smoothstep(0.5, 0.15, relief) * 0.55);
  plan.crown = leaf * mix(0.42, 1.22, crowns.r);
  vec3 mangrove = mix(srgb(46.0, 42.0, 30.0), srgb(44.0, 70.0, 34.0), smoothstep(0.15, 0.45, crowns.r)) * mix(0.7, 1.2, crowns.r);
  plan.crown = mix(plan.crown, mangrove, wb.z / max(wa.x + wb.z, 1e-3));
  plan.crowns = wa.x + wb.z;
  plan.crownTilt = (crowns.gb - 0.5) * 2.0;
  float growth = smoothstep(0.44, 0.6, spots);
  plan.share[LAYER_LITTER] += wa.x * (1.0 - growth);
  plan.share[LAYER_MEADOW] += wa.x * growth;

  // ---- Grass: lawns on gentle land, rough grass on slopes and here and there, worn soil between ----
  float wild = smoothstep(0.42, 0.62, clumps.a * 0.15 + patches.r * 0.45 + near.r * 0.3 + smoothstep(0.02, 0.12, steepness) * 0.5);
  float worn = smoothstep(0.65, 0.71, spots);
  plan.share[LAYER_LAWN] += wa.y * (1.0 - wild) * (1.0 - worn);
  plan.share[LAYER_MEADOW] += wa.y * wild * (1.0 - worn);
  plan.share[LAYER_SOIL] += wa.y * worn;

  // ---- Farmland: small parcels, each at its own stage of growth, with planted rows ----
  vec2 field = GROUND_TURN_A * p / vec2(74.0, 46.0) + (near.r - 0.5) * vec2(0.02, 0.009);
  float stage = groundHash(floor(field));
  vec2 fieldEdge = min(fract(field), 1.0 - fract(field)) * vec2(74.0, 46.0);
  float row = 0.5 + 0.5 * sin(field.y * 46.0 * 6.2831853 / 0.9);
  row = mix(row, 0.55, smoothstep(0.12, 0.4, pixel));
  float grown = smoothstep(0.62 - 0.55 * stage, 0.86 - 0.55 * stage, row + (near.r - 0.5) * 0.4);
  grown = max(grown, 1.0 - smoothstep(0.8, 2.2, min(fieldEdge.x, fieldEdge.y)));
  plan.share[LAYER_MEADOW] += wa.z * grown;
  plan.share[LAYER_SOIL] += wa.z * (1.0 - grown);

  // ---- Built-up: each lot has its own floor, with earth and weeds wherever nobody paved or swept ----
  vec2 lotAt = LOT_TURN * p / LOT_M;
  lotAt.x += 0.5 * mod(floor(lotAt.y), 2.0);
  vec2 lotId = floor(lotAt);
  vec2 lotEdge = min(fract(lotAt), 1.0 - fract(lotAt)) * LOT_M;
  float kind = groundHash(lotId);
  plan.lot = vec2(groundHash(lotId + 3.1), groundHash(lotId + 7.7));
  plan.concrete *= 0.86 + 0.24 * plan.lot.x;
  float border = 1.0 - smoothstep(0.15, 0.9, min(lotEdge.x, lotEdge.y) + (near.r - 0.5) * 1.6);
  float open = smoothstep(0.5, 0.6, spots * 0.7 + patches.r * 0.2 + kind * 0.16);
  float weeds = max(smoothstep(0.55, 0.66, near.r * 0.62 + fine.r * 0.2 + clumps.g * 0.24) * mix(0.5, 1.0, open), border * smoothstep(0.35, 0.5, near.r));
  float paved = wa.w * (1.0 - open) * (1.0 - weeds);
  plan.share[LAYER_CONCRETE] += paved * step(kind, 0.62);
  plan.share[LAYER_PAVERS] += paved * step(0.62, kind) * step(kind, 0.74);
  plan.share[LAYER_ASPHALT] += paved * step(0.74, kind) * step(kind, 0.86);
  plan.share[LAYER_GRAVEL] += paved * step(0.86, kind);
  float stony = smoothstep(0.45, 0.6, clumps.g * 0.4 + near.r * 0.6);
  plan.share[LAYER_GRAVEL] += wa.w * open * (1.0 - weeds) * stony * 0.8;
  plan.share[LAYER_SOIL] += wa.w * open * (1.0 - weeds) * (1.0 - stony * 0.8);
  plan.share[LAYER_LAWN] += wa.w * weeds * 0.55;
  plan.share[LAYER_MEADOW] += wa.w * weeds * 0.45;

  // ---- Bare ground: quarry cuts and building sites, greening over at the edges ----
  float regrown = smoothstep(0.52, 0.64, spots);
  plan.share[LAYER_MEADOW] += wb.x * regrown;
  plan.share[LAYER_GRAVEL] += wb.x * (1.0 - regrown) * stony;
  plan.share[LAYER_SOIL] += wb.x * (1.0 - regrown) * (1.0 - stony);
  plan.soil = mix(plan.soil, mix(srgb(166.0, 136.0, 102.0), srgb(206.0, 184.0, 150.0), region * 0.5 + clumps.r * 0.5), wb.x * 0.8);

  // ---- Shore: dry sand above the tide line, darker wet sand below it, and creeping plants at the back ----
  float tideLine = elevation + (near.r - 0.5) * 0.5;
  float wetSand = 1.0 - smoothstep(0.25, 0.95, tideLine);
  float creepers = smoothstep(0.56, 0.68, spots) * smoothstep(1.2, 2.2, tideLine);
  // The 10 m land cover calls some shores and banks water that the map shows as land. Above the water they are sand,
  // or concrete in the harbour, where they are piers, quays and river walls.
  float aground = wb.y * smoothstep(0.0, 0.3, elevation);
  vec4 harbour = vec4(${HARBOUR.minX.toFixed(1)}, ${HARBOUR.minZ.toFixed(1)}, ${HARBOUR.maxX.toFixed(1)}, ${HARBOUR.maxZ.toFixed(1)});
  float quay = step(harbour.x, p.x) * step(harbour.y, p.y) * step(p.x, harbour.z) * step(p.y, harbour.w);
  plan.share[LAYER_CONCRETE] += aground * quay;
  plan.share[LAYER_SAND] += wb.w * (1.0 - creepers) + aground * (1.0 - quay);
  plan.share[LAYER_MEADOW] += wb.w * creepers;
  plan.bed = wb.y - aground;
  plan.damp = max(wb.w * wetSand, plan.bed);
  plan.share[LAYER_MUD] += plan.bed;

  // ---- Wetland and mangrove: wet mud with green slime between the modelled plants ----
  float slime = smoothstep(0.55, 0.68, spots);
  plan.share[LAYER_MUD] += wb.z * (1.0 - slime);
  plan.share[LAYER_MEADOW] += wb.z * slime;

  // ---- Rock and red soil break through where the slope is too steep to hold plants ----
  float cliff = smoothstep(0.22, 0.36, steepness + (clumps.r - 0.5) * 0.14 + (near.r - 0.5) * 0.08) * (1.0 - wa.w * 0.6);
  // Undergrowth clings to most forest slopes, so only the steepest show stone.
  cliff *= mix(1.0, 0.55, wa.x);
  for (int i = 0; i < LAYERS; i++) plan.share[i] *= 1.0 - cliff;
  plan.share[LAYER_ROCK] += cliff * 0.75;
  plan.share[LAYER_SOIL] += cliff * 0.25;
  plan.crowns *= 1.0 - cliff * 0.7;

  // ---- River bed and banks, where the terrain provides a mask ----
  if (uHasChannel > 0.5) {
    vec2 channelUv = (p - uChannelRect.xy) / uChannelRect.zw;
    vec2 inside = step(vec2(0.0), channelUv) * step(channelUv, vec2(1.0));
    float channel = GROUND_READ(uChannel, channelUv).r * inside.x * inside.y;
    float bank = smoothstep(0.04, 0.3, channel);
    float bed = smoothstep(0.5, 0.85, channel);
    if (bank > 0.0) {
      for (int i = 0; i < LAYERS; i++) plan.share[i] *= 1.0 - bank;
      float reeds = smoothstep(0.4, 0.52, spots);
      plan.share[LAYER_MEADOW] += bank * (1.0 - bed) * reeds;
      plan.share[LAYER_SOIL] += bank * (1.0 - bed) * (1.0 - reeds);
      float shingle = smoothstep(0.42, 0.58, spots);
      plan.share[LAYER_GRAVEL] += bed * shingle;
      plan.share[LAYER_MUD] += bed * (1.0 - shingle);
      plan.crowns *= 1.0 - bank;
      plan.damp = max(plan.damp, bed * 0.9);
    }
  }
  return plan;
}`;
