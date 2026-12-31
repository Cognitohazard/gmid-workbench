// A sheet file with numbers, taken apart into a sheet without numbers and its design, and how the two are
// written. Each library sheet must give the same numbers in both forms.

import { describe, expect, it } from 'vitest';
import { countStatements } from '../count';
import { lineText, placeLine } from '../describe';
import { LIBRARY, wholeFile } from '../library.fixtures';
import type { StatementPlace } from '../relations';
import { addressOf, type SheetBlockReport, type SheetResult } from '../types';
import { apart, ota, sizesOf, wired } from './circuits.fixtures';
import { limitOf } from './address';
import { versionOf } from './compare';
import type { FileDesign, FileProject, FileSheet, FileTransistor } from './form';
import { filled } from './pair';
import { readProject, readSheet } from './read';
import { runs } from './sized.fixtures';
import { split } from './split';
import { writeDesign, writeProject, writeSheet } from './write';

const WHOLE = [...LIBRARY.keys()].map((path) => ({ path, file: wholeFile(path) }));

/** The lines of a sheet with its design, which hold no mistake. */
const lines = (sheet: FileSheet, design?: FileDesign) => {
  const read = readSheet(sheet, design);
  expect(read.findings).toEqual([]);
  return read.lines!;
};

/** The size and the bias of each transistor, each requirement, and each result that has a name. */
function numbersOf(res: SheetResult): Map<string, unknown> {
  const out = new Map<string, unknown>([['verdict', res.verdict?.verdict]]);
  for (const [path, at] of sizesOf(res))
    for (const [q, x] of Object.entries(at)) if (typeof x === 'number') out.set(`${path}.${q}`, x);
  const visit = (at: Pick<SheetBlockReport, 'checks' | 'blocks'>, place: string): void => {
    for (const c of at.checks) {
      out.set(`${place}${c.id} status`, c.status);
      for (const side of ['lhsValue', 'rhsValue'] as const) out.set(place + c.id + side, c[side]);
    }
    for (const b of at.blocks ?? []) visit(b, `${place}${b.name}.`);
  };
  visit(res, '');
  for (const [name, x] of Object.entries(res.values))
    if (addressOf(name) === name) out.set(`value ${name}`, x);
  return out;
}

describe('a library sheet, taken apart', () => {
  it.each(WHOLE)('$path gives the same numbers, also at another condition', ({ file }) => {
    const { sheet, design } = split(file);
    const [whole, parts] = [runs(lines(file)), runs(lines(sheet, design))];
    whole.forEach((one, i) => {
      const [a, b] = [numbersOf(one), numbersOf(parts[i])];
      for (const [name, x] of a) {
        // A name that only one field had is gone, and its number stands at the field.
        const isGone = name.startsWith('value ') && !b.has(name);
        if (isGone) expect(JSON.stringify(sheet)).not.toContain(`"name":"${name.slice(6)}"`);
        else if (typeof x !== 'number' || !Number.isFinite(x)) expect(b.get(name), name).toEqual(x);
        else expect(apart(x, b.get(name) as number), name).toBeLessThan(1e-12);
      }
    });
  });

  it('leaves no number in the sheet, and is a new version for no number', () => {
    for (const { path, file } of WHOLE) {
      const { sheet, design } = split(file);
      expect(split(sheet), path).toEqual({
        sheet,
        design: { formatVersion: 3, title: file.title, sheet: file.title },
      });
      const other = split({ ...file, params: file.params?.map(twice) });
      expect(versionOf(other.sheet), path).toBe(versionOf(sheet));
      expect(Object.keys(other.design.values!)).toEqual(Object.keys(design.values!));
    }
  });

  it('has each number of its design in the field that shows it', () => {
    for (const { path, file } of WHOLE) {
      const pair = split(file);
      expect(split(filled(pair)).design.values, path).toEqual(pair.design.values);
    }
  });

  it('opens empty, with each number left to set, and is the same after it is saved', () => {
    // Where one of several statements has to be typed, the count can name another one than the example has.
    const others: Record<string, string> = {
      'applications/track-and-hold-budget': 'sw.W',
      'otas/inverter-based-ota': 'p.gm_id',
      'stages/cmos-inverter-amp': 'p.gm_id',
      'stages/sampling-switch': 'sw.W',
    };
    for (const { path, file } of WHOLE) {
      const { sheet, design } = split(file);
      const empty = { formatVersion: 3, title: 'mine', sheet: file.title } as FileDesign;
      const { left } = countStatements(lines(sheet, empty));
      const typed = [
        ...Object.keys(design.values ?? {}),
        ...Object.keys(design.requirements ?? {}).map(limitOf),
      ];
      expect(
        left.map(({ at }) => addressAt(at)).filter((a) => !typed.includes(a)),
        path,
      ).toEqual(others[path] ? [others[path]] : []);
      const [again, design2] = [writeSheet(sheet), writeDesign(empty, sheet)].map(parsed);
      expect(writeSheet(again as FileSheet), path).toBe(writeSheet(sheet));
      expect(design2).toEqual(empty);
      expect(versionOf(again as FileSheet)).toBe(versionOf(sheet));
    }
  });

  it('is the same text after it is written, read and written again', () => {
    for (const { path, file } of WHOLE) {
      const { sheet, design } = split(file);
      const text = writeDesign(design, sheet);
      expect(writeDesign(parsed(text) as FileDesign, sheet), path).toBe(text);
      const values = Object.fromEntries(Object.entries(design.values!).reverse());
      expect(writeDesign({ ...design, values }, sheet), path).toBe(text);
      expect(parsed(text), path).toEqual(design);
      const project = {
        formatVersion: 3,
        sheets: [{ name: file.title, sheet }],
        designs: [design],
      };
      const whole = writeProject(project as FileProject);
      expect(writeProject(parsed(whole) as FileProject)).toBe(whole);
      const { designs, findings } = readProject(parsed(whole));
      expect([findings, designs[0].findings]).toEqual([[], []]);
    }
  });
});

