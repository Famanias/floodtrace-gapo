import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const out = await mkdtemp(path.join(tmpdir(), 'floodtrace-visual-'));
try {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts/visual-check/capture.mjs'), '--page', 'stub', '--out', out], { cwd: root, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`capture exited with ${code ?? signal}`)));
  });
  const config = JSON.parse(await readFile(path.join(root, 'docs/visual-checks/views.json'), 'utf8'));
  for (const view of config.views) await readFile(path.join(out, `${view.name}.png`));
  await readFile(path.join(out, 'metrics-1560x800.json'));
} finally {
  await rm(out, { recursive: true, force: true });
}
