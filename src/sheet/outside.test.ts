// A read beyond a device's table is one outcome wherever a sheet makes it: the device is not sized,
// the result holds one typed record of what was asked and what the table holds, everything that
// reads the device is withheld with the device as its cause, and the point has no answer. These
// tests follow that outcome through each place a sheet reaches — the design point, a composed
// block, a sweep, a sensitivity, a search — on the present demo table, which stops at
// vds = 1.2 V, and on the full-range device, which reaches the supply.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { gapGroups, lineText, outsideMessage, stopClause, stopLines } from './describe';
import { whyUnmeasured } from './eval';
import { runSheet, sheetSensitivities, sweepSheet, withParams } from './index';
import { sheet, REFS, shortTable } from './library.fixtures';
import { linesOfFile, m1Of, oneTransistor } from './file/file.fixtures';
import type { FileSheet } from './file';
import type { LinedSheet } from './lines';
import { outsideIn } from './types';

const dev = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.05 },
  vsb: { min: 0, max: 0.4, step: 0.05 },
});

/** One device at a stated drain voltage `VD`, with an equation and a check that read the device
 *  and an equation and a check that read only a param. */
const deviceFile = (VD: number): FileSheet =>
  oneTransistor(
    { L: 0.5e-6, gm_id: 'gm_id', id: 20e-6, vds: 'VD', vsb: 0 },
    {
      params: [
        { name: 'VD', owner: 'choice', value: VD, unit: 'V', range: { min: 0.2, max: 1.5 } },
        { name: 'gm_id', owner: 'choice', value: 12, range: { min: 6, max: 18 } },
        { name: 'VDD', owner: 'spec', value: 1.8, unit: 'V' },
      ],
      equations: [
        { name: 'gain', expr: 'M1.gm/M1.gds' },
        { name: 'room', expr: 'VDD - VD' },
      ],
      checks: [
        { id: 'gain-spec', kind: 'critical', lhs: 'gain', op: '>=', rhs: 10 },
        { id: 'room-spec', kind: 'critical', lhs: 'room', op: '>=', rhs: 0.2 },
      ],
    },
  );
const device = (VD = 0.6): LinedSheet => linesOfFile(deviceFile(VD));

describe('a read beyond the table at the design point', () => {
  const res = runSheet(device(1.3), dev);
  const m1 = m1Of(res);

  it('does not size the device, and holds one record generated into one error', () => {
    expect(m1.sizing?.ok).toBe(false);
    const record = { quantity: 'vds', asked: 1.3, held: [0, expect.closeTo(1.2, 12)] };
    expect(outsideIn(res)).toEqual([{ ...record, device: 'M1' }]);
    // The finding adds the value on the sheet that sets the drain voltage.
    expect(res.warnings.filter((w) => w.severity === 'error').map((w) => w.message)).toEqual([
      outsideMessage(outsideIn(res)[0]).replace('Load a table', 'Change VD, or load a table'),
    ]);
  });

  it('withholds what reads the device, with the device as the cause, and evaluates the rest', () => {
    expect(res.values.gain).toBeUndefined();
    expect(res.withheld?.gain).toBe('M1');
    expect(res.withheld?.M1__gm).toBe('M1');
    // What reads no device is still evaluated and shown.
    expect(res.values.room).toBeCloseTo(0.5, 12);
    expect(res.checks.find((c) => c.id === 'room-spec')?.status).toBe('pass');
    expect(res.checks.find((c) => c.id === 'gain-spec')).toMatchObject({
      status: 'na',
      detail: 'Not calculated, because transistor M1 is outside its table.',
    });
    expect(m1.checks.find((c) => c.id === 'region')?.status).toBe('na');
    // What waits on the device is one line, not a finding for each: the gain, its requirement and
    // the saturation that the engine requires.
    expect(res.warnings.filter((w) => w.rule === 'sheet-follow-on').map((w) => w.message)).toEqual([
      '1 value and 2 requirements are not calculated, because transistor M1 is outside its ' +
        'table.',
    ]);
  });

  it('is undetermined, with the reason that the sizing of its device gives', () => {
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(whyUnmeasured(res)).toBe(outsideMessage(outsideIn(res)[0]));
  });

  it('names a block whose device was read beyond its table by its path, and withholds its outputs', () => {
    const parent = linesOfFile({
      formatVersion: 3,
      title: 'parent',
      blocks: [{ name: 'amp', ref: 'one' }],
      equations: [{ name: 'twice', expr: '2*amp.gain' }],
      sheets: [{ name: 'one', sheet: { ...deviceFile(1.3), provides: ['gain', 'room'] } }],
    });
    const r = runSheet(parent, dev);
    expect(outsideIn(r).map((o) => [o.device, o.quantity, o.asked])).toEqual([
      ['amp.M1', 'vds', 1.3],
    ]);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(whyUnmeasured(r)).toBe(
      'Transistor amp.M1 asks for a drain-source voltage of 1.3\u00a0V. The table holds drain-source ' +
        'voltages from 0\u00a0V to 1.2\u00a0V. Load a table of transistor amp.M1 that holds a ' +
        'drain-source voltage of 1.3\u00a0V.',
    );
    expect(r.withheld?.twice).toBe('amp.M1');
    expect(r.values.amp__room).toBeCloseTo(0.5, 12);
  });
});

