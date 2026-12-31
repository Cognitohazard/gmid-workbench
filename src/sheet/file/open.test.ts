// Opening a sheet: one in each format, as text and as data, with its blocks from the library.

import { describe, expect, it } from 'vitest';
import { countStatements } from '../count';
import { LIBRARY, designOf, withSheets } from '../library.fixtures';
import { nameIn } from '../types';
import { convertSheet } from './convert';
import { amplifier } from './file.fixtures';
import type { FileSheet } from './form';
import { asValue } from './held';
import { copyOf } from './library';
import { OLDER_LIBRARY as OLDER } from './convert/older.fixtures';
import { openSheet, type Examples } from './open';
import { projectOf } from './pair';
import { readSheet } from './read';
import { split } from './split';
import { writeDesign, writeProject, writeSheet } from './write';

/** The sheets of the library in this format, each without the sheets of its blocks. */
const FILES: ReadonlyMap<string, FileSheet> = new Map(
  [...OLDER].map(([path, doc]) => {
    const { sheets: _, ...file } = convertSheet(doc, { library: OLDER, path }).file!;
    return [path, file];
  }),
);
const withBlocks = [...FILES].filter(([, file]) => file.blocks?.some((b) => b.ref));
const [OTA] = withBlocks[0];
const messages = (...args: Parameters<typeof openSheet>) =>
  openSheet(...args).findings.map((f) => f.message);

describe('a sheet in this format', () => {
  it('opens as it is, from its data and from its text', () => {
    const { sheet } = split(amplifier());
    expect(openSheet(sheet).pair!.sheet).toBe(sheet);
    const read = openSheet(writeSheet(sheet));
    expect(read.pair!.sheet).toEqual(sheet);
    expect(read.report).toBeUndefined();
  });

  it.each(withBlocks)('%s gets the sheet of each block from the library', (path, file) => {
    const opened = openSheet(file, FILES);
    expect(opened.notInFile).toEqual([]);
    expect(opened.findings).toEqual([]);
    const whole = convertSheet(OLDER.get(path), { library: OLDER, path }).file!;
    expect(opened.pair).toEqual(split(whole));
    expect(openSheet(file).notInFile.length).toBeGreaterThan(0);
  });

  it('keeps the sheets that it has, and completes them', () => {
    const part = { formatVersion: 3, title: 'part' } as FileSheet;
    const around = { ...part, blocks: [{ name: 'x', ref: 'part' }] };
    const own = { name: 'around', sheet: { ...around, title: 'my own' } };
    const sheet = { ...part, blocks: [{ name: 'a', ref: 'around' }], sheets: [own] };
    const library = new Map([
      ['part', part],
      ['around', around],
    ]);
    const { pair } = openSheet(sheet, library);
    const whole = { ...own.sheet, sheets: [copyOf('part', part)] };
    expect(pair!.sheet.sheets).toEqual([{ name: 'around', sheet: whole }]);
  });

  it('names a block that the library has no sheet for, and one whose sheet uses itself', () => {
    const loop = { formatVersion: 3, title: 'loop', blocks: [{ name: 'x', ref: 'loop' }] };
    const blocks = [
      { name: 'a', ref: 'loop' },
      { name: 'b', ref: 'nowhere' },
    ];
    const { notInFile } = openSheet({ ...loop, blocks }, new Map([['loop', loop]]));
    expect(notInFile.map((x) => x.location)).toHaveLength(2);
  });

  it('keeps a damaged list of sheets, so that the reader names it', () => {
    const damaged = { ...FILES.get(OTA)!, sheets: 5 };
    expect(openSheet(damaged, FILES).pair!.sheet.sheets).toBe(5);
    expect(messages(damaged, FILES)).not.toEqual([]);
  });
});

