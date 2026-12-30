import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Three.js and the city are one program, so one large file is expected.
  build: { chunkSizeWarningLimit: 2000 },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
