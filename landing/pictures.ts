import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

/**
 * Takes the pictures that stand in for the 3D model where there is no script or no WebGL, from the page itself.
 *
 *   bun landing/build.ts && bun landing/pictures.ts && bun landing/build.ts --keep
 *
 * CHROMIUM names another browser to use.
 */

const VIEWS: Array<[name: string, section: string, screens: number, frames: number]> = [
  ['storm', 'storm', 0, 2], ['river', 'river', 2.9, 2], ['six', 'six', 0.4, 60], ['eye', 'eye', 0.85, 2], ['marks', 'marks', 0.3, 2], ['night', 'night', 0.1, 2],
];
const only = process.argv.slice(2);

const page = join(import.meta.dir, '../public/landing.html');
const server = Bun.serve({ port: 0, fetch: () => new Response(Bun.file(page)) });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const tab = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await tab.goto(`${server.url}?tier=1`);
await tab.waitForFunction('window.landing && (landing.page.dead = true) && landing.ready', null, { timeout: 90_000, polling: 100 });
await tab.addStyleTag({ content: 'main, .bar, #labels, #hint { visibility: hidden !important; }' });
await mkdir(join(import.meta.dir, 'pictures'), { recursive: true });
for (const [name, section, screens, frames] of VIEWS) {
  if (only.length > 0 && !only.includes(name)) continue;
  await tab.evaluate(([id, past, n]) => {
    const { page: story } = (window as unknown as { landing: { page: { y: number; draw: (s: number) => void; engine: { water: { update: (s: number) => void } }; toy: { touched: boolean; at: { set: (x: number, z: number) => void }; move: (x: number, z: number) => void } } } }).landing;
    story.toy.touched = true;
    story.toy.move(-100, -100);
    story.toy.at.set(-100, -100);
    scrollTo(0, document.getElementById(id)!.offsetTop + past * document.getElementById('model')!.clientHeight);
    story.y = scrollY;
    story.draw(1 / 60);
    for (let i = 0; i < n; i += 1) story.engine.water.update(1 / 30);
    story.draw(1 / 60);
  }, [section, screens, frames] as const);
  await tab.waitForTimeout(300);
  const png = (await tab.screenshot()).toString('base64');
  const webp = await tab.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(1280, 800);
    canvas.getContext('2d')!.drawImage(image, 0, 0, 1280, 800);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality: 0.74 })).arrayBuffer());
    return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
  }, png);
  const bytes = Buffer.from(webp, 'base64');
  await Bun.write(join(import.meta.dir, `pictures/${name}.webp`), bytes);
  console.log(`${name}: ${Math.round(bytes.length / 1024)} KB`);
}
await browser.close();
server.stop(true);
