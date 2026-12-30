// An ideal current source needs at least 0 V across it, in the direction of its current. The circuits are
// sheet files on the synthetic device, whose gate needs 0.668 V at a gm/ID of 8 and an L of 0.5 µm.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import type { DeviceTable } from '../types';
import { lineText, parentSaysWhy, textOf } from './describe';
import { evaluateSheet } from './eval';
import { sweepSheet } from './index';
import { readSheet, type FileSheet } from './file';
import { ota, wired } from './file/circuits.fixtures';
import { file as atTwoConditions } from './file/sized.fixtures';
import { table } from './library.fixtures';
import { pathOfItem, type Item } from './states';
import type { SheetResult } from './types';

const calculated = (f: object, on: DeviceTable = table): SheetResult =>
  evaluateSheet(readSheet(f as FileSheet).lines!, on, undefined, { rangePoint: 'none' });
/** A table with two lengths shows nothing of the error between them. */
const twoLengths = generateDemoDevice({
  lengths: [5e-7, 1e-6],
  vds: { min: 0, max: 1.8, step: 0.2 },
  vsb: { min: 0, max: 0.9, step: 0.3 },
});
const source = (name: string, from: string, to: string, value: unknown, over: object = {}) => ({
  name,
  kind: 'I',
  between: [from, to],
  value,
  ...over,
});
const verdictOf = (res: SheetResult): string | undefined => res.verdict?.verdict;
const checkOf = (res: SheetResult, name: string) =>
  res.checks.find((c) => c.currentSource?.name === name);

/** The reason of the item with this name, line by line, and then its fix. */
const said = (res: SheetResult, name: string): string[] => {
  const item = res.items!.find((i) => i.name === name && i.status === 'failed')!;
  return saidOf(item);
};
const saidOf = (item: Item): string[] => {
  if (item.status !== 'failed') return [];
  const { body, fix } = textOf(item.cause, item);
  return [...body, ...(fix ? [fix] : [])].map((l) => lineText(l).replaceAll('\u00a0', ' '));
};

/** Two diodes in series under a source. */
const stack = (vdd: number, over: object = {}) => ({
  formatVersion: 3,
  title: 'two diodes under a source',
  ports: ['vdd', 'out'],
  imposed: { vdd, out: 0.6 },
  transistors: [
    { ...wired('M1', 'n', 'g1 g1 gnd gnd'), L: 5e-7, gm_id: 8 },
    { ...wired('M2', 'n', 'g2 g2 g1 gnd'), L: 5e-7, gm_id: 8 },
  ],
  elements: [source('iref', 'vdd', 'g2', 2e-5)],
  ...over,
});
/** A source beside the stack, between two nodes with a typed voltage. */
const beside = (from: string, to: string, value: number, over?: object) =>
  calculated(
    stack(1.8, {
      supplies: ['vdd'],
      elements: [...stack(1.8).elements, source('i2', from, to, value, over)],
    }),
  );

/** One diode under a source. */
const diode = (vdd: number, over: object) => ({
  formatVersion: 3,
  title: 'a diode under a source',
  ports: ['vdd'],
  imposed: { vdd },
  transistors: [{ ...wired('M1', 'n', 'g1 g1 gnd gnd'), L: 5e-7, ...over }],
  elements: [source('iref', 'vdd', 'g1', 2e-5)],
});

/** A PMOS follower with a typed width, whose source node is searched for. */
const follower = (input: number, more: readonly object[] = []) => ({
  formatVersion: 3,
  title: 'a follower under a source',
  ports: ['vdd', 'in', 'high'],
  imposed: { vdd: 1.4, in: input, high: 1.38 },
  transistors: [{ ...wired('M1', 'p', 'gnd in s s'), L: 5e-7, W: 1e-5 }],
  elements: [source('ib', 'vdd', 's', 2e-5), ...more],
});

