import { SURFACE_GLSL } from './paint';

/** Shader code that reads the painted surfaces. The ground and the roads share it. */
export const SURFACE_READ = /* glsl */ `
${SURFACE_GLSL}
uniform sampler2DArray uSurfaceColor;
uniform sampler2DArray uSurfaceShape;

/** One surface at one place. The tilt is how far the ground leans towards x and z. */
struct Surface { vec3 color; float height; vec2 tilt; float open; float rough; };

float surfaceHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

/** gx and gy say how fast uv changes from pixel to pixel. Inside a branch the graphics card cannot work that out. */
Surface readSurface(int layer, vec2 uv, vec2 gx, vec2 gy) {
  vec4 color = textureGrad(uSurfaceColor, vec3(uv, float(layer)), gx, gy);
  vec4 shape = textureGrad(uSurfaceShape, vec3(uv, float(layer)), gx, gy);
  return Surface(color.rgb * color.rgb, color.a, (shape.rg - 0.5) * 4.0, shape.b, shape.a);
}

/** Tiles repeat, which the eye finds quickly on natural ground. Shift them from patch to patch so that it finds nothing. */
Surface readScattered(int layer, vec2 uv, vec2 gx, vec2 gy, float broken) {
  float at = floor(broken);
  float t = smoothstep(0.4, 0.6, broken - at);
  // Most places lie well inside one patch, and one look is enough there.
  if (t >= 1.0) at += 1.0;
  Surface one = readSurface(layer, uv + vec2(surfaceHash(vec2(at, 1.7)), surfaceHash(vec2(at, 5.3))), gx, gy);
  if (t <= 0.0 || t >= 1.0) return one;
  Surface two = readSurface(layer, uv + vec2(surfaceHash(vec2(at + 1.0, 1.7)), surfaceHash(vec2(at + 1.0, 5.3))), gx, gy);
  return Surface(mix(one.color, two.color, t), mix(one.height, two.height, t), mix(one.tilt, two.tilt, t), mix(one.open, two.open, t), mix(one.rough, two.rough, t));
}

/** Average of a whole layer: the smallest copy of its picture. */
vec3 surfaceMean(int layer) {
  vec3 mean = textureLod(uSurfaceColor, vec3(0.5, 0.5, float(layer)), 16.0).rgb;
  return max(mean * mean, vec3(0.002));
}

/** How a spot differs from the average of its surface, to multiply another colour with. */
vec3 surfaceAccent(vec3 color, int layer) {
  vec3 accent = color / surfaceMean(layer);
  // Brown spots among green would turn purple, because green has so little blue to begin with.
  accent.b = min(accent.b, max(accent.g, 0.6 * accent.r) * 1.05);
  return accent;
}`;
