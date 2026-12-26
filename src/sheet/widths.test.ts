// The width of each transistor, against the smallest width that its table gives. The width is typed
// in most cases, so the expected side of every comparison is the typed number itself.

import { describe, expect, it } from 'vitest';
import { MARGIN_SNAP_REL } from '../constants';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { widthCopies } from '../device';
import type { DeviceTable } from '../types';
import { describe as describeItem } from './describe';
import {
  MIN_WIDTH_CHECK_ID,
  checkLabelOf,
  checkUnitOf,
  runSheet,
  sweepSheet,
  validateSheet,
  widthsNotCheckedText,
  widthsOf,
} from './index';
import { linesOfFile, linesOnTables, m1Of, oneTransistor } from './file/file.fixtures';
import type { FileSheet } from './file';
import { olderForm } from './lines.fixtures';

const nm = 1e-9;
/** The width that the table is simulated at. */
const W0 = 1000 * nm;
/** The smallest width that the process draws. */
const SMALLEST = 420 * nm;

const demo = generateDemoDevice({ W: W0, vds: { min: 0, max: 1.2, step: 0.3 } });
/** A table with a name, which gives the smallest width where one is passed. */
const named = (t: DeviceTable, device: string, minWidth?: number): DeviceTable => ({
  ...t,
  id: { ...t.id, device },
  meta: { ...t.meta, ...(minWidth === undefined ? {} : { minWidth }) },
});
const nmos = named(demo, 'nch', SMALLEST);
const pmos = named(signedMirrorDemo(demo), 'pch', SMALLEST);

/** What a transistor states beside its width. */
type Stated = Readonly<Record<string, unknown>>;
/** One transistor M1 with a typed width. A drain voltage below zero makes it a PMOS transistor. */
const one = (W: number, vds = 0.6, states: Stated = {}): FileSheet =>
  oneTransistor(
    { type: vds < 0 ? 'p' : 'n', gm_id: 12, W: 'W_x', L: 0.5e-6, vds: Math.abs(vds), ...states },
    {
      params: [
        { name: 'W_x', owner: 'choice', value: W, unit: 'm', range: { min: 0.2e-6, max: 20e-6 } },
      ],
    },
  );
/** A sheet with each of `parts` as a block. */
const parent = (parts: Record<string, FileSheet>): FileSheet => ({
  formatVersion: 3,
  title: 'parent',
  blocks: Object.keys(parts).map((name) => ({ name, ref: name })),
  sheets: Object.entries(parts).map(([name, sheet]) => ({ name, sheet })),
});
const tables: Record<string, DeviceTable> = { nch: nmos, pch: pmos };
/** The result on `table`, with the transistors at the addresses in `others` on the tables named there. */
const run = (file: FileSheet, table = nmos, others: Record<string, string> = {}) =>
  runSheet(linesOnTables(file, others), table, (name) => tables[name]);

const POLARITIES: [string, DeviceTable, number][] = [
  ['NMOS', nmos, 0.6],
  ['PMOS', pmos, -0.6],
];

