// The operating axes: a claim over several givens at once, checked at every corner of the box the
// axes span, ahead of the named range ends. Every case runs on the demo table; the library sheets
// that state their common-mode range as one axis are checked against the same claim written as
// two named range ends, which is how they stated it before.

import { describe, expect, it } from 'vitest';
import { ekvTable } from '../demo/ekv.fixtures';
import { generateDemoDevice } from '../demo';
import { aggregateConditionRuns, groupDevices, runConditions, type ConditionKey } from '../corners';
import { choiceMap } from '../find';
import type { DeviceTable } from '../types';
import { sheet, table } from './library.fixtures';
import { readSheet, type FileParam, type FileSheet } from './file';
import { linesOfFile, sought } from './file/file.fixtures';
import { namedEnds, wholeOlder } from './file/older.fixtures';
import type { LinedSheet } from './lines';
import { olderForm } from './lines.fixtures';
import { evaluateSheet, runSheet, sheetSensitivities, sweepSheet, validateSheet } from './index';
import {
  AXES_LOCATION,
  rangePoints,
  withoutRange,
  type RangeEndReport,
  type SheetDoc,
  type SheetResult,
} from './types';

/** The seven library sheets whose common-mode range is one axis. */
const MOVED = [
  'otas/current-mirror-ota.json',
  'otas/degenerated-differential-pair.json',
  'otas/differential-pair-tail.json',
  'otas/five-transistor-ota.json',
  'otas/folded-cascode-ota.json',
  'otas/gain-boosted-cascode-ota.json',
  'otas/telescopic-cascode-ota.json',
];

const RENAME: Record<string, string> = { 'CM_dc=lo': 'cm-lo', 'CM_dc=hi': 'cm-hi' };
const renamedId = (id: string): string => {
  const at = id.indexOf('@');
  return at < 0 ? id : `${RENAME[id.slice(0, at)] ?? id.slice(0, at)}${id.slice(at)}`;
};

/** Every number and word a range end answers with, apart from its name and the prose that quotes
 *  the name. */
const endFacts = (e: RangeEndReport): unknown => ({
  set: e.set,
  solved: e.solved,
  error: e.error,
  verdict: e.verdict?.verdict,
  checks: e.checks.map((c) => [c.id, c.status, c.margin, c.rawMargin, c.lhsValue, c.rhsValue]),
  warnings: e.warnings.map((w) => [w.rule, w.severity]),
  blocks: e.blocks?.map((b) => [b.name, b.verdict?.verdict, b.provides]),
});

/** A result's answer, with each corner renamed to the named end it replaces. */
const facts = (r: SheetResult): unknown => ({
  verdict: r.verdict?.verdict,
  values: r.values,
  checks: r.checks.map((c) => [renamedId(c.id), c.status, c.margin, c.rawMargin]),
  ends: r.rangeEnds?.map((e) => [RENAME[e.name] ?? e.name, endFacts(e)]),
});

type Ends = { min?: string | number; max?: string | number };
/** A small sheet: x is a value to find, y = 2x + 1 gives V, and S is read only in a side result. Each
 *  name in `ends` is a specification with that operating range, in the order given. `values` replaces
 *  values of the design point. */
const file = (
  ends: Record<string, Ends> = { V: { min: 'V_lo', max: 'V_hi' }, S: { min: 0, max: 1 } },
  values: Record<string, number> = {},
): FileSheet => {
  const at = { V: 5, V_lo: 3, V_hi: 7, S: 0.5, x_floor: 0.5, slack: 0, ...values };
  const ranges: Record<string, { min: number; max: number }> = {
    x_floor: { min: 0, max: 1.6 },
    slack: { min: 0, max: 1 },
  };
  const names = [...Object.keys(ends), ...Object.keys(at).filter((n) => !(n in ends))];
  return {
    formatVersion: 3,
    title: 'axes',
    params: [
      sought('x', 0, 10),
      ...names.map((name): FileParam => {
        const value = at[name as keyof typeof at];
        const [operatingRange, range] = [ends[name], ranges[name]];
        if (operatingRange) return { name, owner: 'spec', value, operatingRange };
        return range ? { name, owner: 'choice', value, range } : { name, owner: 'spec', value };
      }),
    ],
    required: { y: 'V' },
    equations: [
      { name: 'y', expr: '2*x + 1' },
      { name: 'side', expr: 'S + slack' },
    ],
    checks: [{ id: 'node-floor', kind: 'critical', lhs: 'x', op: '>=', rhs: 'x_floor' }],
  };
};
const mk = (...of: Parameters<typeof file>): LinedSheet => linesOfFile(file(...of));

