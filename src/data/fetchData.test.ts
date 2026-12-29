import { describe, expect, it } from 'vitest';
import { decodeBase64, packHeights, unpackHeights } from './fetchData';

describe('packed heights', () => {
  it('returns every value unchanged, including jumps and the extremes', () => {
    const width = 5;
    const steps = Uint16Array.from({ length: 35 }, (_, i) => [0, 65535, 3000 + i, 2999, 40000][(i * 7) % 5]!);
    expect(unpackHeights(packHeights(steps, width), width)).toEqual(steps);
  });

  it('turns an even slope into zeros, which compress well', () => {
    const width = 8;
    const slope = Uint16Array.from({ length: 64 }, (_, i) => 1000 + 3 * (i % width) + 5 * Math.floor(i / width));
    const packed = packHeights(slope, width);
    const inner = [...packed.subarray(0, 64)].filter((_, i) => i % width > 0 && i >= width);
    expect(inner.every((value) => value === 0)).toBe(true);
  });
});

describe('data sent as text', () => {
  it('gives back the bytes however the text is cut up', async () => {
    const bytes = Uint8Array.from({ length: 1000 }, (_, i) => (i * 37) % 256);
    const text = new TextEncoder().encode(Buffer.from(bytes).toString('base64'));
    const cuts = [0, 1, 6, 7, 500, text.length];
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        cuts.slice(1).forEach((end, i) => controller.enqueue(text.slice(cuts[i], end)));
        controller.close();
      },
    });
    expect(new Uint8Array(await new Response(stream.pipeThrough(decodeBase64())).arrayBuffer())).toEqual(bytes);
  });
});
