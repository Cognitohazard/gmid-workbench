// A transistor that has to give a gm. Its gm/ID or its current is left to the tool, without a range.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo } from '../../demo';
import { countStatements } from '../count';
import { lineText, verdictReason } from '../describe';
import { evaluateSheet } from '../eval';
import { table, wholeFile } from '../library.fixtures';
import type { SheetResult } from '../types';
import { ota } from './circuits.fixtures';
import { amplifier, linesOfFile } from './file.fixtures';
import type { FileSheet } from './form';

const p = signedMirrorDemo(table);
const byName = Object.assign((name: string) => ({ n: table, p })[name as 'n' | 'p'], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});
const run = (file: FileSheet): SheetResult => {
  const lines = linesOfFile(file);
  const { left, tooMany, noRange } = countStatements(lines);
  expect([left, tooMany, noRange]).toEqual([[], [], []]);
  return evaluateSheet(lines, table, byName);
};
const find = (name: string, unit: string) => ({ name, owner: 'choice', value: 'find', unit });
const searching = (name: string, unit: string, over: object = {}): FileSheet =>
  amplifier({
    params: amplifier().params!.map((q) => (q.name === name ? find(name, unit) : q)),
    checks: [],
    ...over,
  });

describe('a gm that a transistor has to give', () => {
  const GM = 2.4e-4;
  it('sets the current at a typed gm/ID, as gm divided by gm/ID', () => {
    const { values, verdict } = run(searching('I1', 'A', { required: { 'M1.gm': GM } }));
    expect(values.I1 / (GM / 12)).toBeCloseTo(1, 9);
    expect(verdict!.verdict).toBe('compliant');
  });

  it('sets the current where the line of the transistor states the gm', () => {
    const transistors = amplifier().transistors!.map((t) =>
      t.name === 'M1' ? { ...t, gm: GM } : t,
    );
    const { values } = run(searching('I1', 'A', { transistors }));
    expect(values.I1 / (GM / 12)).toBeCloseTo(1, 9);
  });

  it('sets a current past the end of its range, where the line of the transistor states the gm', () => {
    const transistors = amplifier().transistors!.map((t) =>
      t.name === 'M1' ? { ...t, gm: GM } : t,
    );
    const at = (max: number): string[] => {
      const params = amplifier().params!.map((q) =>
        q.name === 'I1' ? { ...find('I1', 'A'), range: { min: 1e-6, max } } : q,
      );
      const { verdict, items } = run(amplifier({ params, transistors, checks: [] }));
      return [verdict!.verdict, ...verdictReason(verdict!, items!).map(lineText)];
    };
    expect(at(1e-4)).toEqual(['compliant']);
    expect(at(1e-5)).toEqual([
      'non-compliant',
      'M1.gm = 240\u00a0µS needs I1 = 20\u00a0µA, but its range ends at 10\u00a0µA.',
    ]);
  });

  it('means the same at the transistor and in the list of what the sheet requires', () => {
    const at = (m1: object, required?: object): SheetResult => {
      const transistors = amplifier().transistors!.map((t) =>
        t.name === 'M1' ? { ...t, ...m1 } : t,
      );
      return run(searching('I1', 'A', { transistors, ...(required && { required }) }));
    };
    const [own, listed] = [at({ gm: GM }), at({}, { 'M1.gm': GM })];
    expect(own.values.M1__gm / GM).toBeCloseTo(1, 12);
    expect(listed.values).toEqual(own.values);
  });

  it('sets the current where the gate voltage is typed, so gm/ID follows from it', () => {
    const transistors = amplifier().transistors!.map((t) =>
      t.name === 'M1' ? { ...t, gm_id: undefined } : t,
    );
    const imposed = { ...amplifier().imposed, in: 0.6 };
    const { values } = run(
      searching('I1', 'A', { transistors, imposed, required: { 'M1.gm': GM } }),
    );
    expect(values.M1__gm / GM).toBeCloseTo(1, 9);
    expect(values.I1 / (GM / values.M1__gm_id)).toBeCloseTo(1, 9);
  });

  it('sets the gm/ID at a typed current, as gm divided by the current', () => {
    const { values } = run(searching('gm_id_in', 'S/A', { required: { 'M1.gm': GM } }));
    expect(values.gm_id_in / (GM / 2e-5)).toBeCloseTo(1, 9);
  });

  it('sets a gm/ID past the end of its range', () => {
    const params = amplifier().params!.map((q) =>
      q.name === 'gm_id_in' ? { ...find('gm_id_in', 'S/A'), range: { min: 5, max: 10 } } : q,
    );
    const { verdict, items } = run(amplifier({ params, checks: [], required: { 'M1.gm': GM } }));
    expect([verdict!.verdict, ...verdictReason(verdict!, items!).map(lineText)]).toEqual([
      'non-compliant',
      'M1.gm = 240\u00a0µS needs gm_id_in = 12\u00a0S/A, but its range ends at 10\u00a0S/A.',
    ]);
  });

  it('leaves the gm/ID to a search where the line of the transistor states the gm too', () => {
    // The feedback factor reads the gate capacitance, so the stated gm follows the gm/ID.
    const path = 'applications/sc-settling-to-ota-spec';
    const sheet = wholeFile(path);
    const typed = run(sheet).values;
    const { values, verdict } = run({
      ...sheet,
      params: [...sheet.params!, find('g', 'S/A')],
      transistors: sheet.transistors!.map((t) => (t.name === 'in' ? { ...t, gm_id: 'g' } : t)),
      required: { ...sheet.required, 'in.gm': typed.in__gm },
    } as FileSheet);
    expect(values.g / typed.in__gm_id).toBeCloseTo(1, 2);
    expect(verdict!.verdict).toBe('compliant');
  });

  /** The OTA with one gm/ID for some transistors, and with a gm that one of them has to give. */
  const sharing = (of: RegExp, g: unknown, required = {}): SheetResult =>
    run(
      ota({
        params: [ota().params![0], { ...find('g', 'S/A'), value: g }],
        transistors: ota().transistors!.map((t) => (of.test(t.name) ? { ...t, gm_id: 'g' } : t)),
        required,
      }),
    );

  it('sets a gm/ID that several transistors have', () => {
    const typed = sharing(/M[135]/, 11);
    const { values, verdict } = sharing(/M[135]/, 'find', { 'M5.gm': typed.values.M5__gm });
    expect(values.g / 11).toBeCloseTo(1, 9);
    expect(values.M3__W / typed.values.M3__W).toBeCloseTo(1, 6);
    expect(verdict!.verdict).toBe('compliant');
  });

  it('sets a gm/ID where a search finds the current', () => {
    const typed = sharing(/M1/, 11);
    const { values, verdict } = sharing(/M1/, 'find', { 'M1.gm': typed.values.M1__gm });
    expect(values.g / 11).toBeCloseTo(1, 5);
    expect(verdict!.verdict).toBe('compliant');
  });

  it('sets the gm/ID of a transistor in a block, inside the gm/IDs that its table holds', () => {
    const bias: FileSheet = {
      formatVersion: 3,
      title: 'bias',
      ports: ['vb'],
      params: [
        { name: 'I', owner: 'spec', unit: 'A', value: 5e-6 },
        { name: 'gm_id', owner: 'choice', unit: 'S/A', value: 10 },
      ],
      transistors: [
        {
          name: 'M0',
          type: 'n',
          d: 'vb',
          g: 'vb',
          s: 'gnd',
          b: 'gnd',
          L: 1e-6,
          gm_id: 'gm_id',
          id: 'I',
        },
      ],
      provides: [],
    };
    const mirror = (gm_id: unknown, required?: object): FileSheet =>
      ({
        formatVersion: 3,
        title: 'mirror',
        ports: ['out'],
        params: [{ name: 'g', owner: 'choice', unit: 'S/A', value: gm_id }],
        imposed: { out: 0.9 },
        blocks: [{ name: 'ref', ref: 'bias', ports: { vb: 'vb' }, params: { gm_id: 'g' } }],
        transistors: [
          {
            name: 'M1',
            type: 'n',
            d: 'out',
            g: 'vb',
            s: 'gnd',
            b: 'gnd',
            L: 1e-6,
            W: '4*ref.M0.W',
          },
        ],
        sheets: [{ name: 'bias', sheet: bias }],
        ...(required && { required }),
      }) as FileSheet;
    const gm = run(mirror(8)).values.M1__gm;
    const { values } = run(mirror('find', { 'M1.gm': gm }));
    expect(values.g).toBeCloseTo(8, 4);
  });
});