describe('the voltage across an ideal current source', () => {
  it('is a physical limit of the sheet, which the design meets', () => {
    const res = calculated(stack(1.8));
    expect(verdictOf(res)).toBe('compliant');
    const check = checkOf(res, 'iref')!;
    expect(check).toMatchObject({ kind: 'physical', status: 'pass' });
    expect(check.lhsValue).toBeCloseTo(1.8 - res.values['V(g2)'], 9);
  });

  it('leaves the design no operating point below 0 V, and names what needs the voltage', () => {
    const res = calculated(stack(1));
    expect(verdictOf(res)).toBe('no-operating-point');
    expect(said(res, 'voltage across iref')).toEqual([
      'Voltage across iref −470 mV / 0 V, the lowest it can take.',
      'M1 needs a V_GS of 0.668 V, M2 needs a V_GS of 0.802 V and node vdd is at 1 V.',
      'Raise gm/ID of M1 or gm/ID of M2.',
    ]);
    // Node g2 is above the supply for the same reason, which is told once.
    expect(res.items!.filter((i) => i.status === 'failed')).toHaveLength(1);
  });

  it('names only a quantity that takes the two voltages of the source apart', () => {
    const hintOf = (f: object): string | undefined =>
      said(calculated(f), 'voltage across iref').find((l) => l.startsWith('Raise'));
    /** A source from one diode to another one that needs a higher voltage. */
    const between = (gm_id: unknown) => ({
      ...diode(1.8, { gm_id: 12 }),
      transistors: [
        { ...wired('M1', 'n', 'g1 g1 gnd gnd'), L: 5e-7, gm_id: 12 },
        { ...wired('M2', 'n', 'g2 g2 gnd gnd'), L: 5e-7, gm_id },
      ],
      elements: [source('i1', 'vdd', 'g1', 4e-5), source('iref', 'g1', 'g2', 2e-5)],
    });
    expect(hintOf(between(6))).toBe('Raise gm/ID of M2.');
    // A change of this gm/ID moves both ends of the source.
    expect(hintOf(between('M1.gm_id/2'))).toBeUndefined();
    // A larger gm/ID of M1 makes V_GS of M2 smaller only where the two go the same way.
    const [M1, M2] = stack(1).transistors;
    const with2 = (gm_id: unknown) => stack(1, { transistors: [M1, { ...M2, gm_id }] });
    expect(hintOf(with2('M1.gm_id'))).toBe('Raise gm/ID of M1 or gm/ID of M2.');
    expect(hintOf(with2('16 - M1.gm_id'))).toBeUndefined();
  });

  it('counts in the direction of the current, also where the current is negative', () => {
    const at = (from: string, to: string, value: number) => {
      const res = beside(from, to, value);
      return [verdictOf(res), checkOf(res, 'i2')?.status];
    };
    expect(at('vdd', 'out', 1e-5)).toEqual(['compliant', 'pass']);
    expect(at('out', 'vdd', 1e-5)).toEqual(['no-operating-point', 'fail']);
    expect(at('vdd', 'out', -1e-5)).toEqual(['no-operating-point', 'fail']);
    expect(at('out', 'vdd', -1e-5)).toEqual(['compliant', 'pass']);
    expect(said(beside('vdd', 'out', -1e-5), 'voltage across i2')[1]).toBe(
      'Its current is −10 µA, so it flows the other way.',
    );
  });

  it('says nothing about a source without a current', () => {
    const res = beside('out', 'vdd', 0);
    expect(verdictOf(res)).toBe('compliant');
    expect(checkOf(res, 'i2')).toBeUndefined();
  });

  it('is 0 V where the two nodes are at one voltage, whatever the rounding leaves', () => {
    // 1.2 less 0.9 less 0.3 leaves −5.6e-17 V.
    const V = (name: string, value: number) => ({ name, owner: 'choice', value, unit: 'V' });
    const res = calculated(
      stack(1.8, {
        ports: ['vdd', 'out', 'low'],
        params: [V('Va', 1.2), V('Vb', 0.9), V('Vc', 0.3)],
        imposed: { vdd: 1.8, out: 'Va - Vb - Vc', low: 0 },
        elements: [...stack(1.8).elements, source('i2', 'out', 'low', 1e-5)],
      }),
    );
    expect(res.values['V(out)']).toBeLessThan(0);
    expect(checkOf(res, 'i2')!.status).toBe('pass');
    expect(verdictOf(res)).toBe('compliant');
  });

  it('leaves the load of a test bench only the range between ground and the supply', () => {
    // The load takes its current to the supply, which stands for a part outside the circuit.
    const load = beside('out', 'vdd', 1e-5, { testbench: true });
    expect(checkOf(load, 'i2')!.status).toBe('pass');
    expect(verdictOf(load)).toBe('compliant');
  });

  it('limits a test bench source only by the supplies that the sheet names', () => {
    // The input is at 0.3 V and the gate at 0.67 V. Nothing in the sheet says what the source can reach.
    const mirror = (more: object) =>
      calculated({
        ...diode(0.3, { gm_id: 8 }),
        elements: [source('iref', 'gnd', 'g1', 2e-5, { testbench: true })],
        ...more,
      });
    expect(verdictOf(mirror({}))).toBe('compliant');
    expect(verdictOf(mirror({ supplies: [] }))).toBe('compliant');
    // The body of a p-channel transistor suggests a supply, and this is a guess.
    const p = { ...wired('M2', 'p', 'gnd vdd vdd vdd'), L: 5e-7, W: 1e-6 };
    const transistors = [...diode(0.3, { gm_id: 8 }).transistors, p];
    expect(verdictOf(mirror({ transistors }))).toBe('compliant');
    const withSupply = mirror({ supplies: ['vdd'] });
    expect(verdictOf(withSupply)).toBe('no-operating-point');
    // The limit is the range of the node and not the voltage across the source.
    expect(said(withSupply, 'voltage across iref')).toEqual([
      'V(g1) = 0.668 V, but node g1 can take only 0 V to 0.3 V.',
      'M1 needs a V_GS of 0.668 V.',
      'Raise gm/ID of M1.',
    ]);
  });

  it('is in a sweep only where it has a limit', () => {
    const swept = (supplies: readonly string[]) => {
      const params = [{ name: 'gmid', owner: 'choice', value: 8, range: { min: 8, max: 12 } }];
      const elements = [source('iref', 'gnd', 'g1', 2e-5, { testbench: true })];
      const f = { ...diode(1.8, { gm_id: 'gmid' }), supplies, params, elements };
      return sweepSheet(readSheet(f as unknown as FileSheet).lines!, 'gmid', table, 3).checks;
    };
    expect(swept(['vdd']).map(({ id }) => id)).toEqual(['voltage across iref']);
    expect(swept([])).toEqual([]);
  });

  it('lets a test bench source take a node down to a negative supply', () => {
    // The gate of the PMOS diode is at about −0.7 V, and the bodies of the NMOS are at −0.9 V.
    const res = calculated({
      formatVersion: 3,
      title: 'a diode under ground',
      ports: ['vss', 'out'],
      supplies: ['vss'],
      imposed: { vss: -0.9, out: -0.3 },
      transistors: [
        { ...wired('M1', 'p', 'g1 g1 gnd gnd'), L: 5e-7, gm_id: 8 },
        { ...wired('M2', 'n', 'out out vss vss'), L: 5e-7, W: 1e-6 },
      ],
      elements: [source('iref', 'g1', 'gnd', 2e-5, { testbench: true })],
    });
    expect(checkOf(res, 'iref')).toMatchObject({ status: 'pass' });
    expect(res.values['V(g1)']).toBeLessThan(-0.5);
  });

  it('is checked in a block too, and the reason names the block', () => {
    const { title, ...cell } = stack(1);
    const res = calculated({
      formatVersion: 3,
      title: 'a sheet with a bias block',
      ports: ['vdd', 'out'],
      imposed: { vdd: 1, out: 0.6 },
      blocks: [{ name: 'bias', ref: 'cell', ports: { vdd: 'vdd', out: 'out' } }],
      sheets: [{ name: 'cell', sheet: { ...cell, title } }],
    });
    expect(verdictOf(res)).toBe('no-operating-point');
    const [first, second] = said(res, 'voltage across iref');
    expect(first).toBe('Voltage across bias.iref −470 mV / 0 V, the lowest it can take.');
    expect(second).toMatch(
      /^bias\.M1 needs a V_GS of 0\.668 V, .* and node bias\.vdd is at 1 V\.$/,
    );
    // The sheet above gives the whole reason, because a block of a sheet file has no place of its own for it.
    expect(res.verdict!.failed.map((f) => parentSaysWhy(f))).toEqual([true]);
  });

  it('names the first copy of a block, whose typed value sets the sizes of the second one', () => {
    const { ports: _, imposed: __, ...cell } = diode(1.4, { gm_id: 8 });
    const res = calculated({
      formatVersion: 3,
      title: 'two copies of a bias block',
      ports: ['a', 'b'],
      imposed: { a: 1.4, b: 0.4 },
      blocks: [
        { name: 'x1', ref: 'cell', ports: { vdd: 'a' } },
        { name: 'x2', placed: 'x1', ports: { vdd: 'b' } },
      ],
      sheets: [{ name: 'cell', sheet: { ...cell, ports: ['vdd'], imposed: {} } }],
    });
    expect(said(res, 'voltage across iref').slice(1)).toEqual([
      'x2.M1 needs a V_GS of 0.668 V and node x2.vdd is at 0.4 V.',
      'Raise gm/ID of x1.M1.',
    ]);
  });

  it('is not checked where nothing gives the voltage of a node, and a warning says so', () => {
    const { imposed: _, ...open } = diode(1.8, { gm_id: 8 });
    const res = calculated(open);
    expect(res.checks.filter((c) => c.currentSource)).toEqual([]);
    expect(res.warnings.filter((w) => w.rule === 'sheet-source-voltage')).toEqual([
      expect.objectContaining({
        severity: 'warning',
        message: 'V(vdd) has no value, so the voltage across iref is not checked',
      }),
    ]);
  });

  it('is borderline where it misses by less than the error of the table', () => {
    // An L between two stored lengths, so the V_GS of 0.6655 V is read with an error of 10 mV.
    const between = { gm_id: 8.1, L: 5.3e-7 };
    const at = (vdd: number): SheetResult => calculated(diode(vdd, between));
    expect(verdictOf(at(0.6654))).toBe('borderline');
    expect(said(at(0.6654), 'voltage across iref')).toEqual([
      'Voltage across iref −68 µV / 0 V ± 10 mV, the lowest it can take.',
      'M1 needs a V_GS of 0.665 V and node vdd is at 0.665 V.',
      'Simulate M1 at L = 530 nm to find out.',
    ]);
    // A larger miss is a proof, and it names what to change.
    expect(verdictOf(at(0.6))).toBe('no-operating-point');
    expect(said(at(0.6), 'voltage across iref').at(-1)).toBe('Raise gm/ID of M1.');
  });

  it('is borderline where the error of the table can turn its current round', () => {
    // The current is the difference of two currents that are read between two stored lengths.
    const at = (W: number, [L1, L2] = [7e-7, 1.4e-6]): SheetResult =>
      calculated({
        formatVersion: 3,
        title: 'a source with the difference of two currents',
        ports: ['vdd', 'g', 'x', 'y'],
        imposed: { vdd: 1.2, g: 0.7, x: 0.9, y: 0.8 },
        transistors: [
          { ...wired('M1', 'n', 'vdd g gnd gnd'), L: L1, W: 1e-5 },
          { ...wired('M2', 'n', 'vdd g gnd gnd'), L: L2, W },
        ],
        elements: [source('i1', 'x', 'y', 'M1.id - M2.id')],
      });
    const { M1__id: one, M2__id: two } = at(2e-5).values;
    const equal = (2e-5 * one) / two;
    expect(verdictOf(at(equal * 0.999))).toBe('compliant');
    const turned = at(equal * 1.001);
    expect(verdictOf(turned)).toBe('borderline');
    expect(said(turned, 'voltage across i1')).toEqual([
      'The source i1 would need less than 0 V across it.',
      'Node y is at 0.8 V and node x is at 0.9 V.',
      'The current of i1 is −306 nA, and the error of the tables there is up to 373 µA.',
      'So the current can flow in either direction.',
      'Simulate M1 at L = 700 nm to find out.',
    ]);
    // A larger current, and one at stored lengths, has only one direction.
    expect(verdictOf(at(equal * 20))).toBe('no-operating-point');
    expect(verdictOf(at(equal * 1.5, [5e-7, 1e-6]))).toBe('no-operating-point');
  });

  it('leaves a node without a solution borderline where the error of the table can turn it round', () => {
    // A transistor takes the difference of two currents. It can take less than that at any drain voltage.
    const at = ([L1, L2]: readonly number[]): SheetResult =>
      calculated({
        formatVersion: 3,
        title: 'a transistor that takes the difference of two currents',
        ports: ['vdd', 'g', 'in'],
        imposed: { vdd: 1.2, g: 0.7, in: 0.5 },
        transistors: [
          { ...wired('M1', 'n', 'vdd g gnd gnd'), L: L1, W: 1e-5 },
          { ...wired('M2', 'n', 'vdd g gnd gnd'), L: L2, W: 1e-5 },
          { ...wired('M3', 'n', 'a in gnd gnd'), L: 5e-7, W: 1e-6, region: 'none' },
        ],
        elements: [source('i1', 'vdd', 'a', 'M1.id - M2.id')],
      });
    const between = at([7e-7, 1.4e-6]);
    expect(verdictOf(between)).toBe('borderline');
    expect(said(between, 'V(a)')).toContain(
      'The error of the tables there is up to a factor of 2.61.',
    );
    // At stored lengths, the source holds the node below vdd, and no voltage there is a solution.
    expect(verdictOf(at([5e-7, 1e-6]))).toBe('no-operating-point');
  });

  it('is non-compliant, and no proof, where the error of the table is not known', () => {
    const res = calculated(diode(0.4, { gm_id: 8, L: 7e-7 }), twoLengths);
    expect(checkOf(res, 'iref')!.status).toBe('fail');
    expect(verdictOf(res)).toBe('non-compliant');
  });

  it('does not decide the verdict of a sheet with a statement too many', () => {
    const res = calculated(stack(1, { required: { 'V(g2)': 0.9 } }));
    expect(verdictOf(res)).toBe('undetermined');
  });

  it('leaves a sized design no operating point at another condition', () => {
    // The second condition has less current at each voltage, so the diode needs a larger V_GS.
    const [tt, ss] = atTwoConditions(diode(0.68, { gm_id: 8 }) as unknown as FileSheet);
    expect(tt.checks.find((c) => c.currentSource)!.status).toBe('pass');
    expect(ss.checks.find((c) => c.currentSource)!.status).toBe('fail');
    expect(ss.verdict?.verdict).toBe('no-operating-point');
    expect(ss.verdict?.failed.map(({ cause }) => cause.kind)).toEqual(['fails']);
  });
});

