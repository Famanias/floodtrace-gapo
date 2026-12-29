import { defineConfig } from 'vite';

/**
 * A copy of the 3D view that needs no server of its own and is light enough for a phone: dist/web/index.html, with
 * the data packed by scripts/pack-web-data.ts beside it. All its addresses are relative.
 */
export default defineConfig({
  root: 'spike',
  base: './',
  publicDir: false,
  define: {
    'import.meta.env.VITE_DATA_BASE': JSON.stringify('./data/'),
    'import.meta.env.VITE_DATA_PACKED': JSON.stringify('1'),
  },
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    assetsDir: 'code',
    chunkSizeWarningLimit: 2000,
    // The same names in every build, so that an update replaces the files of the copy before it.
    rolldownOptions: { output: { entryFileNames: 'code/[name].js', assetFileNames: 'code/[name][extname]' } },
  },
});
