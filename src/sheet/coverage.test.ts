// Compliance semantics: the fixed-hardware transformation, and what a fixed-hardware range check
// produces.
//
// The goldens here are HAND-DERIVED from the demo model's closed forms — vth(L, vsb) =
// 0.4 + 0.02·ln(L/0.18µ + 1) + BODY_FACTOR·vsb, VA = VA_PER_L·L, gds = id/(VA + vds), and the EKV
// inversion gm/ID = (1 − e^-s)/(n·U_T·s) at s = sqrt(iNorm), n = 1.3 — never read back off the
// engine.
//
// The table carries a vsb axis because a real characterization does, and because the body effect
// is the strongest way a range end moves a device that is not free to re-size. What SEPARATES a
// range end that re-biases from one that re-sizes, though, is the drain: this model's body effect
// is a pure threshold translation, so at a fixed drain voltage and a fixed current the two land
// on the same operating point and no assertion can tell them apart. Channel-length modulation is
// what breaks the tie. The tests below therefore split into a body-effect LAW (exact, and true
// under either reading) and two separation tests, both of which move a drain — one directly, one
// through the body effect on the sibling that sets it.

import { describe, it, expect } from 'vitest';
import { generateDemoDevice } from '../demo';
import { outsideMessage } from './describe';
import { whyUnmeasured } from './eval';
import { runSheet, evaluateSheet, sweepSheet, sheetSensitivities } from './index';
import type { FileSheet } from './file';
import { linesOfFile, m1Of, oneTransistor } from './file/file.fixtures';
import { outsideIn, stands, treeCheckResults } from './types';
import type { RangeEndReport, SheetResult } from './types';

/** A four-dimensional [l, vds, vsb, vgs] table — the shape a real PDK export has. The 0.05 V
 *  vsb step lands each body-effect threshold shift (BODY_FACTOR × step) exactly on the 0.01 V
 *  vgs lattice, so a translation golden is not fighting the interpolation. */
const dev = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.05 },
  vsb: { min: 0, max: 0.4, step: 0.05 },
});

// ---------------------------------------------------------------------------------------
// The standing-center gate
// ---------------------------------------------------------------------------------------

describe('a range end is only checked with a design that exists', () => {
  /** A sheet that has a design where the table holds its gm/ID `G`, which is from 2.6 to 29.7 S/A. Its
   *  range ends move x, which reads no transistor. */
  const sheetAt = (G: number, floor = 0.5) =>
    linesOfFile(
      oneTransistor(
        { L: 0.5e-6, gm_id: 'G', id: 20e-6, vds: 0.6, vsb: 0 },
        {
          params: [
            { name: 'G', owner: 'choice', value: G, range: { min: 1, max: 31 } },
            { name: 'Spec', owner: 'spec', value: 5, operatingRange: { min: 3, max: 5 } },
            { name: 'floor', owner: 'choice', value: floor },
          ],
          equations: [{ name: 'x', expr: '(Spec - 1)/2' }],
          checks: [{ id: 'node-floor', kind: 'critical', lhs: 'x', op: '>=', rhs: 'floor' }],
        },
      ),
    );

  it('skips the range ends when the base run did not stand, and says the question went unasked', () => {
    // Without a design there is no hardware to hold at the range ends.
    const res = evaluateSheet(sheetAt(1), dev);
    expect(m1Of(res).sizing?.ok).toBe(false);
    expect(stands(res)).toBe(false);
    expect(res.rangeEnds?.[0].verdict).toBeUndefined();
    expect(res.rangeEnds?.[0].error).toBeUndefined(); // "we did not check" is not "it broke"
    expect(res.rangeEnds?.[0].set).toEqual({}); // no point was proven, so none is reported
    expect(res.verdict?.verdict).toBe('undetermined');
  });

  it('checks the range ends of a design that misses its spec — a failing check is still a design', () => {
    const res = evaluateSheet(sheetAt(10, 5), dev); // x = 2 at the design point fails the floor
    expect(stands(res)).toBe(true);
    expect(res.checks[0].status).toBe('fail');
    expect(res.rangeEnds?.[0].verdict?.verdict).toBe('non-compliant'); // checked, and the floor fails there too
  });

  it('leaves a skipped range end out of the checks a caller can name', () => {
    const res = evaluateSheet(sheetAt(1), dev);
    expect([...treeCheckResults(res).keys()]).toEqual(['node-floor', 'M1.region']);
  });

  it('draws no range-end failure on a sweep where the range end was never checked', () => {
    // A bottom clip here would put a cause on the chart the engine never established — and would
    // flatten the picker's objective across the whole region whose centers fail.
    // The table does not hold a gm/ID of 1 or 31 S/A, so the two ends of this sweep have no design
    // and its interior does. The range-end curve must be a GAP at the ends and a real margin
    // between.
    const sw = sweepSheet(sheetAt(10), 'G', dev, 5, undefined, { range: 'checked' });
    const curve = sw.checks.find((r) => r.rangeEnd === 'Spec=lo')!;
    expect(curve.marginPct.map((m) => m === null)).toEqual([true, false, false, false, true]);
    expect(sw.verdicts).toEqual([
      'undetermined',
      'compliant',
      'compliant',
      'compliant',
      'undetermined',
    ]);
  });

  it('reports no sensitivity around a point that is not a design', () => {
    const s = sheetSensitivities(sheetAt(1), dev, undefined, { params: ['floor'] });
    expect(s[0].error).toMatch(
      / at its own values, so there is no point to differentiate around\./,
    );
  });
});

