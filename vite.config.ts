import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { rollupOptions: { input: 'index.html' } },
  test: { include: ['src/**/*.test.{ts,tsx}', 'spike/**/*.test.ts'], environment: 'node' }
});