/** The same sheet in the older form, which can name a range end. */
const older = (over: Partial<SheetDoc> = {}): SheetDoc =>
  olderForm({
    title: 'axes',
    polarity: 'n',
    params: [
      { name: 'x', value: 1, min: 0, max: 10, designConstraint: { lhs: 'y', rhs: 'V' } },
      { name: 'V', value: 5 },
      { name: 'V_lo', value: 3 },
      { name: 'V_hi', value: 7 },
      { name: 'S', value: 0.5 },
      { name: 'x_floor', value: 0.5, min: 0, max: 1.6 },
      { name: 'slack', value: 0, min: 0, max: 1 },
    ],
    equations: [
      { name: 'y', expr: '2*x + 1' },
      { name: 'side', expr: 'S + slack' },
    ],
    checks: [{ id: 'node-floor', kind: 'physical', lhs: 'x', op: '>=', rhs: 'x_floor' }],
    operatingAxes: [
      { param: 'V', lo: 'V_lo', hi: 'V_hi' },
      { param: 'S', lo: '0', hi: '1' },
    ],
    ...over,
  });
const ekv = ekvTable();
const dev = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });

const notRun = (r: SheetResult): boolean =>
  (r.rangeEnds ?? []).length > 0 && r.rangeEnds!.every((e) => !e.verdict && e.checks.length === 0);

const axisErrors = (doc: SheetDoc | LinedSheet): string[] =>
  validateSheet(doc)
    .filter((w) => w.severity === 'error' && w.location === AXES_LOCATION)
    .map((w) => w.message);