// ---------------------------------------------------------------------------------------
// The verdict of each range end, beside the design's own
// ---------------------------------------------------------------------------------------

describe('the verdict of a range end, apart from the verdict of the design', () => {
  const mk = (cap: number, operatingRange?: { min: number; max: number }) =>
    linesOfFile({
      formatVersion: 3,
      title: 'c',
      params: [
        { name: 'Spec', owner: 'spec', value: 5, operatingRange },
        { name: 'cap', owner: 'spec', value: cap },
      ],
      equations: [{ name: 'y', expr: '2*Spec' }],
      checks: [{ id: 'ceil', kind: 'critical', lhs: 'cap', op: '>=', rhs: 'y' }],
    });
  const RANGE = { min: 3, max: 7 };

  it('is compliant at each claimed end that holds', () => {
    const res = evaluateSheet(mk(20, RANGE), dev);
    expect(res.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual(['compliant', 'compliant']);
    expect(res.verdict?.verdict).toBe('compliant');
  });

  it('is non-compliant where the design complies at its design point and not at one end', () => {
    // This design meets its spec where it is sized (y = 10 ≤ 12) and stops complying at the high
    // end (y = 14). Each point keeps its own verdict, and the sheet has the worst of them.
    const res = evaluateSheet(mk(12, RANGE), dev);
    expect(res.checks[0].status).toBe('pass');
    expect(res.rangeEnds?.map((e) => e.verdict?.verdict)).toEqual(['compliant', 'non-compliant']);
    expect(res.designPoint?.verdict).toBe('compliant');
    expect(res.verdict?.verdict).toBe('non-compliant');
  });

  it('is absent on a sheet that claims no range at all', () => {
    expect(evaluateSheet(mk(20), dev).rangeEnds).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------
// Asked, and nothing was measured at the point asked about
// ---------------------------------------------------------------------------------------

describe('a range end the data or the sheet cannot speak for', () => {
  /** The check of the design at the high end of its operating range. */
  const high = (res: SheetResult): RangeEndReport =>
    res.rangeEnds!.find((e) => e.name.endsWith('=hi'))!;

  // The demo table characterizes vds up to 1.2 V. A range end at 1.5 V asks beyond it.
  const offHull = (
    vd: object = { value: 0.6, operatingRange: { min: 0.6, max: 1.5 } },
  ): FileSheet =>
    oneTransistor(
      { L: 0.5e-6, gm_id: 12, id: 20e-6, vds: 'VD', vsb: 0 },
      {
        params: [{ name: 'VD', owner: 'spec', unit: 'V', ...vd }],
        checks: [{ id: 'vd-cap', kind: 'critical', lhs: 'VD', op: '<=', rhs: 1.4 }],
        provides: ['M1.id'],
      },
    );

  it('declines a range end the table does not reach, instead of answering from its edge', () => {
    const res = evaluateSheet(linesOfFile(offHull()), dev);
    expect(res.designPoint?.verdict).toBe('compliant');
    expect(res.verdict?.verdict).toBe('non-compliant');
    const e = high(res);
    expect(e.set).toEqual({ VD: 1.5 });
    // The device is not sized at the table's edge. The `vd-cap` check reads no device and fails
    // there (1.5 > 1.4), so it decides the verdict.
    expect(e.verdict?.verdict).toBe('non-compliant');
    expect(e.error).toMatch(
      /^Transistor M1 asks for a drain-source voltage of 1\.5\u00a0V\. The table holds drain-source voltages from 0\u00a0V to 1\.2\u00a0V\./,
    );
    expect(e.solved).toEqual({});
    expect(outsideIn(e)).toEqual([
      { device: 'M1', quantity: 'vds', asked: 1.5, held: [0, expect.closeTo(1.2, 12)] },
    ]);
  });

  it('reads undetermined where the design is sized beyond the table, never compliant', () => {
    // At the design's own operating point a read beyond the table is the same outcome as at a range
    // end: the device is not sized, what reads it is withheld, and the design is undetermined — not
    // compliant on data from another bias with a warning beside it.
    const res = runSheet(linesOfFile(offHull({ value: 1.3 })), dev);
    expect(m1Of(res).sizing?.ok).toBe(false);
    expect(m1Of(res).values).not.toHaveProperty('gm');
    expect(res.verdict?.verdict).toBe('undetermined');
    expect(whyUnmeasured(res)).toMatch(
      /^Transistor M1 asks for a drain-source voltage of 1\.3\u00a0V\. The table holds drain-source voltages from /,
    );
    expect(outsideIn(res).map((r) => [r.device, r.quantity, r.asked])).toEqual([
      ['M1', 'vds', 1.3],
    ]);
    // What reads the device is withheld, with the device as its cause; `vd-cap`, which reads only
    // a param, is still evaluated.
    expect(res.withheld?.M1__gm).toBe('M1');
    expect(res.checks.find((c) => c.id === 'vd-cap')?.status).toBe('pass');
  });

  it('names a child read beyond its table by its block path', () => {
    const parent: FileSheet = {
      formatVersion: 3,
      title: 'p',
      sheets: [{ name: 'stage', sheet: offHull({ value: 0.6 }) }],
      blocks: [{ name: 'load', ref: 'stage', params: { VD: 1.3 } }],
    };
    const res = runSheet(linesOfFile(parent), dev);
    expect(outsideIn(res).map((r) => [r.device, r.quantity, r.asked])).toEqual([
      ['load.M1', 'vds', 1.3],
    ]);
    expect(whyUnmeasured(res)).toMatch(
      /^Transistor load\.M1 asks for a drain-source voltage of 1\.3\u00a0V\. The table holds drain-source voltages from /,
    );
  });

  it('declines a range end read beyond the table on any coordinate, not only vds', () => {
    // The body bias and a supplied gate voltage each have a nearest characterized node the grid would
    // fall back to, exactly as vds does — and each is a different point.
    const end = (states: object, unit: string, [min, max]: [number, number]): RangeEndReport =>
      high(
        evaluateSheet(
          linesOfFile(
            oneTransistor(states, {
              params: [
                { name: 'X', owner: 'spec', value: min, unit, operatingRange: { min, max } },
              ],
            }),
          ),
          dev,
        ),
      );
    // vsb is characterized to 0.4 V; the end asks 0.6 V.
    const vsb = end({ L: 0.5e-6, gm_id: 12, id: 20e-6, vds: 0.6, vsb: 'X' }, 'V', [0, 0.6]);
    expect(vsb.verdict?.verdict).toBe('undetermined');
    expect(vsb.error).toMatch(
      /^Transistor M1 asks for a source-body voltage of 0\.6\u00a0V\. The table holds source-body voltages from 0\u00a0V to 0\.4\u00a0V\./,
    );
    // The length of a sized design is hardware, so an end does not ask the table for another one:
    // the point is calculated at the 0.5 µm that the design was sized with.
    const len = evaluateSheet(
      linesOfFile(
        oneTransistor(
          { L: 'X', W: 10e-6, id: 20e-6, vds: 0.6, vsb: 0 },
          {
            params: [
              {
                name: 'X',
                owner: 'spec',
                value: 0.5e-6,
                unit: 'm',
                operatingRange: { min: 0.5e-6, max: 5e-6 },
              },
            ],
          },
        ),
      ),
      dev,
    );
    expect(high(len).verdict?.verdict).toBe('compliant');
    expect(m1Of(high(len)).values.L).toBe(0.5e-6);
    // A supplied gate voltage of 1.5 V against a sweep that ends at 1.2 V.
    const vgs = end({ L: 0.5e-6, W: 10e-6, vgs: 'X', vds: 0.6, vsb: 0 }, 'V', [0.6, 1.5]);
    expect(vgs.verdict?.verdict).toBe('undetermined');
    expect(vgs.error).toMatch(
      /^Transistor M1 asks for a gate-source voltage of 1\.5\u00a0V\. The table holds gate-source voltages from 0\u00a0V to 1\.2\u00a0V\./,
    );
  });

  it('does not call it a failure when the bias the device is asked for is beyond the table', () => {
    // The trap a clamp would set: at vds = 1.5 V the device carries the current asked of it, but
    // this table stops at 1.2 V, and at 1.2 V it does not. Read at the edge, the inverse lookup
    // would fail there and look like a verdict about a point nobody measured. The read is refused
    // on the drain voltage first, and a table that reaches 1.5 V gives the true answer.
    const wide = generateDemoDevice({
      vds: { min: 0, max: 1.6, step: 0.05 },
      vsb: { min: 0, max: 0.4, step: 0.05 },
    });
    // The most current a 10 µm device carries on the narrow table at vds = 0.6 V.
    const states = { L: 0.5e-6, W: 10e-6, vsb: 0 };
    const atTop = linesOfFile(oneTransistor({ ...states, vgs: 1.2, vds: 0.6 }));
    const top = m1Of(evaluateSheet(atTop, dev)).values.id;
    const [min, max] = [0.95 * top, 1.22 * top];
    const doc = linesOfFile(
      oneTransistor(
        { ...states, id: 'I', vds: 'VD' },
        {
          params: [
            { name: 'I', owner: 'spec', value: min, unit: 'A', operatingRange: { min, max } },
          ],
          // The drain voltage rises from 0.6 V to 1.5 V with the current.
          equations: [{ name: 'VD', expr: `0.6 + 0.9*(I - ${min})/${max - min}`, unit: 'V' }],
        },
      ),
    );
    const narrowEnd = high(evaluateSheet(doc, dev));
    expect(narrowEnd.verdict?.verdict).toBe('undetermined');
    expect(outsideIn(narrowEnd).map((r) => r.quantity)).toEqual(['vds']);
    expect(narrowEnd.error).toMatch(
      /^Transistor M1 asks for a drain-source voltage of 1\.5\u00a0V\. The table holds drain-source voltages from /,
    );
    expect(high(evaluateSheet(doc, wide)).verdict?.verdict).toBe('compliant');
  });

  it('declines a diode-connected device whose gate voltage lies past the characterized drain range', () => {
    // A diode connection is read where vds = vgs. Raise the current and the gate voltage climbs
    // to about 0.97 V; a table swept only to vds = 0.6 V would read that point at 0.6 V instead,
    // a gate voltage 30 mV away from the real one — enough to flip a check either way.
    const mk = (vdsMax: number) => generateDemoDevice({ vds: { min: 0, max: vdsMax, step: 0.05 } });
    const doc = linesOfFile(
      oneTransistor(
        { L: 0.5e-6, gm_id: 12, id: 'I', diode: true },
        {
          params: [
            {
              name: 'I',
              owner: 'spec',
              value: 2e-5,
              unit: 'A',
              operatingRange: { min: 2e-5, max: 3e-4 },
            },
          ],
          checks: [{ id: 'drop', kind: 'critical', lhs: 'M1.vgs', op: '<=', rhs: 0.975 }],
        },
      ),
    );
    const reached = evaluateSheet(doc, mk(1.2));
    expect(high(reached).verdict?.verdict).toBe('compliant'); // 0.967\u00a0V against the 0.975\u00a0V cap
    const short = evaluateSheet(doc, mk(0.6));
    // At the centre the gate sits near 0.57 V, inside the drain range: read where it was asked.
    expect(m1Of(short).sizing?.outside).toBeUndefined();
    expect(high(short).verdict?.verdict).toBe('undetermined');
    expect(high(short).error).toMatch(
      /^Transistor M1 asks for a drain-source voltage of 0\.\d+\u00a0V\. The table holds drain-source voltages from 0\u00a0V to 0\.6\u00a0V\./,
    );
  });

  it('does not mistake float rounding at the hull for a clamp', () => {
    // 0.3 - (0.1 + 0.2) is -5.6e-17, a hair below the body-bias axis's first node at 0. Reading
    // that node is reading the table where it was asked.
    const doc = linesOfFile(
      oneTransistor(
        { L: 0.5e-6, gm_id: 12, id: 20e-6, vds: 0.6, vsb: '0.3 - (0.1 + 0.2)' },
        { params: [{ name: 'Spec', owner: 'spec', value: 1, operatingRange: { min: 1, max: 2 } }] },
      ),
    );
    const res = evaluateSheet(doc, dev);
    expect(0.3 - (0.1 + 0.2)).toBeLessThan(0);
    expect(m1Of(res).sizing?.outside).toBeUndefined();
    expect(res.warnings.filter((w) => /what the table holds/.test(w.message))).toEqual([]);
    expect(high(res).verdict?.verdict).toBe('compliant');
  });

  it('reads a held current beyond the table as no answer, too much or too little', () => {
    // The same device at its sized width, asked for an absurd current either way. One ampere is
    // more than any characterized gate voltage carries; a femtoampere is less than the sweep's
    // lowest point carries. Either way the gate voltage it needs lies past the swept range, and
    // whether the hardware could get there is not something the table shows: no answer, with the
    // record of what was asked and what the table reaches.
    const doc = linesOfFile(
      oneTransistor(
        { L: 0.5e-6, gm_id: 12, id: 'I', vds: 0.6, vsb: 0 },
        {
          params: [
            {
              name: 'I',
              owner: 'spec',
              value: 2e-5,
              unit: 'A',
              operatingRange: { min: 1e-15, max: 1 },
            },
          ],
        },
      ),
    );
    const [lo, hi] = evaluateSheet(doc, dev).rangeEnds!;
    expect(lo.verdict?.verdict).toBe('undetermined');
    expect(lo.error).toMatch(
      /^I_D of transistor M1 is 1\u00a0fA\. At L = .+ and this W the table has at least .+, at gm\/ID /,
    );
    expect(hi.verdict?.verdict).toBe('undetermined');
    expect(hi.error).toMatch(
      /^I_D of transistor M1 is 1\u00a0A\. At L = .+ and this W the table has at most .+, at gm\/ID /,
    );
    expect(outsideIn(hi).map((r) => r.quantity)).toEqual(['id']);
  });
});

describe('why the outcomes of a run are not findings about its point', () => {
  const run = (message?: string): SheetResult => ({
    values: {},
    checks: [],
    warnings:
      message === undefined ? [] : [{ rule: 'sheet-transistor', severity: 'error', message }],
  });

  it('gives no reason for a run that completed', () => {
    expect(whyUnmeasured(run())).toBeUndefined();
  });

  // A held device asked for a current its fixed width carries only at a gate voltage past the
  // swept range, either end, as the sizing records it (SizingReport.outside).
  const beyond = (asked: number): SheetResult => {
    const record = { device: 'M1', quantity: 'id', asked, held: [1e-9, 1e-3] as const };
    const message = outsideMessage(record);
    return {
      ...run(message),
      transistors: [
        {
          name: 'M1',
          status: 'failed',
          values: {},
          sizing: { ok: false, error: message, outside: [record] },
          checks: [],
        },
      ],
    };
  };

  it('says what was asked and what the table holds, past either end of the swept range', () => {
    // The device is asked for 2 mA and the table tops out at 1 mA, or for 1 pA against a sweep that
    // starts at 1 nA. No characterized gate voltage carries that. Whether the hardware fails there
    // is not checked: that needs the table's gate range to cover all the wiring permits, and the
    // current to rise with gate voltage along the slice.
    expect(whyUnmeasured(beyond(0.002))).toMatch(
      /^Transistor M1 asks for a drain current of 2\u00a0mA\. The table holds drain currents from /,
    );
    expect(whyUnmeasured(beyond(1e-12))).toMatch(
      /^Transistor M1 asks for a drain current of 1\u00a0pA\. The table holds drain currents from /,
    );
  });

  it('gives the message of any other run that did not complete', () => {
    const words = 'sizing failed: inverse lookup: id 0.002 out of range [1e-9, 0.001] for L=5e-7';
    expect(whyUnmeasured(run(words))).toBe(words);
  });

  it("gives a solve's own message before an error that follows from it", () => {
    const message = 'solved param "V" found no solution in [0, 0.9] V (the range the wiring …)';
    expect(
      whyUnmeasured({
        ...run(),
        warnings: [
          { rule: 'sheet-solve', severity: 'error', message },
          { rule: 'sheet-nonfinite', severity: 'error', message: 'y gives no number' },
        ],
        solve: {
          kind: 'no-solution',
          unknown: 'V',
          range: [0, 0.9],
          message,
          from: 'wiring',
          because: 'no-crossing',
          endsRead: true,
        },
      }),
    ).toBe(message);
  });
});
