// The hint after a search that is shown to have no solution. It names a change that the designer can make, so each
// test makes that change and calculates the design again.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../../demo';
import type { DeviceTable } from '../../types';
import { evaluateSheet, textOf } from '..';
import { table } from '../library.fixtures';
import { ota, wired } from './circuits.fixtures';
import { linesOfFile, sought } from './file.fixtures';
import type { FileSheet } from './form';

/** The same transistor, with a table that ends at a V_DS of 0.6 V. */
const short = generateDemoDevice({
  lengths: [1.8e-7, 5e-7, 1e-6, 2e-6],
  vds: { min: 0, max: 0.6, step: 0.1 },
  vsb: { min: 0, max: 0.9, step: 0.3 },
});

const missOf = (file: object, name: string, on: DeviceTable = table) => {
  const res = evaluateSheet(linesOfFile(file as FileSheet), on, undefined, { rangePoint: 'none' });
  const item = res.items!.find((i) => i.kind === 'search' && i.name === name)!;
  return item.status === 'failed'
    ? { kind: item.cause.kind, ...textOf(item.cause, item) }
    : undefined;
};

const source = (from: string, to: string, value: number) => [
  { name: 'ib', kind: 'I', between: [from, to], value },
];
const VDD = { name: 'VDD', owner: 'choice', value: 1.4, unit: 'V' };
type Numbers = Readonly<Record<string, number | string>>;
/** A circuit of one transistor with these numbers, under a supply of 1.4 V. The input is a number or a text. */
const circuit = (type: 'n' | 'p', nodes: string, { input, ...m1 }: Numbers, elements: object) => ({
  formatVersion: 3,
  title: 'one transistor on an ideal current source',
  params: [VDD],
  ports: ['vdd', 'in'],
  imposed: { vdd: 'VDD', in: input },
  transistors: [{ ...wired('M1', type, nodes), L: 5e-7, ...m1 }],
  elements,
});
const follower = (m1: Numbers) =>
  circuit('n', 'vdd in s gnd', { input: 0.35, ...m1 }, source('s', 'gnd', 2e-5));
const pFollower = (m1: Numbers) =>
  circuit('p', 'gnd in s s', { input: 1, ...m1 }, source('vdd', 's', 2e-5));
const stage = (m1: Numbers) =>
  circuit('n', 'out in gnd gnd', { input: 0.7, ...m1 }, source('vdd', 'out', 3e-4));
const pair = ({ input = 0.35, gm_id = 15 }: Numbers) =>
  ota({
    imposed: { vdd: 1.8, inp: input, inn: input, vb: 'find' },
    transistors: ota().transistors!.map((t) => (t.name === 'M1' ? { ...t, gm_id } : t)),
  });

interface Case {
  readonly circuit: string;
  readonly of: (typed: Numbers) => object;
  readonly typed: Numbers;
  readonly node: string;
  readonly hint: string;
  /** Changes of the kinds that the hint names. */
  readonly changes: readonly Numbers[];
}
const cases: readonly Case[] = [
  {
    circuit: 'an n-channel follower with a typed gm/ID',
    of: follower,
    typed: { gm_id: 12 },
    node: 'V(s)',
    hint: 'Raise V(in) or gm/ID of M1.',
    changes: [{ input: 0.6 }, { gm_id: 28 }],
  },
  {
    circuit: 'an n-channel follower with a typed W',
    of: follower,
    typed: { W: 2e-6 },
    node: 'V(s)',
    hint: 'Raise V(in) or W of M1.',
    changes: [{ input: 0.6 }, { W: 2e-3 }],
  },
  {
    circuit: 'a p-channel follower with a typed gm/ID',
    of: pFollower,
    typed: { gm_id: 10 },
    node: 'V(s)',
    hint: 'Raise gm/ID of M1 or lower V(in).',
    changes: [{ input: 0.7 }, { gm_id: 28 }],
  },
  {
    circuit: 'a stage that carries less than its source',
    of: stage,
    typed: { W: 2e-6 },
    node: 'V(out)',
    hint: 'Raise W of M1.',
    changes: [{ W: 8.5e-6 }],
  },
  {
    circuit: 'a stage with a typed W and gm/ID that carries less than its source',
    of: stage,
    typed: { W: 2e-6, gm_id: 8, input: 'find' },
    node: 'V(out)',
    hint: 'Raise W of M1.',
    changes: [{ W: 8.5e-6 }],
  },
];

