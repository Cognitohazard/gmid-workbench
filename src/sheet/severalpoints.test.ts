// Which operating point a sheet shows where the known sizes of its circuit give several.

import { describe, expect, it } from 'vitest';
import { runConditions } from '../corners';
import { SLOW, TYPICAL, deviceOf, devices } from '../corners/conditions.fixtures';
import { signedMirrorDemo } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { lineText, noPointLine, textOf, type Line } from './describe';
import { evaluateLines, type EvaluateOptions } from './eval';
import type { FileSheet } from './file';
import { wired } from './file/circuits.fixtures';
import { linesOfFile } from './file/file.fixtures';
import { runSheet } from './index';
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
  evaluateLines(linesOf(file), n, byName, options);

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

  it('is undetermined where several meet every requirement, and says what chooses one', () => {
    const all = run(latch('none')).designPoint!;
    expect(all.verdict).toBe('undetermined');
    expect(textIn(noPointLine(all)!)).toBe('3 operating points, and each meets every requirement');
    const res = run(side('V(a)', '<=', 1));
    expect(res.values['V(a)']).toBeUndefined();
    expect(res.operatingPoints!.shown).toBeUndefined();
    expect(res.designPoint!.verdict).toBe('undetermined');
    const [open] = res.designPoint!.failed;
    const { body, fix } = textOf(open.cause, open);
    expect(textsOf(body)).toEqual([
      'The circuit has 3 operating points, and 2 meet every requirement.',
    ]);
    expect(textIn(fix!)).toBe('Add a requirement on V(a) to choose one.');
    // The finding and the list of the points say the same.
    expect(res.solve).toMatchObject({
      message: expect.stringContaining('2 meet every requirement'),
    });
    expect(textsOf(pointsText(res.operatingPoints!).sentences)).toContain(textIn(fix!));
  });

  it('is non-compliant where none meets every requirement, and shows the one that misses the least', () => {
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
    // The current of this device does not go to zero with V_DS, so the sheet has no numbers at the outer points.
    const [res] = runConditions(
      ...([linesOf(latch('none')), devices.n, [TYPICAL], deviceOf, undefined, TYPICAL] as const),
    ).map(({ result }) => result!);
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
    const keys = [TYPICAL, SLOW];
    const runs = runConditions(
      ...([linesOf(latch('saturation')), devices.n, keys, deviceOf, undefined, TYPICAL] as const),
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
    // The current of this device does not go to zero with V_DS, so the sheet has no numbers at the outer points.
    const text = pointsText(runs[0].result!.operatingPoints!);
    expect(textIn(text.rest)).toBe(': V(a) = 0 V or 1.2 V');
    // Their voltages still say which transistor is out of its region.
    const { points } = runs[0].result!.operatingPoints!;
    const outOf = points.flatMap(({ misses }) =>
      misses!.map((m) => m.kind === 'region' && m.device),
    );
    expect(outOf.sort()).toEqual(['M1', 'M2']);
  });

  it('takes the point that is near to a given one, and has no answer where their number is another', () => {
    const { points } = run(latch('none')).operatingPoints!;
    const nearPoints = points.map(({ voltages }) => voltages);
    for (const near of nearPoints)
      expect(run(latch('none'), { near, nearPoints }).values['V(a)']).toBeCloseTo(near['V(a)'], 6);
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
      'None of them meets every requirement. The sheet shows the one that misses the least.',
    );
  });

  it('say where the sheet could not be calculated', () => {
    const shown = pointsText({ shown: 0, unknown: 1, points: [left, right] });
    expect(textIn(shown.sentences[1])).toBe(
      'The one that the sheet shows could not be calculated. None of the others meets every requirement.',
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
