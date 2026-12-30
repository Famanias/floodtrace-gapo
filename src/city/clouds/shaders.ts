/**
 * The clouds are real volumes: each ray from the city walks through them and gathers sunlight.
 * That is too slow to do for the whole screen in every frame, so the walk fills a picture of the sky all around, a strip
 * at a time, and the sky dome shows that picture. All of the shapes come from noise that is made on the graphics card.
 */

/** Everything repeats after this distance, so that the drift can wrap around without a jump. */
export const TILE_M = 24_000;
/** Farthest cloud that is drawn. */
const FAR_M = 70_000;
/** The picture gives most of its rows to the sky near the horizon, which is the part people see. */
const HEIGHT_POWER = 1.7;

const HASH = `
  vec3 hash3(vec3 p) {
    vec3 q = fract(p * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yxz + 33.33);
    return fract((q.xxy + q.yxx) * q.zyx);
  }
  // Rounded cells: 1 at the middle of a cell and 0 between them.
  float cells(vec3 p, float period) {
    vec3 i = floor(p);
    vec3 f = p - i;
    float nearest = 1.0;
    for (int x = -1; x <= 1; x += 1) for (int y = -1; y <= 1; y += 1) for (int z = -1; z <= 1; z += 1) {
      vec3 step = vec3(float(x), float(y), float(z));
      vec3 away = step + hash3(mod(i + step, period) + period * 3.0) - f;
      nearest = min(nearest, dot(away, away));
    }
    return 1.0 - sqrt(nearest);
  }
  float corner(vec3 i, vec3 f, vec3 step, float period) {
    return dot(hash3(mod(i + step, period) + period * 7.0) * 2.0 - 1.0, f - step);
  }
  float waves(vec3 p, float period) {
    vec3 i = floor(p);
    vec3 f = p - i;
    vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 o = vec2(0.0, 1.0);
    return mix(
      mix(mix(corner(i, f, o.xxx, period), corner(i, f, o.yxx, period), u.x), mix(corner(i, f, o.xyx, period), corner(i, f, o.yyx, period), u.x), u.y),
      mix(mix(corner(i, f, o.xxy, period), corner(i, f, o.yxy, period), u.x), mix(corner(i, f, o.xyy, period), corner(i, f, o.yyy, period), u.x), u.y),
      u.z);
  }
  float manyWaves(vec3 p, float period) {
    float sum = 0.0;
    float size = 0.5;
    for (int octave = 0; octave < 4; octave += 1) {
      sum += waves(p * period, period) * size;
      period *= 2.0;
      size *= 0.5;
    }
    return sum;
  }
  float manyCells(vec3 p, float period) {
    return cells(p * period, period) * 0.625 + cells(p * period * 2.0, period * 2.0) * 0.25 + cells(p * period * 4.0, period * 4.0) * 0.125;
  }
`;

export const QUAD_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** One slice of the block of noise. Red holds billowing heaps, green finer lumps for the edges. */
export const BILLOW_FRAGMENT = `
  uniform float uSlice;
  varying vec2 vUv;
  ${HASH}
  void main() {
    vec3 p = vec3(vUv, uSlice);
    float heaps = manyCells(p, 4.0);
    float soft = clamp(manyWaves(p, 4.0) + 0.5, 0.0, 1.0);
    gl_FragColor = vec4(clamp(mix(heaps, 1.0, soft * 0.72) * 1.5 - 0.62, 0.0, 1.0), manyCells(p.yzx, 5.0), soft, 1.0);
  }
`;

/** Where clouds stand, seen from above. Red holds single clouds, green wide regions, blue streaks for the ice cloud. */
export const PLACES_FRAGMENT = `
  varying vec2 vUv;
  ${HASH}
  void main() {
    vec3 p = vec3(vUv, 0.37);
    float region = clamp(manyWaves(p, 3.0) * 1.3 + 0.5, 0.0, 1.0);
    float single = manyCells(vec3(vUv, 0.61), 9.0) * 0.75 + (manyWaves(p + 0.2, 8.0) * 1.2 + 0.5) * 0.35;
    float wisps = clamp(manyWaves(vec3(vUv + 0.02 * manyWaves(p, 6.0), 0.83), 5.0) * 1.4 + 0.5, 0.0, 1.0);
    gl_FragColor = vec4(clamp(single * 0.8 + region * 0.35 - 0.12, 0.0, 1.0), region, wisps, 1.0);
  }
`;

