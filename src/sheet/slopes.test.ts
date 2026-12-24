// The slopes of gm in a design sheet: a distortion equation, and what a run says where a slope has no
// number, is not exact, or is asked for by another name.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../demo';
import { makeGrid } from '../grid';
import { lookup } from '../lookup';
import { runCaveats } from '../picker';
import { fixTable } from '../series';
import type { DeviceTable } from '../types';
import {
  describe as describeItem,
  lineText,
  runSheet,
  type SheetDoc,
  type SheetResult,
} from './index';

const demo = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });
const nch: DeviceTable = { ...demo, id: { ...demo.id, device: 'nch' } };

/** The table with every tenth gate voltage, so with a step of 100 mV. */
function wide(table: DeviceTable): DeviceTable {
  const { axes, quantities } = table.grid;
  const n = axes[axes.length - 1].values.length;
  const thin = (col: Float64Array): Float64Array => col.filter((_, i) => (i % n) % 10 === 0);
  return {
    ...table,
    grid: makeGrid(
      axes.map((a) => (a.name === 'vgs' ? { ...a, values: thin(a.values) } : a)),
      new Map([...quantities].map(([key, col]) => [key, thin(col)])),
    ),
  };
}

const provides = ['gm', 'dgm', 'd2gm'];
/** What a transistor states beside its length and its drain voltage. */
type Stated = Omit<NonNullable<SheetDoc['givens']>, 'L'>;
const transistor = (givens: Stated): SheetDoc => ({
  title: 'one transistor',
  polarity: 'n',
  params: [],
  givens: { L: '5e-7', vds: '0.6', ...givens },
  equations: [],
  checks: [],
  provides,
});
/** A sheet with one transistor M1 and one equation. */
const sheet = (givens: Stated, name: string, expr: string): SheetDoc => ({
  title: 'distortion',
  polarity: 'n',
  formatVersion: 2,
  nodes: 'none',
  params: [{ name: 'A', value: 0.01, unit: 'V' }],
  equations: [{ name, expr, unit: '1' }],
  checks: [],
  blocks: [{ name: 'M1', params: {}, doc: transistor(givens) }],
});
const hd3 = 'A^2/96*abs(M1__d2gm/M1__gm - 3*(M1__dgm/M1__gm)^2)';
const messages = (res: SheetResult): string[] => res.warnings.map((w) => w.message);

describe('a distortion equation', () => {
  it('reads the slopes at the operating point of the transistor, with units that agree', () => {
    const res = runSheet(sheet({ id: '1e-5', gm_id: '12' }, 'HD3', hd3), nch);
    expect(messages(res)).toEqual([]);
    const vgs = res.blocks![0].sizing!.vgs!;
    const { gm, dgm, d2gm } = lookup(fixTable(nch, { vds: 0.6 }), { l: 5e-7, vgs }).values;
    const paper = (0.01 ** 2 / 96) * Math.abs(d2gm / gm - 3 * (dgm / gm) ** 2);
    expect(res.values.HD3 / paper).toBeCloseTo(1, 2);
  });

  it('has no number at an end of the table, and the message names the table and the end', () => {
    for (const [vgs, at, end, beyond] of [
      ['1.19', '1.19\u00a0V', 'ends at 1.2\u00a0V', 'above 1.2\u00a0V'],
      ['0.005', '5\u00a0mV', 'starts at 0\u00a0V', 'below 0\u00a0V'],
    ]) {
      const res = runSheet(sheet({ W: '1e-6', vgs }, 'HD3', hd3), nch);
      expect(res.values.HD3).toBeUndefined();
      const item = res.items!.find((i) => i.name === 'HD3')!;
      const { lines, fix } = describeItem(item);
      expect(lines).toEqual([
        'HD3 gives no number.',
        'HD3 reads d2gm of transistor M1, which gives no number.',
        `Transistor M1 has a gate-source voltage of ${at}, and table nch ${end}.`,
        'A slope of gm needs a stored point on each side.',
      ]);
      expect(lineText(fix!)).toBe(
        `Load a table of transistor M1 that holds a gate-source voltage ${beyond}.`,
      );
    }
  });

  it('on a table with a wide step carries one warning that names the step', () => {
    const doc = sheet({ id: '1e-5', gm_id: '12' }, 'HD3', hd3);
    const res = runSheet(doc, wide(nch));
    expect(res.values.HD3).toBeGreaterThan(0);
    expect(messages(res)).toEqual([
      'table nch has a V_GS step of 100\u00a0mV, so dgm and d2gm are not exact. ' +
        'What reads it here: equation "HD3". Load a table with a V_GS step of 50\u00a0mV or less.',
    ]);
    expect(runCaveats(res).sentences).toContain(
      'a wide V_GS step, so dgm and d2gm are not exact: table nch',
    );
    const plain = sheet({ id: '1e-5', gm_id: '12' }, 'g', 'M1__gm/M1__gm');
    expect(messages(runSheet(plain, wide(nch)))).toEqual([]);
  });
});

describe('the name gm2', () => {
  it('is answered with the name of the slope of gm', () => {
    const res = runSheet(sheet({ id: '1e-5', gm_id: '12' }, 'HD2', 'A/4*M1__gm2/M1__gm'), nch);
    expect(messages(res).join(' ')).toContain('dgm of a transistor is the slope of gm along V_GS.');
  });

  it('stays the name of a value or an equation of the sheet', () => {
    const doc = sheet({ id: '1e-5', gm_id: '12' }, 'gm2', 'M1__gm/M1__gm');
    const res = runSheet(doc, nch);
    expect([res.values.gm2, messages(res)]).toEqual([1, []]);
  });
});

describe('a transistor whose gm/ID hardly sets W', () => {
  it('carries the warning of its sizing, and the verdict stays', () => {
    const at = (gm_id: string) => runSheet(sheet({ id: '1e-5', gm_id }, 'one', '1'), nch);
    const res = at('28');
    expect(res.verdict?.verdict).toBe(at('12').verdict?.verdict);
    expect(messages(res)).toEqual([
      expect.stringContaining('M1": At gm/ID 28, 1\u00a0% more gm/ID'),
    ]);
  });
});
