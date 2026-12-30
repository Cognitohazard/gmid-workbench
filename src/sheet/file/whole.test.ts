// The design with a whole number of fingers in each transistor: what it writes in place of a gm/ID or a width,
// and what it leaves as it is.

import { describe, expect, it } from 'vitest';
import { countStatements } from '../count';
import { evaluateSheet } from '../eval';
import { runSheet } from '../index';
import { designOf, LIBRARY, table, withSheets } from '../library.fixtures';
import { ota, settings, wired } from './circuits.fixtures';
import type { FileSheet, FileSized } from './form';
import { inDesign, type Pair } from './pair';
import { readSheet } from './read';
import { split } from './split';
import { isWholeCount, wholeFingers, type WholeFingers } from './whole';

const linesOf = ({ sheet, design }: Pair) => {
  const { lines, findings } = readSheet(sheet, design);
  expect(findings).toEqual([]);
  return lines!;
};

/** The fingers of a design as it is calculated. */
const fingersOf = (pair: Pair): WholeFingers => {
  const lines = linesOf(pair);
  const res = evaluateSheet(lines, table, undefined, { settings });
  const fingers = wholeFingers(pair, lines, res);
  if (!fingers) throw new Error('A transistor of the sheet has no width.');
  return fingers;
};

/** The design with the whole numbers. The sheet has to stay as it is. */
const rounded = (pair: Pair, { change } = fingersOf(pair)): Pair => {
  if (!change || 'refused' in change) throw new Error(change?.refused ?? 'Nothing to round');
  expect(change.pair.sheet).toEqual(pair.sheet);
  return change.pair;
};

/** The number of fingers of each transistor, by its name. */
const countsOf = ({ groups }: WholeFingers): Record<string, number> =>
  Object.fromEntries(groups.flat().map(({ name, count }) => [name, count]));
const namesOf = ({ groups }: WholeFingers): string[][] =>
  groups.map((group) => group.map(({ name }) => name));
const staysOf = ({ groups }: WholeFingers): object =>
  Object.fromEntries(groups.flat().flatMap(({ name, stays }) => (stays ? [[name, stays]] : [])));

/** The OTA with other keys for some transistors. A key that is undefined goes. */
const otaWith = (
  over: Readonly<Record<string, object>>,
  sheet: Partial<Record<keyof FileSheet, unknown>> = {},
): Pair =>
  split(
    ota({
      transistors: (ota().transistors as FileSized[]).map((t) =>
        Object.fromEntries(
          Object.entries({ ...t, ...over[t.name] }).filter(([, v]) => v !== undefined),
        ),
      ),
      ...sheet,
    }),
  );
/** A sheet of the library with the numbers of its example. */
const ofLibrary = (path: string): Pair => ({
  sheet: withSheets(LIBRARY.get(path)!),
  design: designOf(path),
});
const params = (...choices: object[]) => ({
  params: [
    { name: 'I_tail', owner: 'choice', value: 2e-5, unit: 'A' },
    ...choices.map((choice) => ({ owner: 'choice', ...choice })),
  ],
});

