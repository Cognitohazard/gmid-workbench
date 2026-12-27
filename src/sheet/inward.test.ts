// How a search treats an end of its range where the relation gives no number: it halves its way in
// until the relation changes sign, and goes to the edge of what evaluates only where that finds no
// root.

import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import { describe as describeItem } from './describe';
import type { FileSheet, FileTransistor } from './file';
import { wired } from './file/circuits.fixtures';
import { linesOfFile, sought } from './file/file.fixtures';
import { runTrial as runSheet } from './trial.fixtures';
import { sheet, table } from './library.fixtures';
import type { LinedSheet } from './lines';
import { DEFAULT_SETTINGS } from './settings';
import type { Item } from './states';
import type { SheetResult } from './types';

const NONE = 'sqrt(-1)';

/** A run that may spend at most `n` evaluations on its searches. A count is the same on every
 *  machine, so it stands for the time that a search takes. */
const within = (n: number, doc: LinedSheet, t: DeviceTable = table): SheetResult =>
  runSheet(doc, t, undefined, {
    settings: { ...DEFAULT_SETTINGS, solveEvaluations: n },
  });

/** Values to find with these names, each searched alone from 0 to 10 for `expr` = 0 with x as that
 *  value. */
const valuesToFind = (names: string[], expr: string): LinedSheet =>
  linesOfFile({
    formatVersion: 3,
    title: 'values to find',
    params: names.map((name) => sought(name, 0, 10)),
    required: Object.fromEntries(names.map((name) => [`y${name}`, 0])),
    equations: names.map((name) => ({ name: `y${name}`, expr: expr.replace(/\bx\b/g, name) })),
  });

/** The limit on evaluations is 100 or more, so ten searches show what one takes. */
const ten = (expr: string): LinedSheet =>
  valuesToFind(
    Array.from({ length: 10 }, (_, k) => `x${k}`),
    expr,
  );

const one = (expr: string): LinedSheet => valuesToFind(['x'], expr);

const searchOf = (r: SheetResult): Item =>
  r.items!.find((i) => i.kind === 'search' && i.name === 'x')!;

/** Two transistors with one width, each with its gate on the drain of the other. `W` is the width of M1. */
const latch = (
  { vdd, load, tail }: { vdd: number; load: number; tail?: number },
  more: Partial<FileSheet>,
  W?: number | string,
): LinedSheet => {
  const R = (name: string, a: string, b: string, value: number) => ({
    ...{ name, kind: 'R' as const, value },
    between: [a, b] as [string, string],
  });
  const source = tail ? 't' : 'gnd';
  const half = { L: 5e-7, region: 'none' as const };
  return linesOfFile({
    ...{ formatVersion: 3, title: 'a latch', imposed: { vdd } },
    transistors: [
      { ...wired('M1', 'n', `a b ${source} gnd`), ...half, W },
      { ...wired('M2', 'n', `b a ${source} gnd`), ...half, W: 'M1.W' },
    ],
    elements: [
      ...[R('R1', 'vdd', 'a', load), R('R2', 'vdd', 'b', load)],
      ...(tail ? [R('R3', 't', 'gnd', tail)] : []),
    ],
    ...more,
  });
};