describe('the hint after a search without a solution', () => {
  it.each<Case>([
    ...cases,
    {
      circuit: 'a differential pair on its tail',
      of: pair,
      typed: {},
      node: 'V(tail)',
      hint: 'Raise V(inp) or gm/ID of M1.',
      changes: [{ input: 0.6 }, { gm_id: 28 }],
    },
  ])('names what removes the miss of $circuit', ({ of, typed, node, hint, changes }) => {
    expect(missOf(of(typed), node)).toMatchObject({ kind: 'no-solution', fixText: hint });
    for (const change of changes)
      expect(missOf(of({ ...typed, ...change }), node), JSON.stringify(change)).toBeUndefined();
  });

  it.each(cases)('is absent without a proof, for $circuit', ({ of, typed, node }) => {
    // The table ends before the V_DS that the search needs.
    const miss = missOf(of(typed), node, short)!;
    expect(miss.kind).toBe('no-crossing');
    expect(miss.fixText ?? '').not.toMatch(/Raise|Lower/);
  });

  it('leaves out an input that the supply moves too', () => {
    // The supply is the end of the range, so the two move together and the miss stays.
    const typed = { gm_id: 10, input: 'VDD - 0.2' };
    const hint = 'Raise gm/ID of M1.';
    expect(missOf(pFollower(typed), 'V(s)')).toMatchObject({ kind: 'no-solution', fixText: hint });
  });

  it('leaves out an input that another typed voltage reads', () => {
    // The drain follows the gate, so a lower input takes the end of the range down with it.
    const at = (input: number, drain: number | string) => ({
      ...circuit('n', 'x in s gnd', { input, gm_id: 20 }, source('s', 'gnd', 2e-5)),
      ports: ['vdd', 'in', 'x'],
      imposed: { vdd: 'VDD', in: input, x: drain },
    });
    expect(missOf(at(1.3, 0.3), 'V(s)')).toMatchObject({ fixText: 'Lower V(in) or gm/ID of M1.' });
    expect(missOf(at(1.3, 'V(in) - 1'), 'V(s)')).toMatchObject({ fixText: 'Lower gm/ID of M1.' });
  });

  it.each([
    ['gm', { gm: 1e-4 }],
    ['gds', { gds: 1e-6 }],
  ])('leaves out a W beside a typed %s, because a wider transistor can carry less', (_, other) => {
    const at = { input: 'find', W: 4e-6, ...other };
    const miss = missOf(circuit('n', 'out in gnd gnd', at, source('vdd', 'out', 2e-5)), 'V(out)');
    expect(miss?.kind).toBe('no-solution');
    expect(miss?.fixText).toBeUndefined();
  });

  it.each<[string, Numbers]>([
    ['Raise V(in) or gm/ID of M1.', { gm_id: 12, id: 2e-5 }],
    ['Raise V(in) or gm/ID of M1.', { gm_id: 12, W: 4e-6 }],
    ['Raise V(in) or gm/ID of M1.', { gm_id: 12, gm: 2.4e-4 }],
    ['Raise V(in) or W of M1.', { W: 4e-6, id: 2e-5 }],
    ['Raise V(in) or gm of M1.', { gm: 2.4e-4, id: 2e-5 }],
    // A larger one of the two gives a larger V_GS here.
    ['Raise V(in).', { W: 4e-6, gm: 2.4e-4 }],
  ])('is "%s" for a V_GS that %o sets', (hint, m1) => {
    const file = {
      ...circuit('n', 'vdd in s gnd', { input: 0.35, ...m1 }, []),
      ports: ['vdd', 'in', 'vb'],
      imposed: { vdd: 0.9, in: 0.35, vb: 'find' },
    };
    const below = { ...wired('M2', 'n', 's vb gnd gnd'), L: 5e-7, gm_id: 10 };
    const miss = missOf({ ...file, transistors: [...file.transistors, below] }, 'V(s)');
    expect(miss).toMatchObject({ kind: 'no-solution', fixText: hint });
  });
});

