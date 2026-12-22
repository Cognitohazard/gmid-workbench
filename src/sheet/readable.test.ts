// The selectors that name a check by its margin read only a margin a reader may take
// (marginReadable): a requirement whose item is not read, withheld, or failed for another cause
// than failing has no margin, whatever number its outcome carries.

import { describe, expect, it } from 'vitest';
import { table } from './library.fixtures';
import {
  bindingCheck,
  limitingCheck,
  rangeEndCheck,
  runSheet,
  sweepSheet2,
  tightestRequirement,
} from './index';
import type { RangeEndReport, SheetDoc } from './types';

/** A device whose gain check passes, beside a check with an operator the engine does not know: its
 *  sides give numbers and a negative margin, but the engine does not read it. */
const doc = {
  title: 'Gain beside a check that is not read',
  formatVersion: 2,
  nodes: 'none',
  polarity: 'n',
  params: [
    { name: 'L', value: 5e-7, min: 1.8e-7, max: 2e-6 },
    { name: 'gm_id', value: 12, min: 6, max: 18 },
  ],
  // No region requirement, so the two checks below are all there is to read.
  givens: { L: 'L', gm_id: 'gm_id', id: '2e-5', vds: '0.5', region: 'none' },
  equations: [{ name: 'A', expr: 'gm_gds' }],
  checks: [
    { id: 'odd', kind: 'spec', lhs: 'A', op: '=>', rhs: '1000' },
    { id: 'gain', kind: 'spec', lhs: 'A', op: '>=', rhs: '10' },
  ],
} as unknown as SheetDoc;

describe('a check whose margin may not be read', () => {
  const res = runSheet(doc, table);

  it('carries no outcome, and an item that is not read', () => {
    // Its operator has no meaning, so there is nothing to judge the two sides by.
    expect(res.checks.find((c) => c.id === 'odd')?.status).toBe('na');
    const odd = res.items?.find((i) => i.kind === 'requirement' && i.name === 'odd');
    expect(odd?.status === 'failed' && odd.cause.kind).toBe('not-read');
  });

  it('is never what binds, limits or is tightest', () => {
    expect(bindingCheck(res)).toBeUndefined();
    expect(limitingCheck(res)?.id).toBe('gain');
    expect(tightestRequirement(res)?.id).toBe('gain');
  });

  it('is never what fails at a range end', () => {
    const end = {
      name: 'hi',
      state: 'complete',
      set: {},
      solved: {},
      warnings: [],
      checks: res.checks,
      items: res.items,
      verdict: { verdict: 'non-compliant', failed: [] },
    } as unknown as RangeEndReport;
    expect(rangeEndCheck({ rangeEnds: [end] })).toBeUndefined();
    // An end whose verdict is undetermined names no check, whatever its outcomes.
    const plain = { ...end, items: undefined, verdict: { verdict: 'undetermined', failed: [] } };
    expect(rangeEndCheck({ rangeEnds: [plain as unknown as RangeEndReport] })).toBeUndefined();
  });

  it('names no failing requirement in a cell of the map that is undetermined', () => {
    const map = sweepSheet2(doc, 'L', 'gm_id', table, 3);
    // At the shortest length and the lowest gm/ID the gain fails, read on its own numbers; every
    // other cell is undetermined, because the engine cannot read the odd check.
    expect(map.verdicts[0][0]).toBe('non-compliant');
    expect(map.binding[0][0]).toBe('gain');
    const undetermined = map.verdicts.flatMap((row, yi) =>
      row.flatMap((v, xi) => (v === 'undetermined' ? [map.binding[yi][xi]] : [])),
    );
    expect(undetermined).toHaveLength(8);
    expect(undetermined.every((b) => b === null)).toBe(true);
  });
});