describe('a node that only a current source keeps below a supply', () => {
  it('leaves the design no operating point where the search has only one root', () => {
    // The follower has its node at 1.34 V, and i2 takes current from there to a node at 1.38 V.
    const res = calculated(follower(0.9, [source('i2', 's', 'high', 1e-6)]));
    expect(checkOf(res, 'ib')!.status).toBe('pass');
    expect(checkOf(res, 'i2')!.status).toBe('fail');
    expect(verdictOf(res)).toBe('no-operating-point');
  });

  it('makes the sheet non-compliant where a value behind it can have a second root', () => {
    // The gate can be at 0.8 V or at 0.9 V.
    const { imposed, ...rest } = follower(0.9, [source('i2', 's', 'high', 1e-6)]);
    const res = calculated({
      ...rest,
      imposed: { ...imposed, in: 'find' },
      required: { '(V(in) - 0.8)*(V(in) - 0.9)': 0 },
    });
    expect(checkOf(res, 'i2')!.status).toBe('fail');
    expect(verdictOf(res)).toBe('non-compliant');
  });

  const search = (res: SheetResult) => res.items!.find((i) => i.kind === 'search')!;

  it('has no voltage past the supply, so the sheet has no operating point', () => {
    expect(verdictOf(calculated(follower(0.9)))).toBe('compliant');
    const res = calculated(follower(1.2));
    expect(verdictOf(res)).toBe('no-operating-point');
    expect(said(res, 'V(s)')).toEqual([
      'V_GS of M1 200 mV / 440 mV −240 mV at V(s) = 1.4 V.',
      'A lower V(s) leaves less V_GS for M1, and the source ib needs at least 0 V.',
      'Raise W of M1 or lower V(in).',
    ]);
    // The warning of the sheet has the same values.
    const warning = res.warnings.find((w) => w.rule === 'sheet-solve')!;
    expect(warning.message.replaceAll('\u00a0', ' ')).toContain(
      'V_GS of M1 200 mV / 440 mV −240 mV at V(s) = 1.4 V.',
    );
  });

  it('is proved for a pair of nodes that are searched for together', () => {
    // V(tail) and V(out) depend on each other. V(tail) would have to be below ground, where the source would
    // have less than 0 V across it.
    const pair = (input: number) =>
      calculated(
        ota({
          ports: ['vdd', 'inp', 'inn'],
          imposed: { vdd: 1.4, inp: input, inn: input },
          transistors: ota()
            .transistors!.filter(({ name }) => name !== 'M5')
            .map((t) =>
              t.name === 'M1' ? { ...wired('M1', 'n', 'x inp tail gnd'), L: 5e-7, W: 1e-5 } : t,
            ),
          elements: [source('itail', 'tail', 'gnd', 2e-5)],
        }),
      );
    expect(verdictOf(pair(0.45))).toBe('compliant');
    expect(verdictOf(pair(0.4))).toBe('no-operating-point');
  });

  it('is not said of a source that holds the other end of the range', () => {
    // The drain of M1 is at 0.5 V, so V(s) would have to be above it. The source holds the lower end.
    const high = {
      ...follower(0),
      imposed: { vdd: 1.4, in: 1.4, high: 0.5 },
      ports: ['vdd', 'in', 'high'],
      transistors: [{ ...wired('M1', 'n', 'high in s s'), L: 5e-7, W: 1e-5 }],
      elements: [source('ib', 's', 'gnd', 2e-5)],
    };
    const item = search(calculated(high));
    expect(item.status).toBe('failed');
    if (item.status === 'failed')
      expect(textOf(item.cause, item).body.map(lineText).join(' ')).not.toMatch(/source ib/);
  });
});

