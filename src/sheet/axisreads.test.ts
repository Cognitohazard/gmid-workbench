import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { axisSpan, onSpan, typedAxisReads } from './axisreads';
import { sheet, REFS } from './library.fixtures';
import { resolveSheetRefs } from './resolve';
import type { SheetDoc } from './types';

describe('typedAxisReads', () => {
  it('follows a typed length through block entries and a resolved reference', () => {
    const doc = resolveSheetRefs(sheet('otas/five-transistor-ota.json'), REFS).doc;
    const reads = typedAxisReads(doc)
      .map((r) => `${r.param}@${r.path.join('.')}:${r.axis}`)
      .sort();
    // bias (a library reference) and tail read L_tail; in and inr read L_in; ldr and ld read
    // L_ld. Every other given is an expression or a solved node voltage, which the engine reads.
    expect(reads).toEqual([
      'L_in@in:l',
      'L_in@inr:l',
      'L_ld@ld:l',
      'L_ld@ldr:l',
      'L_tail@bias:l',
      'L_tail@tail:l',
    ]);
  });

  it('reads the sheet’s own givens, and skips a solved param and an expression', () => {
    const doc: SheetDoc = {
      title: 'one device',
      params: [
        { name: 'Lx', value: 5e-7, unit: 'm' },
        { name: 'VD', value: 0.6, unit: 'V' },
        { name: 'VS', value: 0.2, unit: 'V', min: 0, max: 1, solveFor: 'gm' },
      ],
      givens: { L: 'Lx', gm_id: '12', id: '10u', vds: ' VD ', vsb: 'VS' },
      equations: [],
      checks: [],
    };
    expect(typedAxisReads(doc)).toEqual([
      { param: 'Lx', path: [], axis: 'l' },
      { param: 'VD', path: [], axis: 'vds' },
    ]);
  });
});

describe('axisSpan and onSpan', () => {
  const t = generateDemoDevice({ lengths: [1e-6, 4e-6] });
  it('gives the span a table holds and tests a value against it', () => {
    const span = axisSpan(t, 'l')!;
    expect(span).toEqual([1e-6, 4e-6]);
    expect(onSpan(5e-7, span)).toBe(false);
    expect(onSpan(1e-6, span)).toBe(true);
    expect(onSpan(4e-6 * (1 + 1e-12), span)).toBe(true);
    expect(axisSpan(t, 'vsb')).toBeUndefined();
  });
});