/** Shared with the shadows on the ground, so that each shadow belongs to a cloud. */
export const PLACE_LOOKUP = `
  uniform sampler2D uPlaces;
  uniform vec2 uDrift;
  uniform float uCover;
  // 0 outside a cloud, rising to 1 at its middle.
  float cloudAt(vec2 xz) {
    vec4 place = texture2D(uPlaces, (xz - uDrift) / ${TILE_M.toFixed(1)});
    float edge = mix(0.80, -0.35, uCover);
    return clamp((place.r - edge) / 0.32, 0.0, 1.0);
  }
`;

export const SKY_FRAGMENT = `
  uniform sampler3D uBillows;
  uniform vec3 uSunDirection;
  uniform float uBase;
  uniform float uTop;
  uniform float uThickness;
  uniform float uSheet;
  uniform float uShreds;
  uniform float uCurtains;
  uniform float uVeil;
  uniform float uChurn;
  uniform vec2 uAlong;
  varying vec2 vUv;
  ${PLACE_LOOKUP}
  const float FAR = ${FAR_M.toFixed(1)};
  const float SHRED_BASE = 230.0;

  // Height above the ground, which curves away in the distance.
  float heightAt(vec3 p) { return p.y + dot(p.xz, p.xz) / 12742000.0; }

  // Distance at which a ray from the city reaches a height.
  float reach(vec3 direction, float height) {
    float bend = dot(direction.xz, direction.xz) / 12742000.0;
    return 2.0 * height / (direction.y + sqrt(direction.y * direction.y + 4.0 * bend * height));
  }

  float density(vec3 p, float height, bool fine, float at) {
    float place = cloudAt(p.xz);
    vec3 q = vec3(p.x - uDrift.x, height, p.z - uDrift.y);
    float result = 0.0;
    // The underside of a storm sags and lifts in long rolls. Fair-weather clouds are flat below.
    float roll = uSheet > 0.01 ? texture2D(uPlaces, q.xz / ${(TILE_M / 2).toFixed(1)} + 0.3).g - 0.5 : 0.0;
    float share = (height - uBase - roll * 520.0 * uSheet) / (uTop - uBase);
    if (place > 0.0 && share > 0.0) {
      // Bigger clouds grow taller.
      float grown = share / mix(mix(0.30, 1.0, place * place), 1.0, uSheet);
      if (grown < 1.0) {
        float profile = smoothstep(0.0, mix(0.10, 0.16, uSheet), grown) * (1.0 - smoothstep(0.25, 1.0, grown));
        float shape = texture(uBillows, vec3(q.x, q.y * 1.15 + uChurn, q.z) / 4000.0).r;
        float room = mix(profile * sqrt(place), 0.35 + 0.65 * profile, uSheet);
        result = clamp((shape - (1.0 - room)) / max(room, 0.05), 0.0, 1.0);
        if (fine && result > 0.0) {
          vec3 near = vec3(q.x, q.y + uChurn * 2.0, q.z);
          float lumps = texture(uBillows, near / 800.0).g;
          // The finest lumps would only be speckles from far away.
          lumps = mix(lumps, texture(uBillows, near.zxy / 250.0).g, 0.35 * (1.0 - smoothstep(4000.0, 12000.0, at)));
          float bite = mix(0.62, 0.38, uSheet) * (1.0 - lumps);
          result = clamp((result - bite) / (1.0 - bite), 0.0, 1.0);
          result = mix(smoothstep(0.0, 0.22, result), result, uSheet);
        }
      }
    }
    if (uShreds > 0.01 && height < uBase + 150.0) {
      // Shreds are drawn out along the wind and run ahead of the cloud above them.
      vec2 ahead = q.xz - uDrift;
      vec3 torn = vec3(dot(ahead, uAlong) * 0.45, height * 1.3, dot(ahead, vec2(-uAlong.y, uAlong.x)));
      float shape = texture(uBillows, torn / 2400.0).r;
      if (fine) shape -= 0.30 * (1.0 - texture(uBillows, torn / 520.0).g);
      float band = smoothstep(SHRED_BASE, SHRED_BASE + 90.0, height) * (1.0 - smoothstep(uBase - 60.0, uBase + 150.0, height));
      result = max(result, smoothstep(0.52, 0.85, shape + 0.22 * uShreds) * band * uShreds * 0.7);
    }
    return result;
  }

  // How much a cloud sends on towards the viewer for the angle between view and sun.
  float glow(float cosine, float g) {
    float gg = g * g;
    return (1.0 - gg) / pow(1.0 + gg - 2.0 * g * cosine, 1.5);
  }

  void main() {
    float turn = vUv.x * 6.2831853;
    float up = pow(vUv.y, ${HEIGHT_POWER.toFixed(2)}) * 1.5707963;
    vec3 ray = vec3(cos(turn) * cos(up), sin(up), sin(turn) * cos(up));
    float cosine = dot(ray, uSunDirection);
    // Light bounces many times in a cloud, so later rounds are dimmer, softer and reach deeper.
    float forward = mix(glow(cosine, 0.72), glow(cosine, -0.15), 0.62);
    vec3 rounds = vec3(min(forward, 2.6), mix(1.0, glow(cosine, 0.3), 0.5), 1.0) * vec3(0.55, 0.36, 0.24);
    // Under a closed sheet the light comes down from everywhere above.
    vec3 towardsLight = normalize(mix(uSunDirection, vec3(0.0, 1.0, 0.0), uSheet * 0.85));

    float clear = 1.0;
    float sunlit = 0.0;
    float ambient = 0.0;
    float away = 0.0;

    float start = reach(ray, uShreds > 0.01 ? SHRED_BASE : uBase - 270.0 * uSheet);
    float end = min(reach(ray, uTop), FAR);
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    // Finer steps for near cloud, longer ones far off, where they do not show.
    float rate = 0.009 * 160.0 / float(STEPS);
    float shortStep = clamp(start * rate, 36.0, 600.0);
    float at = start + shortStep * grain * 0.6;
    float stride = 3.0;
    for (int i = 0; i < STEPS; i += 1) {
      if (at > end || clear < 0.015) break;
      vec3 p = ray * at;
      float height = heightAt(p);
      shortStep = clamp(at * rate, 36.0, 600.0);
      if (stride > 1.5) {
        // Feel ahead in long strides, then step back and go slowly once there is cloud.
        if (density(p, height, false, at) > 0.0) { at -= shortStep; stride = 1.0; }
        else at += shortStep * 2.0;
        continue;
      }
      float here = density(p, height, true, at);
      if (here > 0.001) {
        float inside = 0.0;
        float reached = 0.0;
        for (int j = 0; j < LIGHT_STEPS; j += 1) {
          float length_ = 40.0 * pow(1.9, float(j));
          vec3 lit = p + towardsLight * (reached + length_ * 0.5);
          inside += density(lit, heightAt(lit), j < 2, at) * length_;
          reached += length_;
        }
        float depth = inside * uThickness * mix(1.0, 0.30, uSheet);
        vec3 through = exp(-depth * vec3(1.0, 0.28, 0.06));
        // The outermost skin scatters little light, which draws the dark creases between lumps.
        float crease = mix(1.0 - exp(-here * 6.0), 1.0, clamp(cosine * 0.5 + 0.5, 0.0, 1.0));
        float light = dot(through, rounds) * crease;
        float level = clamp((height - uBase) / (uTop - uBase), 0.0, 1.0);
        // The underside of a storm is dark where the cloud above is deep, and lets light through where it is thin.
        float deep = texture2D(uPlaces, (p.xz - uDrift) / ${(TILE_M / 2).toFixed(1)} + 0.3).g;
        if (uSheet > 0.01) {
          vec3 q = vec3(p.x - uDrift.x, height * 0.5, p.z - uDrift.y);
          deep += (texture(uBillows, q / 2400.0).b - 0.5) * 0.5 + (texture(uBillows, q / 800.0).g - 0.45) * 0.22 * (1.0 - smoothstep(6000.0, 20000.0, at));
        }
        float shade = mix(mix(0.42, 1.0, sqrt(level)), mix(0.22, 1.0, exp(-depth * 0.9)) * mix(1.75, 0.42, smoothstep(0.25, 0.75, deep)), uSheet);
        // Shreds hang in the shadow of all the cloud above them.
        shade *= mix(1.0, 0.55, uShreds * (1.0 - smoothstep(uBase - 160.0, uBase + 40.0, height)));
        float stops = 1.0 - exp(-here * uThickness * shortStep);
        sunlit += clear * stops * light;
        ambient += clear * stops * shade;
        away += clear * stops * at;
        clear *= 1.0 - stops;
        stride = 1.0;
      } else {
        stride += 0.1;
      }
      at += shortStep;
    }

    // A closed sheet goes on past the last step, down to the horizon.
    float beyond = clear * max(smoothstep(0.1, 0.6, uSheet), smoothstep(0.0, 0.15, uSheet) * (1.0 - smoothstep(0.0, 0.05, ray.y)));
    ambient += beyond * 0.7;
    away += beyond * FAR;
    clear -= beyond;

    // Curtains of rain hang from the cloud some way off, leaning with the wind.
    if (uCurtains > 0.01) {
      vec2 side = normalize(ray.xz);
      for (int k = 0; k < 3; k += 1) {
        float distance_ = 3500.0 + 3200.0 * float(k);
        float height = distance_ * ray.y / max(length(ray.xz), 0.05);
        vec2 foot = side * distance_ + uAlong * height * 0.8;
        float falls = smoothstep(0.50, 0.78, texture2D(uPlaces, (foot - uDrift) / ${TILE_M.toFixed(1)} * 2.0 + 0.17).g);
        float streaks = 0.75 + 0.5 * texture2D(uPlaces, vec2(dot(foot, vec2(-side.y, side.x)), distance_) / 5000.0).b;
        float veil = falls * streaks * uCurtains * 0.42 * (1.0 - smoothstep(uBase * 0.7, uBase * 1.25, height));
        // They hang in front of the cloud behind them.
        sunlit *= 1.0 - veil;
        ambient = ambient * (1.0 - veil) + veil * 0.50;
        away = away * (1.0 - veil) + veil * distance_;
        clear *= 1.0 - veil;
      }
    }

    // Thin ice cloud, nine kilometres up and so behind everything else.
    if (uVeil > 0.01 && clear > 0.02) {
      float far = reach(ray, 9000.0);
      vec2 q = ray.xz * far - uDrift;
      vec2 combed = vec2(dot(q, vec2(0.92, 0.39)) * 0.28, dot(q, vec2(-0.39, 0.92)));
      float wisps = texture2D(uPlaces, combed / 24000.0).b * 0.6 + texture2D(uPlaces, combed / 7000.0 + 0.4).b * 0.4;
      float thin = smoothstep(0.46, 0.85, wisps) * smoothstep(0.35, 0.65, texture2D(uPlaces, q / 72000.0).g) * uVeil;
      sunlit += clear * thin * 0.75;
      ambient += clear * thin;
      // Ice cloud is so high that little haze lies before it.
      away += clear * thin * min(far * 0.45, FAR);
      clear *= 1.0 - thin;
    }
    gl_FragColor = vec4(sunlit, ambient, away / FAR, 1.0 - clear);
  }
`;