describe('a node whose voltage follows from other values', () => {
  /** Two NMOS followers under a supply of 0.9 V, each with its current into a source. */
  const followers = (over: object) =>
    calculated({
      formatVersion: 3,
      title: 'two followers',
      ports: ['vdd', 'in1', 'in2'],
      imposed: { vdd: 0.9, in1: 'find', in2: 'find' },
      transistors: [
        { ...wired('M1', 'n', 'vdd in1 a gnd'), L: 5e-7, W: 1e-5 },
        { ...wired('M2', 'n', 'vdd in2 b gnd'), L: 5e-7, W: 1e-5 },
      ],
      elements: [source('I1', 'a', 'gnd', 2e-5), source('I2', 'b', 'gnd', 2e-5)],
      ...over,
    });

  it('makes the design non-compliant where a required voltage is outside the range of its node', () => {
    const res = followers({ required: { 'V(a)': 2, 'V(b)': 0.3 } });
    expect(verdictOf(res)).toBe('non-compliant');
    expect(said(res, 'V(a)')).toEqual([
      'V(a) 2 V / 900 mV, the highest it can take.',
      'The sheet sets V(a) too high for the circuit.',
    ]);
  });

  it('is found also where two relations give the voltage together', () => {
    // V(a) + 0.5*V(b) = 3 V and 2*V(b) = 0.2 V + 0.4*V(a) give V(a) = 2.68 V.
    const res = followers({
      equations: [
        { name: 'p', expr: 'V(a) + 0.5*V(b)', unit: 'V' },
        { name: 'q', expr: '2*V(b)', unit: 'V' },
      ],
      required: { p: 3, q: '0.2 + 0.4*V(a)' },
    });
    expect(verdictOf(res)).toBe('non-compliant');
    expect(said(res, 'V(a)')).toEqual([
      'V(a) 2.68 V / 900 mV, the highest it can take.',
      'The sheet sets V(a) too high for the circuit.',
    ]);
  });

  it('holds for a PMOS, whose source has to be the higher node', () => {
    const at = (s: number) =>
      calculated({
        formatVersion: 3,
        title: 'a PMOS follower',
        ports: ['vdd', 'in', 'd'],
        imposed: { vdd: 0.9, in: 'find', d: 0.5 },
        transistors: [{ ...wired('M1', 'p', 'd in s vdd'), L: 5e-7, W: 1e-5 }],
        elements: [source('ib', 'vdd', 's', 2e-5)],
        required: { 'V(s)': s },
      });
    expect(verdictOf(at(0.8))).toBe('compliant');
    expect(verdictOf(at(0.3))).toBe('non-compliant');
    expect(said(at(0.3), 'V(s)')).toEqual([
      'V(s) 300 mV / 500 mV, the lowest it can take.',
      'The sheet sets V(s) too low for the circuit.',
    ]);
  });

  it('is compared with the next node whose voltage is known', () => {
    // The mirror load leaves too little for node x. It is above the tail, which has no value here, and the tail
    // is above ground.
    const res = calculated(ota({ imposed: { vdd: 0.6, inp: 0.9, inn: 0.9, vb: 'find' } }));
    expect(verdictOf(res)).toBe('no-operating-point');
    expect(said(res, 'V(x)')).toEqual([
      'V(x) −21.1 mV / 0 V, the lowest it can take.',
      'V(vdd) and V_GS of M3 take V(x) too low for the circuit.',
      'Raise gm/ID of M3.',
    ]);
    expect(res.values['V(tail)']).toBeUndefined();
  });

  it('names the gm/ID of each transistor of a stack that a resistor feeds', () => {
    /** The two diodes set V(g2), and the resistor gives the current that follows from it. */
    const fed = (M1: number, M2: number) => {
      const f = stack(1.2);
      const [m1, m2] = f.transistors;
      return calculated({
        ...f,
        transistors: [
          { ...m1, gm_id: M1 },
          { ...m2, gm_id: M2 },
        ],
        elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'g2'], value: 2e4 }],
      });
    };
    const needs = (res: SheetResult) => Number(/V\(g2\) (\S+) V/.exec(said(res, 'V(g2)')[0])![1]);
    const res = fed(8, 8);
    expect(verdictOf(res)).toBe('no-operating-point');
    expect(said(res, 'V(g2)').at(-1)).toBe('Raise gm/ID of M1 or gm/ID of M2.');
    // Each of the two changes lowers what the stack needs.
    expect(needs(fed(9, 8))).toBeLessThan(needs(res));
    expect(needs(fed(8, 9))).toBeLessThan(needs(res));
  });

  it('names one end where the supply is below what the node needs at least', () => {
    // Node x is above V_GS of M1 and below the supply, which leaves nothing.
    const res = calculated({
      formatVersion: 3,
      title: 'a cascode under a low supply',
      ports: ['vdd', 'in', 'up'],
      imposed: { vdd: 0.6, in: 'find', up: 'find' },
      transistors: [
        { ...wired('M1', 'n', 'a a gnd gnd'), L: 5e-7, gm_id: 8 },
        { ...wired('M2', 'n', 'x in a gnd'), L: 5e-7, W: 1e-5 },
        { ...wired('M3', 'p', 'x up vdd vdd'), L: 5e-7, W: 1e-5, id: 2e-5 },
      ],
      elements: [],
      required: { 'V(x)': 0.9 },
    });
    expect(said(res, 'V(x)')[0]).toBe('V(x) 900 mV / 600 mV, the highest it can take.');
  });

  it('is not proved where it misses by less than the error of the table', () => {
    const stage = (vdd: number, on?: DeviceTable) =>
      calculated(
        {
          formatVersion: 3,
          title: 'an amplifier with a diode load',
          ports: ['vdd', 'in'],
          imposed: { vdd, in: 'find' },
          transistors: [
            { ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, W: 1e-5 },
            { ...wired('M2', 'p', 'out out vdd vdd'), L: 5.3e-7, gm_id: 8.1, id: 1e-5 },
          ],
          elements: [],
        },
        on,
      );
    // V_GS of M2 is 0.6655 V, read between two stored lengths with an error of 10 mV.
    expect(verdictOf(stage(0.6))).toBe('no-operating-point');
    expect(said(stage(0.6), 'V(out)').at(-1)).toBe('Raise gm/ID of M2.');
    expect(verdictOf(stage(0.66))).toBe('undetermined');
    expect(said(stage(0.66), 'V(out)')).toEqual([
      'V(out) −5.47 mV / 0 V −5.5 mV ± 10 mV, the lowest it can take.',
      'V(vdd) and V_GS of M2 take V(out) too low for the circuit.',
      'Simulate M2 at L = 530 nm to find out.',
    ]);
    // Without an error nothing is proved, whatever the miss.
    expect(verdictOf(stage(0.4, twoLengths))).toBe('undetermined');
  });

  it('is compared with every node that keeps it in its range', () => {
    // Current only leaves node d, so it is below the higher one of nodes a and b. V(a) = 0.6681 V is exact, and
    // V(b) = 0.6655 V is read between two stored lengths with an error of 7.6 mV.
    const between = (d: number) =>
      calculated({
        formatVersion: 3,
        title: 'a node between two diodes',
        ports: ['vdd', 'in'],
        imposed: { vdd: 1.2, in: 'find' },
        transistors: [
          { ...wired('M1', 'n', 'a a gnd gnd'), L: 5e-7, gm_id: 8 },
          { ...wired('M2', 'n', 'b b gnd gnd'), L: 5.3e-7, gm_id: 8.1 },
          { ...wired('M3', 'n', 'd in gnd gnd'), L: 5e-7, W: 1e-5 },
        ],
        elements: [
          source('I1', 'vdd', 'a', 2e-5),
          source('I2', 'vdd', 'b', 2e-5),
          { name: 'R1', kind: 'R', between: ['d', 'a'], value: 1e4 },
          { name: 'R2', kind: 'R', between: ['d', 'b'], value: 1e4 },
        ],
        required: { 'V(d)': d },
      });
    expect(verdictOf(between(0.6))).toBe('compliant');
    expect(verdictOf(between(0.68))).toBe('no-operating-point');
    expect(verdictOf(between(0.672))).toBe('undetermined');
    expect(said(between(0.672), 'V(d)')).toEqual([
      'V(d) 672 mV / 668 mV +3.9 mV ± 7.6 mV, the highest it can take.',
      'The sheet sets V(d) too high for the circuit.',
      'Simulate M2 at L = 530 nm to find out.',
    ]);
  });

  it('is not proved where the accuracy of a search can move it that far', () => {
    // V(b) follows from the V_GS of M3, whose current is the difference of two almost equal currents.
    const res = calculated({
      formatVersion: 3,
      title: 'a node behind a current close to zero',
      params: [
        { name: 'W1', owner: 'choice', value: 'find', unit: 'm', range: { min: 1e-6, max: 1e-3 } },
      ],
      imposed: { vdd: 1.8 },
      transistors: [
        { ...wired('M1', 'n', 'a b gnd gnd'), L: 5e-7, W: 'W1', region: 'none' },
        { ...wired('M3', 'n', 'd c gnd gnd'), L: 5e-7, W: 5e-6, region: 'none' },
      ],
      elements: [
        { name: 'R1', kind: 'R', between: ['a', 'vdd'], value: 4e10 },
        { name: 'R2', kind: 'R', between: ['b', 'a'], value: 4e5 },
        { name: 'R3', kind: 'R', between: ['c', 'a'], value: 1.2 },
        { name: 'R4', kind: 'R', between: ['d', 'a'], value: 1.8 },
        { name: 'R5', kind: 'R', between: ['b', 'c'], value: 5e10 },
        { name: 'R6', kind: 'R', between: ['d', 'gnd'], value: 3.4e3 },
        // Without it, no current would reach the gates.
        { name: 'R7', kind: 'R', between: ['b', 'gnd'], value: 1e11 },
      ],
      required: { 'V(d)': 1e-7 },
    });
    expect(res.values['V(b)']).toBeLessThan(-1e-5);
    expect(res.items!.some((i) => i.name === 'V(b)' && i.status === 'failed')).toBe(false);
    expect(verdictOf(res)).toBe('undetermined');
  });
});

