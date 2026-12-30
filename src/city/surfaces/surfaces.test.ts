import { describe, expect, it } from 'vitest';
import { SURFACE, SURFACE_GLSL, SURFACE_NAMES, surfaceMetres } from './paint';
import { SURFACE_READ } from './read';
import { FLOATS_PER_STROKE, lawn, litter, STROKE, StrokeList } from './strokes';

const stroke = { x: 1, y: 1, angle: 0, length: 0.2, width: 0.01, bend: 0, base: 0, lift: 0.02, color: [0.1, 0.2, 0.05] as const, kind: STROKE.blade };

describe('strokes', () => {
  it('draws whatever crosses an edge again on the other side, so the tile has no seam', () => {
    const list = new StrokeList(2);
    list.add(stroke);
    expect(list.count).toBe(1);
    list.add({ ...stroke, x: 1.95 });
    expect(list.count).toBe(3);
    const copies = list.toArray();
    expect(copies.length).toBe(3 * FLOATS_PER_STROKE);
    expect([copies[FLOATS_PER_STROKE], copies[2 * FLOATS_PER_STROKE]].map((x) => Math.round(x! * 1000)).sort((a, b) => a - b)).toEqual([-25, 975]);
  });

  it('paints the same picture on every visit', () => {
    expect(litter(1, 4).toArray()).toEqual(litter(1, 4).toArray());
    expect(litter(1, 4).toArray()).not.toEqual(litter(1, 5).toArray());
  });

  it('covers a lawn with thousands of blades', () => {
    expect(lawn(1, 3).count).toBeGreaterThan(3000);
  });
});

describe('surface layers', () => {
  it('gives shaders the number and size of every layer', () => {
    expect(SURFACE_NAMES).toHaveLength(new Set(SURFACE_NAMES).size);
    for (const name of SURFACE_NAMES) {
      expect(SURFACE_GLSL).toContain(`#define LAYER_${name.toUpperCase()} ${SURFACE[name]}\n`);
      expect(surfaceMetres(name)).toBeGreaterThan(0);
    }
    expect(SURFACE_GLSL).toContain(`#define LAYERS ${SURFACE_NAMES.length}`);
    expect(SURFACE_READ).toContain(SURFACE_GLSL);
  });
});
