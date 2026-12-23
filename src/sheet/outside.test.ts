// A read beyond a device's table is one outcome wherever a sheet makes it: the device is not sized,
// the result holds one typed record of what was asked and what the table holds, everything that
// reads the device is withheld with the device as its cause, and the point has no answer. These
// tests follow that outcome through each place a sheet reaches — the design point, a composed
// block, a sweep, a sensitivity, a search — on the present demo table, which stops at
// vds = 1.2 V, and on the full-range device, which reaches the supply.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import {
  describe as describeItem,
  gapGroups,
  lineText,
  outsideMessage,
  stopClause,
  stopFix,
  stopLines,
} from './describe';
import { whyUnmeasured } from './eval';
import {
  resolveSheetRefs,
  runSheet,
  sheetSensitivities,
  sweepSheet,
  typedOutside,
  withParams,
  type TypedOutside,
} from './index';
import { sheet, REFS, shortTable } from './library.fixtures';
import { outsideIn, type SheetBlock, type SheetDoc, type SheetResult } from './types';

const dev = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.05 },
  vsb: { min: 0, max: 0.4, step: 0.05 },
});

/** One device at a stated drain voltage `VD`, with an equation and a check that read the device
 *  and an equation and a check that read only a param. */
const device = (VD = 0.6, over: Partial<SheetDoc> = {}): SheetDoc => ({
  title: 'one device',
  polarity: 'n',
  formatVersion: 2,
  nodes: 'none',
  params: [
    {
      name: 'VD',
      value: VD,
      unit: 'V',
      min: 0.2,
      max: 1.5,
      role: 'choice',
      class: 'independent',
    },
    { name: 'gm_id', value: 12, min: 6, max: 18, role: 'choice' },
    { name: 'VDD', value: 1.8, unit: 'V' },
  ],
  givens: { L: '0.5u', gm_id: 'gm_id', id: '20u', vds: 'VD', vsb: '0' },
  equations: [
    { name: 'gain', expr: 'gm/gds' },
    { name: 'room', expr: 'VDD - VD' },
  ],
  checks: [
    { id: 'gain-spec', kind: 'spec', lhs: 'gain', op: '>=', rhs: '10' },
    { id: 'room-spec', kind: 'spec', lhs: 'room', op: '>=', rhs: '0.2' },
  ],
  ...over,
});

describe('a read beyond the table at the design point', () => {
  const res = runSheet(device(1.3), dev);

  it('does not size the device, and holds one record generated into one error', () => {
    expect(res.sizing?.ok).toBe(false);
    const record = { device: 'givens', quantity: 'vds', asked: 1.3, held: [0, 1.2] as const };
    expect(res.sizing?.outside).toEqual([{ ...record, held: [0, expect.closeTo(1.2, 12)] }]);
    expect(res.sizing?.error).toBe(outsideMessage(res.sizing!.outside![0]));
    // The finding adds the value on the sheet that sets the drain voltage.
    expect(res.warnings.filter((w) => w.severity === 'error').map((w) => w.message)).toEqual([
      res.sizing?.error?.replace('Load a table', 'Change VD, or load a table'),
    ]);
    expect(outsideIn(res)).toEqual(res.sizing?.outside);
  });

  it('withholds what reads the device, with the device as the cause, and evaluates the rest', () => {
    expect(res.values.gain).toBeUndefined();
    expect(res.withheld?.gain).toBe('givens');
    expect(res.withheld?.gm).toBe('givens');
    // What reads no device is still evaluated and shown.
    expect(res.values.room).toBeCloseTo(0.5, 12);
    expect(res.checks.find((c) => c.id === 'room-spec')?.status).toBe('pass');
    for (const id of ['gain-spec', 'region'])
      expect(res.checks.find((c) => c.id === id)).toMatchObject({
        status: 'na',
        detail: 'Not calculated, because the device of this sheet is outside its table.',
      });
    // What waits on the device is one line, not a finding for each: the gain, its requirement and
    // the saturation that the engine requires.
    expect(res.warnings.filter((w) => w.rule === 'sheet-follow-on').map((w) => w.message)).toEqual([
      '1 value and 2 requirements are not calculated, because the device of this sheet is outside ' +
        'its table.',
    ]);
  });

  it('is undetermined, with the reason that the sizing of its device gives', () => {
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(whyUnmeasured(res)).toBe(res.sizing?.error);
  });

  it('names a block whose device was read beyond its table by its path, and withholds its outputs', () => {
    const parent: SheetDoc = {
      title: 'parent',
      polarity: 'n',
      params: [],
      blocks: [{ name: 'amp', doc: { ...device(1.3), provides: ['gain', 'room'] } }],
      equations: [{ name: 'twice', expr: '2*amp__gain' }],
      checks: [],
    };
    const r = runSheet(parent, dev);
    expect(outsideIn(r).map((o) => [o.device, o.quantity, o.asked])).toEqual([['amp', 'vds', 1.3]]);
    expect(r.verdict?.verdict).toBe('undetermined');
    expect(whyUnmeasured(r)).toBe(
      'Transistor amp asks for a drain-source voltage of 1.3\u00a0V. The table holds drain-source ' +
        'voltages from 0\u00a0V to 1.2\u00a0V. Load a table of transistor amp that holds a ' +
        'drain-source voltage of 1.3\u00a0V.',
    );
    expect(r.withheld?.twice).toBe('amp');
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
    expect(lineText(stopClause(last.aboveStop!)!)).toBe(
      'the device of this sheet is outside its table',
    );
    // The fix names the drain voltage just past the edge.
    const fix = lineText(stopFix(last.aboveStop!)!);
    expect(fix).toMatch(
      /^Change VD, or load a table .* that holds a drain-source voltage above 1\.2\sV\.$/,
    );
    expect(stopLines(last.aboveStop!).map(lineText)).toContain(fix);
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
    expect(short.solve).toMatchObject({ kind: 'not-settled' });
    expect(whyUnmeasured(short)).toMatch(
      /Load a table of transistor in that holds drain-source voltages above 1\.2\u00a0V\.$/,
    );
    const full = runSheet(doc, ekvTable(), undefined, REFS);
    expect(full.solve).toEqual({ kind: 'settled' });
    expect(outsideIn(full)).toEqual([]);
    expect(full.verdict?.verdict).toBe('non-compliant');
  });
});

