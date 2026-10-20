import { readFile, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const config = JSON.parse(await readFile(path.join(root, 'docs/visual-checks/views.json'), 'utf8'));
const outArg = process.argv.findIndex((arg) => arg === '--out');
if (outArg < 0 || !process.argv[outArg + 1]) throw new Error('--out is required');
const outputDir = path.resolve(root, process.argv[outArg + 1]);
await mkdir(outputDir, { recursive: true });

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`${command} exited with ${code ?? signal}`)));
  });
}

const referenceDir = path.join(root, 'docs/visual-checks/reference');
for (const view of config.views) {
  const output = path.join(outputDir, `${view.name}-compare.png`);
  const reference = path.join(referenceDir, `${view.name}.png`);
  const captured = path.join(outputDir, `${view.name}.png`);
  await run('ffmpeg', [
    '-y', '-i', reference, '-i', captured,
    '-filter_complex', '[0:v]scale=1200:-1[left];[1:v]scale=1200:-1[right];[left][right]hstack=inputs=2',
    '-frames:v', '1', output,
  ]);
}
