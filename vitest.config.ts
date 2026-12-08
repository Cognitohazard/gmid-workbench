import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The core's suite, and the web app's pure modules (no DOM), which read the core from source.
    include: ['src/**/*.test.ts', 'web/src/**/*.test.ts'],
    environment: 'node',
  },
  resolve: {
    alias: { '@gmid/mostab-core': fileURLToPath(new URL('./src/index.ts', import.meta.url)) },
  },
});
