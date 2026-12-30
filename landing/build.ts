import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pack } from './prep';
import type { PackHeader } from './src/block';

/**
 * Builds the landing page: one HTML file with the code, the city data, the font and the pictures inside.
 *
 *   bun landing/build.ts
 *
 * `--keep` uses the city data of the last build again, which is quicker while working on the page.
 */

const here = import.meta.dir;
const kept = join(here, '../node_modules/.cache/landing-pack.gz');
const text = (name: string) => Bun.file(join(here, name)).text();
const base64 = async (name: string) => Buffer.from(await Bun.file(join(here, name)).arrayBuffer()).toString('base64');

let data: Uint8Array;
if (process.argv.includes('--keep') && existsSync(kept)) data = await Bun.file(kept).bytes();
else {
  data = await pack();
  await mkdir(join(kept, '..'), { recursive: true });
  await Bun.write(kept, data);
}
const raw = Bun.gunzipSync(new Uint8Array(data));
const size = new DataView(raw.buffer, raw.byteOffset).getUint32(0, true);
const head = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + size))) as PackHeader;

const bundle = await Bun.build({ entrypoints: [join(here, 'src/main.ts')], minify: true, target: 'browser' });
if (!bundle.success) throw new AggregateError(bundle.logs, 'The bundle failed');
// A closing tag inside the code would end the script early.
const script = (await bundle.outputs[0]!.text()).replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--');

const number = (n: number) => n.toLocaleString('en');
const most = Math.max(...head.storms.map((s) => s.buildings));
const chosen = head.storms.reduce((best, s, i) => (s.buildings > head.storms[best]!.buildings ? i : best), 0);
const storms = head.storms.map((s, i) => `
        <li><button aria-pressed="${i === chosen}" style="--rose:${Math.round((s.buildings / most) * 100)}%"><span class="who">${s.name}</span> <span class="day">${s.when}<span class="spoken">, ${number(s.buildings)} buildings in water, ${number(s.totalMm)} mm of rain</span></span></button></li>`).join('');
const bands = Array.from({ length: 16 }, (_, k) => `<i>${k % 5 === 0 ? `<b>${2 + k / 5}</b>` : ''}</i>`).join('');
const top = head.river.levelM.reduce((best, v, i) => (v > head.river.levelM[best]! ? i : best), 0);

const pictures = ['storm', 'river', 'six', 'eye', 'marks', 'night'].filter((name) => existsSync(join(here, `pictures/${name}.webp`)));
const css = (await text('page.css')).replace('/*FONT*/', `data:font/woff2;base64,${await base64('anybody.woff2')}`)
  + `:root{${(await Promise.all(pictures.map(async (name) => `--pic-${name}:url(data:image/webp;base64,${await base64(`pictures/${name}.webp`)})`))).join(';')}}`;

const parts: Record<string, string> = {
  '/*STYLE*/': css,
  '<!--WETTEST-->': number(head.river.santaRita[top]!),
  '<!--PEAK-->': head.river.levelM[top]!.toFixed(1),
  '<!--BANDS-->': bands,
  '<!--STORMS-->': storms,
  '<!--COUNT-->': number(head.storms[chosen]!.buildings),
  '<!--RAINFALL-->': `${head.storms[chosen]!.totalMm} mm of rain in ${head.storms[chosen]!.hours} hours`,
  '<!--PACK-->': Buffer.from(data).toString('base64'),
  '<!--SCRIPT-->': script,
};
let page = await text('page.html');
for (const [mark, value] of Object.entries(parts)) page = page.split(mark).join(value);
const out = join(here, '../public/landing.html');
await Bun.write(out, page);
console.log(`public/landing.html, ${(page.length / 1024 / 1024).toFixed(2)} MB: data ${Math.round(data.length / 768)} KB, code ${Math.round(script.length / 1024)} KB, style, font and ${pictures.length} pictures ${Math.round(css.length / 1024)} KB`);
