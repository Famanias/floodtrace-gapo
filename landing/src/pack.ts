import type { PackHeader } from './block';

export interface Pack extends PackHeader {
  u8: (name: string) => Uint8Array;
  u16: (name: string) => Uint16Array;
  i16: (name: string) => Int16Array;
}

/** Unpack the data that the build put into the page. */
export async function openPack(base64: string): Promise<Pack> {
  const text = atob(base64.trim());
  const packed = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) packed[i] = text.charCodeAt(i);
  const buffer = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const length = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))) as PackHeader;
  const base = 4 + Math.ceil(length / 4) * 4;
  const entry = (name: string) => header.arrays[name]!;
  return {
    ...header,
    u8: (name) => new Uint8Array(buffer, base + entry(name).offset, entry(name).length),
    u16: (name) => new Uint16Array(buffer, base + entry(name).offset, entry(name).length),
    i16: (name) => new Int16Array(buffer, base + entry(name).offset, entry(name).length),
  };
}