describe('the smallest width of a transistor', () => {
  describe.each(POLARITIES)('on %s', (_, table, vds) => {
    it.each([
      ['below the limit', 310 * nm, 'fail', 'non-compliant'],
      ['on the limit', SMALLEST, 'amber', 'feasible'],
      [
        'below the limit by rounding alone',
        SMALLEST * (1 - MARGIN_SNAP_REL / 2),
        'amber',
        'feasible',
      ],
      ['above the limit', 800 * nm, 'pass', 'feasible'],
    ])('%s', (_name, W, status, verdict) => {
      const res = run(one(W, vds), table);
      const [w] = widthsOf(res);
      expect(w).toMatchObject({ id: `M1.${MIN_WIDTH_CHECK_ID}`, device: 'M1' });
      expect(w.check).toMatchObject({ kind: 'physical', status, minWidth: true });
      expect(w.check.lhsValue).toBeCloseTo(W, 15);
      expect(w.check.rhsValue).toBe(SMALLEST);
      expect(res.verdict?.verdict).toBe(verdict);
      expect(res.widthsNotChecked).toBeUndefined();

      // The same transistor in a block of another sheet.
      const outer = run(parent({ m1: one(W, vds) }), table, { 'm1.M1': table.id.device });
      expect(widthsOf(outer)).toEqual([{ ...w, id: 'm1.M1.min-width', device: 'm1.M1' }]);
      expect(outer.verdict?.verdict).toBe(verdict);
    });
  });

  // On a table simulated at the smallest width, a wide transistor is drawn as parallel copies of
  // about that width. The number of copies leaves each one wide enough, so the whole width decides.
  it.each([
    [310, 1, 'fail'],
    [600, 1, 'pass'],
    [700, 1, 'pass'],
    [1200, 2, 'pass'],
    [2000, 4, 'pass'],
  ])('on a table simulated at that width, draws %d nm as %d', (W, copies, status) => {
    const narrow = named(
      generateDemoDevice({ W: SMALLEST, vds: { min: 0, max: 1.2, step: 0.3 } }),
      'nch',
      SMALLEST,
    );
    const doc = one(W * nm);
    const res = run(doc, narrow);
    const [{ check }] = widthsOf(res);
    expect(check.lhsValue).toBeCloseTo(W * nm, 15);
    expect(check.status).toBe(status);
    expect(res.verdict?.verdict).toBe(status === 'fail' ? 'non-compliant' : 'feasible');
    const { W: width, Wf } = m1Of(res).sizing!;
    expect(widthCopies([width], Wf!, SMALLEST)).toEqual([copies]);
  });

  it.each<[string, Stated]>([
    ['in triode', { gm_id: 8, vds: 0.05, region: 'triode' }],
    ['with no region required', { region: 'none' }],
    ['connected as a diode', { vds: undefined, diode: true }],
  ])('checks a transistor %s', (_, states) => {
    const res = run(one(310 * nm, 0.6, states));
    expect(m1Of(res).sizing?.ok).toBe(true);
    expect(widthsOf(res)[0].check.status).toBe('fail');
    expect(res.verdict?.verdict).toBe('non-compliant');
  });

  it('gives no number where the transistor is not sized', () => {
    const doc = one(800 * nm, 0.6, { gm_id: 90 });
    const res = run(doc);
    expect(m1Of(res).sizing?.ok).toBe(false);
    const [{ check }] = widthsOf(res);
    expect(check.status).toBe('na');
    expect(check.lhsValue).toBeNaN();
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('lists the transistors with the smallest margin first', () => {
    const res = run(
      parent({
        wide: one(5000 * nm),
        p: one(500 * nm, -0.6),
        off: one(500 * nm, 0.6, { gm_id: 90 }),
        narrow: one(310 * nm),
      }),
      nmos,
      { 'p.M1': 'pch' },
    );
    expect(widthsOf(res).map((d) => d.device)).toEqual(['narrow.M1', 'p.M1', 'wide.M1', 'off.M1']);
  });

  it('is called the smallest width, in metres, and says what is wrong with a failing one', () => {
    const doc = parent({ m1: one(310 * nm) });
    expect(checkLabelOf(linesOfFile(doc), 'm1.M1.min-width')).toBe('smallest width of m1.M1');
    expect(checkUnitOf(linesOfFile(doc), 'm1.M1.min-width')).toBe('m');
    const said = (d: FileSheet): string[] => {
      const res = run(d);
      const item = res.items!.find((i) => i.name === MIN_WIDTH_CHECK_ID)!;
      return describeItem(item).lines.map((l) => l.replace(/\s/g, ' '));
    };
    expect(said(doc).slice(0, 2)).toEqual([
      'Transistor m1.M1 is too narrow to be drawn.',
      'It is 310 nm wide, and the smallest width of its table is 420 nm.',
    ]);
    expect(said(one(310 * nm))[0]).toBe('Transistor M1 is too narrow to be drawn.');
  });

  it('keeps its name for itself', () => {
    const own = olderForm({
      title: 'one',
      formatVersion: 2,
      nodes: 'none',
      params: [],
      givens: { gm_id: '12', W: '0.8u', L: '0.5u', vds: '0.6' },
      equations: [],
      checks: [{ id: MIN_WIDTH_CHECK_ID, kind: 'spec', lhs: 'W', op: '>=', rhs: '1u' }],
    });
    expect(validateSheet(own).find((w) => w.severity === 'error')?.message).toMatch(
      /^check id "min-width" is the id of the check/,
    );
    // In a sheet file, the check belongs to the transistor, so the name is free.
    const none = linesOfFile({
      ...one(800 * nm),
      checks: [{ id: MIN_WIDTH_CHECK_ID, kind: 'critical', lhs: 'M1.W', op: '>=', rhs: 1e-6 }],
    });
    expect(validateSheet(none).filter((w) => w.severity === 'error')).toEqual([]);
  });

  it('has a curve in a sweep, where the table gives the width', () => {
    const curves = (table: DeviceTable) =>
      sweepSheet(linesOfFile(one(800 * nm)), 'W_x', table, 5).checks.map((c) => c.id);
    expect(curves(nmos)).toEqual(['M1.region', `M1.${MIN_WIDTH_CHECK_ID}`]);
    expect(curves(named(demo, 'nch'))).toEqual(['M1.region']);
  });
});

describe('a table that gives no smallest width', () => {
  const silent = named(demo, 'nch_x');
  const known: Record<string, DeviceTable> = { ...tables, nch_x: silent };
  const on = (file: FileSheet, others: Record<string, string> = {}) =>
    runSheet(linesOnTables(file, others), silent, (name) => known[name]);

  it('gives no check and no verdict of its own, and the result names it', () => {
    const res = on(one(110 * nm));
    expect(widthsOf(res)).toEqual([]);
    expect(res.blocks![0].checks.map((c) => c.id)).toEqual(['region']);
    expect(res.verdict?.verdict).toBe('feasible');
    expect(res.widthsNotChecked).toEqual({ tables: ['nch_x'], all: true });
    expect(widthsNotCheckedText(res.widthsNotChecked!)).toBe(
      'The table gives no smallest width, so no width is checked.',
    );
  });

  it('is named once, whatever number of transistors reads it', () => {
    const two = on(parent({ a: one(310 * nm), b: one(310 * nm), c: one(500 * nm) }), {
      'c.M1': 'nch',
    });
    expect(two.widthsNotChecked).toEqual({ tables: ['nch_x'], all: false });
    expect(widthsNotCheckedText(two.widthsNotChecked!)).toBe(
      'nch_x gives no smallest width, so its widths are not checked.',
    );
    expect(widthsOf(two).map((d) => d.device)).toEqual(['c.M1']);
    expect(widthsNotCheckedText({ tables: ['nch_x', 'pch_x'], all: true })).toBe(
      'The tables give no smallest width, so no width is checked.',
    );
    expect(widthsNotCheckedText({ tables: ['nch_x', 'pch_x'], all: false })).toBe(
      'nch_x and pch_x give no smallest width, so their widths are not checked.',
    );
  });
});