describe('a transistor between two typed voltages', () => {
  it('leaves the design no operating point where they would turn its current round', () => {
    const res = calculated({
      formatVersion: 3,
      title: 'a transistor turned round',
      ports: ['d', 'g', 's'],
      imposed: { d: 0.5, g: 1.6, s: 0.8 },
      transistors: [{ ...wired('M1', 'n', 'd g s gnd'), L: 5e-7, id: 1e-5 }],
      elements: [],
    });
    expect(verdictOf(res)).toBe('no-operating-point');
    const item = res.items!.find((i) => pathOfItem(i) === 'M1' && i.status === 'failed')!;
    expect(saidOf(item)).toEqual([
      'V(d) = 0.5 V and V(s) = 0.8 V contradict each other, because M1 would need a V_DS of −0.3 V.',
      'Change one of the two, or swap the drain and the source of M1.',
    ]);
  });

  describe.each([
    ['its magnitudes', table, '−0.15 V'],
    ['its negative voltages', signedMirrorDemo(table), '+0.15 V'],
  ])('of a p-channel transistor whose table holds %s', (_, on, vds) => {
    /** The transistor between a supply and a voltage at its drain, with its gate at `gate`. */
    const res = (drain: number, gate: Partial<FileSheet> = { imposed: { g: 0.3 } }): SheetResult =>
      calculated(
        {
          formatVersion: 3,
          title: 'a p-channel transistor',
          ports: ['d', 's'],
          transistors: [{ ...wired('M1', 'p', 'd g s s'), L: 5e-7, id: 1e-5 }],
          elements: [],
          ...gate,
          imposed: { d: drain, s: 1.2, ...gate.imposed },
        },
        on,
      );
    const said = (r: SheetResult): string[] =>
      r.items!.filter((i) => pathOfItem(i) === 'M1' && i.status === 'failed').flatMap(saidOf);

    it('is no contradiction where the current runs from the source to the drain', () => {
      expect(verdictOf(res(0.6))).toBe('compliant');
      expect(said(res(0.6))).toEqual([]);
    });

    it('is no contradiction either while the gate voltage is open', () => {
      const open = res(0.6, {
        params: [{ name: 'q', owner: 'choice', unit: 'Ohm' }],
        elements: [
          { name: 'R1', kind: 'R', between: ['g', 's'], value: 1e6 },
          { name: 'R2', kind: 'R', between: ['g', 'gnd'], value: 'q' },
        ],
      });
      expect(verdictOf(open)).toBe('undetermined');
    });

    it('is one where the current would run from the drain to the source', () => {
      expect(verdictOf(res(1.35))).toBe('no-operating-point');
      expect(said(res(1.35))).toEqual([
        `V(s) = 1.2 V and V(d) = 1.35 V contradict each other, because M1 would need a V_DS of ${vds}.`,
        'Change one of the two, or swap the drain and the source of M1.',
      ]);
    });
  });
});
