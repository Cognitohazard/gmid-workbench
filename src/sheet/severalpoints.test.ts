// Which operating point a sheet shows where the known sizes of its circuit give several.

import { describe, expect, it } from 'vitest';
import { groupDevices, runConditions } from '../corners';
import { SLOW, TYPICAL, deviceOf, devices } from '../corners/conditions.fixtures';
import { scaleQuantities, signedMirrorDemo } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { ekvTable } from '../demo/ekv.fixtures';
import { lineText, noPointLine, textOf, type Line } from './describe';
import { evaluateSheet, type EvaluateOptions } from './eval';
import type { FileSheet } from './file';
import { wired } from './file/circuits.fixtures';
import { linesOfFile } from './file/file.fixtures';
import { runSheet } from './index';
import { table } from './library.fixtures';
import { pointsText, type PointsText } from './pointstext';
import type { ListedPoint, SheetResult } from './types';

const n = ekvTable();
const p = signedMirrorDemo(n);
const tables: Readonly<Record<string, typeof n>> = { n, p };
const byName = Object.assign((name: string) => tables[name], {
  byPolarity: (polarity: 'n' | 'p') => [polarity],
});

const linesOf = (file: Partial<FileSheet>) =>
  linesOfFile({ formatVersion: 3, title: 'A circuit', ...file });
const run = (file: Partial<FileSheet>, options?: EvaluateOptions): SheetResult =>
  evaluateSheet(linesOf(file), n, byName, options);

type Region = 'saturation' | 'none';
const sized = (name: string, type: 'n' | 'p', nodes: string, W: number, region: Region) => ({
  ...wired(name, type, nodes),
  L: 5e-7,
  W,
  region,
});
const R = (name: string, a: string, b: string, value: number) => ({
  ...{ name, kind: 'R' as const, value },
  between: [a, b] as [string, string],
});

/** Two transistors, each with its gate on the drain of the other. It has three operating points. */
const latch = (region: Region, more: Partial<FileSheet> = {}, vdd = 1.2): Partial<FileSheet> => ({
  imposed: { vdd },
  transistors: [
    sized('M1', 'n', 'a b gnd gnd', 1e-6, region),
    sized('M2', 'n', 'b a gnd gnd', 1e-6, region),
  ],
  elements: [R('R1', 'vdd', 'a', 5e4), R('R2', 'vdd', 'b', 5e4)],
  ...more,
});
const required = (lhs: string, op: '>=' | '<=', rhs: number, id = 'c1') => ({
  ...{ id, kind: 'critical' as const },
  ...{ lhs, op, rhs },
});
const side = (lhs: string, op: '>=' | '<=', rhs: number): Partial<FileSheet> =>
  latch('none', { checks: [required(lhs, op, rhs)] });

/** That the voltage of each side of a latch is this high. */
const both = (volts: number) => [
  required('V(a)', '>=', volts),
  required('V(b)', '>=', volts, 'c2'),
];
/** Two inverters in a loop. At two of the three operating points only leakage flows. */
const inverters = (more: Partial<FileSheet> = {}): Partial<FileSheet> => ({
  imposed: { vdd: 1.2 },
  transistors: [
    sized('M1', 'n', 'a b gnd gnd', 1e-6, 'none'),
    sized('M2', 'p', 'a b vdd vdd', 1e-6, 'none'),
    sized('M3', 'n', 'b a gnd gnd', 1e-6, 'none'),
    sized('M4', 'p', 'b a vdd vdd', 1e-6, 'none'),
  ],
  ...more,
});

const listedAt = ({ operatingPoints }: Pick<SheetResult, 'operatingPoints'>, node: string) =>
  operatingPoints!.points.map((point) => point.nodes![node]).sort((a, b) => a - b);
/** A text with plain spaces between the numbers and their units. */
const textIn = (line: Line): string => lineText(line).replace(/\u00a0/g, ' ');
const textsOf = (lines: readonly Line[]): string[] => lines.map(textIn);