export const DOME_VERTEX = `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    // Behind everything else in the scene.
    gl_Position.z = gl_Position.w;
  }
`;

export const DOME_FRAGMENT = `
  uniform sampler2D uBefore;
  uniform sampler2D uAfter;
  uniform float uBlend;
  uniform vec2 uSize;
  uniform vec3 uSunLight;
  uniform vec3 uSkyLight;
  uniform vec3 uHaze;
  uniform float uHazeM;
  uniform float uLowered;
  varying vec3 vDirection;
  // Four looks between the pixels even out the grain that the walk leaves behind.
  vec4 smoothSky(sampler2D sky, vec2 at) {
    vec2 o = 0.5 / uSize;
    return 0.25 * (texture2D(sky, at + o) + texture2D(sky, at - o) + texture2D(sky, at + vec2(o.x, -o.y)) + texture2D(sky, at + vec2(-o.x, o.y)));
  }
  void main() {
    vec3 ray = normalize(vDirection);
    ray.y = (ray.y + uLowered) / (1.0 + uLowered);
    float up = max(asin(clamp(ray.y, -1.0, 1.0)), 0.0) / 1.5707963;
    vec2 at = vec2(atan(ray.z, ray.x) / 6.2831853, pow(up, ${(1 / HEIGHT_POWER).toFixed(5)}));
    vec4 cloud = mix(smoothSky(uBefore, at), smoothSky(uAfter, at), uBlend);
    // Each part was added up along the ray, so it is already weighted by how much of the cloud shows.
    float hidden = cloud.a > 0.001 ? 1.0 - exp(-cloud.b / cloud.a * ${FAR_M.toFixed(1)} / uHazeM) : 0.0;
    vec3 colour = (uSunLight * cloud.r + uSkyLight * cloud.g) * (1.0 - hidden) + uHaze * cloud.a * hidden;
    // Far cloud melts into the haze, and nothing hangs below the horizon.
    float shown = smoothstep(-0.012, 0.012, ray.y);
    gl_FragColor = vec4(colour * shown, cloud.a * shown);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
