/**
 * Fetches a file from public/data by its path there, such as "terrain/sea.u8".
 *
 * `npm run build:web` packs these files small enough for a phone (scripts/pack-web-data.ts). That build unpacks them
 * here, so callers always see the original bytes.
 */
// Scripts run by tsx have no import.meta.env.
const BASE: string = import.meta.env?.VITE_DATA_BASE ?? '/data/';
const PACKED = import.meta.env?.VITE_DATA_PACKED === '1';

export interface PackedFile {
  /** Name inside the packed folder. */
  file: string;
  /** Size to download. */
  bytes: number;
  /** Stored as it was: the file is small, or already compressed. */
  raw?: boolean;
  /** Heights stored as differences between neighbours, in whole steps. */
  heights?: HeightPacking;
}

export interface HeightPacking {
  width: number;
  /** What the original file held. */
  as: 'u16' | 'f32';
  /** Metres per step and metres at zero. Only for f32. */
  scale: number;
  offset: number;
}

export type PackIndex = Record<string, PackedFile>;

export interface LoadProgress { received: number; total: number }
const progress: LoadProgress = { received: 0, total: 0 };
let onProgress: ((progress: LoadProgress) => void) | undefined;

/** Hear about downloaded bytes. Only the packed build knows its sizes, so other builds never call back. */
export function watchProgress(listener: (progress: LoadProgress) => void): void {
  onProgress = listener;
}

/** Each value as its difference from what its three earlier neighbours predict. Low bytes first, then high bytes. */
export function packHeights(steps: Uint16Array, width: number): Uint8Array {
  const count = steps.length;
  const out = new Uint8Array(count * 2);
  for (let i = 0; i < count; i++) {
    const change = steps[i]! - predict(steps, i, width);
    out[i] = change & 0xff;
    out[count + i] = (change >> 8) & 0xff;
  }
  return out;
}

export function unpackHeights(bytes: Uint8Array, width: number): Uint16Array {
  const count = bytes.length / 2;
  const out = new Uint16Array(count);
  for (let i = 0; i < count; i++) out[i] = predict(out, i, width) + (bytes[i]! | (bytes[count + i]! << 8));
  return out;
}

function predict(values: Uint16Array, i: number, width: number): number {
  const west = i % width > 0 ? values[i - 1]! : 0;
  const north = i >= width ? values[i - width]! : 0;
  return west && north ? west + north - values[i - width - 1]! : west || north;
}

/** Turns base64 text into bytes as it arrives. */
export function decodeBase64(): TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>> {
  const decoder = new TextDecoder();
  let rest = '';
  return new TransformStream({
    transform(chunk, controller) {
      const text = rest + decoder.decode(chunk, { stream: true });
      const whole = text.length - (text.length % 4);
      rest = text.slice(whole);
      if (whole > 0) controller.enqueue(Uint8Array.from(atob(text.slice(0, whole)), (letter) => letter.charCodeAt(0)));
    },
  });
}

let index: Promise<PackIndex> | undefined;
function loadIndex(): Promise<PackIndex> {
  index ??= fetch(`${BASE}index.json`).then((response) => {
    if (!response.ok) throw new Error(`data index ${response.status}`);
    return response.json() as Promise<PackIndex>;
  });
  return index;
}

async function fetchPacked(path: string): Promise<Response> {
  const entry = (await loadIndex())[path];
  if (!entry) return new Response(null, { status: 404 });
  progress.total += entry.bytes;
  onProgress?.(progress);
  const response = await fetch(BASE + entry.file);
  if (!response.ok || !response.body) return response;
  const counted = response.body.pipeThrough(
    new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, controller) {
        progress.received += chunk.byteLength;
        onProgress?.(progress);
        controller.enqueue(chunk);
      },
    }),
  );
  const bytes = counted.pipeThrough(decodeBase64());
  if (entry.raw) return new Response(bytes);
  const plain = new Response(bytes.pipeThrough(new DecompressionStream('gzip')));
  if (!entry.heights) return plain;
  const { width, as, scale, offset } = entry.heights;
  const steps = unpackHeights(new Uint8Array(await plain.arrayBuffer()), width);
  return new Response(as === 'u16' ? (steps.buffer as ArrayBuffer) : Float32Array.from(steps, (step) => step * scale + offset).buffer);
}

export function fetchData(path: string): Promise<Response> {
  return PACKED ? fetchPacked(path) : fetch(BASE + path);
}