describe('whole fingers', () => {
  it('take the place of a gm/ID, and leave the current and the ties as they are', () => {
    const pair = otaWith({});
    const before = fingersOf(pair);
    expect(namesOf(before)).toEqual([['M1', 'M2'], ['M3', 'M4'], ['M5']]);
    expect(Object.values(countsOf(before)).some(isWholeCount)).toBe(false);
    const next = rounded(pair, before);
    const { M1, M3, M5 } = Object.fromEntries(before.groups.flat().map((f) => [f.name, f.whole]));
    const { 'M1.gm_id': _, 'M3.gm_id': __, 'M5.gm_id': ___, ...others } = pair.design.values!;
    expect(next.design.values).toEqual({ ...others, 'M1.nf': M1, 'M3.nf': M3, 'M5.nf': M5 });

    const after = fingersOf(next);
    for (const [name, count] of Object.entries(countsOf(after))) {
      expect(count).toBeCloseTo({ M1, M2: M1, M3, M4: M3, M5 }[name]!, 9);
      expect(Math.abs(count - countsOf(before)[name])).toBeLessThan(1);
    }
    // Nothing is left to round then.
    expect(after.change).toBeUndefined();
    expect(staysOf(after)).toEqual({});
  });

  it('leave a choice of one transistor to the tool, in its range', () => {
    const gmId = { name: 'gm_id_ld', value: 10, range: { min: 4, max: 14 } };
    const pair = otaWith({ M3: { gm_id: 'gm_id_ld' } }, params(gmId));
    const { values } = rounded(pair).design;
    expect(values).toMatchObject({ gm_id_ld: { value: 'find', range: { min: 4, max: 14 } } });
    expect(values).toHaveProperty(['M3.nf']);
    expect(fingersOf(rounded(pair)).change).toBeUndefined();
  });

  it('keep the range in the row of a transistor, as a limit of what its fingers give', () => {
    const range = { min: 4, max: 14 };
    const pair = inDesign(otaWith({}), 'M3.gm_id', { value: 10, range });
    const next = rounded(pair);
    expect(next.design.values).toMatchObject({ 'M3.gm_id': { range } });
    expect(next.design.values).not.toHaveProperty(['M3.gm_id', 'value']);
    expect(isWholeCount(countsOf(fingersOf(next)).M3)).toBe(true);
    expect(countStatements(linesOf(next)).left).toEqual([]);
  });

  it('stay as they are where one choice sets several transistors', () => {
    const pair = otaWith(
      { M1: { gm_id: 'gm_id_n' }, M5: { gm_id: 'gm_id_n' } },
      params({ name: 'gm_id_n', value: 13 }),
    );
    expect(staysOf(fingersOf(pair))).toEqual({
      M1: { by: 'value', value: 'gm_id_n', others: ['M5'] },
      M5: { by: 'value', value: 'gm_id_n', others: ['M1'] },
      // M2 has the width of M1.
      M2: { by: 'value', value: 'gm_id_n', others: ['M5'] },
    });
    expect(Object.keys(rounded(pair).design.values!)).toContain('M3.nf');
    expect(rounded(pair).design.values).toMatchObject({ gm_id_n: 13 });
  });

  it('stay as they are where an expression or a target sets the size', () => {
    const isStated = (expr: string, sheet = params()): void =>
      expect(staysOf(fingersOf(otaWith({ M5: { gm_id: expr } }, sheet)))).toEqual({
        M5: { by: 'expression', quantity: 'gm_id', expr },
      });
    isStated('gm_id_n/2', params({ name: 'gm_id_n', value: 24 }));
    isStated('gm_id_t', params({ name: 'gm_id_t', value: 12, owner: 'spec' }));
    isStated('M1.gm_id');
  });

  it('round a typed width, a typed number of fingers, and a choice that is the width of several', () => {
    const Wf = table.meta.W!;
    const own = { gm_id: undefined };
    const typed = otaWith({ M1: { ...own, W: 9.4 * Wf }, M3: { ...own, nf: 2.7 } });
    expect(rounded(typed).design.values).toMatchObject({ 'M1.W': 9 * Wf, 'M3.nf': 3 });

    const choice = otaWith(
      { M1: { ...own, W: 'W_unit' }, M5: { ...own, W: '4*W_unit' } },
      params({ name: 'W_unit', value: 2.2 * Wf, unit: 'm' }),
    );
    expect(staysOf(fingersOf(choice))).toEqual({
      M5: { by: 'expression', quantity: 'W', expr: '4*W_unit' },
    });
    const next = rounded(choice);
    expect(next.design.values).toMatchObject({ W_unit: 2 * Wf });
    expect(countsOf(fingersOf(next)).M5).toBeCloseTo(8, 9);
  });

  it('stay as they are where the circuit gives the gate voltage and the current', () => {
    const inverter = ofLibrary('stages/cmos-inverter-amp');
    expect(staysOf(fingersOf(inverter))).toEqual({ p: { by: 'circuit' } });
    expect(Object.keys(rounded(inverter).design.values!)).toContain('n.nf');
  });

  it('are those of the netlist where a mirror has no whole ratio', () => {
    const pair = split({
      formatVersion: 3,
      title: 'mirror',
      imposed: { vdd: 1.2 },
      elements: [{ name: 'Iref', kind: 'I', between: ['vdd', 'in'], value: 5e-5 }],
      transistors: [
        { ...wired('M3', 'n', 'in in gnd gnd'), L: 5e-7, gm_id: 12 },
        { ...wired('M4', 'n', 'vdd in gnd gnd'), L: 5e-7, W: '1.37*M3.W' },
      ],
    } as FileSheet);
    const [[M3, M4]] = fingersOf(rounded(pair)).groups;
    expect(isWholeCount(M3.count)).toBe(true);
    expect(isWholeCount(M4.count)).toBe(false);
    expect(M4.count / M3.count).toBeCloseTo(1.37, 9);
    expect(M4.whole).toBe(Math.round(M4.count));
  });

  it('have nothing to say of a sheet without a size for each transistor', () => {
    const pair = otaWith({ M5: { gm_id: 90 } });
    const lines = linesOf(pair);
    expect(wholeFingers(pair, lines, evaluateSheet(lines, table))).toBeUndefined();
  });
});