/** The address of a statement that is left to set. */
const addressAt = ({ sheet, list, name, key }: StatementPlace): string => {
  const own = list === 'imposed' ? `V(${name})` : addressOf(name);
  return [sheet, own, list === 'transistors' ? key : undefined].filter(Boolean).join('.');
};
const parsed = (text: string): unknown => JSON.parse(text);
/** A value of a sheet with another number. */
const twice = <P extends { value?: unknown }>(param: P): P =>
  typeof param.value === 'number' ? { ...param, value: 2 * param.value } : param;

describe('the two parts of a sheet', () => {
  /** The OTA with a name for gm/ID of M1. */
  const named = (more: object = {}, over: Partial<FileSheet> = {}): FileSheet => {
    const file = ota();
    const gmId = { name: 'gm_id_M1', owner: 'choice', value: 15, unit: '1/V', ...more };
    return {
      ...file,
      params: [...file.params!, gmId as never],
      transistors: file.transistors!.map((t) =>
        t.name === 'M1' ? ({ ...t, gm_id: 'gm_id_M1' } as FileTransistor) : t,
      ),
      ...over,
    };
  };

  it('have no name that only one field reads', () => {
    const range = { min: 5, max: 25 };
    const { sheet, design } = split(named({ range, note: 'near moderate inversion' }));
    expect(sheet.params!.map((p) => p.name)).toEqual(['I_tail']);
    expect('gm_id' in sheet.transistors![0]).toBe(false);
    expect(design.values!['M1.gm_id']).toEqual({
      ...{ value: 15, range, note: 'near moderate inversion' },
    });
  });

  it('keep a name that something else reads, or that an author chose', () => {
    const equations = [{ name: 'x', expr: '2*gm_id_M1' }];
    const read = split(named({}, { equations }));
    expect(read.sheet.params!.map((p) => p.name)).toEqual(['I_tail', 'gm_id_M1']);
    expect(read.design.values).toMatchObject({ gm_id_M1: 15 });
    const file = named({ name: 'bias_in' });
    const own = {
      ...file,
      transistors: file.transistors!.map((t) =>
        t.name === 'M1' ? ({ ...t, gm_id: 'bias_in' } as FileTransistor) : t,
      ),
    };
    expect(split(own).design.values).toMatchObject({ bias_in: 15 });
    expect(split(own).sheet.transistors![0]).toMatchObject({ gm_id: 'bias_in' });
  });

  it('have each number in a field at the address of the field', () => {
    const { sheet, design } = split(ota({ required: { 'V(out)': 0.9 }, Wf: 1e-6, sigmas: 3 }));
    expect(sheet.imposed).toEqual({ vdd: null, inp: null, inn: null, vb: 'find' });
    expect(sheet.required).toEqual({ 'V(out)': null });
    expect(design).toMatchObject({ Wf: 1e-6, sigmas: 3, values: { 'V(out)': 0.9, 'V(vdd)': 1.8 } });
    expect([sheet.Wf, sheet.sigmas]).toEqual([undefined, undefined]);
  });

  it('name what the tool minimizes, found or sweeps by the address of the field', () => {
    const file = named(
      { value: 'find', range: { min: 5, max: 25 } },
      {
        goal: { min: 'gm_id_M1' },
        found: { for: 'x', values: { gm_id_M1: 14, I_tail: 2e-5 } },
        metadata: { sweeps: { gm_id_M1: { min: 5, max: 25 } } },
      },
    );
    expect(split(file).design).toMatchObject({
      goal: { min: 'M1.gm_id' },
      found: { for: 'x', values: { 'M1.gm_id': 14, I_tail: 2e-5 } },
      metadata: { sweeps: { 'M1.gm_id': { min: 5, max: 25 } } },
      values: { 'M1.gm_id': { value: 'find', range: { min: 5, max: 25 } } },
    });
  });

  /** A diode-connected transistor with numbers, used twice. The second place has its own length. */
  const cell: FileSheet = {
    ...{ formatVersion: 3, title: 'cell', ports: ['d', 'vdd'] },
    params: [{ name: 'I_ref', owner: 'spec', value: 1e-5, unit: 'A' }],
    transistors: [
      { ...wired('M1', 'n', 'd d gnd gnd'), L: 1e-6, gm_id: 10, device: 'nfet' } as FileTransistor,
    ],
    elements: [{ name: 'Iin', kind: 'I', between: ['vdd', 'd'], value: 'I_ref' }],
    checks: [{ id: 'sat', kind: 'critical', lhs: 'M1.vds - M1.vdsat', op: '>=', rhs: 0.05 }],
    provides: ['M1.W'],
  };
  const pair: FileSheet = {
    ...{ formatVersion: 3, title: 'two cells', imposed: { vdd: 1.8 } },
    blocks: ['a', 'b'].map((name) => ({
      ...{ name, ref: 'cell', ports: { d: `d_${name}`, vdd: 'vdd' } },
      ...(name === 'b' ? { params: { I_ref: 2e-5 }, device: 'nfet_lvt' } : {}),
    })),
    sheets: [{ name: 'cell', sheet: cell }],
  };

  it('have the numbers in the sheet of a block for each place of the block', () => {
    const { sheet, design } = split(pair);
    expect(design.values).toEqual({
      ...{ 'V(vdd)': 1.8, 'a.I_ref': 1e-5, 'a.M1.L': 1e-6, 'a.M1.gm_id': 10 },
      ...{ 'b.I_ref': 2e-5, 'b.M1.L': 1e-6, 'b.M1.gm_id': 10 },
    });
    expect(design.requirements).toEqual({ 'a.sat': 0.05, 'b.sat': 0.05 });
    expect(Object.keys(design.tables!)).toEqual(['a.M1', 'b.M1']);
    expect(split(sheet).design.values).toBeUndefined();
  });

  it('are written with the numbers in the order of the sheet, and an unknown address last', () => {
    const { sheet, design } = split(pair);
    const values = Object.entries({ 'x.L': 1, ...design.values }).reverse();
    const text = writeDesign({ ...design, values: Object.fromEntries(values) }, sheet);
    expect(Object.keys((parsed(text) as FileDesign).values!)).toEqual([
      ...['V(vdd)', 'a.I_ref', 'a.M1.L', 'a.M1.gm_id', 'b.I_ref', 'b.M1.L', 'b.M1.gm_id', 'x.L'],
    ]);
    const { findings } = readSheet(sheet, parsed(text));
    expect(findings.map((f) => f.message)).toEqual([
      "The sheet has no x.L. The design's value for it is not used.",
    ]);
  });

  it('say what is left to set in the names of the sheet', () => {
    const { sheet } = split(pair);
    const { left } = countStatements(lines(sheet));
    expect(left.map(({ at }) => lineText(placeLine(at))).join()).not.toMatch(/__/);
    expect(left).toHaveLength(9);
  });
});
