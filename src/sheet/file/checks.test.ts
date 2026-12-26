// What the checks of a sheet say of a sheet file.

import { describe, expect, it } from 'vitest';
import { lineText, textOf } from '../describe';
import { runSheet } from '../index';
import { entryOfItem, inWordsOfCause, withFindings } from '../items';
import { type LinedSheet } from '../lines';
import type { ItemRef } from '../states';
import { validateSheet } from '../validate';
import { example, numbersFrom } from './file.fixtures';
import type { FileSheet, FileSized } from './form';
import { pathOf, readSheet } from './read';

/** One transistor with a voltage gain. */
const file = () => ({
  formatVersion: 3 as const,
  title: 'common source',
  ports: ['in'],
  imposed: { out: 'V_out' } as Record<string, string>,
  params: [
    { name: 'I1', owner: 'choice', value: 1e-5, unit: 'A' },
    { name: 'L1', owner: 'choice', value: 1e-6, unit: 'm' },
    { name: 'gm_id_1', owner: 'choice', value: 15, unit: '1/V' },
    { name: 'V_out', owner: 'spec', value: 0.6, unit: 'V' },
    { name: 'Av_min', owner: 'spec', value: 20, unit: 'V/V' },
  ] as NonNullable<FileSheet['params']>,
  transistors: [
    {
      ...{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
      ...{ L: 'L1', id: 'I1', gm_id: 'gm_id_1' },
    },
  ] as FileSized[],
  equations: [{ name: 'Av', expr: 'M1.gm/M1.gds', unit: 'V/V' }] as NonNullable<
    FileSheet['equations']
  >,
  checks: [{ id: 'gain', kind: 'critical', lhs: 'Av', op: '>=', rhs: 'Av_min' }] as NonNullable<
    FileSheet['checks']
  >,
});

const linesIn = (raw: unknown): LinedSheet => {
  const { lines, findings } = readSheet(raw);
  expect(findings).toEqual([]);
  return lines!;
};
const said = (sheet: LinedSheet): string[] =>
  validateSheet(sheet).map((w) => `${w.location}: ${w.message}`);

type File = ReturnType<typeof file>;

describe('the checks of a sheet file', () => {
  it('refuse a region on a transistor with its gate on its drain', () => {
    const sheet = file();
    sheet.ports = [];
    Object.assign(sheet.transistors[0], { g: 'out', region: 'saturation' });
    expect(said(linesIn(sheet))).toContain(
      'M1.givens: transistor "M1": a region is stated, and the gate is on the drain — the drain is then at the gate voltage, so there is no region to choose. Remove the region',
    );
  });

  it('put a finding about a transistor on the transistor', () => {
    const sheet = file();
    sheet.transistors[0].gm_id = 'I1';
    const lines = linesIn(sheet);
    const [found, ...others] = validateSheet(lines);
    expect(others).toEqual([]);
    expect(found).toMatchObject({
      location: 'M1.givens',
      message: 'gm_id of M1 is in A, needs 1/V',
    });
    const items = withFindings([], [{ ...found, severity: 'error' }], lines, 'validation');
    expect(items).toMatchObject([{ kind: 'device', path: ['M1'], name: 'givens' }]);
    const entry = entryOfItem(lines, items[0])!;
    expect(pathOf(sheet, entry)).toEqual(['transistors', 0]);
  });

  it.each<[string, ItemRef, (string | number)[] | undefined]>([
    ['a value', { kind: 'value', path: [], name: 'VDD' }, ['params', 1]],
    ['a transistor', { kind: 'device', path: ['s2'], name: 'givens' }, ['transistors', 1]],
    [
      'a limit of a transistor',
      { kind: 'requirement', path: ['s2'], name: 'region' },
      ['transistors', 1],
    ],
    ['a block', { kind: 'sheet', path: ['first'], name: '' }, ['blocks', 1]],
    [
      'a block whose sheet is not in the file',
      { kind: 'value', path: ['bias'], name: 'L_ref' },
      ['blocks', 0],
    ],
    [
      'a value in a block',
      { kind: 'value', path: ['first'], name: 'I_tail' },
      ['sheets', 0, 'sheet', 'params', 5],
    ],
    [
      'a transistor in a block',
      { kind: 'device', path: ['first', 'in'], name: 'givens' },
      ['sheets', 0, 'sheet', 'transistors', 1],
    ],
    ['the sheet', { kind: 'sheet', path: [], name: '' }, undefined],
    ['a name that is not there', { kind: 'value', path: [], name: 'nosuch' }, undefined],
  ])('lead from %s to its place in the file', (_case, item, path) => {
    const sheet = example('two-stage-ota');
    const entry = entryOfItem(linesIn(sheet), item);
    expect(entry && pathOf(sheet, entry)).toEqual(path);
  });

  it('lead from a requirement and an equation to its place in the file', () => {
    const sheet = file();
    const lines = linesIn(sheet);
    const placed = (item: ItemRef) => pathOf(sheet, entryOfItem(lines, item)!);
    expect(placed({ kind: 'requirement', path: [], name: 'gain' })).toEqual(['checks', 0]);
    expect(placed({ kind: 'value', path: [], name: 'Av' })).toEqual(['equations', 0]);
  });

  it('refuse a least headroom that reads the headroom it is for', () => {
    const wrong = (change: (sheet: File & FileSheet) => void): string[] => {
      const sheet: File & FileSheet = file();
      change(sheet);
      return said(linesIn(sheet));
    };
    const least = (min: string) => ({ min, kind: 'critical' as const });
    const own = 'so it compares the headroom with itself. Write another voltage';
    expect(wrong((s) => (s.headroom = least('M1.headroom')))).toEqual([
      `least headroom: the headroom asked of each transistor reads M1.headroom, ${own}`,
    ]);
    expect(wrong((s) => (s.transistors[0].headroom = least('2*M1.headroom')))).toEqual([
      `least headroom of M1: the headroom asked of M1 reads M1.headroom, ${own}`,
    ]);
    // Through an equation.
    expect(
      wrong((s) => {
        s.equations.push({ name: 'V_m', expr: 'M1.headroom + 10m', unit: 'V' });
        s.headroom = least('V_m');
      }),
    ).toEqual([`least headroom: the headroom asked of each transistor reads M1.headroom, ${own}`]);
    expect(wrong((s) => (s.headroom = least('M1.vov/4')))).toEqual([]);
    // It is a voltage.
    expect(wrong((s) => (s.headroom = least('I1')))).toEqual([
      'least headroom: headroom is in A, needs V',
    ]);
  });

  it('take a second copy of a block as it is', () => {
    const sheet = example('two-stage-ota');
    const { name, ports } = sheet.blocks!.find((b) => b.name === 'bias')!;
    const copy = { name: 'bias2', placed: name, ports: { ...ports, vb: 'vbn' } };
    const all = said(linesIn({ ...sheet, blocks: [...sheet.blocks!, copy] }));
    expect(all.filter((x) => x.startsWith(copy.name))).toEqual([]);
  });

  it('name each block whose sheet is not there', () => {
    const { sheets: _, ...alone } = example('two-stage-ota');
    const { items } = runSheet(linesIn(alone));
    const texts = items!.flatMap((i) =>
      i.status === 'failed' && i.kind === 'sheet' && i.path.length ? [textOf(i.cause)] : [],
    );
    expect(texts.map(({ lines, fix }) => [...lines, lineText(fix!)])).toEqual(
      [
        ['bias', 'mirrors-bias/nmos-bias-reference'],
        ['first', 'user/first-stage'],
      ].map(([block, name]) => [
        `Block ${block} refers to the sheet ${name}, and the library holds no sheet of that name.`,
        `Change the reference of block ${block} to a sheet that the library holds.`,
      ]),
    );
  });

  it('take the nodes of a part that is not supported as they are', () => {
    const kind = 'unsupported' as const;
    const withParts = (...elements: NonNullable<FileSheet['elements']>) =>
      linesIn({ ...file(), imposed: { out: 'V_out', bias: 0.7 }, elements });
    // One terminal is enough at `nc`, because what the part needs there is not known.
    const q1 = { name: 'Q1', kind, nodes: { c: 'out', b: 'bias', e: 'nc' } };
    expect(said(withParts(q1))).toEqual([]);
    expect(said(withParts({ ...q1, nodes: { ...q1.nodes, b: 'bais' } }))).toEqual([
      'levels: Nothing connects to node bias, so its voltage has no effect. Connect a part to the node, ' +
        'correct the name bias, or remove its voltage.',
    ]);
    expect(readSheet({ ...file(), elements: [q1, q1] }).findings).toMatchObject([
      {
        location: 'Q1',
        path: ['elements', 1],
        message: expect.stringContaining('both have the name'),
      },
    ]);
  });

  it('lead from a part that is not supported to its place in the file', () => {
    const nodes = { c: 'out', e: 'gnd' };
    const sheet = { ...file(), elements: [{ name: 'Q1', kind: 'unsupported' as const, nodes }] };
    const placed = (name: string) => entryOfItem(linesIn(sheet), { kind: 'part', path: [], name });
    expect(pathOf(sheet, placed('Q1')!)).toEqual(['elements', 0]);
    expect(placed('Q2')).toBeUndefined();
  });

  it('leave the number of statements of a transistor to the whole circuit', () => {
    // Kirchhoff's laws can give the current and the drain voltage.
    const sheet = file();
    delete sheet.transistors[0].id;
    expect(said(linesIn(sheet))).toEqual([]);
  });

  it('leave the voltage of a node that only gates connect to to the whole circuit', () => {
    // Its gm/ID sets the gate voltage of M1, and M2 has the same gate.
    const sheet = file();
    const at = { type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' } as const;
    sheet.ports = [];
    sheet.transistors.push({ name: 'M2', ...at, L: 'L1', W: 'M1.W' });
    expect(said(linesIn(sheet))).toEqual([]);
  });

  it('never throw on a file with a damaged part', () => {
    const next = numbersFrom(7);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
    const parts = (x: unknown): object[] =>
      x && typeof x === 'object' ? [x, ...Object.values(x).flatMap(parts)] : [];
    const values = [null, 0, '', 'nosuch', '1/0', '((', [], {}, true, 'gnd', 'V(out)', 'triode'];
    for (let i = 0; i < 300; i++) {
      const sheet = pick([file(), example('five-transistor-ota'), example('two-stage-ota')]);
      const part = pick(parts(sheet).filter((x) => Object.keys(x).length)) as Record<
        string,
        unknown
      >;
      part[pick(Object.keys(part))] = pick(values);
      const { lines } = readSheet(sheet);
      if (!lines) continue;
      const found = validateSheet(lines);
      for (const w of found) inWordsOfCause(w, lines);
      withFindings([], found, lines, 'validation');
    }
  });
});