describe('a circuit with several operating points', () => {
  it('lists each of them, with the voltage of every node', () => {
    const res = run(latch('saturation'));
    const [low, middle, high] = listedAt(res, 'a');
    expect(low).toBeLessThan(0.05);
    expect(middle).toBeCloseTo(0.576, 2);
    expect(high).toBeCloseTo(1.2, 2);
    // The two outer ones are mirrored.
    expect(listedAt(res, 'b')).toEqual([
      expect.closeTo(low, 9),
      expect.closeTo(middle, 9),
      expect.closeTo(high, 9),
    ]);
    for (const { nodes } of res.operatingPoints!.points)
      expect(nodes).toMatchObject({ vdd: 1.2, gnd: 0 });
  });

  // One over some of these resistances is not exact in a computer, so the sum of the currents of a node keeps a
  // rest of about 1e-16.
  it.each([6.8e3, 1.1e4, 2.2e4, 4.3e4])('lists each of them with loads of %d ohms', (ohms) => {
    const transistors = [
      sized('M1', 'n', 'a b gnd gnd', 1e-5, 'none'),
      sized('M2', 'n', 'b a gnd gnd', 1e-5, 'none'),
    ];
    const loads = [R('R1', 'vdd', 'a', ohms), R('R2', 'vdd', 'b', ohms)];
    const res = run({ ...latch('none'), transistors, elements: loads });
    expect(listedAt(res, 'a')).toHaveLength(3);
    expect(res.designPoint!.verdict).toBe('undetermined');
  });

  it.each([
    [4.7e3, 3.3e3],
    [1e4, 1e3],
    [6.8e3, 2.2e3],
    [2.2e4, 3.9e3],
  ])('lists each of them with loads of %d ohms that share one of %d ohms', (own, shared) => {
    const transistors = [
      sized('M1', 'n', 'a b gnd gnd', 2e-5, 'none'),
      sized('M2', 'n', 'b a gnd gnd', 2e-5, 'none'),
    ];
    const loads = [R('R1', 'c', 'a', own), R('R2', 'c', 'b', own)];
    const divider = [R('R3', 'vdd', 'c', shared), R('R4', 'c', 'gnd', 1e6)];
    const res = run({ ...latch('none'), transistors, elements: [...loads, ...divider] });
    expect(listedAt(res, 'a')).toHaveLength(3);
  });

  // The current of a resistor beside a much larger one can be written with a factor that is only rounding.
  it.each([
    [
      'very large resistances',
      ['a b', 'b a'].map((nodes, i) => ({ name: `M${i + 1}`, nodes, W: 1.19e-6 })),
      [
        ['a', 'vdd', 3.53e9],
        ['b', 'a', 2.65e4],
        ['c', 'b', 4.52e3],
        ['c', 'b', 2.86e4],
        ['vdd', 'b', 2.09e5],
        ['c', 'a', 6.3e10],
      ],
    ],
    [
      'resistances from 122 ohms to 5.19 megohms',
      [
        { name: 'M1', nodes: 'a b', W: 3.81e-6 },
        { name: 'M2', nodes: 'b a', W: 3.81e-6 },
        { name: 'M3', nodes: 'd c', W: 3.58e-6 },
      ],
      [
        ['a', 'vdd', 1.67e5],
        ['b', 'a', 1.02e3],
        ['c', 'b', 1.8e3],
        ['d', 'c', 5.19e6],
        ['vdd', 'b', 5.05e5],
        ['d', 'a', 122],
        ['c', 'b', 1.67e5],
      ],
    ],
  ] as const)('is never shown to have none, with %s', (_, transistors, resistors) => {
    const res = run({
      imposed: { vdd: 1.8 },
      transistors: transistors.map(({ name, nodes, W }) =>
        sized(name, 'n', `${nodes} gnd gnd`, W, 'none'),
      ),
      elements: resistors.map(([from, to, ohms], i) => R(`R${i + 1}`, from, to, ohms)),
    });
    expect(['compliant', 'undetermined']).toContain(res.designPoint!.verdict);
  });

  describe('beside a divider', () => {
    const divider = [R('R3', 'vdd', 'x', 1e4), R('R4', 'x', 'gnd', 1e4)];
    const beside = (...others: FileSheet['elements'] & object): Partial<FileSheet> => {
      const { elements = [], ...rest } = latch('none');
      return { ...rest, elements: [...elements, ...divider, ...others] };
    };

    it('lists each of them', () => {
      expect(listedAt(run(beside()), 'a')).toHaveLength(3);
    });

    it('lists each of them where a formula gives the voltage of a source', () => {
      const file = beside(
        { name: 'V1', kind: 'V', between: ['y', 'gnd'], value: 'V(x) - 0.1' },
        R('R5', 'vdd', 'z', 1e4),
      );
      const follows = sized('M3', 'n', 'z y gnd gnd', 1e-5, 'none');
      const res = run({ ...file, transistors: [...file.transistors!, follows] });
      expect(listedAt(res, 'a')).toHaveLength(3);
    });
  });

  it('tries every voltage where a requirement on gm sets the voltage of a gate', () => {
    // The gate of the tail transistor has no current, so Kirchhoff's current law does not give its voltage. The
    // other voltages follow from the sizes and from the voltage that is found for this gate.
    const pair = (checks: FileSheet['checks']): SheetResult =>
      run({
        imposed: { vdd: 1.8, in: 1, bias: 'find' },
        transistors: [
          sized('M1', 'n', 'out in tail gnd', 1e-5, 'none'),
          sized('M2', 'n', 'vdd in tail gnd', 1e-5, 'none'),
          sized('M3', 'n', 'tail bias gnd gnd', 1e-5, 'none'),
        ],
        elements: [R('R1', 'vdd', 'out', 2e4)],
        required: { 'M3.gm': 2e-4 },
        checks,
      });
    const res = pair([]);
    expect(res.designPoint!.verdict).toBe('compliant');
    expect(res.warnings).toEqual([]);
    const low = pair([required('V(out)', '<=', res.values['V(out)'] - 0.1)]);
    expect(low.designPoint!.verdict).toBe('non-compliant');
  });

  it('shows the only one with every transistor in its stated region', () => {
    const res = run(latch('saturation'));
    expect(res.designPoint!.verdict).toBe('compliant');
    const { shown, passing, points } = res.operatingPoints!;
    expect(passing).toEqual({ fits: 1, by: 'region' });
    expect(res.values['V(a)']).toBeCloseTo(0.576, 2);
    expect(points[shown!].nodes!.a).toBeCloseTo(res.values['V(a)'], 9);
    expect(points[shown!].misses).toEqual([]);
    expect(points.filter((_, i) => i !== shown).map(({ misses }) => misses![0])).toEqual([
      expect.objectContaining({ kind: 'region' }),
      expect.objectContaining({ kind: 'region' }),
    ]);
  });

  it.each([
    ['V(a)', '>=', 1, 1.2],
    ['V(a)', '<=', 0.1, 0.027],
    ['V(b)', '>=', 1, 0.027],
  ] as const)('shows the only one that meets %s %s %s', (lhs, op, rhs, volts) => {
    const res = run(side(lhs, op, rhs));
    expect(res.designPoint!.verdict).toBe('compliant');
    expect(res.values['V(a)']).toBeCloseTo(volts, 2);
    expect(res.operatingPoints!.passing).toEqual({ fits: 1, by: 'requirement' });
  });

  it('is undetermined where several pass, and says what chooses one', () => {
    const all = run(latch('none')).designPoint!;
    expect(all.verdict).toBe('undetermined');
    expect(textIn(noPointLine(all)!)).toBe('3 operating points, and each passes');
    const res = run(side('V(a)', '<=', 1));
    expect(res.values['V(a)']).toBeUndefined();
    expect(res.operatingPoints!.shown).toBeUndefined();
    expect(res.designPoint!.verdict).toBe('undetermined');
    const [open] = res.designPoint!.failed;
    const { body, fix } = textOf(open.cause, open);
    expect(textsOf(body)).toEqual(['The circuit has 3 operating points, and 2 pass.']);
    expect(textIn(fix!)).toBe('Add a requirement on V(a) to choose one.');
    // The finding and the list of the points say the same.
    expect(res.solve).toMatchObject({
      message: expect.stringContaining('2 pass'),
    });
    expect(textsOf(pointsText(res.operatingPoints!).sentences)).toContain(textIn(fix!));
  });

  it('is non-compliant where none passes, and shows the one that misses the least', () => {
    const res = run(latch('none', { checks: both(0.7) }));
    expect(res.designPoint!.verdict).toBe('non-compliant');
    const { shown, passing, unknown, points } = res.operatingPoints!;
    expect({ passing, unknown }).toEqual({ passing: undefined, unknown: undefined });
    // The balanced one misses both by 18 %. Each other one misses only one of them, but by 96 %.
    expect(res.values['V(a)']).toBeCloseTo(0.576, 2);
    expect(points.map(({ misses }) => misses!.length).sort()).toEqual([1, 1, 2]);
    expect(points[shown!].misses).toHaveLength(2);
  });

  it('is borderline where the one that misses the least does so by less than the error of the table', () => {
    // The table stores no 0.6 µm.
    const file = latch('none', { checks: both(0.6) });
    const transistors = file.transistors!.map((m) => ({ ...m, L: 6e-7 }));
    const res = runSheet(linesOf({ ...file, transistors }), n, byName);
    expect(res.values['V(a)']).toBeCloseTo(0.596, 2);
    expect(res.designPoint!.verdict).toBe('borderline');
  });

  it('shows one out of its region only where each of them is', () => {
    // At the balanced point no transistor is out of its region, although it is the furthest from the requirement.
    const res = run(latch('saturation', { checks: [required('V(a)', '>=', 1.19)] }));
    expect(res.values['V(a)']).toBeCloseTo(0.576, 2);
    expect(res.designPoint!.verdict).toBe('non-compliant');
  });

  it('counts a state at which one transistor has almost no voltage', () => {
    // Each of these transistors pulls its node to a supply, and its V_DS is far below 1 nV there.
    const each = run(inverters());
    expect(each.operatingPoints).toMatchObject({ passing: { fits: 3, by: 'requirement' } });
    expect(each.designPoint!.verdict).toBe('undetermined');
    const low = run(inverters({ checks: [required('V(a)', '<=', 0.5)] }));
    expect(low.designPoint!.verdict).toBe('compliant');
    expect(low.values['V(a)']).toBeCloseTo(0, 6);
    expect(low.values['V(b)']).toBeCloseTo(1.2, 6);
  });

  describe('whose sizes the tool finds', () => {
    type Part = NonNullable<FileSheet['transistors']>[number];
    const part = (name: string, nodes: string, more: Partial<Part> = {}): Part => ({
      ...{ ...wired(name, 'n', nodes), L: 5e-7, region: 'none' },
      ...more,
    });
    const loads = [R('R1', 'vdd', 'a', 5e4), R('R2', 'vdd', 'b', 5e4)];
    /** A latch of two equal transistors. `more` says what gives their width. */
    const free = (more: Partial<FileSheet>, m1: Partial<Part> = {}): Partial<FileSheet> => ({
      imposed: { vdd: 1.2 },
      transistors: [part('M1', 'a b gnd gnd', m1), part('M2', 'b a gnd gnd', { W: 'M1.W' })],
      elements: loads,
      ...more,
    });
    /** A latch with half the width of a transistor whose gm is typed, so no statement is about the latch. */
    const follows = (checks: FileSheet['checks'] = []): Partial<FileSheet> => ({
      ...free({ checks, required: { 'M3.gm': 1e-4 } }),
      imposed: { vdd: 1.2, y: 0.8 },
      transistors: [
        part('M1', 'a b gnd gnd', { W: 'M3.W/2' }),
        part('M2', 'b a gnd gnd', { W: 'M1.W' }),
        part('M3', 'z y s gnd'),
      ],
      elements: [...loads, R('R3', 'vdd', 'z', 1e4), R('R4', 's', 'gnd', 5e3)],
    });
    const passes = (res: SheetResult): number => res.operatingPoints!.passing?.fits ?? 0;

    it.each([
      ['a voltage', free({ required: { 'V(a)': 0.3 } }), 0.3],
      ['a gm/ID', free({}, { gm_id: 14 }), 0.528],
      ['a current', free({}, { id: 1.5e-5 }), 0.45],
      ['the sum of two currents', free({ required: { 'M1.id + M2.id': 2.36e-5 } }), 0.61],
      ['a voltage between two nodes', free({ required: { 'V(a) - V(b)': 0.9 } }), 1.2],
    ] as const)('names the other ones, where %s gives the width', (_, file, at) => {
      const res = run(file);
      expect(res.values['V(a)']).toBeCloseTo(at, 2);
      expect(res.designPoint!.verdict).toBe('compliant');
      const { shown, sizesAt, points } = res.operatingPoints!;
      expect(points).toHaveLength(3);
      expect(shown).toBe(sizesAt);
      // What gives the width holds only at the one where the tool found it.
      expect(points.map(({ misses }) => misses!.length)).toEqual(
        points.map((_, i) => (i === shown ? 0 : 1)),
      );
    });

    it('names the other ones where an equation gives the width from a current', () => {
      const own = run(free({}, { W: 'M1.id/10' }));
      expect(own.designPoint!.verdict).toBe('compliant');
      expect(own.operatingPoints!.points).toHaveLength(3);
      // The mirrored point has the same sum.
      const sum = run(free({}, { W: '(M1.id + M2.id)/20' }));
      expect(sum.designPoint!.verdict).toBe('undetermined');
      expect(sum.operatingPoints!.points).toHaveLength(3);
      expect(passes(sum)).toBe(2);
    });

    it('speaks of found sizes only where the sheet does not type every size', () => {
      expect(run(latch('saturation')).operatingPoints!.sizesAt).toBeUndefined();
      expect(run(free({}, { W: 1e-6 })).operatingPoints!.sizesAt).toBeUndefined();
    });

    it('says that the circuit leaves the one where the tool found them', () => {
      const leaves = (file: Partial<FileSheet>) =>
        runSheet(linesOf(file), n, byName).leavesPoint ?? false;
      expect(leaves(free({}, { gm_id: 14 }))).toBe(true);
      expect(leaves(free({ required: { 'V(a)': 0.3 } }))).toBe(false);
    });

    it('is undetermined where several pass, and keeps the numbers', () => {
      const res = run(follows());
      expect(res.designPoint!.verdict).toBe('undetermined');
      expect(passes(res)).toBe(3);
      expect(res.values['V(a)']).toBeCloseTo(res.operatingPoints!.points[2].nodes!.a, 6);
      expect(res.operatingPoints!.shown).toBeUndefined();
      expect(textsOf(pointsText(res.operatingPoints!).sentences)).toEqual([
        'KCL holds at each of them.',
        'The sheet shows the one at which the tool found the sizes.',
        'Add a requirement on V(a) to choose one.',
      ]);
      expect(passes(run(follows([required('V(a)', '<=', 1.1)])))).toBe(2);
    });

    it('compares a typed gm/ID with the one that the table gives for the size', () => {
      // The table gives a gm/ID back from the width and the voltage with an error of 0.02 %.
      const { transistors = [], elements = [], ...rest } = follows();
      const res = run({
        ...rest,
        imposed: { vdd: 1.2, y: 0.8, x: 'find' },
        transistors: [...transistors, part('M4', 'w x gnd gnd', { gm_id: 12.3, id: 1e-5 })],
        elements: [...elements, R('R5', 'vdd', 'w', 2e4)],
      });
      expect(passes(res)).toBe(3);
    });

    it('takes the only one that passes', () => {
      const low = run(follows([required('V(a)', '<=', 0.4)]));
      expect(low.designPoint!.verdict).toBe('compliant');
      expect(low.values['V(a)']).toBeCloseTo(0.153, 2);
      const high = run(follows([required('V(b)', '<=', 0.4)]));
      expect(high.values['V(a)']).toBeCloseTo(1.2, 2);
      expect(high.values.M1__W).toBeCloseTo(low.values.M1__W, 12);
      const none = run(follows([required('V(a) + V(b)', '<=', 0.2)]));
      expect(none.designPoint!.verdict).toBe('non-compliant');
      expect(none.values['V(a)']).toBeCloseTo(run(follows()).values['V(a)'], 9);
    });

    it('takes the only one that passes where a transistor carries almost no current', () => {
      // The threshold is 0.65 V, so V(b) is a few nanovolts below the supply.
      const high = generateEkvDevice({
        lengths: [5e-7],
        vgs: { min: 0, max: 1.2, step: 0.02 },
        vds: { min: 0, max: 1.2, step: 0.05 },
        vsb: { min: 0, max: 0.6, step: 0.3 },
        vtShift: 0.25,
      });
      const file = follows([required('V(a)', '<=', 0.4)]);
      const res = runSheet(linesOf(file), high);
      expect(res.designPoint!.verdict).toBe('compliant');
      expect(res.values['V(a)']).toBeCloseTo(0.071, 3);
      expect(res.values.M1__W / res.values.M2__W).toBeCloseTo(1, 5);
    });

    it('takes the only one that passes of two inverters in a loop', () => {
      const file = follows([required('V(a)', '>=', 0.8)]);
      const pmos = (name: string, nodes: string): Part => ({
        ...part(name, nodes, { W: '2*M1.W' }),
        type: 'p',
      });
      const res = run({
        ...file,
        transistors: [...file.transistors!, pmos('P1', 'a b vdd vdd'), pmos('P2', 'b a vdd vdd')],
        elements: file.elements!.slice(2),
      });
      expect(res.designPoint!.verdict).toBe('compliant');
      expect(res.values['V(a)']).toBeCloseTo(1.2, 5);
      expect(res.values['V(b)']).toBeCloseTo(0, 5);
    });

    it.each([
      [0.05, 0.5, 0.153],
      [0.5, 1, 0.746],
      [1, 1.2, 1.2],
    ])('takes the one whose V(a) is in a typed range of %d to %d V', (min, max, at) => {
      const file = follows();
      const res = run({
        ...file,
        params: [
          { ...{ name: 'Va', owner: 'choice', unit: 'V' }, value: 'find', range: { min, max } },
        ],
        required: { ...file.required, 'V(a)': 'Va' },
      });
      expect(res.values['V(a)']).toBeCloseTo(at, 2);
      expect(res.designPoint!.verdict).toBe('compliant');
      expect(passes(res)).toBe(1);
    });

    it('names the only one that passes, where no search ends there', () => {
      // At the mirrored point, the smaller voltage doesn't change with the voltage that the search moves.
      const res = run({
        ...free({ required: { 'min(V(a), V(b))': 0.2 } }, { W: 'w' }),
        params: [
          {
            ...{ name: 'w', owner: 'choice', unit: 'm' },
            value: 'find',
            range: { min: 1e-7, max: 2e-6 },
          },
        ],
        checks: [required('V(b)', '<=', 0.5)],
      });
      const [open] = res.designPoint!.failed;
      const { body, fix } = textOf(open.cause, open);
      expect(textsOf(body)).toEqual([
        'The circuit has 3 operating points, and only one passes, at V(a) = 1.2 V.',
      ]);
      expect(fix).toBeUndefined();
      expect(textsOf(pointsText(res.operatingPoints!).sentences)).toEqual([
        'KCL holds at each of them.',
        'The sheet shows the one at which the tool found the sizes.',
        'Only the one at V(a) = 1.2 V passes.',
      ]);
    });

    it('gives two tied transistors the same width where one of them is almost off', () => {
      // 24 µV across the load of M1 give its current, so the search has to know V(a) better than to a millionth.
      const { values } = run(free({ required: { 'V(a) - V(b)': 1 } }));
      expect(values.M1__W / values.M2__W).toBeCloseTo(1, 5);
    });
  });

  it('compares the nine points of two latches', () => {
    const two = (checks: FileSheet['checks'] = []): Partial<FileSheet> => ({
      imposed: { vdd: 1.2 },
      transistors: ['1', '2'].flatMap((k) => [
        sized(`M${k}`, 'n', `a${k} b${k} gnd gnd`, 1e-6, 'none'),
        sized(`N${k}`, 'n', `b${k} a${k} gnd gnd`, 1e-6, 'none'),
      ]),
      elements: ['a1', 'b1', 'a2', 'b2'].map((node) => R(`R${node}`, 'vdd', node, 5e4)),
      checks,
    });
    expect(run(two()).operatingPoints).toMatchObject({ passing: { fits: 9 } });
    const res = run(two([required('V(a1)', '>=', 1), required('V(a2)', '<=', 0.1, 'c2')]));
    expect(res.designPoint!.verdict).toBe('compliant');
    expect(res.operatingPoints!.points).toHaveLength(9);
    expect([res.values['V(a1)'], res.values['V(a2)']]).toEqual([
      expect.closeTo(1.2, 2),
      expect.closeTo(0.027, 2),
    ]);
  });

  it('is undetermined where the sheet could not be calculated at a point that could pass', () => {
    // At each outer point, one of the two logarithms has no number.
    const checks = ['a', 'b'].map((node, i) =>
      required(`ln(V(${node}) - 0.3)`, '>=', -10, `c${i}`),
    );
    const res = run(latch('none', { checks }));
    expect(res.designPoint!.verdict).toBe('undetermined');
    expect(res.values['V(a)']).toBeUndefined();
    const { shown, passing, unknown } = res.operatingPoints!;
    expect({ shown, passing, unknown }).toMatchObject({ passing: { fits: 1 }, unknown: 2 });
    expect(textIn(noPointLine(res.designPoint!)!)).toBe(
      '3 operating points, and 2 could not be calculated',
    );
    const [open] = res.designPoint!.failed;
    expect(textOf(open.cause, open).fix).toBeUndefined();
  });

  it('is undetermined where the circuit leaves the only one that was found', () => {
    // The current of this device jumps where its V_DS goes through zero, so no current is zero at an outer point.
    // The middle point is found, and the circuit does not stay there.
    const [{ result }] = runConditions(
      ...([linesOf(latch('none')), devices.n, [TYPICAL], deviceOf, undefined, TYPICAL] as const),
    );
    expect(result!.operatingPoints).toBeUndefined();
    // The numbers are those of this point, because a designer sizes a latch there.
    expect(result!.values['V(a)']).toBeCloseTo(result!.values['V(b)'], 9);
    expect(result!.designPoint!.verdict).toBe('undetermined');
    expect(textIn(noPointLine(result!.designPoint!)!)).toBe('another operating point is possible');
    const [open] = result!.designPoint!.failed;
    expect(textsOf(textOf(open.cause, open).body)).toEqual([
      'The tool found one operating point, and the circuit can leave it.',
      'Not every value of V(a) and V(b) was tried. Another operating point is possible.',
    ]);
  });

  describe('where there can be others than the three that were found', () => {
    // The current of the p-channel device jumps where its V_DS goes through zero.
    const jumps: Readonly<Record<string, typeof n>> = { n, p: signedMirrorDemo(table) };
    const onJump = Object.assign((name: string) => jumps[name], {
      byPolarity: (polarity: 'n' | 'p') => [polarity],
    });
    const latches = (checks: FileSheet['checks']): Partial<FileSheet> => ({
      ...latch('none'),
      transistors: [
        ...latch('none').transistors!,
        sized('M3', 'p', 'c d vdd vdd', 1e-6, 'none'),
        sized('M4', 'p', 'd c vdd vdd', 1e-6, 'none'),
      ],
      elements: [...latch('none').elements!, R('R3', 'c', 'gnd', 5e4), R('R4', 'd', 'gnd', 5e4)],
      checks,
    });
    const at = (...checks: NonNullable<FileSheet['checks']>): SheetResult =>
      evaluateSheet(linesOf(latches(checks)), n, onJump);
    const untried =
      'Not every value of V(c), V(d), V(a) and V(b) was tried. Another operating point is possible.';
    /** The verdict of a sheet that takes none of its three points, with its texts. */
    const openAt = (res: SheetResult) => {
      const { operatingPoints, designPoint } = res;
      expect(operatingPoints!.points).toHaveLength(3);
      expect(operatingPoints!.shown).toBeUndefined();
      expect(res.values['V(a)']).toBeUndefined();
      const [open] = designPoint!.failed;
      const { body, fix } = textOf(open.cause, open);
      return {
        verdict: designPoint!.verdict,
        line: textIn(noPointLine(designPoint!)!),
        body: textsOf(body),
        fix,
        list: textsOf(pointsText(operatingPoints!).sentences),
      };
    };

    it('is undetermined if each one misses something', () => {
      expect(openAt(at(required('V(a) + V(b)', '>=', 2)))).toEqual({
        verdict: 'undetermined',
        line: '3 operating points, and another one is possible',
        body: ['The tool found 3 operating points, and none of them passes.', untried],
        list: ['KCL holds at each of them.', 'None of them passes.'],
      });
    });

    it('is undetermined if the circuit leaves the only one that passes', () => {
      const res = at(required('V(a)', '>=', 1));
      expect(openAt(res)).toEqual({
        verdict: 'undetermined',
        line: '3 operating points, and another one is possible',
        body: [
          'The tool found 3 operating points. Only one of them passes, and the circuit can ' +
            'leave it.',
          untried,
        ],
        list: ['KCL holds at each of them.', 'Only the 1st passes, and the circuit can leave it.'],
      });
      const { rows } = pointsText(res.operatingPoints!);
      const [first, ...others] = rows.find(({ name }) => name === 'a')!.values;
      expect([first, ...others].map((v) => parseFloat(v) >= 1 && !v.includes('m'))).toEqual([
        true,
        false,
        false,
      ]);
    });
  });

  it('gives the same answer for any order and any name of its parts', () => {
    const file = latch('saturation');
    const turned = {
      ...file,
      transistors: [...file.transistors!].reverse(),
      elements: [...file.elements!].reverse(),
    };
    const [one, other] = [run(file), run(turned)];
    expect(other.values['V(a)']).toBeCloseTo(one.values['V(a)'], 9);
    expect(listedAt(other, 'a')).toEqual(listedAt(one, 'a').map((v) => expect.closeTo(v, 9)));
  });

  it('is chosen again at each condition', () => {
    const slower = scaleQuantities(n, { id: 0.8, gm: 0.8, gds: 0.8, gmb: 0.8 });
    const [device] = groupDevices(
      ([TYPICAL, SLOW] as const).map((condition, i) => ({
        ...[n, slower][i],
        id: { device: 'n', condition },
      })),
    );
    const pick = Object.assign(() => device, { ...deviceOf, nameOf: (x: string) => x });
    const keys = [TYPICAL, SLOW];
    const runs = runConditions(
      ...([linesOf(latch('saturation')), device, keys, pick, TYPICAL] as const),
    );
    expect(runs.map(({ result }) => result!.designPoint!.verdict)).toEqual([
      'compliant',
      'compliant',
    ]);
    const volts = runs.map(({ result }) => result!.values['V(a)']);
    expect(volts[1]).toBeGreaterThan(volts[0] + 0.01);
    for (const { result } of runs) {
      const { points, passing } = result!.operatingPoints!;
      expect(points).toHaveLength(3);
      expect(passing).toMatchObject({ fits: 1 });
    }
    const text = pointsText(runs[0].result!.operatingPoints!);
    expect(textIn(text.rest)).toBe(': V(a) = 26.87 mV or 1.2 V');
    // At each outer point, one transistor is out of its region.
    const { points } = runs[0].result!.operatingPoints!;
    const outOf = points.flatMap(({ misses }) =>
      misses!.map((m) => m.kind === 'region' && m.device),
    );
    expect(outOf.sort()).toEqual(['M1', 'M2']);
  });

  it('takes the point that is near to a given one, and has no answer where their number is another', () => {
    const { points } = run(latch('none')).operatingPoints!;
    // Each voltage is 50 mV off, which is too far for the steps from known values (step.ts).
    const nearPoints = points.map(({ voltages }) =>
      Object.fromEntries(
        Object.entries(voltages).map(([name, v]) => [name, v < 0.6 ? v + 0.05 : v - 0.05]),
      ),
    );
    for (const [i, near] of nearPoints.entries())
      expect(run(latch('none'), { near, nearPoints }).values['V(a)']).toBeCloseTo(
        points[i].voltages['V(a)'],
        6,
      );
    const gone = run(latch('none'), { near: nearPoints[0], nearPoints: nearPoints.slice(1) });
    expect(gone.values['V(a)']).toBeUndefined();
  });

  it('says where the circuit leaves the one that it shows', () => {
    const at = (file: Partial<FileSheet>) => runSheet(linesOf(file), n, byName).leavesPoint;
    expect(at(latch('saturation'))).toBe(true);
    expect(at(side('V(a)', '>=', 1))).toBeUndefined();
    expect(at(side('V(a)', '<=', 0.1))).toBeUndefined();
  });
});

