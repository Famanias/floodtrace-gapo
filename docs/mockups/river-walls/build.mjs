// Builds the single-file mock-up: node docs/mockups/river-walls/build.mjs <out.html>
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const out = process.argv[2] ?? 'river-wall-mockup.html';
const result = await build({ entryPoints: [here('scene.js')], bundle: true, format: 'esm', target: 'es2022', minifySyntax: true, minifyWhitespace: true, write: false });
const code = result.outputFiles[0].text.replaceAll('</script', '<\\/script');
writeFileSync(out, readFileSync(here('page.html'), 'utf8').replace('/*SCENE*/', () => code));