describe('a typed value outside the table, on a sheet with a search', () => {
  const ekv = ekvTable();
  const HELD = [1.8e-7, 2e-6];
  const OTA = sheet('otas/five-transistor-ota.json');
  const run = (doc: SheetDoc): { res: SheetResult; typed: ReturnType<typeof typedOutside> } => {
    const res = runSheet(doc, ekv, undefined, REFS);
    return { res, typed: typedOutside(resolveSheetRefs(doc, REFS).doc, res) };
  };
  const errors = (res: SheetResult): string[] =>
    res.warnings.flatMap((w) => (w.severity === 'error' ? [w.message] : []));

  it('names the typed length, its table and the length that was meant, and searches nothing', () => {
    const { res, typed } = run(withParams(OTA, { L_in: 0.5 }));
    expect(typed).toEqual([
      {
        path: [],
        param: 'L_in',
        quantity: 'l',
        value: 0.5,
        reads: [
          { device: 'in', held: HELD },
          { device: 'inr', held: HELD },
        ],
        held: HELD,
        meant: { value: 5e-7, text: '0.5\u00a0µm' },
      },
    ]);
    // The tail node waits on the pair. The search for it does not run, so it is no failure.
    expect(res.items?.find((i) => i.name === 'V_tail')).toMatchObject({
      status: 'withheld',
      on: [{ kind: 'device', path: ['in'], cause: 'outside-table' }],
    });
    expect(res.solve).toBeUndefined();
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(res.verdict?.failed.map((f) => [f.kind, ...f.path])).toEqual([
      ['device', 'in'],
      ['device', 'inr'],
    ]);
    expect(errors(res)).toEqual(
      ['in', 'inr'].map(
        (d) =>
          `Transistor ${d} asks for a length of 0.5\u00a0m. The table holds lengths from ` +
          '0.18\u00a0µm to 2\u00a0µm. Change L_in to 0.5\u00a0µm.',
      ),
    );
    // What reads neither the pair nor the tail node keeps its value.
    expect(res.blocks?.find((b) => b.name === 'bias')?.sizing?.ok).toBe(true);
  });

  it('gives the sheet its design again at the length that was meant', () => {
    const { typed } = run(withParams(OTA, { L_in: 0.5 }));
    const { res } = run(withParams(OTA, { L_in: typed[0].meant!.value }));
    expect(res.solve).toEqual({ kind: 'settled' });
    expect(res.values).toEqual(run(withParams(OTA, { L_in: 5e-7 })).res.values);
  });

  it('names each typed value once, on the sheet that holds it', () => {
    // The bias reference reads L_tail through a param of its own, and the tail through another.
    const { res, typed } = run(withParams(OTA, { L_tail: 500, L_ld: 5e-6 }));
    expect(
      typed.map((t) => [t.param, t.path, t.reads.map((r) => r.device), t.meant?.text]),
    ).toEqual([
      ['L_tail', [], ['bias', 'tail'], '500\u00a0nm'],
      ['L_ld', [], ['ldr', 'ld'], undefined],
    ]);
    const said = errors(res);
    expect(said).toHaveLength(4);
    expect(said[0]).toMatch(/^Transistor bias .* Change L_tail to 500\u00a0nm\.$/);
    expect(said.at(-1)).toMatch(/^Transistor ld .* Change L_ld, or load a table/);
  });

  it('names a value that a block holds itself, and says so in the block’s own list', () => {
    const { res, typed } = run({
      title: 'parent',
      polarity: 'n',
      params: [{ name: 'L_top', value: 0.5, unit: 'm' }],
      equations: [],
      checks: [],
      blocks: [
        { name: 'own', doc: device(1.9) },
        {
          name: 'set',
          doc: {
            ...device(0.6),
            params: [...device().params, { name: 'L_dev', value: 1e-6, unit: 'm' }],
            givens: { ...device().givens, L: 'L_dev' },
          },
          params: { L_dev: 'L_top' },
        },
      ],
    });
    expect(typed.map((t) => [t.path, t.param, t.quantity, t.value])).toEqual([
      [['own'], 'VD', 'vds', 1.9],
      [[], 'L_top', 'l', 0.5],
    ]);
    expect(errors(res)).toEqual([
      expect.stringMatching(/Change VD in block own, or load a table/),
      expect.stringMatching(/Change L_top to 0\.5\u00a0µm\.$/),
    ]);
    // The block's own list reads the value where the block stands: in the sheet that holds it.
    const { items = [] } = res.blocks!.find((b) => b.name === 'set')!;
    const failed = items.find((i) => i.status === 'failed')!;
    expect(describeItem(failed, [], { list: items }).fixText).toBe(
      'Change L_top in a parent sheet to 0.5\u00a0µm.',
    );
  });

  it('names a gm/ID that the table does not reach', () => {
    const { typed } = run(withParams(OTA, { gm_id_tail: 900 }));
    expect(typed).toMatchObject([
      { param: 'gm_id_tail', quantity: 'gm_id', value: 900, reads: [{ device: 'bias' }] },
    ]);
    expect(typed[0].meant).toBeUndefined();
  });

  it('names no entry for a voltage between two nodes, but searches nothing on top of it', () => {
    const { res, typed } = run(withParams(OTA, { V_out_dc: 900 }));
    expect(typed).toEqual([]);
    expect(res.solve).toBeUndefined();
    expect(errors(res)).toEqual([
      expect.stringMatching(/Change the voltage of node vdd or of node out, or load a table/),
    ]);
  });

  it('proposes a length only where every table that reads the value holds it', () => {
    const at = (...lengths: number[]) =>
      generateDemoDevice({
        lengths,
        vds: { min: 0, max: 1.2, step: 0.1 },
        vsb: { min: 0, max: 0.4, step: 0.2 },
      });
    /** One typed length that a transistor on each of two tables reads. */
    const read = (L: number, a: DeviceTable, b: DeviceTable): TypedOutside => {
      const block = (name: string): SheetBlock => ({
        name,
        device: name,
        doc: {
          ...device(),
          params: [...device().params, { name: 'L_x', value: 1e-6, unit: 'm' }],
          givens: { ...device().givens, L: 'L_x' },
        },
        params: { L_x: 'L_both' },
      });
      const doc: SheetDoc = {
        title: 'two tables',
        polarity: 'n',
        params: [{ name: 'L_both', value: L, unit: 'm' }],
        equations: [],
        checks: [],
        blocks: [block('a'), block('b')],
      };
      return typedOutside(
        doc,
        runSheet(doc, a, (name) => (name === 'a' ? a : b)),
      )[0];
    };
    const n = at(1.5e-7, 1e-6);
    const p = at(3e-7, 2e-6);
    expect(read(0.5, n, p)).toMatchObject({
      held: [3e-7, 1e-6],
      meant: { value: 5e-7 },
    });
    expect(read(0.2, n, p).meant).toBeUndefined();
    const apart = read(0.5, n, at(2e-6, 4e-6));
    expect(apart.reads).toHaveLength(2);
    expect(apart.held).toBeUndefined();
    expect(apart.meant).toBeUndefined();
  });
});