describe('the words for several operating points', () => {
  const point = (nodes: Record<string, number>, supplyCurrent = 1e-5): ListedPoint => ({
    voltages: Object.fromEntries(Object.entries(nodes).map(([node, v]) => [`V(${node})`, v])),
    nodes: { gnd: 0, vdd: 1.8, ...nodes },
    supplyCurrent,
    misses: [],
  });
  const balanced = point({ outp: 0.768, outn: 0.768, tail: 0.398 });
  const [left, right] = [
    point({ outp: 1.654, outn: 0.6848, tail: 0.4014 }),
    point({ outp: 0.6848, outn: 1.654, tail: 0.4014 }),
  ];
  const passing = { fits: 1, by: 'region' } as const;
  const rowsOf = ({ rows }: PointsText) =>
    rows.map(({ name, values }) => ({
      name,
      values: values.map((v) => v.replace(/\u00a0/g, ' ')),
    }));

  it('name the node with the largest difference, and its voltage at the others', () => {
    const text = pointsText({ shown: 1, passing, points: [right, balanced, left] }, true);
    expect(text.count).toBe(2);
    expect(textIn(text.rest)).toBe(': V(outn) = 684.8 mV or 1.654 V');
    expect(textsOf(text.sentences)).toEqual([
      'KCL holds at each of them.',
      'The sheet shows the one with every transistor in its stated region.',
      'There, any disturbance grows.',
    ]);
    // The first value is that of the shown point.
    expect(rowsOf(text)).toEqual([
      { name: 'outn', values: ['768 mV', '684.8 mV', '1.654 V'] },
      { name: 'outp', values: ['768 mV', '1.654 V', '684.8 mV'] },
      { name: 'tail', values: ['398 mV', '401.4 mV', '401.4 mV'] },
    ]);
  });

  it('leave out a node that moves by less than 1 mV, and add a supply current that is far apart', () => {
    const off = point({ outp: 0.01, outn: 0.768, tail: 0.3985 }, 1e-9);
    const text = pointsText({ shown: 0, passing, points: [balanced, off] });
    expect(textIn(text.rest)).toBe(': V(outp) = 10 mV');
    expect(rowsOf(text)).toEqual([
      { name: 'outp', values: ['768 mV', '10 mV'] },
      { name: 'supply current', values: ['10 µA', '1 nA'] },
    ]);
    expect(text.sentences).toHaveLength(2);
  });

  it('give three voltages at most', () => {
    const points = [0.2, 0.4, 0.6, 0.8, 1].map((outp) => point({ outp }));
    const text = pointsText({ shown: 0, passing, points });
    expect(text.count).toBe(4);
    expect(textIn(text.rest)).toBe(': V(outp) = 400 mV, 600 mV, 800 mV …');
  });

  it('say what chooses one, where nothing does', () => {
    const several = { fits: 2, by: 'region' } as const;
    const text = pointsText({ passing: several, points: [left, balanced, right] });
    expect(text.count).toBe(3);
    expect(textIn(text.rest)).toBe(', and 2 have every transistor in its stated region');
    expect(textsOf(text.sentences)).toEqual([
      'KCL holds at each of them.',
      'Add a requirement on V(outn) to choose one.',
    ]);
  });

  it('say that the shown one misses something too', () => {
    const text = pointsText({ shown: 0, points: [left, right] });
    expect(textIn(text.sentences[1])).toBe(
      'None of them passes. The sheet shows the one that misses the least.',
    );
  });

  it('say where the sheet could not be calculated', () => {
    const shown = pointsText({ shown: 0, unknown: 1, points: [left, right] });
    expect(textIn(shown.sentences[1])).toBe(
      'The one that the sheet shows could not be calculated. None of the others passes.',
    );
    // A requirement would not choose one of these.
    const none = pointsText({ passing, unknown: 1, points: [left, balanced, right] });
    expect(textIn(none.rest)).toBe(', and 1 could not be calculated');
    expect(textsOf(none.sentences)).toEqual(['KCL holds at each of them.']);
  });

  it('say how many points the tool compares', () => {
    const { voltages } = balanced;
    const text = pointsText({ points: Array.from({ length: 81 }, () => ({ voltages })) });
    expect(text.count).toBe(81);
    expect(textIn(text.rest)).toBe(', and the tool compares at most 32');
    expect(textsOf(text.sentences)).toEqual(['KCL holds at each of them.']);
  });
});