describe('an end of a search where the relation gives no number', () => {
  it.each([
    ['the low end', `x < 1 ? ${NONE} : x - 7`, 7],
    ['the high end', `x > 9 ? ${NONE} : x - 3`, 3],
    ['both ends, with the root in the lower half', `x < 1 or x > 9 ? ${NONE} : x - 3.1`, 3.1],
    ['both ends, with the root in the upper half', `x < 1 or x > 9 ? ${NONE} : x - 6.9`, 6.9],
  ])('is halved only until the relation changes sign: %s', (_, expr, root) => {
    // Placing one edge to the search's tolerance takes over 20 halvings.
    const r = within(120, ten(expr));
    expect(r.solve).toEqual({ kind: 'settled' });
    for (let k = 0; k < 10; k++) expect(r.values[`x${k}`]).toBeCloseTo(root, 4);
  });

  it('gives the lower one of two solutions between which nothing else decides', () => {
    // The roots are 3 and 6. The relation is 28 at x = 10 and −2 at x = 5, the first halving, so 6 is found first.
    // Between the two ends of what evaluates, it does not change sign.
    const r = runSheet(one(`x < 1 ? ${NONE} : (x - 3)*(x - 6)`), table);
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(r.values.x).toBeCloseTo(3, 4);
    const said = [...describeItem(searchOf(r)).lines, ...r.warnings.map((w) => w.message)];
    expect(said.join(' ')).not.toMatch(/\bonly\b|\bunique\b|\bproof\b|\bproved\b/i);
  });

  it('is placed exactly where the first sign change is a step, and the message is about that range', () => {
    const r = runSheet(one(`x < 1 ? ${NONE} : (x < 7 ? -1 : 2)`), table);
    const s = searchOf(r);
    if (s.status !== 'failed' || s.cause.kind !== 'no-crossing') throw new Error('not refused');
    // 10/2^22 is the finest halving, and 1.0000038 is its first point above 1.
    expect(s.cause.data.ends.map((e) => e.x)).toEqual([1.0000038146972656, 10]);
    expect(s.cause.data.ended.kind).toBe('step');
    expect(describeItem(s).lines).toContain('Below 1, yx gives no number.');
  });

  it('is placed exactly where the first sign change is a gap, which is named as the reason', () => {
    const r = runSheet(one(`x < 1 or (x > 6 and x < 7) ? ${NONE} : x - 6.5`), table);
    const s = searchOf(r);
    if (s.status !== 'failed' || s.cause.kind !== 'cannot-evaluate') throw new Error('not refused');
    const at = s.cause.data.unevaluable!.at;
    if (at.where !== 'crossing') throw new Error('no crossing');
    expect(at.ends.map((e) => e.x)).toEqual([1.0000038146972656, 10]);
    expect(at.between[0]).toBeCloseTo(6, 4);
    expect(at.between[1]).toBeCloseTo(7, 4);
  });

  it('loses no root that lies beyond a step', () => {
    // The first halving puts a sign change between 5 and 10, which is the step at 7. The root at 2
    // is found from the exact edge.
    const r = runSheet(one(`x < 1 ? ${NONE} : (x < 7 ? (x - 2)*(4 - x) : 10.5)`), table);
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(r.values.x).toBeCloseTo(2, 4);
  });

  it('steps round a gap inside the bracket no further than the next sign change', () => {
    // The first probe inside [0, 10] is 7.5, in the gap. The half below it changes sign.
    const r = within(200, ten(`x > 7 and x < 8 ? ${NONE} : (x < 3 ? x - 3 : (x - 3)/7)`));
    expect(r.solve).toEqual({ kind: 'settled' });
    for (let k = 0; k < 10; k++) expect(r.values[`x${k}`]).toBeCloseTo(3, 4);
  });

  it('goes on toward the edge where the relation does not hold yet', () => {
    // The root is 2e-7 above the edge, which is less than the tolerance of the search.
    const r = runSheet(one(`x <= 1 ? ${NONE} : 1e6*(x - 1) - 0.2`), table);
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(1e6 * (r.values.x - 1)).toBeCloseTo(0.2, 6);
  });

  it('is no solution where the relation still misses at the edge', () => {
    const r = runSheet(one(`x <= 1 ? ${NONE} : 1e6*(x - 1) + 0.3`), table);
    expect(searchOf(r)).toMatchObject({ status: 'failed', cause: { kind: 'no-crossing' } });
  });
});

describe.each([
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
] as [string, () => DeviceTable][])('the evaluations that an OTA takes, on %s', (_, tableOf) => {
  it('are few for the five-transistor OTA, whose tail is searched from ground to the output', () => {
    // On the realistic device, the tail gives no number at either end, and each trial value of the
    // tail holds a search of its own. Placing both edges exactly takes over 1000 evaluations.
    const r = within(300, sheet('otas/five-transistor-ota.json'), tableOf());
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(r.ranges).toMatchObject([{ param: 'V(tail)', from: 'wiring', range: [0, 0.9] }]);
  });

  it('are few for the folded cascode OTA', () => {
    const r = within(800, sheet('otas/folded-cascode-ota.json'), tableOf());
    expect(r.solve).toEqual({ kind: 'settled' });
  });
});

