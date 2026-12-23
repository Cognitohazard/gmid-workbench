// How a search treats an end of its range where the relation gives no number: it halves its way in
// until the relation changes sign, and goes to the edge of what evaluates only where that finds no
// root.

import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import { describe as describeItem } from './describe';
import { runSheet } from './index';
import { REFS, sheet, table } from './library.fixtures';
import { DEFAULT_SETTINGS } from './settings';
import type { Item } from './states';
import type { SheetDoc, SheetResult, SheetVar } from './types';

const NONE = 'sqrt(-1)';

/** A run that may spend at most `n` evaluations on its searches. A count is the same on every
 *  machine, so it stands for the time that a search takes. */
const within = (n: number, doc: SheetDoc, t: DeviceTable = table): SheetResult =>
  runSheet(doc, t, undefined, REFS, { settings: { ...DEFAULT_SETTINGS, solveEvaluations: n } });

/** Ten unknowns, each searched alone from 0 to 10 for `expr` = 0 with x as that unknown. The limit
 *  on evaluations is 100 or more, so ten searches show what one takes. */
const ten = (expr: string): SheetDoc => {
  const names = Array.from({ length: 10 }, (_, k) => `x${k}`);
  return {
    title: 'ten',
    polarity: 'n',
    params: names.map((name) => ({
      name,
      value: 1,
      min: 0,
      max: 10,
      designConstraint: { lhs: `y${name}`, rhs: '0' },
    })),
    equations: names.map((name) => ({ name: `y${name}`, expr: expr.replace(/\bx\b/g, name) })),
    checks: [],
  };
};

/** One unknown x, searched from 0 to 10 for `expr` = 0. */
const one = (expr: string): SheetDoc => ({
  title: 'one',
  polarity: 'n',
  params: [{ name: 'x', value: 1, min: 0, max: 10, designConstraint: { lhs: 'y', rhs: '0' } }],
  equations: [{ name: 'y', expr }],
  checks: [],
});

const searchOf = (r: SheetResult): Item =>
  r.items!.find((i) => i.kind === 'search' && i.name === 'x')!;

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

  it('gives one of two solutions, the one between the first two points of opposite sign', () => {
    // The roots are 3 and 6. The relation is 28 at x = 10 and −2 at x = 5, the first halving.
    // Between the two ends of what evaluates, it does not change sign.
    const r = runSheet(one(`x < 1 ? ${NONE} : (x - 3)*(x - 6)`), table);
    expect(r.solve).toEqual({ kind: 'settled' });
    expect(r.values.x).toBeCloseTo(6, 4);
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
    expect(describeItem(s).lines).toContain('Below 1, the constraint of x gives no number.');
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
});

describe.each([
  ['the simple device', () => table],
  ['the realistic device', ekvTable],
] as [string, () => DeviceTable][])('the evaluations that an OTA takes, on %s', (_, tableOf) => {
  it('are few for the five-transistor OTA with its tail searched from rail to rail', () => {
    const doc = sheet('otas/five-transistor-ota.json');
    const open: SheetDoc = {
      ...doc,
      params: doc.params.map((p): SheetVar => {
        if (p.name !== 'V_tail') return p;
        const { min: _min, max: _max, ...rest } = p;
        return rest;
      }),
    };
    // On the realistic device, the tail gives no number at either rail, and each trial value of the
    // tail holds a search of its own. Placing both edges exactly takes over 1000 evaluations.
    const r = within(300, open, tableOf());
    expect(r.solve).toEqual({ kind: 'settled' });
    const typed = runSheet(doc, tableOf(), undefined, REFS);
    expect(Math.abs(r.values.V_tail - typed.values.V_tail)).toBeLessThan(1e-5);
  });

  it('are few for the folded cascode OTA', () => {
    const r = within(800, sheet('otas/folded-cascode-ota.json'), tableOf());
    expect(r.solve).toEqual({ kind: 'settled' });
  });
});
