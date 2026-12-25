// The selectors that name a check by its margin read only a margin a reader may take
// (marginReadable): a requirement whose item is not read, withheld, or failed for another cause
// than failing has no margin, whatever number its outcome carries.

import { describe, expect, it } from 'vitest';
import { table } from './library.fixtures';
import { bindingCheck, limitingCheck, runSheet, tightestRequirement } from './index';
import { linesOfFile, oneTransistor } from './file/file.fixtures';
import type { LinedSheet } from './lines';

const known = linesOfFile(
  oneTransistor(
    // No region requirement, so the two checks below are all there is to read.
    { L: 5e-7, gm_id: 12, id: 2e-5, vds: 0.5, region: 'none' },
    {
      equations: [{ name: 'A', expr: 'M1.gm_gds' }],
      checks: [
        { id: 'odd', kind: 'critical', lhs: 'A', op: '>=', rhs: 1000 },
        { id: 'gain', kind: 'critical', lhs: 'A', op: '>=', rhs: 10 },
      ],
    },
  ),
);
/** A transistor whose gain check passes, beside a check with an operator the engine does not know: its
 *  sides give numbers and a negative margin, but the engine does not read it. The reader of a file
 *  refuses such a check, and a program can still give it to the calculation. */
const doc: LinedSheet = {
  ...known,
  checks: known.checks.map((c) => (c.id === 'odd' ? { ...c, op: '=>' as never } : c)),
};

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
});