describe('a design', () => {
  const { sheet, design } = split(amplifier(), 'amplifier');
  const project = { formatVersion: 3 as const, sheets: [{ name: 'amplifier', sheet }] };

  it('opens with its sheet, from one file or with the sheet of the library', () => {
    const both = writeProject({ ...project, designs: [design] });
    expect(openSheet(both).pair).toEqual({ sheet, design });
    const library = new Map([['amplifier', sheet]]);
    expect(openSheet(writeDesign(design, sheet), library).pair).toEqual({ sheet, design });
    expect(openSheet(projectOf({ sheet, design })).pair).toEqual({ sheet, design });
  });

  it('is what the numbers of a sheet become', () => {
    const { pair, findings } = openSheet(amplifier());
    expect(findings).toEqual([]);
    expect(pair).toEqual(split(amplifier()));
    expect(openSheet(sheet).pair!.design).not.toHaveProperty('values');
  });

  it.each(withBlocks)('%s gets the sheet of each block from the library', (path, file) => {
    const parts = split(file, path);
    const files = { ...project, sheets: [{ name: path, sheet: parts.sheet }] };
    const { pair, notInFile } = openSheet({ ...files, designs: [parts.design] }, FILES);
    expect(notInFile).toEqual([]);
    expect(openSheet(parts.design, new Map([...FILES, [path, parts.sheet]])).pair).toEqual(pair);
  });

  it('is refused without its sheet, or beside another design', () => {
    const NO_SHEET =
      'The file has a design and not its sheet, amplifier. Load a design with its sheet.';
    expect(messages(design)).toEqual([NO_SHEET]);
    expect(messages({ ...project, designs: [design, design] })).toEqual([
      'The file has 2 designs. Keep one of them in the file.',
    ]);
    expect(messages({ ...project, designs: [{ ...design, sheet: 'other' }] })).toEqual([
      'The file has no sheet other for this design.',
    ]);
    expect(messages({ ...project, designs: [] })).toEqual([
      'The file has no design. Load a sheet, or a design with its sheet.',
    ]);
    for (const designs of [5, null, [], [5]])
      expect(openSheet({ ...project, designs }).pair).toBeUndefined();
    for (const sheets of [5, null, [], [5], [{ name: 'amplifier', sheet: 5 }]])
      expect(openSheet({ ...project, sheets, designs: [design] }).pair).toBeUndefined();
  });
});

describe('a sheet in an earlier format', () => {
  it.each(withBlocks.map(([path]) => path))(
    '%s opens as the same file with a library in either format',
    (path) => {
      const doc = OLDER.get(path);
      const opened = openSheet(doc, OLDER);
      expect(openSheet(JSON.stringify(doc), FILES).lines).toEqual(opened.lines);
      expect(opened.report).toBeDefined();
    },
  );

  // The library of the app holds no numbers, and its examples have them.
  const examples: Examples = (name) => (LIBRARY.has(name) ? designOf(name) : undefined);
  const USED = [...OLDER].filter(([, { blocks }]) => blocks?.some((b) => b.ref));

  it.each(USED)('%s gets the present sheet of each block, and its numbers', (path, doc) => {
    const { pair, report } = openSheet(doc, LIBRARY, examples);
    for (const { name, sheet, libraryVersion } of pair!.sheet.sheets!) {
      const present = LIBRARY.get(name);
      if (!present) continue;
      expect(sheet).toEqual(withSheets(present));
      expect(libraryVersion).toBe(copyOf(name, sheet).libraryVersion);
    }
    expect(report!.removed.filter(({ why }) => why === 'unread')).toEqual([]);
    const { left } = countStatements(readSheet(pair!.sheet, pair!.design).lines!);
    expect(left).toEqual([]);
  });

  it('takes a number that it leaves to the library from the example', () => {
    const REF = 'mirrors-bias/nmos-bias-reference';
    const around = { title: 't', params: [], equations: [], checks: [] };
    const doc = { ...around, blocks: [{ name: 'a', ref: REF, params: { L_ref: '2e-6' } }] };
    const { values } = designOf(REF);
    expect(openSheet(doc, LIBRARY, examples).pair!.design.values).toMatchObject({
      'a.ref.L': 2e-6,
      'a.ref.gm_id': asValue(values!['ref.gm_id']).value,
    });
    expect(openSheet(doc, LIBRARY).pair!.design.values).toBeUndefined();
  });

  // The numbers of a library sheet had names there, such as `L_ref`. A block can set each one, and the
  // sheet around it can read each one. Some present sheets have another place for a number, or they
  // calculate it: the capacitance of a node, the width of a switch from its on-resistance, and the
  // voltage behind a closed switch.
  const TWO_STAGE = { C1_est: undefined };
  const SWITCH = { V_in: 'V(in)', vds_test: undefined, W_sw: undefined, 'sw.W': undefined };
  const NOW: Record<string, Record<string, string | undefined>> = {
    'multistage/two-stage-miller-ota': TWO_STAGE,
    'multistage/fd-two-stage-ota': TWO_STAGE,
    'stages/sampling-switch': SWITCH,
    'applications/track-and-hold-budget': SWITCH,
  };
  it.each([...OLDER])(
    'can name each value that %s had',
    (path, { params: had, provides = [], equations }) => {
      const now = (name: string) => (name in (NOW[path] ?? {}) ? NOW[path][name] : name);
      const params = had.filter((p) => now(p.name));
      const around = {
        ...{ title: 't', params: [], checks: [] },
        equations: [...provides, ...[...params, ...equations].map((x) => x.name)].map(
          (name, i) => ({
            ...{ name: `x${i}`, label: '', unit: '' },
            expr: `a__${name}`,
          }),
        ),
        blocks: [
          {
            ...{ name: 'a', ref: path },
            params: Object.fromEntries(params.map(({ name }, i) => [name, String(1 + i / 64)])),
          },
        ],
      };
      const [older, present] = [OLDER, LIBRARY].map((from) => openSheet(around, from, examples));
      // The report also names what the conversion took out of the older sheet of the block itself.
      const unread = ({ report }: typeof older) =>
        report!.removed.filter(({ sheet, why }) => why === 'unread' && !sheet);
      expect(unread(present)).toEqual(unread(older));
      // Some of the present sheets have a number more, such as the supply of a PMOS mirror.
      const values = Object.entries(older.pair!.design.values ?? {}).flatMap(([at, value]) => {
        const to = now(at.slice('a.'.length));
        return to ? [[`a.${to}`, value]] : [];
      });
      expect(present.pair!.design).toMatchObject({
        ...older.pair!.design,
        values: Object.fromEntries(values),
      });
      expect(present.pair!.sheet.equations).toEqual(older.pair!.sheet.equations);
    },
  );

  it('names a number by its place, where the sheet has no name for it any more', () => {
    const doc = OLDER.get('mirrors-bias/simple-mirror');
    const { pair, report } = openSheet(doc, OLDER);
    expect(pair!.sheet.params!.map((p) => p.name)).not.toContain('V_out');
    expect(report!.removed).toContainEqual({ what: 'M1.vds', is: 'V(out)', why: 'nodes' });
  });

  it('lists a block whose sheet in the library is damaged as one without a sheet', () => {
    const REF = 'mirrors-bias/nmos-bias-reference';
    const doc = {
      title: 't',
      params: [],
      equations: [],
      checks: [],
      blocks: [{ name: 'a', ref: REF }],
    };
    const damaged = { ...OLDER.get(REF), checks: 5 };
    const { report, notInFile } = openSheet(doc, new Map([[REF, damaged]]));
    expect(report!.toSet).toContainEqual({ what: 'a', is: REF, why: 'no sheet' });
    expect(notInFile).toHaveLength(1);
  });
});

