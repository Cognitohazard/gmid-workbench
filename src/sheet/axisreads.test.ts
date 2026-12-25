import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { axisSpan, onSpan, typedAxisReads } from './axisreads';
import { readSheet } from './file';
import { sheet, REFS } from './library.fixtures';
import { linesOfFile, oneTransistor } from './file/file.fixtures';
import type { LinedSheet } from './lines';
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

  it('names the device that each transistor is on', () => {
    const line = (name: string, device?: string) => ({
      ...{ name, type: 'n' as const, d: 'd', g: 'd', s: 'gnd', b: 'gnd', L: 'L', gm_id: 12 },
      ...(device ? { device } : {}),
    });
    const inner = { formatVersion: 3 as const, title: 'two', ports: ['d'] };
    const { lines } = readSheet({
      ...inner,
      params: [{ name: 'L', owner: 'choice', value: 5e-7, unit: 'm' }],
      transistors: [line('M1', 'nch'), line('M2')],
      blocks: [{ name: 'X1', ref: 'two', device: 'lvt', ports: { d: 'd' }, params: { L: 'L' } }],
      sheets: [
        {
          name: 'two',
          sheet: {
            ...inner,
            params: [{ name: 'L', owner: 'choice', value: 1e-6, unit: 'm' }],
            transistors: [line('M1', 'hvt'), line('M2')],
          },
        },
      ],
    });
    const deviceOf = (doc: LinedSheet) =>
      typedAxisReads(doc).map((r) => [r.path.join('.'), r.param, r.device]);
    const inBlock = [
      ['X1.M1', 'L', 'hvt'],
      ['X1.M2', 'L', 'lvt'],
    ];
    expect(deviceOf(lines!)).toEqual([...inBlock, ['M1', 'L', 'nch'], ['M2', 'L', undefined]]);
    // One whose channel type leaves its device open reads no table.
    const [M1, ...others] = lines!.transistors;
    const channel = { polarity: 'n' as const, candidates: [] };
    expect(deviceOf({ ...lines!, transistors: [{ ...M1, channel }, ...others] })).toEqual([
      ...inBlock,
      ['M2', 'L', undefined],
    ]);
  });

  it('reads what a transistor without nodes states, and skips an expression', () => {
    const doc = linesOfFile(
      oneTransistor(
        { L: 'Lx', gm_id: 12, id: '10u', vds: ' VD ', vsb: '0*VD' },
        {
          params: [
            { name: 'Lx', owner: 'choice', value: 5e-7, unit: 'm' },
            { name: 'VD', owner: 'spec', value: 0.6, unit: 'V' },
          ],
        },
      ),
    );
    expect(typedAxisReads(doc)).toEqual([
      { param: 'Lx', path: ['M1'], axis: 'l' },
      { param: 'VD', path: ['M1'], axis: 'vds' },
    ]);
  });

  it('reads the sheet’s own givens, and skips a solved param', () => {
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
