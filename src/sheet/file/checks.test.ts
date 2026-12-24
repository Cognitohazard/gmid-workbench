// The checks of a sheet read its lines, so they say the same of a sheet file and of a sheet of format
// version 2 that has one small sheet for each transistor.

import { describe, expect, it } from 'vitest';
import { entryOfItem, inWordsOfCause, withFindings } from '../items';
import { linesOf, type LinedSheet } from '../lines';
import type { ItemRef } from '../states';
import type { SheetBlock, SheetDoc } from '../types';
import { validateSheet } from '../validate';
import { EXAMPLES, example, numbersFrom } from './file.fixtures';
import type { FileSheet, FileSized } from './form';
import { pathOf, readSheet } from './read';

/** One common-source transistor and its gain, as a sheet with a small sheet for the transistor. */
const earlier = () => ({
  title: 'common source',
  formatVersion: 2 as const,
  ports: ['in'],
  levels: { out: 'V_out' } as Record<string, string>,
  params: [
    { name: 'I1', value: 1e-5, unit: 'A' },
    { name: 'L1', value: 1e-6, unit: 'm' },
    { name: 'gm_id_1', value: 15, unit: '1/V' },
    { name: 'V_out', value: 0.6, unit: 'V', class: 'independent' },
    { name: 'Av_min', value: 20, unit: 'V/V' },
  ] as SheetDoc['params'],
  blocks: [
    {
      name: 'M1',
      nodes: { d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
      params: { I: 'I1', L: 'L1', gm_id: 'gm_id_1', V: 'V_out' },
      doc: {
        title: 'one transistor',
        polarity: 'n',
        formatVersion: 2,
        params: [
          { name: 'I', value: 1e-5, unit: 'A' },
          { name: 'L', value: 1e-6, unit: 'm' },
          { name: 'gm_id', value: 15, unit: '1/V' },
          { name: 'V', value: 0.6, unit: 'V' },
        ],
        givens: { id: 'I', L: 'L', gm_id: 'gm_id', vds: 'V' },
        equations: [],
        checks: [],
        provides: ['gm', 'gds', 'gamma', 'vgs'],
      },
    },
  ] as (SheetBlock & { doc: SheetDoc; nodes: Record<string, string> })[],
  equations: [{ name: 'Av', expr: 'M1__gm/M1__gds', unit: 'V/V' }] as SheetDoc['equations'],
  checks: [{ id: 'gain', kind: 'spec', lhs: 'Av', op: '>=', rhs: 'Av_min' }] as SheetDoc['checks'],
});

/** The same circuit as a sheet file. */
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

type Earlier = ReturnType<typeof earlier>;
type File = ReturnType<typeof file>;

describe('the checks of a sheet file', () => {
  it('find nothing in a sheet that is written well', () => {
    expect(said(linesOf(earlier()))).toEqual([]);
    expect(said(linesIn(file()))).toEqual([]);
    for (const name of Object.keys(EXAMPLES) as (keyof typeof EXAMPLES)[])
      expect(said(linesIn(example(name)))).toEqual([]);
  });

  it.each<[string, (d: Earlier) => void, (d: File) => void, string]>([
    [
      'an equation in another unit',
      (d) => void (d.equations[0].unit = 'Hz'),
      (d) => void (d.equations[0].unit = 'Hz'),
      'Av: Av is a pure number, declared Hz',
    ],
    [
      'a ratio against a target in decibels',
      (d) => void (d.params[4].unit = 'dB'),
      (d) => void (d.params[4].unit = 'dB'),
      'gain: gain compares a ratio with dB',
    ],
    [
      'a quantity of a transistor that is not there',
      (d) => void (d.equations[0].expr = 'M9__gm/M1__gds'),
      (d) => void (d.equations[0].expr = 'M9.gm/M1.gds'),
      'M9: Av reads M9__gm, and the sheet has no block named M9. Correct the name of the block, or change Av.',
    ],
    [
      'an equality without a tolerance',
      (d) => void (d.checks[0].op = '=='),
      (d) => void (d.checks[0].op = '=='),
      'gain: equality check "gain" has no tolPct (will require an exact match)',
    ],
    [
      'a node with one terminal',
      (d) => void (d.blocks[0].nodes.g = 'inn'),
      (d) => void (d.transistors[0].g = 'inn'),
      'nodes: node inn is named by one terminal only (block "M1" g) — a node joins two terminals or more, or has an imposed voltage in levels, or is a port; a misspelt name is the usual cause',
    ],
    [
      'a node voltage that a transistor sets',
      (d) => void (d.levels.out = 'M1__vgs'),
      (d) => void (d.imposed.out = 'M1.vgs'),
      'levels: levels "out": "M1__vgs" cannot hold node out — it reads a quantity of "M1", and a node voltage derived from a device is never imposed. A node voltage the sheet holds is stated by the designer: a number, or params classed independent',
    ],
    [
      'a region that a diode connection cannot have',
      (d) => {
        d.ports = [];
        d.blocks[0].nodes.g = 'out';
        d.blocks[0].doc.givens = { id: 'I', L: 'L', gm_id: 'gm_id', region: 'saturation' };
      },
      (d) => {
        d.ports = [];
        Object.assign(d.transistors[0], { g: 'out', region: 'saturation' });
      },
      'M1.givens: block "M1": the givens declare a region, and the nodes put the gate on the drain — a diode connection — the drain is the gate, so whether vds clears vdsat is not a question the design leaves open. Drop region',
    ],
    [
      'an end of a range that a transistor sets',
      (d) => Object.assign(d, { operatingAxes: [{ param: 'V_out', lo: '0.5', hi: 'M1__vgs' }] }),
      (d) => Object.assign(d.params[3], { operatingRange: { min: 0.5, max: 'M1.vgs' } }),
      'operatingAxes: the operating axis "V_out" reads "M1__vgs" at its hi end, which is not a typed value — an axis is defined by numbers the designer gives: type the value',
    ],
    [
      'a noise that leaves out the body effect',
      (d) => void (d.equations[0] = { name: 'svn', expr: '4*k*T*M1__gamma/M1__gm' }),
      (d) => void (d.equations[0] = { name: 'svn', expr: '4*k*T*M1.gamma/M1.gm' }),
      'svn: equation "svn" reads M1__gamma against M1__gm without M1__gmb, which is the thermal floor without body effect, low by 1 + gmb/gm in power on a table that carries gmb — read M1__svth_m or M1__vnth_m, or include M1__gmb',
    ],
    [
      'a drain voltage that is simplified away in triode',
      (d) => {
        Object.assign(d, { simplifications: ['no-channel-length-modulation'] });
        d.blocks[0].doc.givens!.region = 'triode';
      },
      (d) => {
        Object.assign(d, { simplifications: ['no-channel-length-modulation'] });
        d.transistors[0].region = 'triode';
      },
      'simplifications: the simplification "no-channel-length-modulation" declared on the sheet reads transistor "M1" at a drain voltage equal to its gate voltage, and its givens declare it in triode — type the drain voltage in the simplification',
    ],
  ])('say of %s what they say of an earlier sheet', (_case, before, now, message) => {
    const [a, b] = [earlier(), file()];
    before(a);
    now(b);
    const lines = linesIn(b);
    expect(said(linesOf(a))).toContain(message);
    expect(said(lines)).toContain(message);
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
    expect(said(linesIn({ ...sheet, blocks: [...sheet.blocks!, copy] }))).toEqual([]);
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
