// The corner selection: one record that says which conditions and which operating axes a bench asks
// about, and cornersOf, the one function that lists the corners it names. The corner run, the sweep,
// the map and the sensitivity view all read it.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, toMostabCsv } from '../demo';
import { importMostab } from '../import';
import { sheetSensitivities } from '../sheet';
import type { FileSheet } from '../sheet/file';
import { linesOfFile, sought } from '../sheet/file/file.fixtures';
import { rangePoints } from '../sheet/types';
import type { ConditionKey, DeviceTable } from '../types';
import {
  groupDevices,
  runConditions,
  sweepAtCondition,
  tableAt,
  valuesOf,
  worstPointByCheck,
  type CharacterizedDevice,
} from './index';
import { checkPoints } from './checkpoints';
import {
  ALL_CORNERS,
  baseOf,
  cornersOf,
  selectedConditions,
  selectedRange,
  selectionRun,
  type CornerSelection,
} from './selection';

/** A small sheet: x is found from y = V. V and S are specifications with an operating range, and so is
 *  `slack` where a test gives it one. */
const file = (slack?: { min: number; max: number }): FileSheet => ({
  formatVersion: 3,
  title: 'selection',
  params: [
    sought('x', 0, 10),
    { name: 'V', owner: 'spec', value: 5, operatingRange: { min: 3, max: 7 } },
    { name: 'S', owner: 'spec', value: 0.5, operatingRange: { min: 0, max: 1 } },
    { name: 'x_floor', owner: 'choice', value: 0.5, range: { min: 0, max: 1.6 } },
    { name: 'slack', owner: 'spec', value: 0, ...(slack ? { operatingRange: slack } : {}) },
  ],
  required: { y: 'V' },
  equations: [
    { name: 'y', expr: '2*x + 1' },
    { name: 'side', expr: 'S + slack' },
  ],
  checks: [{ id: 'node-floor', kind: 'critical', lhs: 'x', op: '>=', rhs: 'x_floor' }],
});
const doc = linesOfFile(file());

const TT: ConditionKey = { corner: 'tt', temp: 27 };
const SS: ConditionKey = { corner: 'ss', temp: 125 };
const FF: ConditionKey = { corner: 'ff', temp: -40 };

const base = generateDemoDevice({ vds: { min: 0, max: 1.2, step: 0.3 } });
const retag = (t: DeviceTable, c: ConditionKey): DeviceTable => ({
  ...t,
  id: { device: t.id.device, condition: c },
});
const [device] = groupDevices([retag(base, TT), retag(base, SS), retag(base, FF)]);

const label = (k: ConditionKey): string => `${k.corner}@${k.temp}`;