describe('what an opened sheet gives', () => {
  it('is the lines of its sheet and its design, so a script finds each number at its address', () => {
    for (const source of [amplifier(), OLDER.get(OTA)]) {
      const { pair, lines } = openSheet(source, OLDER);
      expect(lines).toEqual(readSheet(pair!.sheet, pair!.design).lines);
      const isThere = (at: string): boolean =>
        lines!.params.some((p) => p.name === nameIn(lines!, at));
      expect(Object.keys(pair!.design.values!).filter((at) => !isThere(at))).toEqual([]);
    }
  });

  it('is a reason in place of a sheet that lost what its verdict can depend on', () => {
    const doc = OLDER.get('otas/telescopic-cascode-ota') as { checks: object[] };
    const checks = doc.checks.map((check, i) => (i ? check : { ...check, op: '=>' }));
    const { pair, lines, findings, report } = openSheet({ ...doc, checks }, OLDER);
    expect([pair, lines]).toEqual([undefined, undefined]);
    expect(findings.map((f) => f.message)).toEqual([
      "The tool can't read checks[0]. A sheet has no such key, or its value is of the wrong kind. Correct or remove it.",
    ]);
    expect(report!.toSet).toContainEqual({ what: 'checks[0]', why: 'damaged' });
  });
});

describe('what is not a sheet', () => {
  it('gives the reason and no sheet', () => {
    for (const source of [undefined, null, 5, '5', '', 'sheet', {}, '{}', { formatVersion: 9 }]) {
      const { pair, findings } = openSheet(source);
      expect(pair).toBeUndefined();
      expect(findings).toHaveLength(1);
      expect(findings[0].message).toMatch(/\.$/);
    }
  });

  it.each([writeSheet(amplifier()), JSON.stringify(OLDER.get(OTA))])(
    'is a text that holds a key twice, in each format',
    (text) => {
      const twice = text.replace(/"title"/, '"title": "one", "title"');
      expect(openSheet(twice, OLDER).pair).toBeUndefined();
      expect(messages(twice)).toEqual(['The key title is written twice. Keep one of the two.']);
    },
  );
});
