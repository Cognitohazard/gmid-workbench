// A param name declared twice gives the param no one value: the structure gate withholds it and
// everything that reads it, and the sheet's own item names the param, both places and the fix.

import { describe, expect, it } from 'vitest';
import { sheet, table, REFS } from './library.fixtures';
import { runSheet, verdictText, lineText, textOf } from './index';
import { duplicateParams } from './gate';

describe('a param declared twice', () => {
  const doc = sheet('applications/sc-settling-to-ota-spec.json');
  const at = doc.params.findIndex((p) => p.name === 'CL');
  const twice = { ...doc, params: [...doc.params, { ...doc.params[at], value: 5e-12 }] };

  it('lists each name declared more than once, with every place', () => {
    expect(duplicateParams(twice.params)).toEqual([
      { name: 'CL', places: [at + 1, twice.params.length] },
    ]);
    expect(duplicateParams(doc.params)).toEqual([]);
  });

  it('reads undetermined, names both places and the fix, and picks neither value', () => {
    const res = runSheet(twice, table, undefined, REFS);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.feasible).toBe(false);
    expect(verdictText(res.verdict!).map(lineText)).toEqual([
      'The verdict is undetermined, because the statements of the sheet do not determine one design.',
    ]);
    const own = res.items?.find((i) => i.kind === 'sheet' && i.path.length === 0);
    expect(own?.status).toBe('failed');
    const said = own?.status === 'failed' ? textOf(own.cause) : undefined;
    expect(said?.lines).toContain(
      `The params list declares CL twice, at positions ${at + 1} and ${twice.params.length}, so no one value is the value of CL.`,
    );
    expect(said?.fixText).toBe('Keep one declaration of CL, and remove or rename the other.');
    // Neither value reaches a result: the param and what reads it have no number.
    expect(res.values.CL).toBeUndefined();
    expect(res.values.CL_eff).toBeUndefined();
    expect(res.items?.find((i) => i.name === 'CL_eff')?.status).toBe('withheld');
    expect(res.items?.find((i) => i.kind === 'sheet' && i.path[0] === 'in')?.status).toBe(
      'withheld',
    );
    // What does not read the param is still evaluated.
    expect(res.values.SR_req).toBeCloseTo(0.5 / ((0.3 * 20e-9) / 2), 0);
  });

  it('withholds a block whose own params declare a name twice, and says why', () => {
    const beta = sheet('mirrors-bias/beta-multiplier-bias.json');
    const m1 = beta.blocks!.find((b) => b.name === 'm1')!.doc!;
    m1.params.push({ ...m1.params[1], value: 2e-6 });
    const res = runSheet(beta, table, undefined, REFS);
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(
      res.warnings.some((w) => /declares L1 twice, at positions 2 and 4/.test(w.message)),
    ).toBe(true);
  });
});
