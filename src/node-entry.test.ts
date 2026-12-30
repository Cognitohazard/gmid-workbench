// The README's "Scripting the core" route, run as a reader would run it: build the core, then run
// the README's own examples with plain Node — no TypeScript loader, no bundler. Node's loader does
// not resolve the extensionless imports the sources are written with, so this is the test that
// fails if the build stops emitting something plain Node can import, or if the README's examples
// stop running against it.

import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateDemoDevice, signedMirrorDemo, toMostabCsv } from './demo';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist', 'index.js');

/** The JavaScript code blocks of a section of a document, in order. */
function examplesOf(file: string, heading: string): string[] {
  const text = readFileSync(join(ROOT, file), 'utf8');
  const start = text.indexOf(`\n${heading}\n`) + 1;
  const end = text.indexOf(`\n${heading.split(' ')[0]} `, start);
  const section = text.slice(start, end < 0 ? undefined : end);
  return [...section.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]);
}

describe('the core runs under plain Node, as the README says', () => {
  let dir: string;
  beforeAll(() => {
    execFileSync(process.execPath, [join(ROOT, 'scripts', 'build-core.mjs')], { cwd: ROOT });
    dir = mkdtempSync(join(tmpdir(), 'gmid-node-'));
    // A table with every axis the examples name.
    const table = generateDemoDevice({
      vds: { min: 0, max: 1.2, step: 0.1 },
      vsb: { min: 0, max: 0.6, step: 0.3 },
    });
    writeFileSync(join(dir, 'nch_1v8__tt__27C.mostab.csv'), toMostabCsv(table));
    // The composed example's PMOS table, and the library it reads from `sheets/`.
    writeFileSync(join(dir, 'pch_1v8__tt__27C.mostab.csv'), toMostabCsv(signedMirrorDemo(table)));
    symlinkSync(join(ROOT, 'sheets'), join(dir, 'sheets'), 'dir');
    // The netlist that the reader example opens, and that the comparison example compares.
    writeFileSync(
      join(dir, 'amp.spice'),
      'amplifier\n.subckt amp in out vss\nXM1 out in vss vss sky130_fd_pr__nfet_01v8 L=0.5 W=2 nf=4\n.ends\n',
    );
    return () => rmSync(dir, { recursive: true, force: true });
  }, 120_000);

  it('the build writes one module that imports every public name', () => {
    const out = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const c = await import(${JSON.stringify(pathToFileURL(DIST).href)}); console.log(typeof c.lookup, typeof c.runSheet, typeof c.importMostab);`,
      ],
      { cwd: dir, encoding: 'utf8' },
    );
    expect(out.trim()).toBe('function function function');
  });

  it('every example runs as written, one after another in one script', () => {
    const blocks = examplesOf('README.md', '## Scripting the core');
    // Each block continues from the ones before it, as the README says: the later ones read the
    // `table` and the imports of the first.
    expect(blocks.length).toBe(6);
    expect(blocks[0]).toContain("from './dist/index.js'");
    // The page about the sheet format goes through the transistors of a result.
    const ofResult = examplesOf('docs/sheet-format.md', '### A transistor in the result');
    expect(ofResult).toHaveLength(1);
    const script = [
      ...[...blocks, 'const result = out;', ...ofResult],
      "console.log('example finished');",
    ]
      .join('\n')
      .replaceAll("'./dist/index.js'", JSON.stringify(pathToFileURL(DIST).href));
    writeFileSync(join(dir, 'example.mjs'), script);
    const out = execFileSync(process.execPath, ['example.mjs'], { cwd: dir, encoding: 'utf8' });
    expect(out).toContain('example finished');
    // The lookup example's clamp report: nothing off the table, so two empty lists.
    // The first example's sheet is fully determined and meets its one check.
    expect(out).toMatch(/^compliant /m);
    expect(out).toMatch(/^M1 ok( [\d.e-]+){3}$/m);
    expect(out).toContain("[ [ 'region', 'pass' ]");
    expect(out).toContain('[] []');
    // The composed example's netlist, with the verdict in its header.
    expect(out).toMatch(/^\* verdict: /m);
    // The transistor of the netlist, with every line read and nothing to ask.
    expect(out).toContain("XM1 { d: 'out', g: 'in', s: 'vss', b: 'vss' } 0.000002 5e-7");
    expect(out).toContain('[] [] []');
    // The first example's sheet is the circuit of that netlist.
    expect(out).toContain('same circuit as amp.spice');
  });
});