describe('operating axes — the corners of a claimed box, checked on the sized design', () => {
  it('one axis on CM_dc answers exactly as the two named ends it replaces', () => {
    const doc = wholeOlder('otas/five-transistor-ota.json');
    const axis = runSheet(doc, table);
    const ends = runSheet(namedEnds(doc), table);
    expect(axis.rangeEnds?.map((e) => e.name)).toEqual(['CM_dc=lo', 'CM_dc=hi']);
    expect(axis.rangeEnds?.map((e) => e.corner)).toEqual([
      [{ param: 'CM_dc', end: 'lo', value: 1.0 }],
      [{ param: 'CM_dc', end: 'hi', value: 1.35 }],
    ]);
    expect(facts(axis)).toEqual(facts(ends));
  });

  it.each(MOVED)('%s: its CM_dc axis answers exactly as the named ends it replaces', (file) => {
    const doc = wholeOlder(file);
    expect(doc.operatingRange).toBeUndefined();
    expect(doc.operatingAxes?.map((a) => [a.param, a.lo, a.hi])).toEqual([
      ['CM_dc', 'CM_lo', 'CM_hi'],
    ]);
    for (const t of [table, ekv]) {
      const axis = runSheet(doc, t);
      const ends = runSheet(namedEnds(doc), t);
      expect(facts(axis)).toEqual(facts(ends));
    }
  });

  it('two axes give four corners, an end that reads another axis following it', () => {
    const across: Record<string, Ends> = {
      VDD: { min: 1.62, max: 1.98 },
      CM_dc: { min: 1, max: 'VDD - 0.45' },
    };
    const doc = sheet('otas/five-transistor-ota.json', (f) => ({
      ...f,
      params: f.params!.map((p) =>
        p.name in across ? ({ ...p, operatingRange: across[p.name] } as FileParam) : p,
      ),
    }));
    const { rangeEnds = [] } = runSheet(doc, table);
    expect(rangeEnds.map((e) => e.name)).toEqual([
      'VDD=lo,CM_dc=lo',
      'VDD=lo,CM_dc=hi',
      'VDD=hi,CM_dc=lo',
      'VDD=hi,CM_dc=hi',
    ]);
    expect(rangeEnds.map((e) => e.corner?.map((c) => c.value))).toEqual([
      [1.62, 1],
      [1.62, 1.62 - 0.45],
      [1.98, 1],
      [1.98, 1.98 - 0.45],
    ]);
    expect(rangeEnds[1].set).toEqual({ VDD: 1.62, CM_dc: 1.62 - 0.45 });
  });

  it('an end that reads a value the design computes is an error, and no corner runs', () => {
    const doc = wholeOlder('otas/five-transistor-ota.json');
    const base = runSheet(withoutRange(doc), table);
    doc.operatingAxes = [{ param: 'CM_dc', lo: 'CM_lo', hi: 'CM_in' }];
    expect(axisErrors(doc).length).toBeGreaterThan(0);
    const res = runSheet(doc, table);
    expect(notRun(res)).toBe(true);
    expect(res.verdict?.verdict).toBe(base.verdict?.verdict);
  });

  it('two axes that read each other are a cycle, named by both', () => {
    const doc = readSheet(
      file({ V: { min: 'S + 2', max: 'V_hi' }, S: { min: 0, max: 'V - 4' } }),
    ).lines!;
    const errs = axisErrors(doc);
    expect(errs).toContainEqual(
      expect.stringContaining('operating ranges of V and S read each other'),
    );
    expect(notRun(runSheet(doc, dev))).toBe(true);
  });

  it('a cycle through three axes names all three', () => {
    const doc = readSheet(
      file({
        V: { min: 'S + 2', max: 'V_hi' },
        S: { min: 'x_floor - 0.5', max: 1 },
        x_floor: { min: 'V - 5', max: 1.6 },
      }),
    ).lines!;
    const errs = axisErrors(doc);
    expect(errs).toContainEqual(expect.stringMatching(/ranges of .*V.* read each other/));
    for (const name of ['V', 'S', 'x_floor']) expect(errs.join()).toContain(name);
    expect(notRun(runSheet(doc, dev))).toBe(true);
  });

  it('an axis on a param the engine solves is an error', () => {
    const doc = wholeOlder('otas/five-transistor-ota.json');
    doc.operatingAxes = [{ param: 'V_tail', lo: '0.3', hi: '0.5' }];
    expect(axisErrors(doc).some((m) => m.includes('V_tail'))).toBe(true);
    expect(notRun(runSheet(doc, table))).toBe(true);
  });

  it('a corner whose low end lies above its high end is undetermined; the others run', () => {
    // V's high end follows S: at S = 0 it is 2, below the low end 3.
    const doc = mk({ S: { min: 0, max: 1 }, V: { min: 'V_lo', max: '2 + 6*S' } });
    expect(axisErrors(doc)).toEqual([]);
    const res = runSheet(doc, dev);
    expect(res.rangeEnds?.map((e) => [e.name, e.verdict?.verdict])).toEqual([
      ['S=lo,V=lo', 'undetermined'],
      ['S=lo,V=hi', 'undetermined'],
      ['S=hi,V=lo', 'compliant'],
      ['S=hi,V=hi', 'compliant'],
    ]);
    // The V axis is empty along the whole S = lo row, so both of its corners say so.
    for (const e of res.rangeEnds!.slice(0, 2))
      expect(e.error).toMatch(/low end lies above its high end/);
    // An undetermined corner still says which corner it is.
    expect(res.rangeEnds?.[0].corner?.map((c) => [c.param, c.end])).toEqual([
      ['S', 'lo'],
      ['V', 'lo'],
    ]);
    expect(res.designPoint?.verdict).toBe('compliant');
    expect(res.verdict).toMatchObject({
      verdict: 'undetermined',
      decidedBy: [{ rangeEnd: 'S=lo,V=lo' }, { rangeEnd: 'S=lo,V=hi' }],
    });
    expect(res.rangeEnds?.[3].solved.x).toBeCloseTo(3.5, 4); // V = 8 → y = 2x + 1 = 8
  });

  it('axes and a named end: the corners first, then the end, which answers as it did alone', () => {
    const named = { name: 'mid', set: { V: '4' } };
    const both = runSheet(older({ operatingRange: [named] }), dev);
    const alone = runSheet(older({ operatingAxes: undefined, operatingRange: [named] }), dev);
    expect(both.rangeEnds?.map((e) => e.name)).toEqual([
      'V=lo,S=lo',
      'V=lo,S=hi',
      'V=hi,S=lo',
      'V=hi,S=hi',
      'mid',
    ]);
    expect(endFacts(both.rangeEnds![4])).toEqual(endFacts(alone.rangeEnds![0]));
    expect(both.rangeEnds?.[4].corner).toBeUndefined();
  });

  it('a sheet stated with named ends only answers as before, over the library on both devices', () => {
    // Every named end is evaluated as before: no corner appears, the order is the document's,
    // and the answer is the axis form's, end for end.
    for (const file of MOVED) {
      const doc = namedEnds(wholeOlder(file));
      expect(rangePoints(doc).map((p) => [p.name, p.corner])).toEqual([
        ['cm-lo', undefined],
        ['cm-hi', undefined],
      ]);
      for (const t of [table, ekv]) {
        const res = runSheet(doc, t);
        expect(res.rangeEnds?.map((e) => e.name)).toEqual(['cm-lo', 'cm-hi']);
        expect(res.rangeEnds?.every((e) => e.corner === undefined)).toBe(true);
      }
    }
  });

  it('three conditions and three axes give 27 points, each named by condition and corner', () => {
    // x_floor 1.5 fails at every corner with V at its low end (x = 1), and nowhere else.
    const doc = mk(
      { V: { min: 'V_lo', max: 'V_hi' }, S: { min: 0, max: 1 }, slack: { min: 0, max: 0.5 } },
      { x_floor: 1.5 },
    );
    const retag = (t: DeviceTable, corner: string, temp: number): DeviceTable => ({
      ...t,
      id: { device: t.id.device, condition: { corner, temp } },
    });
    const [device] = groupDevices([
      retag(dev, 'tt', 27),
      retag(dev, 'ss', 125),
      retag(dev, 'ff', -40),
    ]);
    const keys: ConditionKey[] = [
      { corner: 'tt', temp: 27 },
      { corner: 'ss', temp: 125 },
      { corner: 'ff', temp: -40 },
    ];
    const runs = runConditions(doc, device, keys, () => undefined, undefined, keys[0]);
    expect(runs.map((r) => r.points.length)).toEqual([9, 9, 9]);
    const agg = aggregateConditionRuns(runs);
    // 27 points over three conditions.
    expect(agg.checkedPoints.total).toBe(27);
    expect(agg.verdict?.verdict).toBe('non-compliant');
    const decided = agg.verdict!.decidedBy.map((p) => `${p.key.corner} ${p.rangeEnd}`);
    expect(decided).toEqual(
      keys.flatMap((k) =>
        [
          'V=lo,S=lo,slack=lo',
          'V=lo,S=lo,slack=hi',
          'V=lo,S=hi,slack=lo',
          'V=lo,S=hi,slack=hi',
        ].map((c) => `${k.corner} ${c}`),
      ),
    );
    const point = runs[1].points.find((p) => p.rangeEnd === 'V=lo,S=hi,slack=hi');
    expect(point?.corner).toEqual([
      { param: 'V', end: 'lo', value: 3 },
      { param: 'S', end: 'hi', value: 1 },
      { param: 'slack', end: 'hi', value: 0.5 },
    ]);
  });

  it('a design point with no design runs no corner', () => {
    // A floor no x reaches: the design point fails, so there is no hardware to hold.
    const doc = mk(undefined, { V: 50 }); // y = 50 is beyond x's range
    const res = runSheet(doc, dev);
    expect(res.verdict?.verdict).toBe('infeasible');
    expect(notRun(res)).toBe(true);
  });

  it('a design value outside its own axis is a warning, and every corner runs', () => {
    const doc = wholeOlder('otas/five-transistor-ota.json');
    doc.operatingAxes = [{ param: 'CM_dc', lo: '1.2', hi: '1.35' }]; // CM_dc = 1.1 below it
    const found = validateSheet(doc).filter(
      (w) => w.location === AXES_LOCATION && w.severity !== 'info',
    );
    expect(found.map((w) => w.severity)).toEqual(['warning']);
    expect(found[0].message).toContain('CM_dc');
    const res = runSheet(doc, table);
    expect(res.rangeEnds?.map((e) => e.name)).toEqual(['CM_dc=lo', 'CM_dc=hi']);
    expect(res.rangeEnds?.every((e) => e.verdict)).toBe(true);
  });

  it('a sweep asks every corner when checked, and is the design point alone when not', () => {
    const doc = mk();
    const on = sweepSheet(doc, 'x_floor', dev, 5, undefined, undefined, {
      range: 'checked',
      windows: true,
    });
    const off = sweepSheet(doc, 'x_floor', dev, 5, undefined, undefined, { windows: true });
    const bare = sweepSheet(withoutRange(doc), 'x_floor', dev, 5, undefined, undefined, {
      windows: true,
    });
    expect(on.range).toBe('checked');
    const corners = rangePoints(doc).map((p) => p.name);
    expect(corners).toHaveLength(4);
    for (const c of corners) {
      const curve = on.checks.find((k) => k.rangeEnd === c);
      expect(curve?.id).toBe(`${c}@`);
      expect(curve?.marginPct).toHaveLength(5);
    }
    expect(off.range).toBe('not-checked');
    // The same samples, in the words of one point where the sheet has more points than were asked.
    expect(bare.verdicts).toContain('feasible');
    expect(off.verdicts).toEqual(bare.verdicts.map((v) => (v === 'feasible' ? 'compliant' : v)));
    expect({ ...off, range: undefined, verdicts: [] }).toEqual({
      ...bare,
      range: undefined,
      verdicts: [],
    });
  });

  it('a sweep reads the corners of the axes as it reads the same points with names', () => {
    const doc = older();
    const named: SheetDoc = {
      ...withoutRange(doc),
      operatingRange: rangePoints(doc).map((p, k) => ({ name: `c${k}`, set: p.set })),
    };
    const [on, written] = [doc, named].map((d) =>
      sweepSheet(d, 'x_floor', dev, 5, undefined, undefined, { range: 'checked', windows: true }),
    );
    expect(on.windows?.map((w) => [w.lo, w.hi])).toEqual(written.windows?.map((w) => [w.lo, w.hi]));
    expect(on.checks.filter((k) => k.rangeEnd).map((k) => k.marginPct)).toEqual(
      written.checks.filter((k) => k.rangeEnd).map((k) => k.marginPct),
    );
  });

  it('a map of two choices asks every corner, and names the one where a requirement fails', () => {
    const map = choiceMap(['slack', 'x_floor'], mk(), dev);
    expect(map.rows.length).toBeGreaterThan(2);
    for (const { pieces } of map.rows) {
      expect(pieces).toHaveLength(1);
      // The node is at 1 V where V is at its low end, and at 2 V at the design point.
      expect(pieces[0].ends[1].at).toBeCloseTo(1, 3);
      expect(pieces[0].ends[1].by).toMatchObject({
        id: 'node-floor',
        at: { rangeEnd: 'V=lo,S=lo' },
        corner: [
          { param: 'V', end: 'lo' },
          { param: 'S', end: 'lo' },
        ],
      });
    }
  });

  it('a ranking probe on a corner check asks the design point and that one corner only', () => {
    const doc = mk(undefined, { x_floor: 0.8 });
    const only = evaluateSheet(doc, dev, undefined, { rangePoint: 'V=lo,S=hi' });
    expect(only.rangeEnds?.map((e) => e.name)).toEqual(['V=lo,S=hi']);
    const [row] = sheetSensitivities(doc, dev, undefined, {
      params: ['x_floor'],
      check: 'V=lo,S=hi@node-floor',
    });
    expect(row.error).toBeUndefined();
    const ids = row.checks.map((c) => c.id);
    expect(ids).toContain('V=lo,S=hi@node-floor');
    // No other corner was asked.
    expect(ids.filter((id) => id.includes('@'))).toEqual(['V=lo,S=hi@node-floor']);
  });

  it('every entry of a named end reads the design point, never an earlier entry', () => {
    const doc = wholeOlder('otas/five-transistor-ota.json');
    const d: SheetDoc = {
      ...doc,
      operatingAxes: undefined,
      operatingRange: [{ name: 'low', set: { CM_dc: 'CM_lo', CM_hi: 'CM_dc' } }],
    };
    const res = runSheet(d, table);
    expect(res.rangeEnds?.[0].set.CM_dc).toBeCloseTo(1.0, 12);
    expect(res.rangeEnds?.[0].set.CM_hi).toBeCloseTo(1.1, 12); // the design CM_dc, not 1.0
  });

  it('a named end may not contain "="', () => {
    const doc = older({
      operatingAxes: undefined,
      operatingRange: [{ name: 'V=lo', set: { V: '3' } }],
    });
    expect(
      validateSheet(doc).some((w) => w.severity === 'error' && w.message.includes('"="')),
    ).toBe(true);
  });
});
