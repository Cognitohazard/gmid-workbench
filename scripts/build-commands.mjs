// Build the commands: draw.mjs draws a netlist (cli/draw.ts), and table.mjs makes the table files of the app
// (cli/table.ts). Each one is one file that plain Node runs, with everything it needs in it. They go to dist/,
// or to the folder that the first argument names. Runs offline.

import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

await build({
  absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  entryPoints: ['cli/draw.ts', 'cli/table.ts'],
  outdir: process.argv[2] ?? 'dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  logLevel: 'warning',
});
