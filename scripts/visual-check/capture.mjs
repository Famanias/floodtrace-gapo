import { readFile, mkdir } from 'node:fs/promises';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const config = JSON.parse(await readFile(path.join(root, 'docs/visual-checks/views.json'), 'utf8'));

function parseArgs(argv) {
  const args = { page: 'spike', out: '', viewport: '1560x800', metricsOnly: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--metrics-only') args.metricsOnly = true;
    else if (arg === '--page' || arg === '--out' || arg === '--viewport') args[arg.slice(2)] = argv[++i];
  }
  if (!['spike', 'app', 'stub'].includes(args.page)) throw new Error(`Unknown page: ${args.page}`);
  const match = /^([1-9][0-9]*)x([1-9][0-9]*)$/.exec(args.viewport);
  if (!match) throw new Error(`Invalid viewport: ${args.viewport}`);
  args.width = Number(match[1]);
  args.height = Number(match[2]);
  if (!args.out) throw new Error('--out is required');
  return args;
}

const args = parseArgs(process.argv.slice(2));
const outputDir = path.resolve(root, args.out);
await mkdir(outputDir, { recursive: true });
const pagePath = args.page === 'spike'
  ? '/spike/index.html?capture=1'
  : args.page === 'app' ? '/?capture=1' : '/scripts/visual-check/stub.html?capture=1';

const server = await createServer({ root, server: { port: 5179, strictPort: true } });
const browser = await chromium.launch({ headless: false, args: ['--ignore-gpu-blocklist'] });
try {
  await server.listen();
  const context = await browser.newContext({ viewport: { width: args.width, height: args.height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(`http://localhost:5179${pagePath}`, { waitUntil: 'networkidle' });
  await page.evaluate(async () => {
    const api = window.__visualCheck;
    if (!api) throw new Error('window.__visualCheck is not installed');
    await api.ready;
  });
  const exposedNames = await page.evaluate(() => window.__visualCheck?.views() ?? []);
  const names = config.views.map((view) => view.name);
  if (names.length === 0) throw new Error('views.json returned no views');
  for (const name of names) {
    if (!exposedNames.includes(name)) throw new Error(`window.__visualCheck does not expose view: ${name}`);
  }
  const metrics = {};
  for (const name of names) {
    await page.evaluate(async (viewName) => {
      const api = window.__visualCheck;
      if (!api) throw new Error('window.__visualCheck is not installed');
      await api.setView(viewName);
      await api.idle();
    }, name);
    if (!args.metricsOnly) {
      const canvas = page.locator('canvas').first();
      if (await canvas.count() === 0) throw new Error('No canvas found for visual capture');
      await canvas.screenshot({ path: path.join(outputDir, `${name}.png`) });
    }
    metrics[name] = await page.evaluate(() => {
      const api = window.__visualCheck;
      if (!api) throw new Error('window.__visualCheck is not installed');
      return api.measure(5000);
    });
  }
  await import('node:fs/promises').then(({ writeFile }) => writeFile(
    path.join(outputDir, `metrics-${args.viewport}.json`),
    `${JSON.stringify({ page: args.page, viewport: { width: args.width, height: args.height }, views: metrics }, null, 2)}\n`,
  ));
  await context.close();
} finally {
  await browser.close();
  await server.close();
}

