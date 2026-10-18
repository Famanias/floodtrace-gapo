import { describe, expect, it, vi } from 'vitest';
import { loadOptional } from './data';

describe('loadOptional', () => {
  it('returns a useful status for missing layers', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 404 })));
    await expect(loadOptional('/data/missing.bin', async (r) => r.text())).resolves.toEqual({ ok: false, error: '404 /data/missing.bin' });
  });
  it('passes successful responses to the reader', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('hello', { status: 200 })));
    await expect(loadOptional('/data/value.txt', async (r) => r.text())).resolves.toEqual({ ok: true, value: 'hello' });
  });
});
