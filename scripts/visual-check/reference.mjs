import { readFile } from 'node:fs/promises';
import { mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const configPath = path.join(root, 'docs/visual-checks/views.json');
const config = JSON.parse(await readFile(configPath, 'utf8'));
const outputDir = path.join(root, 'docs/visual-checks/reference');
await mkdir(outputDir, { recursive: true });

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${code ?? `signal ${signal}`}`));
    });
  });
}

const { x, y, width, height } = config.mapCrop;
for (const view of config.views) {
  const output = path.join(outputDir, `${view.name}.png`);
  await run('ffmpeg', [
    '-y', '-ss', view.referenceTime, '-i', config.videoPath,
    '-frames:v', '1', '-vf', `crop=${width}:${height}:${x}:${y},scale=${config.outputWidth}:-1`, output,
  ]);
}