describe('a sweep across the edge of the table', () => {
  const sw = sweepSheet(device(), 'VD', dev, 14, undefined, undefined, { windows: true });

  it('marks each sample read beyond the table, with its record', () => {
    for (let i = 0; i < sw.x.length; i++) {
      const beyond = sw.x[i] > 1.2 + 1e-12;
      expect([sw.x[i], sw.outside[i].length > 0]).toEqual([sw.x[i], beyond]);
      if (beyond) {
        expect(sw.outside[i].map((r) => [r.quantity, r.asked])).toEqual([['vds', sw.x[i]]]);
        expect(sw.verdicts[i]).toBe('undetermined');
        expect(sw.complete[i]).toBe(false);
      }
    }
  });

  it('leaves the margins that read the device null there, and the others measured', () => {
    const gain = sw.checks.find((c) => c.id === 'gain-spec')!;
    const room = sw.checks.find((c) => c.id === 'room-spec')!;
    sw.x.forEach((x, i) => {
      if (sw.outside[i].length) {
        expect(gain.marginPct[i]).toBeNull();
        expect(room.marginPct[i]).not.toBeNull();
      } else expect(gain.marginPct[i]).not.toBeNull();
    });
  });

  it('ends a passing stretch where the table ends, and says so', () => {
    const last = sw.windows![sw.windows!.length - 1];
    expect(last.hi).toBeLessThanOrEqual(1.2 + 1e-12);
    expect(last.above).toEqual([]);
    expect(last.aboveOutside?.map((r) => r.quantity)).toEqual(['vds']);
    expect(last.aboveOutside![0].asked).toBeGreaterThan(1.2);
    expect(lineText(stopClause(last.aboveStop!)!)).toBe('transistor M1 is outside its table');
    // The fix names the drain voltage just past the edge.
    expect(stopLines(last.aboveStop!).map(lineText)).toContainEqual(
      expect.stringMatching(
        /^Change VD, or load a table .* that holds a drain-source voltage above 1\.2\sV\.$/,
      ),
    );
  });

  it('gives each sample without a design its cause, and each other sample its failing checks', () => {
    sw.x.forEach((x, i) => {
      const run = runSheet(withParams(device(), { VD: x }), dev);
      const none = run.verdict!.verdict === 'undetermined' || run.verdict!.verdict === 'infeasible';
      expect(sw.stops[i], `at ${x}`).toEqual(none ? { failed: run.verdict!.failed } : null);
      expect(sw.failing[i], `at ${x}`).toEqual(
        run.checks.filter((c) => c.kind !== 'advisory' && c.status === 'fail').map((c) => c.id),
      );
    });
    expect(gapGroups(sw.stops.map((stop) => ({ stop }))).map((g) => g.count)).toEqual([
      sw.stops.filter((s) => s).length,
    ]);
  });
});

describe('a sensitivity at the edge of the table', () => {
  it('never reports a slope from a probe read beyond the table', () => {
    // At VD = 1.2 V the device sits on the table's last vds node: a central probe 1 % up asks for
    // 1.212 V. That probe is not used; the knob is differenced on the side that stays on the table,
    // and the entry says why.
    const [row] = sheetSensitivities(device(1.2), dev, undefined, { params: ['VD'] });
    expect(row.outside?.map((r) => r.quantity)).toEqual(['vds']);
    expect(row.error).toMatch(
      /^The evaluation at VD = 1\.212\u00a0V reads a device beyond its table, so it is not used\. .* The slope is taken on the other side instead\.$/,
    );
    const gain = row.checks.find((c) => c.id === 'gain-spec')!;
    expect(Number.isFinite(gain.dMarginPerUnit)).toBe(true);
    expect(gain.dMarginPerUnit).not.toBe(0);
    expect(gain.deltaPlus).toBeNaN();
    expect(Number.isFinite(gain.deltaMinus)).toBe(true);
  });

  it('gives no numbers at all where every probe and the design itself are beyond the table', () => {
    const rows = sheetSensitivities(device(1.3), dev, undefined, { params: ['VD'] });
    expect(rows[0].checks).toEqual([]);
    expect(rows[0].error).toMatch(/reads a device beyond its table at its own values/);
  });
});

describe('a search one end of whose range is beyond the table', () => {
  it('finds a root that lies on the table, and is undetermined when the root lies beyond it', () => {
    // The folded cascode at a low common mode: its tail node's root lies where the present table
    // cannot read the input pair (beyond 1.2 V of drain voltage). The search steps in from that end
    // and finds no crossing in what is left — not shown to be the design's failure, so undetermined.
    // The full-range device reads that stretch and gives the design's own verdict.
    const doc = withParams(sheet('otas/folded-cascode-ota.json'), { CM_dc: 0.7 });
    const short = runSheet(doc, shortTable, undefined, REFS);
    expect(short.verdict?.verdict).toBe('undetermined');
    expect(short.solve).toMatchObject({ kind: 'no-solution', endsRead: false });
    expect(whyUnmeasured(short)).toMatch(
      /Load a table of transistor in that holds drain-source voltages above 1\.2\u00a0V\.$/,
    );
    const full = runSheet(doc, ekvTable(), undefined, REFS);
    expect(full.solve).toEqual({ kind: 'settled' });
    expect(outsideIn(full)).toEqual([]);
    expect(full.verdict?.verdict).toBe('non-compliant');
  });
});