describe('whole fingers in a block', () => {
  /** A mirror whose reference has a gm/ID of its own, and an output that the sheet sets itself. */
  const mirror = {
    formatVersion: 3,
    title: 'mirror',
    ports: ['in', 'out'],
    transistors: [
      wired('ref', 'n', 'in in gnd gnd'),
      { ...wired('out', 'n', 'out in gnd gnd'), L: 'ref.L', W: 'ref.W' },
    ],
  };
  const twice = (over: object = {}): Pair => ({
    sheet: {
      formatVersion: 3,
      title: 'two mirrors',
      imposed: { vdd: null },
      elements: ['a', 'b'].map((x) => ({ name: `I${x}`, kind: 'I', between: ['vdd', x] })),
      blocks: [
        { name: 'one', ref: 'mirror', ports: { in: 'a', out: 'vdd' } },
        { name: 'two', placed: 'one', ports: { in: 'b', out: 'vdd' } },
      ],
      sheets: [{ name: 'mirror', sheet: { ...mirror, ...over } }],
    } as unknown as FileSheet,
    design: {
      formatVersion: 3,
      title: 'two mirrors',
      sheet: 'two mirrors',
      values: {
        'V(vdd)': 1.2,
        'Ia.value': 2e-5,
        'Ib.value': 2e-5,
        'one.ref.L': 5e-7,
        'one.ref.gm_id': 12,
      },
    },
  });

  it('are typed at the address of the transistor, and a second placement follows', () => {
    const pair = twice();
    const [names, ...others] = namesOf(fingersOf(pair));
    expect(others).toEqual([]);
    expect(names).toEqual(['one.ref', 'one.out', 'two.ref', 'two.out']);
    const { values } = rounded(pair).design;
    expect(values).toHaveProperty(['one.ref.nf']);
    expect(values).not.toHaveProperty(['one.ref.gm_id']);
    expect(Object.values(countsOf(fingersOf(rounded(pair)))).every(isWholeCount)).toBe(true);
  });
});

describe('whole fingers in the library', () => {
  it('leave each design fully determined, and its sheet as it is', () => {
    let changed = 0;
    for (const path of LIBRARY.keys()) {
      const pair = ofLibrary(path);
      const lines = linesOf(pair);
      const fingers = wholeFingers(pair, lines, runSheet(lines, table));
      if (!fingers?.change) continue;
      changed += 1;
      const next = linesOf(rounded(pair, fingers));
      expect(countStatements(next), path).toMatchObject({ tooMany: [], left: [], noRange: [] });
    }
    expect(changed).toBeGreaterThan(35);
  });
});
