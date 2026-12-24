// Build the command that draws a netlist (cli/draw.ts): one file that plain Node runs, with everything it
// needs in it. It goes to dist/draw.mjs, or to the file that the first argument names. Runs offline.

import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

await build({
  absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  entryPoints: ['cli/draw.ts'],
  outfile: process.argv[2] ?? 'dist/draw.mjs',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  logLevel: 'warning',
});
