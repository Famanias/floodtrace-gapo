import { describe, expect, it, vi } from 'vitest';
import { loadOptional, readExactRasterBytes, readExactRasterFloats, readSeaMask } from './data';

describe('loadOptional', () => {
  it('returns a useful status for missing layers', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 404 })));
    await expect(loadOptional('/data/missing.bin', async (r) => r.text())).resolves.toEqual({ ok: false, error: '404 /data/missing.bin' });
  });
  it('passes successful responses to the reader', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('hello', { status: 200 })));
    await expect(loadOptional('/data/value.txt', async (r) => r.text())).resolves.toEqual({ ok: true, value: 'hello' });
  });
  it('rejects truncated or oversized byte rasters', async () => {
    await expect(readExactRasterBytes(new Response(new Uint8Array([1, 2])), 3, 'landcover raster')).rejects.toThrow('length 2');
    await expect(readExactRasterBytes(new Response(new Uint8Array([1, 2, 3, 4])), 3, 'sea mask')).rejects.toThrow('length 4');
  });
  it('rejects non-finite height and invalid sea mask values', async () => {
    const nonFinite = new Float32Array([1, Number.NaN]).buffer;
    await expect(readExactRasterFloats(new Response(nonFinite), 2, 'height raster')).rejects.toThrow('non-finite');
    await expect(readSeaMask(new Response(new Uint8Array([0, 2])), 2)).rejects.toThrow('other than 0 or 1');
  });
});
