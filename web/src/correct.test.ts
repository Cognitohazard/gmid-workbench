import { describe, expect, it } from 'vitest';
import type { TypedOutside } from '@gmid/mostab-core';
import { outsideText } from './correct';

const L: TypedOutside = {
  path: [],
  param: 'L_in',
  quantity: 'l',
  value: 0.5,
  reads: [{ device: 'in', held: [1.5e-7, 2e-6] }],
  held: [1.5e-7, 2e-6],
};

describe('the message at a typed value outside its table', () => {
  it('gives the value as it was typed, and the range of the table', () => {
    expect(outsideText(L, { unit: 'm' })).toBe(
      'L is 0.5\u00a0m. The table has 150\u00a0nm to 2\u00a0µm.',
    );
    expect(outsideText({ ...L, value: 5e-9 }, { unit: 'm', displayUnit: 'nm' })).toBe(
      'L is 5\u00a0nm. The table has 150 to 2000\u00a0nm.',
    );
  });

  it('names a voltage by its symbol', () => {
    const vds = { ...L, param: 'V_x', quantity: 'vds', value: 2.4, held: [0, 1.8] as const };
    const reads = [{ device: 'in', held: vds.held }];
    expect(outsideText({ ...vds, reads }, { unit: 'V' })).toBe(
      'V<sub>DS</sub> is 2.4\u00a0V. The table has 0 to 1.8\u00a0V.',
    );
  });

  it('gives the range that several tables share, or says that they share none', () => {
    const other = { device: 'ld', held: [3e-7, 4e-6] } as const;
    expect(
      outsideText({ ...L, reads: [...L.reads, other], held: [3e-7, 2e-6] }, { unit: 'm' }),
    ).toBe('L is 0.5\u00a0m. The tables share 300\u00a0nm to 2\u00a0µm.');
    expect(outsideText({ ...L, held: undefined }, { unit: 'm' })).toBe(
      'L is 0.5\u00a0m. The tables of these transistors share no value.',
    );
  });

  it('names what the range follows from, where the caller gives it', () => {
    const o = { quantity: 'gm_id', value: 40, held: [1.088, 29.54] as const, reads: [] };
    expect(outsideText(o, { unit: '1/V', at: 'this L' })).toBe(
      'g<sub>m</sub>/I<sub>D</sub> is 40. At this L the table has 1.088 to 29.54.',
    );
  });

  it('says that the range of a gm/ID is the one at this length or at this bias', () => {
    const held = [1.4, 29.7] as const;
    const gmId = { ...L, param: 'gm_id_in', quantity: 'gm_id', value: 900, held };
    expect(outsideText(gmId, { unit: '1/V' })).toMatch(
      / is 900.*\. At this bias the table has 1\.4.* to 29\.7.*\.$/,
    );
    const at = (...lengths: number[]) =>
      outsideText({ ...gmId, reads: lengths.map((L) => ({ device: 'in', held, L })) }, {});
    expect(at(5e-7)).toContain('At this L the table has 1.4 to 29.7.');
    expect(at(5e-7, 1e-6)).toContain('At these lengths the table has 1.4 to 29.7.');
  });
});