describe('the hint at an end of the operating range', () => {
  /** The circuit with its input at VG, which has to work from a lowest value. The sizes are those at `at`. */
  const ranged = (file: object, at: number, min: number) => {
    const { params } = file as { params: readonly object[] };
    const VG = { name: 'VG', owner: 'spec', value: at, unit: 'V', operatingRange: { min } };
    return { ...file, params: [...params, VG] };
  };
  const missAtEnd = (file: object, name = 'V(s)') => {
    const { rangeEnds = [], designPoint } = evaluateSheet(linesOfFile(file as FileSheet), table);
    expect(designPoint?.verdict).toBe('compliant');
    const item = rangeEnds
      .find(({ verdict }) => verdict?.verdict !== 'compliant')
      ?.items!.find((i) => i.kind === 'search' && i.name === name);
    return item?.status === 'failed'
      ? { kind: item.cause.kind, ...textOf(item.cause, item) }
      : undefined;
  };

  it('names the typed gm/ID and not the fixed W, and no voltage that the range sets', () => {
    const at = (gm_id: number) => ranged(follower({ gm_id, input: 'VG' }), 0.9, 0.45);
    expect(missAtEnd(at(12))).toMatchObject({
      kind: 'no-solution',
      fixText: 'Raise gm/ID of M1.',
    });
    expect(missAtEnd(at(26))).toBeUndefined();
  });

  it('names an input that the range leaves at its typed value', () => {
    // Only the current moves over the range.
    const params = [
      VDD,
      { name: 'IB', owner: 'spec', value: 2e-5, unit: 'A', operatingRange: { max: 3e-4 } },
    ];
    const at = (input: number) => ({
      ...circuit('n', 'vdd in s gnd', { input, W: 2e-6 }, [
        { name: 'ib', kind: 'I', between: ['s', 'gnd'], value: 'IB' },
      ]),
      params,
    });
    expect(missAtEnd(at(0.7))).toMatchObject({
      kind: 'no-solution',
      fixText: 'Raise V(in) or W of M1.',
    });
    expect(missAtEnd(at(0.9))).toBeUndefined();
  });

  it('names a typed gm beside a known current', () => {
    const at = (gm: number) => ranged(follower({ gm, input: 'VG' }), 0.9, 0.45);
    expect(missAtEnd(at(2.4e-4))).toMatchObject({ fixText: 'Raise gm of M1.' });
    expect(missAtEnd(at(5.2e-4))).toBeUndefined();
  });

  it('is absent where the typed gm/ID also sets the current', () => {
    const at = (I: string) => ({
      ...ranged(follower({ gm_id: 'S', input: 'VG' }), 0.9, 0.45),
      elements: [{ name: 'ib', kind: 'I', between: ['s', 'gnd'], value: I }],
    });
    const S = { name: 'S', owner: 'choice', value: 12, unit: '1/V' };
    const withS = (file: { params: readonly object[] }) => ({
      ...file,
      params: [...file.params, S],
    });
    expect(missAtEnd(withS(at('2e-5')))).toMatchObject({ fixText: 'Raise gm/ID of M1.' });
    const miss = missAtEnd(withS(at('2.4e-4/S')))!;
    expect(miss.kind).toBe('no-solution');
    expect(miss.fixText).toBeUndefined();
  });

  it('is absent where a larger gm/ID also moves the voltage that the gate keeps', () => {
    // The tool found the gate voltage at the design point, and the gate keeps it.
    const file = (max: number) => ({
      ...follower({ gm_id: 12, input: 'find' }),
      elements: [{ name: 'ib', kind: 'I', between: ['s', 'gnd'], value: 'IB' }],
      required: { 'V(s)': 0.3 },
      params: [VDD, { name: 'IB', owner: 'spec', value: 2e-5, unit: 'A', operatingRange: { max } }],
    });
    const miss = missAtEnd(file(3e-4))!;
    expect(miss.kind).toBe('no-solution');
    expect(miss.fixText).toBeUndefined();
  });

  it('is absent where a larger gm/ID also moves the length', () => {
    const at = (L: number | string) => ranged(follower({ gm_id: 12, input: 'VG', L }), 0.9, 0.45);
    expect(missAtEnd(at(5e-7))).toMatchObject({ fixText: 'Raise gm/ID of M1.' });
    const { M1__gm, M1__gds } = evaluateSheet(linesOfFile(at(5e-7) as FileSheet), table).values;
    const file = at('L1');
    const miss = missAtEnd({
      ...file,
      params: [...file.params, sought('L1', 1.8e-7, 1e-6, 'm')],
      required: { 'M1.gm/M1.gds': M1__gm / M1__gds },
    })!;
    expect(miss.kind).toBe('no-solution');
    expect(miss.fixText).toBeUndefined();
  });
});
