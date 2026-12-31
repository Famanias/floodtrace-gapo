import type { Connect } from 'vite';
import { defineConfig } from 'vitest/config';

// The landing page (public/index.html) is the site's main address, and the city (explore.html) is at /explore.
// A static host such as Cloudflare finds both by their names. Vite's own servers need to be told about the first.
const landingFirst = (use: Connect.Server['use']) => use((request, _response, next) => {
  request.url = request.url?.replace(/^\/(?=$|\?)/, '/index.html');
  next();
});

export default defineConfig({
  // An address without a page or file is an error, as it is on the real site, and does not open another page.
  appType: 'mpa',
  // Three.js and the city are one program, so one large file is expected.
  build: { chunkSizeWarningLimit: 2100, rolldownOptions: { input: 'explore.html' } },
  plugins: [{
    name: 'landing-page-first',
    configureServer: ({ middlewares }) => void landingFirst(middlewares.use.bind(middlewares)),
    configurePreviewServer: ({ middlewares }) => void landingFirst(middlewares.use.bind(middlewares)),
  }],
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