describe('the corner selection', () => {
  it('everything selected lists every condition alone and at every range point', () => {
    const corners = cornersOf(device, doc, ALL_CORNERS);
    const points = rangePoints(doc).map((p) => p.name);
    expect(points).toEqual(['V=lo,S=lo', 'V=lo,S=hi', 'V=hi,S=lo', 'V=hi,S=hi']);
    expect(corners).toHaveLength(3 * (1 + points.length));
    expect(selectedRange(doc, ALL_CORNERS)).toBe(doc);
  });

  it('two conditions and one of two axes give 2 × (1 + 2) = 6 corners, everywhere', () => {
    const sel: CornerSelection = {
      conditions: [SS, TT],
      excludeAxes: ['S'],
    };
    const corners = cornersOf(device, doc, sel);
    expect(corners.map((c) => `${label(c.key)} ${c.point?.name ?? ''}`)).toEqual([
      'ss@125 ',
      'ss@125 V=lo',
      'ss@125 V=hi',
      'tt@27 ',
      'tt@27 V=lo',
      'tt@27 V=hi',
    ]);
    // The axis left out stays at its design value.
    const cut = selectedRange(doc, sel);
    expect(cut.operatingAxes?.map((a) => a.param)).toEqual(['V']);

    // The corner run: the same six points, sized at the nominal and held at ss.
    const run = selectionRun(device, doc, sel);
    expect(run.base).toEqual(TT);
    const runs = runConditions(run.doc, device, run.keys, () => undefined, run.base);
    expect(runs.flatMap((r) => r.points.map((p) => `${label(r.key)} ${p.rangeEnd ?? ''}`))).toEqual(
      corners.map((c) => `${label(c.key)} ${c.point?.name ?? ''}`),
    );

    // The sweep with its switch on asks the same two range points at a condition, and no other.
    const sweep = sweepAtCondition(run.doc, 'x_floor', device, SS, () => undefined, {
      base: TT,
      points: 3,
      range: 'checked',
    });
    expect(sweep.range).toBe('checked');
    expect([...new Set(sweep.checks.flatMap((k) => (k.rangeEnd ? [k.rangeEnd] : [])))]).toEqual([
      'V=lo',
      'V=hi',
    ]);

    // The sensitivity view reads each requirement at its worst corner of that run.
    const worst = worstPointByCheck(runs).get('node-floor')!;
    expect(`${label(worst.key)} ${worst.rangeEnd}`).toBe('ss@125 V=lo');
    const points = checkPoints([worst], run.doc, device, () => undefined, run.base!);
    const [row] = sheetSensitivities(run.doc, valuesOf(tableAt(device, TT, undefined)), undefined, {
      ...{ params: ['x_floor'], points },
    });
    expect(row.error).toBeUndefined();
    const { baseMargin, more } = row.pointChecks.find((c) => c.id === 'node-floor')!;
    expect(baseMargin).toBeCloseTo(1 - 0.5, 6);
    expect(more.delta).toBeCloseTo(-0.005, 9);
  });

  it('a condition no table holds is listed as absent, and the others run', () => {
    const gone: ConditionKey = { corner: 'sf', temp: 27 };
    const sel: CornerSelection = {
      conditions: [TT, gone, SS],
      excludeAxes: ['V', 'S'],
    };
    const { held, absent } = selectedConditions(device, sel);
    expect(held).toEqual([TT, SS]);
    expect(absent).toEqual([gone]);
    expect(cornersOf(device, doc, sel).map((c) => label(c.key))).toEqual(['tt@27', 'ss@125']);
    const run = selectionRun(device, doc, sel);
    expect(run.absent).toEqual([gone]);
    const runs = runConditions(run.doc, device, run.keys, () => undefined, run.base);
    const design = (r: (typeof runs)[number]) => (r.state === 'evaluated' ? r.design : r.state);
    expect(runs.map((r) => [label(r.key), design(r)])).toEqual([
      ['tt@27', 'sized'],
      ['sf@27', 'not-evaluated'],
      ['ss@125', 'checked'],
    ]);
  });

  it('an empty list of conditions asks about the base alone; a base of its own sizes there', () => {
    const only = selectionRun(device, doc, { conditions: [], excludeAxes: [] });
    expect(only.keys).toEqual([TT]);
    expect(only.base).toEqual(TT);
    const there = selectionRun(device, doc, {
      conditions: [SS],
      excludeAxes: [],
      base: SS,
    });
    expect(there.keys).toEqual([SS]);
    expect(there.base).toEqual(SS);
    const [r] = runConditions(there.doc, device, there.keys, () => undefined, there.base);
    expect(r.state === 'evaluated' && r.design).toBe('sized');
  });

  it('the run takes its corners from cornersOf: the same list, and keys in the named order', () => {
    const sel: CornerSelection = { conditions: [FF, SS], excludeAxes: ['V'] };
    const run = selectionRun(device, doc, sel);
    expect(run.corners).toEqual(cornersOf(device, doc, sel));
    expect(run.keys).toEqual([FF, SS]);
  });

  it('an axis the designer did not leave out counts, even one declared after the choice', () => {
    // One exclusion stored on the bench; the sheet then gains a third axis.
    const sel: CornerSelection = { conditions: [TT], excludeAxes: ['S'] };
    const grown = linesOfFile(file({ min: 0, max: 1 }));
    expect(selectedRange(grown, sel).operatingAxes?.map((a) => a.param)).toEqual(['V', 'slack']);
    // 1 alone + 4 corners of two axes.
    expect(cornersOf(device, grown, sel)).toHaveLength(5);
  });

  it('a script on the same files and the same selection gives the same runs, key for key', () => {
    // The files the app would load: each condition written out and read back as text.
    const files = [TT, SS, FF].map((c) => toMostabCsv(retag(base, c)));
    const tables = files.map((text) => {
      const res = importMostab(text);
      if (!res.ok) throw new Error('fixture did not import');
      return res.dataset.tables[0];
    });
    const [read] = groupDevices(tables) as CharacterizedDevice[];
    const sel: CornerSelection = {
      conditions: [FF, TT],
      excludeAxes: ['V'],
    };
    const script = selectionRun(read, doc, sel);
    const scripted = runConditions(script.doc, read, script.keys, () => undefined, script.base);
    const app = selectionRun(device, doc, sel);
    const direct = runConditions(app.doc, device, app.keys, () => undefined, app.base);
    const facts = (rs: typeof direct) =>
      rs.map((r) => ({
        key: label(r.key),
        state: r.state,
        points: r.points.map((p) => [p.rangeEnd ?? '', p.verdict?.verdict]),
      }));
    expect(facts(scripted)).toEqual(facts(direct));
    expect(facts(scripted).map((r) => r.points.map(([n]) => n))).toEqual([
      ['', 'S=lo', 'S=hi'],
      ['', 'S=lo', 'S=hi'],
    ]);
  });
});

describe('a nominal condition more than one table claims', () => {
  const NOMINAL_ONLY: CornerSelection = { conditions: [], excludeAxes: [] };
  const at = (corner: string, temp: number, gds = 1): DeviceTable => {
    const t = generateDemoDevice({});
    return {
      ...t,
      id: { device: 'nmos_twice', condition: { corner, temp } },
      meta: { ...t.meta, extra: { ...t.meta.extra, gds } },
    };
  };
  const tt = { corner: 'tt', temp: 27 };

  it('is where the nominal design is sized, though no table there is nominal', () => {
    // Only tt, claimed twice: the rule lands on tt, which no table is nominal at.
    const [only] = groupDevices([at('tt', 27), at('tt', 27, 2)]);
    expect(only.nominal).toBeUndefined();
    expect(only.ambiguousAt).toEqual(tt);
    expect(baseOf(only, NOMINAL_ONLY)).toEqual(tt);
    expect(
      selectionRun(only, linesOfFile({ formatVersion: 3, title: 'g' }), NOMINAL_ONLY).keys,
    ).toEqual([tt]);
    // With ss beside it, the rule still lands on tt.
    const [beside] = groupDevices([at('tt', 27), at('tt', 27, 2), at('ss', -40)]);
    expect(beside.ambiguousAt).toEqual(tt);
    // A device whose rule lands on a condition one table claims has a nominal, and nothing else.
    const [plain] = groupDevices([at('tt', 27), at('ss', -40)]);
    expect(plain.nominal).toBeDefined();
    expect(plain.ambiguousAt).toBeUndefined();
  });
});