describe('a voltage that no node limits', () => {
  it('is looked for in the voltages that the tables hold', () => {
    const at = (V_o: unknown, required?: object): FileSheet =>
      ({
        formatVersion: 3,
        title: 'one transistor',
        ports: ['out', 'in'],
        params: [{ name: 'V_o', owner: 'choice', unit: 'V', value: V_o }],
        imposed: { out: 'V_o', in: 0.6 },
        transistors: [
          { name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd', L: 1e-6, W: 1e-5 },
        ],
        ...(required && { required }),
      }) as FileSheet;
    const { M1__gm } = run(at(0.9)).values;
    expect(run(at('find', { 'M1.gm': M1__gm })).values.V_o).toBeCloseTo(0.9, 4);
    const { verdict, items } = run(at('find', { 'M1.gm': 1e-3 }));
    expect([verdict!.verdict, ...verdictReason(verdict!, items!).map(lineText)]).toEqual([
      'undetermined',
      'The tool found no V_o that meets V(in) = V_GS of transistor M1.',
      'It is closest at V_o = 1.5\u00a0V, where M1 needs a V_GS of 0.619\u00a0V and gets 0.6\u00a0V.',
      'The tool read 17 values from 0\u00a0V to 1.5\u00a0V, the drain-source voltages that the table holds.',
      'Give V_o a range that goes further.',
    ]);
  });
});