describe('a solution of a search', () => {
  it('is no step to a value that changes much faster', () => {
    const r = runSheet(one('x < 3 ? -1 : 1e7*(x - 2)'), table);
    expect(searchOf(r)).toMatchObject({
      ...{ status: 'failed' },
      cause: { kind: 'no-crossing', data: { ended: { kind: 'step' } } },
    });
  });

  it('is no end of a range that a root lies past, where the relation does not hold at that end', () => {
    // The root is 5e-7 above 10, which is less than the tolerance of the search.
    const r = runSheet(one('1e6*(x - 10) - 0.5'), table);
    expect(searchOf(r)).toMatchObject({ status: 'failed' });
    expect(r.values.x).toBeUndefined();
  });

  it('is the one that the search first came to, where the range holds another one', () => {
    // Both roots are closer to an edge than the tolerance of the search. The one at 9 is met first when both edges are
    // placed more finely.
    const r = runSheet(
      one(`x <= 1 or x >= 9 ? ${NONE} : (x < 5 ? 1e5*(x - 1) - 0.001 : 1e6*(9 - x) - 2)`),
      table,
    );
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(1e5 * (r.values.x - 1)).toBeCloseTo(0.001, 6);
  });

  it('holds a steep relation in a set of three values', () => {
    // Each value is known to 1e-6 after a few sweeps, and the relation of x still misses by 80 then.
    const r = runSheet(
      linesOfFile({
        formatVersion: 3,
        title: 'three values',
        params: ['x', 'y', 'z'].map((name) => sought(name, 0, 10)),
        equations: [
          { name: 'rx', expr: '1e7*(x - 2 - 0.06*y - 0.06*z)' },
          { name: 'ry', expr: 'y - 3 - 0.06*x*z' },
          { name: 'rz', expr: 'z - 1 - 0.06*x*y' },
        ],
        required: { rx: 1, ry: 0, rz: 0 },
      }),
      table,
    );
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(r.values.rx).toBeCloseTo(1, 5);
  });

  it('can have a gate behind resistors, which no current passes', () => {
    // The currents of R1 and R2 are zero at the solution, so no part of them is a tolerance.
    const resistor = (name: string, a: string, b: string, value: number | string) => ({
      ...{ name, kind: 'R' as const, value },
      between: [a, b] as [string, string],
    });
    const at = (name: string, on: string, W: number) => ({
      ...{ ...wired(name, 'n', on), L: 5e-7, region: 'none' as const, W },
    });
    const { verdict, values } = runSheet(
      linesOfFile({
        ...{ formatVersion: 3, title: 'a gate behind two resistors', imposed: { vdd: 1.2 } },
        params: [{ ...sought('Rx', 1e7, 1e9), unit: 'Ohm' }],
        transistors: [
          at('M1', 'b c a gnd', 1.25e-6),
          at('M2', 'b c gnd gnd', 6.99e-6),
          at('M3', 'b p gnd gnd', 1.8e-6),
        ] as FileTransistor[],
        elements: [
          ...[resistor('R1', 'p', 'b', 4710), resistor('R2', 'p', 'b', 35.6)],
          ...[resistor('R3', 'b', 'c', 2650), resistor('R4', 'a', 'gnd', 1.68e8)],
          ...[resistor('R5', 'vdd', 'b', 4770), resistor('R6', 'c', 'gnd', 76500)],
          resistor('R7', 'a', 'c', 'Rx'),
        ],
        required: { 'V(c)': 0.5782371964502826 },
      }),
      ekvTable(),
    );
    expect(verdict!.verdict).toBe('compliant');
    expect(values['V(p)']).toBeCloseTo(values['V(b)'], 6);
  });

  // One transistor of the latch is almost off, so its current comes from a few microvolts across its load. At 1.19 V,
  // the other one has 1.3 µV from drain to source.
  it.each([1.1, 1.17, 1.19])(
    'gives a latch two equal widths, with %s V between its two sides',
    (volts) => {
      const { verdict, values } = runSheet(
        latch({ vdd: 1.2, load: 5e4 }, { required: { 'V(a) - V(b)': volts } }),
        ekvTable(),
      );
      expect(verdict!.verdict).toBe('compliant');
      expect(values['M2__W'] / values['M1__W']).toBeCloseTo(1, 5);
    },
  );

  // Two voltages meet the current of M2 to the tolerance of the search. At the wrong one, M1 needs a W of several
  // centimetres.
  it.each([
    { vdd: 1.2, load: 5e4, tail: 1e4, W: 2e-6 },
    { vdd: 1.2, load: 2e4, tail: 5e3, W: 1e-5 },
    { vdd: 1.8, load: 2e4, tail: 5e3, W: 5e-6 },
    { vdd: 1.8, load: 2e4, tail: 2e3, W: 2e-6 },
  ])('gives a latch the width again that its voltage comes from: %o', ({ W, ...latchOf }) => {
    const high = [
      { id: 'high', kind: 'critical' as const, lhs: 'V(b)', op: '>=' as const, rhs: 1.1 },
    ];
    const typed = runSheet(latch(latchOf, { checks: high }, W), ekvTable());
    const found = runSheet(
      latch(
        latchOf,
        {
          checks: high,
          params: [{ ...sought('w', 1e-7, 2e-4), unit: 'm' }],
          required: { 'V(a)': Number(typed.values['V(a)'].toFixed(4)) },
        },
        'w',
      ),
      ekvTable(),
    );
    expect(found.verdict!.verdict).toBe('compliant');
    expect(Math.abs(found.values.w / W - 1)).toBeLessThan(0.01);
  });
});
