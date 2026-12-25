import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The core's suite, that of the circuit drawing, that of the command that draws a netlist, and the web
    // app's pure modules (no DOM), which read the core from source. Also the checks of the code structure
    // in scripts/.
    include: [
      'src/**/*.test.ts',
      'drawing/src/**/*.test.ts',
      'cli/**/*.test.ts',
      'web/src/**/*.test.ts',
      'scripts/**/*.test.mjs',
    ],
    environment: 'node',
  },
  // Transform TypeScript with fixed options rather than the nearest tsconfig (given as text, Vite
  // reads no tsconfig at all): the web app's extends a package the core job does not install.
  esbuild: {
    tsconfigRaw: JSON.stringify({
      compilerOptions: { target: 'es2022', useDefineForClassFields: true },
    }),
  },
  resolve: {
    alias: { '@gmid/mostab-core': fileURLToPath(new URL('./src/index.ts', import.meta.url)) },
  },
});
