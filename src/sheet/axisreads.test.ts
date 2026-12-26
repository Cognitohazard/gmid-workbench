import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { axisSpan, onSpan, typedAxisReads } from './axisreads';
import { sheet } from './library.fixtures';
import { linesOfFile, linesOnTables, oneTransistor } from './file/file.fixtures';
import type { LinedSheet } from './lines';

describe('typedAxisReads', () => {
  it('follows a typed length into each transistor, also in a block', () => {
    const doc = sheet('otas/five-transistor-ota.json');
    const reads = typedAxisReads(doc)
      .map((r) => `${r.param}@${r.path.join('.')}:${r.axis}`)
      .sort();
    // The bias block and tail read L_tail, in and inr read L_in, and ldr and ld read L_ld. The node
    // voltages follow from the circuit.
    expect(reads).toEqual([
      'L_in@in:l',
      'L_in@inr:l',
      'L_ld@ld:l',
      'L_ld@ldr:l',
      'L_tail@bias.ref:l',
      'L_tail@tail:l',
    ]);
  });

  it('names the device that each transistor is on', () => {
    const pair = {
      ...{ formatVersion: 3 as const, title: 'two', ports: ['d'] },
      transistors: ['M1', 'M2'].map((name) => ({
        ...{ name, type: 'n' as const, d: 'd', g: 'd', s: 'gnd', b: 'gnd', L: 'L', gm_id: 12 },
      })),
    };
    const lines = linesOnTables(
      {
        ...pair,
        params: [{ name: 'L', owner: 'choice', value: 5e-7, unit: 'm' }],
        blocks: [{ name: 'X1', ref: 'two', ports: { d: 'd' }, params: { L: 'L' } }],
        sheets: [
          {
            name: 'two',
            sheet: { ...pair, params: [{ name: 'L', owner: 'choice', value: 1e-6, unit: 'm' }] },
          },
        ],
      },
      { M1: 'nch', 'X1.M1': 'hvt', 'X1.M2': 'lvt' },
    );
    const deviceOf = (doc: LinedSheet) =>
      typedAxisReads(doc).map((r) => [r.path.join('.'), r.param, r.device]);
    const inBlock = [
      ['X1.M1', 'L', 'hvt'],
      ['X1.M2', 'L', 'lvt'],
    ];
    expect(deviceOf(lines)).toEqual([...inBlock, ['M1', 'L', 'nch'], ['M2', 'L', undefined]]);
    // One whose channel type leaves its device open reads no table.
    const [M1, ...others] = lines.transistors;
    const channel = { polarity: 'n' as const, candidates: [] };
    expect(deviceOf({ ...lines, transistors: [{ ...M1, channel }, ...others] })).toEqual([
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

  it('skips a value that the tool finds', () => {
    const doc = linesOfFile(
      oneTransistor(
        { L: 5e-7, gm_id: 12, id: 1e-5, vds: 'VD', vsb: 'VS' },
        {
          params: [
            { name: 'VD', owner: 'spec', value: 0.6, unit: 'V' },
            { name: 'VS', owner: 'choice', value: 'find', unit: 'V', range: { min: 0, max: 1 } },
          ],
          required: { 'M1.gmb': 2e-5 },
        },
      ),
    );
    expect(typedAxisReads(doc)).toEqual([{ param: 'VD', path: ['M1'], axis: 'vds' }]);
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
