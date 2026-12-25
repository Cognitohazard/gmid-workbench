// The rules on layers and circles, on small sources that each break one of them.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { structureFaults } from './structure.mjs';

const LAYERS = [
  { name: 'low', parts: ['src/low'] },
  { name: 'middle', parts: ['src/middle', 'src/index.ts'] },
  { name: 'app', parts: ['web/src'] },
];

/** Sources that break no rule. Each test changes or adds files. */
const SOUND = {
  'package.json': '{ "name": "@gmid/mostab-core", "exports": { ".": "./src/index.ts" } }',
  'src/low/index.ts': 'export const low = 1;\nexport type Low = number;',
  'src/low/other.ts': "import { low } from '.';\nexport const other = low;",
  'src/middle/index.ts': "export { low } from '../low';",
  'src/index.ts': "export * from './middle';",
  'web/src/App.svelte':
    '<script lang="ts">\n  import { low } from "@gmid/mostab-core";\n</script>\n{low}',
};

let root;
afterEach(() => rmSync(root, { recursive: true, force: true }));

function faults(changes = {}, allowed = {}) {
  root = mkdtempSync(join(tmpdir(), 'gmid-structure-'));
  for (const [name, text] of Object.entries({ ...SOUND, ...changes })) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return structureFaults(root, {
    layers: LAYERS,
    allowedImports: allowed.imports ?? [],
    allowedCircles: allowed.circles ?? [],
  });
}

/** The one fault of these sources. */
function fault(changes, allowed) {
  const found = faults(changes, allowed);
  expect(found).toHaveLength(1);
  return found[0];
}

it('passes sources that follow both rules', () => {
  expect(faults()).toEqual([]);
});

describe('layers', () => {
  it.each([
    ['a value', "import { m } from '../middle';"],
    ['only a type', "import type { M } from '../middle';"],
    ['a type inside an expression', "export type M = import('../middle').M;"],
    ['a name that it passes on', "export { m } from '../middle';"],
    ['a package', "import { m } from '@gmid/mostab-core';"],
    ['a file loaded later', "export const m = () => import('../middle');"],
  ])('refuses an import from a higher layer: %s', (_, line) => {
    const found = fault({ 'src/low/up.ts': `// A comment.\n${line}` });
    expect(found).toContain('src/low/up.ts:2 imports src/');
    expect(found).toContain('is in the layer "low"');
    expect(found).toContain('is in "middle"');
    expect(found).toContain('Move the part that both need down');
  });

  it('allows a listed import, and refuses the same import from another file', () => {
    const up = "import type { M } from '../middle';";
    const imports = [{ file: 'src/low/up.ts', imports: 'src/middle/index.ts' }];
    expect(faults({ 'src/low/up.ts': up }, { imports })).toEqual([]);
    rmSync(root, { recursive: true });
    expect(fault({ 'src/low/up.ts': up, 'src/low/new.ts': up }, { imports })).toContain(
      'src/low/new.ts:1',
    );
  });

  it('refuses a listed import that is gone from the code', () => {
    const imports = [{ file: 'src/low/other.ts', imports: 'src/middle/index.ts' }];
    expect(fault({}, { imports })).toContain('Remove this case from ALLOWED_IMPORTS');
  });

  it('refuses a file in no layer, and a part with no file', () => {
    expect(fault({ 'src/loose.ts': '' })).toContain('src/loose.ts is in no layer');
    rmSync(root, { recursive: true });
    LAYERS[0].parts.push('src/gone');
    try {
      expect(fault()).toContain('src/gone has no source file');
    } finally {
      LAYERS[0].parts.pop();
    }
  });

  it('leaves out tests and fixtures', () => {
    const up = "import { m } from '../middle';";
    expect(faults({ 'src/low/a.test.ts': up, 'src/low/a.fixtures.ts': up })).toEqual([]);
  });
});

describe('circles', () => {
  const imports = (...names) => names.map((n) => `import { v as ${n} } from './${n}';`).join('\n');
  const pair = { 'src/low/a.ts': imports('b'), 'src/low/b.ts': imports('a') };
  const circles = [['src/low/a.ts', 'src/low/b.ts']];

  it('refuses two files that import each other, and shows each import', () => {
    const found = fault(pair);
    expect(found).toContain('2 files import each other');
    expect(found).toContain('src/low/a.ts:1 imports src/low/b.ts');
    expect(found).toContain('src/low/b.ts:1 imports src/low/a.ts');
  });

  it('leaves out an import of only types', () => {
    const typed = "import type { V } from './a';\nimport { type W } from './a';";
    expect(faults({ ...pair, 'src/low/b.ts': typed })).toEqual([]);
  });

  it('allows a listed circle, and refuses a file that joins it', () => {
    expect(faults(pair, { circles })).toEqual([]);
    rmSync(root, { recursive: true });
    const joined = { ...pair, 'src/low/b.ts': imports('a', 'c'), 'src/low/c.ts': imports('b') };
    const found = fault(joined, { circles });
    expect(found).toContain('src/low/c.ts:1 imports src/low/b.ts');
    expect(found).toContain('In the same circle: src/low/a.ts');
  });

  it('refuses an import that joins two listed circles', () => {
    const four = {
      'src/low/a.ts': imports('b'),
      'src/low/b.ts': imports('a', 'c'),
      'src/low/c.ts': imports('d', 'a'),
      'src/low/d.ts': imports('c'),
    };
    const both = [...circles, ['src/low/c.ts', 'src/low/d.ts']];
    expect(fault(four, { circles: both })).toContain('src/low/b.ts:2 imports src/low/c.ts');
  });

  it('refuses a listed circle that is gone or smaller', () => {
    expect(fault({}, { circles })).toContain('Remove the group from ALLOWED_CIRCLES');
    rmSync(root, { recursive: true });
    const three = [[...circles[0], 'src/low/c.ts']];
    expect(fault({ ...pair, 'src/low/c.ts': '' }, { circles: three })).toContain(
      'replace the group with what is left: src/low/a.ts, src/low/b.ts',
    );
  });

  it('reads each script block of a Svelte file, with the line in the file', () => {
    const app =
      '<script module lang="ts" generics="T extends Array<number>">\n' +
      "  import { low } from '@gmid/mostab-core'\n" +
      '</script>\n' +
      '<script lang="ts">\n' +
      "  import Part from './Part.svelte';\n" +
      '</script>\n<Part />';
    const part =
      '<p>Text</p>\n<script lang="ts">\n  import { x } from \'./App.svelte\';\n</script>';
    const found = fault({ 'web/src/App.svelte': app, 'web/src/Part.svelte': part });
    expect(found).toContain('web/src/App.svelte:5 imports web/src/Part.svelte');
    expect(found).toContain('web/src/Part.svelte:3 imports web/src/App.svelte');
  });
});
