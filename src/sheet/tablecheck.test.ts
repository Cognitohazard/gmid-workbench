import { describe, expect, it } from 'vitest';
import { withColumns } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import { table as simpleTable } from './library.fixtures';
import { idAcrossBox, type IdForward } from './tablecheck';

const DEVICES: [string, () => DeviceTable][] = [
  ['the simple device', () => simpleTable],
  ['the realistic device', ekvTable],
];

const box = (table: DeviceTable, more: Partial<IdForward> = {}): IdForward => ({
  device: 'M1',
  table,
  L: 5e-7,
  diode: false,
  bias: { vds: [0.3, 0.9], vsb: [0, 0.6] },
  vgs: [0.5, 0.7],
  ...more,
});

describe.each(DEVICES)('the way of the current across a box of voltages, on %s', (_, make) => {
  it('rises with the gate and the drain voltage, and falls with the body bias', () => {
    expect(idAcrossBox(box(make()))).toMatchObject({
      shown: true,
      ways: {
        vgs: { way: 'rising', strict: true },
        vds: { way: 'rising', strict: true },
        vsb: { way: 'falling', strict: true },
      },
      checks: [{ device: 'M1', moving: { vds: [0.3, 0.9], vsb: [0, 0.6], vgs: [0.5, 0.7] } }],
    });
  });

  it('refuses a planted fault, naming the place in the table and the two values', () => {
    // Three times the current at the points where V_SB is 0.5 V, so it rises into them.
    const t = make();
    const [id, vsb] = ['id', 'vsb'].map((q) => t.grid.quantities.get(q)!);
    const faulty = withColumns(t, { id: id.map((v, i) => (vsb[i] === 0.5 ? 3 * v : v)) });
    const r = idAcrossBox(box(faulty, { bias: { vds: [0.6, 0.6], vsb: [0, 0.9] } }));
    if (r.shown || r.reason.kind !== 'table-mixed') throw new Error('expected a mixed table');
    expect(r.reason).toMatchObject({ device: 'M1', axis: 'vsb' });
    const { from, to, values } = r.reason.example;
    expect(from).toBeLessThan(0.5);
    expect(to).toBeLessThanOrEqual(0.5);
    expect(values[1]).toBeGreaterThan(values[0]);
    expect(r.reason.falling).toBeGreaterThan(r.reason.rising);
  });

  it('refuses a current of zero at zero drain voltage, unless the caller allows it', () => {
    const t = make();
    const atZero = box(t, { bias: { vds: [0, 0.3], vsb: [0, 0] } });
    const [id, vds, vgs] = ['id', 'vds', 'vgs'].map((q) => t.grid.quantities.get(q)!);
    if (!id.some((v, i) => v === 0 && vds[i] === 0 && vgs[i] > 0.5)) {
      expect(idAcrossBox(atZero).shown).toBe(true);
      return;
    }
    expect(idAcrossBox(atZero)).toEqual({
      shown: false,
      reason: { kind: 'table-id-not-positive', device: 'M1' },
    });
    expect(idAcrossBox({ ...atZero, offAtZeroVds: true })).toMatchObject({
      shown: true,
      ways: { vgs: { way: 'rising', strict: true }, vds: { way: 'rising', strict: true } },
    });
  });

  it('refuses a box that the table does not reach', () => {
    const t = make();
    const asked = [
      box(t, { bias: { vds: [0.3, 2.5], vsb: [0, 0] } }),
      box(t, { vgs: [0.5, 9] }),
      box(t, { L: 5e-6 }),
      box(t, { diode: true, bias: { vsb: [0, 0] }, vgs: [0.5, 9] }),
    ].map((x) => idAcrossBox(x));
    expect(asked.map((r) => !r.shown && r.reason)).toEqual([
      expect.objectContaining({ kind: 'table-reach', axis: 'vds', asked: [0.3, 2.5] }),
      expect.objectContaining({ kind: 'table-reach', axis: 'vgs', asked: [0.5, 9] }),
      expect.objectContaining({ kind: 'table-reach', axis: 'l', asked: [5e-6, 5e-6] }),
      expect.objectContaining({ kind: 'table-reach', asked: [0.5, 9] }),
    ]);
  });
});
