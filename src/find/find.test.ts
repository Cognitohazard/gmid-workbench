// The search for a length: which length it finds, what it says stops it, and what it leaves alone.
//
// The device is the demo model, whose intrinsic gain has a closed form: gm/gds = (gm/ID)·(VA + VDS)
// with VA = VA_PER_L·L. A gain target therefore sets a length by hand, and every expected length here is
// worked out from it. The other requirements are written on the length itself, so where they pass
// and fail is known exactly.

import { describe, expect, it } from 'vitest';
import { headerOf } from '../lookup';
import {
  conditionLabelIn,
  groupDevices,
  runConditions,
  valuesOf,
  type DeviceLookup,
} from '../corners';
import { generateDemoDevice, VA_PER_L } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { ekvTablesFrom0V6 } from '../demo/ekv.fixtures';
import {
  lineText as rawText,
  evaluateSheet,
  standardProblems,
  validateSheet,
  withEnds,
} from '../sheet';
import type { Line, NoStep, SheetVar } from '../sheet';
import type { FileCheck, FileParam, FileSheet } from '../sheet/file';
import { lookupOf } from '../corners/conditions.fixtures';
import { heldOn, wired } from '../sheet/file/circuits.fixtures';
import { linesOfFile, m1Of, oneTransistor, linesOnTables } from '../sheet/file/file.fixtures';
import type { LinedSheet } from '../sheet/lines';
import type { AnyTable, DeviceTable, TableMeta } from '../types';
import {
  allowedRows,
  feasibleText,
  foundLines,
  nearText,
  noLengthClause,
  ordinal,
  setByText,
  simulateClause,
} from './describe';
import {
  feasibleRange,
  findLength,
  foundFor,
  foundIsCurrent,
  nextLengths,
  searchLength,
  searchedRanges,
  withFindResult,
  type FeasibleRange,
  type FindResult,
  type LengthFound,
} from './index';

/** A line as plain text, with every kind of space as a space. */
const lineText = (l: Line): string => rawText(l).replace(/\s/g, ' ');

const nm = 1e-9;
const GM_ID = 15;
const VDS = 0.5;
/** The gain target that a length of `l` meets exactly. */
const gainAt = (l: number): number => GM_ID * (VA_PER_L * l + VDS);

const LENGTHS = [150, 180, 250, 350, 500, 700, 1000, 2000].map((l) => l * nm);
const demo = (meta: TableMeta = {}, corner = 'tt', lengths = LENGTHS): DeviceTable => {
  const t = generateDemoDevice({ lengths, vds: { min: 0, max: 1, step: 0.5 } });
  return {
    ...t,
    id: { device: t.id.device, condition: { corner, temp: 27 } },
    meta: { ...t.meta, ...meta },
  };
};
const [device] = groupDevices([demo()]);
const TT = { corner: 'tt', temp: 27 };

const check = (
  id: string,
  lhs: string,
  op: FileCheck['op'],
  rhs: string,
  more: Partial<FileCheck> = {},
): FileCheck => ({ id, kind: 'critical', lhs, op, rhs, ...more });

/** The values that a designer accepts, all of them. An end that is left out sets no limit there. */
interface FileRange {
  min?: number;
  max?: number;
}
/** The length L_x: the search finds it from the short end, or from the long one, or it is typed. */
interface Length {
  value?: number;
  prefer?: 'min' | 'max';
  range?: FileRange;
}
/** What else a sheet has: more entries of its lists, and more of the line of M1. */
interface More extends Partial<Omit<FileSheet, 'transistors' | 'checks'>> {
  m1?: object;
}
/** One transistor whose length is given to the search, with a gain target and `checks`. */
const ampFile = (
  target: number,
  checks: FileCheck[] = [],
  { value, prefer, range }: Length = {},
  { m1, params = [], equations = [], ...more }: More = {},
): FileSheet =>
  oneTransistor(
    { gm_id: GM_ID, id: '20u', L: 'L_x', vds: VDS, region: 'none', ...m1 },
    {
      params: [
        {
          ...{ name: 'L_x', label: 'L of x', owner: 'choice', value: value ?? 'find', unit: 'm' },
          ...(range ? { range } : {}),
        },
        { name: 'Av_target', owner: 'spec', value: target },
        ...params,
      ],
      equations: [{ name: 'Av', expr: 'M1.gm/M1.gds' }, ...equations],
      checks: [check('gain', 'Av', '>=', 'Av_target'), ...checks],
      ...(prefer === 'max' ? { goal: { max: 'L_x' } } : {}),
      ...more,
    },
  );
const amp = (...of: Parameters<typeof ampFile>): LinedSheet => linesOfFile(ampFile(...of));
const find = (doc: LinedSheet, dev = device, keys = [TT]): FindResult =>
  findLength(doc, dev, keys, () => undefined);
const one = (doc: LinedSheet): LengthFound => find(doc).length!;
const words = (doc: LinedSheet, keys = [TT], dev = device) => ({ doc, keys, device: dev });
const said = (doc: LinedSheet, l = one(doc)): string[] => {
  const lines = foundLines(l, words(doc));
  for (const line of lines) expect(standardProblems(line), lineText(line)).toEqual([]);
  return lines.map(lineText);
};
const um = (l: number | undefined): number => Number(((l ?? NaN) * 1e6).toFixed(6));

describe('the length it finds', () => {
  it('is the first length of the table where the gain passes, and the one before it fails', () => {
    const l = one(amp(gainAt(612 * nm)));
    expect(um(l.value)).toBe(0.7);
    expect(l.by).toEqual({ id: 'gain', at: { key: TT } });
    // It steps through the lengths of the table and stops at the first that passes.
    expect(l.tried.filter((t) => !t.passes).map((t) => um(t.at))).toEqual([
      0.15, 0.18, 0.25, 0.35, 0.5,
    ]);
    // The checks of the design at that length, by the ordinary run.
    const at = (v: number) => {
      const doc = amp(gainAt(612 * nm), [], { value: v });
      return runConditions(doc, device, [TT], () => undefined)[0].result!.checks[0];
    };
    expect(at(700 * nm).status).toBe('pass');
    expect(at(500 * nm).status).toBe('fail');
    // Both have the numbers of the requirement that decided.
    expect(l.compared!.map((c) => um(c.length))).toEqual([0.7, 0.5]);
    for (const { length, read } of l.compared!) {
      const { op, lhsValue, rhsValue, marginPct } = at(length);
      expect(read).toEqual({ op, lhsValue, rhsValue, marginPct });
    }
  });

  it('is the shortest one that the smallest width of the table allows', () => {
    // At one gm/ID and one current, the width grows with the length.
    const doc = amp(1, [], {}, { m1: { id: '2u' } });
    const width = (v: number): number =>
      m1Of(
        evaluateSheet(
          amp(1, [], { value: v }, { m1: { id: '2u' } }),
          valuesOf(device.conditions[0]),
        ),
      ).values.W;
    const [dev] = groupDevices([demo({ minWidth: width(612 * nm) })]);
    const l = find(doc, dev).length!;
    expect(um(l.value)).toBe(0.7);
    expect(l.by).toEqual({ id: 'M1.min-width', at: { key: TT } });
    expect(foundLines(l, words(doc, [TT], dev)).map(lineText)[1]).toBe(
      'At 500 nm, the next length in the table, the smallest width of M1 fails at the design point.',
    );
  });

  it('is on its limit where the target falls on a stored length', () => {
    expect(um(one(amp(gainAt(700 * nm) * (1 - 1e-9))).value)).toBe(0.7);
  });

  it('finds the length beside an equation that gives no number, and the verdict there is undetermined', () => {
    const doc = amp(gainAt(612 * nm));
    const typo = amp(
      gainAt(612 * nm),
      [],
      {},
      { equations: [{ name: 'unread', expr: 'M1.gm/M1.gdz' }] },
    );
    expect(one(typo)).toEqual(one(doc));
    const run = runConditions(withFindResult(typo, find(typo)), device, [TT], () => undefined)[0];
    expect(run.points[0].verdict?.verdict).toBe('undetermined');
    expect(run.points[0].verdict?.failed.map((i) => i.name)).toEqual(['unread']);
  });
  it('starts from the longest length where that end is preferred', () => {
    const doc = amp(gainAt(612 * nm), [check('area', 'L_x', '<=', '1.234u')], { prefer: 'max' });
    const l = one(doc);
    expect(um(l.value)).toBe(1);
    expect(l.by?.id).toBe('area');
    expect(l.reasons?.far).toMatchObject({ by: { id: 'gain' } });
    expect(um(l.reasons?.far?.at)).toBe(0.7);
    expect(said(doc, l).slice(1)).toEqual([
      'At 2 µm, the next length in the table, the area fails at the design point.',
      'A length near 1.1 µm could pass too. Simulate it to find out.',
    ]);
  });

  it('says where the other limit is, and what each requirement allows', () => {
    const doc = amp(gainAt(612 * nm), [
      check('area', 'L_x', '<=', '1.234u'),
      check('offset', 'L_x', '>=', '0.3u'),
      check('never-near', 'L_x', '>=', '1n'),
    ]);
    const l = one(doc);
    expect(um(l.reasons?.far?.at)).toBe(1);
    expect(
      allowedRows(l, words(doc)).map((r) => [lineText(r.name), r.allows.replace(/\s/g, ' ')]),
    ).toEqual([
      ['gain', 'from 700 nm'],
      ['offset', 'from 350 nm'],
      ['area', 'up to 1 µm'],
    ]);
    expect(said(doc, l)).toEqual([
      '700 nm passes every requirement.',
      'At 500 nm, the next length in the table, the gain fails at the design point.',
      'A length near 610 nm could pass too. Simulate it to find out.',
    ]);
  });

  it('names the requirement that sets the length first where several allow the same lengths', () => {
    // At 500 nm the gain misses by 12 % and the length by 23 %, and both pass at 700 nm.
    const l = one(amp(gainAt(612 * nm), [check('long', 'L_x', '>=', '0.65u')]));
    expect([um(l.value), l.by?.id]).toEqual([0.7, 'long']);
    expect(l.reasons!.allowed.map((a) => [a.id, um(a.from)])).toEqual([
      ['long', 0.7],
      ['gain', 0.7],
    ]);
  });

  it('gives the margin of saturation in millivolts, and any other in percent', () => {
    // V_DS grows with the length, so saturation sets the shortest one.
    const doc = amp(gainAt(150 * nm), [], {}, { m1: { vds: '0.2*L_x/1u', region: 'saturation' } });
    const l = one(doc);
    expect(l.by?.id).toBe('M1.region');
    const rows = allowedRows(l, words(doc));
    const margins = rows.map((r) => [lineText(r.name), ...r.margins.map((m) => m.slice(-2))]);
    expect(margins).toContainEqual(['saturation of M1', 'mV', 'mV']);
    // 0.2 V per µm, over the lengths of the table.
    const [low, high] = l.reasons!.allowed.find((a) => a.id === 'M1.region')!.ends;
    expect(high!.margin! - low!.margin!).toBeCloseTo(0.2 * (2 - 0.15), 2);
  });

  it('is in the first stretch that passes where a requirement passes, fails and passes again', () => {
    // Passes up to 0.4 µm and from 0.6 µm.
    const doc = amp(gainAt(198 * nm), [check('dip', '(L_x - 0.4u)*(L_x - 0.6u)', '>=', '0')]);
    const l = one(doc);
    expect(um(l.value)).toBe(0.25);
    expect([um(l.reasons?.far?.at), um(l.reasons?.far?.again)]).toEqual([0.35, 0.7]);
    // The lengths beyond the one where it passes again were not tried.
    expect(l.tried.map((t) => um(t.at))).toEqual([0.15, 0.18, 0.25, 0.35, 0.5]);
    expect(said(doc, l).slice(2, 6)).toEqual([
      'At 500 nm, the dip fails again.',
      'At 700 nm, the dip passes again.',
      'The other requirements were not checked there.',
      'To search the longer lengths, start the range at 700 nm.',
    ]);
  });

  it('is an end of the range where no requirement limits it, and says so', () => {
    const doc = amp(gainAt(100 * nm));
    const l = one(doc);
    expect([um(l.value), l.by, l.reasons?.far]).toEqual([0.15, undefined, undefined]);
    expect(lineText(setByText(l, words(doc)))).toBe('no requirement limits it');
    expect(said(doc, l)[0]).toBe(
      '150 nm is the shortest length of the table, and it passes every requirement.',
    );
  });

  it('stays in the range the sheet accepts', () => {
    const range = { min: 302 * nm, max: 900 * nm };
    const l = one(amp(gainAt(100 * nm), [], { range }));
    expect([um(l.value), l.range?.stored.map(um)]).toEqual([0.35, [0.35, 0.5, 0.7]]);
    const doc = amp(gainAt(100 * nm), [], { range });
    expect(lineText(setByText(l, words(doc)))).toBe('your range sets it');
    expect(said(doc, l)).toEqual([
      '350 nm is the shortest length of the range, and it passes every requirement.',
    ]);
  });

  it('ignores an advisory check', () => {
    const l = one(amp(gainAt(612 * nm), [check('hint', 'L_x', '>=', '1u', { kind: 'advisory' })]));
    expect(um(l.value)).toBe(0.7);
    expect(l.unmoved).toEqual([]);
  });

  it('takes the shortest length that meets an equality too', () => {
    const sheetFor = (l: number, tolPct: number): LinedSheet =>
      amp(gainAt(200 * nm), [check('near', 'Av', '==', String(gainAt(l)), { tolPct })]);
    const near = (l: number, tolPct: number): LengthFound => one(sheetFor(l, tolPct));
    // The gain at 700 nm is 3.9 % above the one at 670 nm, and the gain at 500 nm is 22 % below it.
    expect(gainAt(700 * nm) / gainAt(670 * nm)).toBeCloseTo(1.039, 3);
    expect(um(near(670 * nm, 5).value)).toBe(0.7);
    expect(um(near(1000 * nm, 0.1).value)).toBe(1);
    const missed = near(670 * nm, 3);
    expect(missed.none).toMatchObject({ why: 'never', by: { id: 'near' } });
    expect(missed.value).toBeUndefined();
    // No stored length meets it. The next two miss it on two sides, so a length between them can.
    expect([missed.between?.lengths.map(um), um(missed.between?.at)]).toEqual([[0.5, 0.7], 0.67]);
    expect(said(sheetFor(670 * nm, 3), missed)).toEqual([
      'Near fails at the design point at every length in the table.',
      'It is closest at 700 nm, 3.9 % above.',
      'Change this requirement, or another choice.',
      'A length near 670 nm could pass. Simulate it to find out.',
    ]);
  });

  it('checks the ends of the operating range and every condition, and names the strictest', () => {
    const L_min: FileParam = {
      ...{ name: 'L_min', owner: 'spec', value: 200 * nm, unit: 'm' },
      operatingRange: { max: 800 * nm },
    };
    const doc = amp(
      gainAt(612 * nm),
      [check('area', 'L_x', '>=', 'L_min')],
      {},
      { params: [L_min] },
    );
    const [two] = groupDevices([demo(), demo({}, 'ss')]);
    const keys = [TT, { corner: 'ss', temp: 27 }];
    const l = find(doc, two, keys).length!;
    expect(um(l.value)).toBe(1);
    expect(l.by).toMatchObject({ id: 'area', at: { rangeEnd: 'L_min=hi' } });
    expect(lineText(setByText(l, words(doc, keys, two)))).toBe(
      `area sets it at ${conditionLabelIn(two, TT)} · 27 °C`,
    );
  });
});

describe('the lengths that the tables store', () => {
  const TWO = [TT, { corner: 'ss', temp: 27 }];
  /** The device at two corners, each with its own lengths [nm]. */
  const cornersWith = (tt: number[], ss: number[]) =>
    groupDevices([
      demo(
        {},
        'tt',
        tt.map((l) => l * nm),
      ),
      demo(
        {},
        'ss',
        ss.map((l) => l * nm),
      ),
    ])[0];

  it('are tried only where every condition stores them', () => {
    const doc = amp(gainAt(300 * nm));
    const dev = cornersWith([180, 350, 500, 700], [180, 400, 700, 900]);
    const l = find(doc, dev, TWO).length!;
    expect(l.range?.stored.map(um)).toEqual([0.18, 0.7]);
    expect(um(l.value)).toBe(0.7);
    // At one corner alone, its own lengths count.
    expect(um(find(doc, dev).length!.value)).toBe(0.35);
  });

  it('are the same where they differ by the rounding of a simulator, and not where they are apart', () => {
    const stored = (other: number): number[] | undefined =>
      find(
        amp(gainAt(300 * nm)),
        cornersWith([180, 500], [180, other]),
        TWO,
      ).length!.range?.stored.map(um);
    expect(stored(500.0001)).toEqual([0.18, 0.5]);
    expect(stored(500.01)).toEqual([0.18]);
  });

  it('are the ends of a typed range only where the table stores those', () => {
    const range = { min: 0.35e-6, max: 0.9e-6 };
    const l = one(amp(gainAt(100 * nm), [], { range }));
    expect(l.range?.stored.map(um)).toEqual([0.35, 0.5, 0.7]);
    expect(l.range?.table.map(um)).toEqual([0.15, 2]);
  });

  /** The amplifier with a second transistor whose length is written from L_x. */
  const beside = (L: string, file = ampFile(gainAt(170 * nm)), device?: string): LinedSheet => {
    const [m1] = file.transistors!;
    const tail = { ...m1, name: 'tail', L, ...(device ? { device } : {}) };
    return linesOfFile({ ...file, transistors: [m1, tail] });
  };

  it('include the length of each transistor that follows from the open one', () => {
    const stored = (doc: LinedSheet): number[] | undefined => one(doc).range?.stored.map(um);
    // Of 150, 180, 250, 350, 500, 700, 1000 and 2000 nm, these have their double in the list.
    expect(stored(beside('2*L_x'))).toEqual([0.25, 0.35, 0.5, 1]);
    expect(um(one(beside('2*L_x')).value)).toBe(0.25);
    /** The length of the tail through an equation of the sheet. */
    const through = (expr: string): LinedSheet =>
      beside('L_two', ampFile(gainAt(170 * nm), [], {}, { equations: [{ name: 'L_two', expr }] }));
    expect(stored(through('2*L_x'))).toEqual([0.25, 0.35, 0.5, 1]);
    // A length that follows from a calculated value has no number before the calculation.
    const calculated = through('L_x*(1 + 0*M1.gm)');
    expect(stored(calculated)).toHaveLength(8);
    expect(one(calculated).range?.leftOut).toBeUndefined();
  });

  it('leave out a length without a table for a transistor that follows, and the texts say so', () => {
    const LEFT_OUT = 'The search tried only lengths at which L of tail is in its table too.';
    const found = beside('2*L_x', ampFile(gainAt(400 * nm)));
    const l = one(found);
    expect(l.range?.leftOut).toEqual({ follow: [{ path: ['tail'], key: TT }] });
    expect(said(found, l)).toEqual([
      '500 nm passes every requirement.',
      'At 350 nm, the next length that was tried, the gain fails at the design point.',
      LEFT_OUT,
      'A length near 400 nm could pass too. Simulate it, and 800 nm for tail, to find out.',
    ]);
    const longest = beside('2*L_x', ampFile(1, [], { prefer: 'max' }));
    expect(said(longest).slice(0, 2)).toEqual([
      '1 µm is the longest length that was tried, and it passes every requirement.',
      LEFT_OUT,
    ]);
    const never = beside('2*L_x', ampFile(gainAt(1200 * nm)));
    const [n, w] = [one(never), words(never)];
    expect(said(never).slice(0, 2)).toEqual([
      'Gain fails at the design point at every length that was tried.',
      LEFT_OUT,
    ]);
    expect(lineText(setByText(n, w))).toBe('gain fails at every length tried');
    expect(lineText(noLengthClause(n, w))).toBe('gain fails at every L of x that was tried');
    const area = check('area', 'L_x', '<=', '0.45u');
    const conflict = beside('2*L_x', ampFile(gainAt(400 * nm), [area]));
    expect(said(conflict)[0]).toBe(
      'Gain fails at 350 nm, and area fails at 500 nm, the next length that was tried.',
    );
    expect(lineText(simulateClause(one(conflict))?.line ?? [])).toBe(
      'simulate M1 at L = 420 nm and tail at L = 840 nm to find out',
    );
  });

  it('are none where no length of the table has one that follows in the table', () => {
    const doc = beside('1.1*L_x');
    const l = one(doc);
    expect(lineText(setByText(l, words(doc)))).toBe('no length for tail in the table');
    expect(lineText(noLengthClause(l, words(doc)))).toBe(
      'every L of x gives tail a length that is not in its table',
    );
    expect(said(doc)).toEqual([
      'Every L of x gives tail a length that is not in its table.',
      'Type L of x.',
    ]);
    // 700 nm lies in the range, and its double is not stored.
    const range = { min: 0.6e-6, max: 0.8e-6 };
    expect(said(beside('2*L_x', ampFile(1, [], { range })))).toEqual([
      'The table has no length between 600 and 800 nm at which L of tail is in its table too.',
      'The nearest ones are 500 nm and 1 µm.',
    ]);
  });

  it('are those that both tables store where two transistors with other tables have one length', () => {
    const [own, other] = [
      [180, 350, 500, 700],
      [200, 500, 700],
    ].map(
      (ls) =>
        groupDevices([
          demo(
            {},
            'tt',
            ls.map((l) => l * nm),
          ),
        ])[0],
    );
    const both = (range?: SheetVar['range']) => {
      const doc = beside('L_x', ampFile(1, [], { range }), 'other');
      const l = findLength(doc, own, [TT], (d) => (d === 'other' ? other : undefined)).length!;
      return { l, lines: said(doc, l) };
    };
    const { l, lines } = both();
    expect(l.range?.stored.map(um)).toEqual([0.5, 0.7]);
    expect(l.range?.leftOut?.apart?.map(({ path }) => path)).toEqual([['M1'], ['tail']]);
    expect(lines.slice(0, 2)).toEqual([
      '500 nm is the shortest length that was tried, and it passes every requirement.',
      'The search tried only lengths that the tables of M1 and tail have in common.',
    ]);
    expect(both({ min: 0.3e-6, max: 0.4e-6 }).lines).toEqual([
      'The tables of M1 and tail have no length in common between 300 and 400 nm.',
      'The nearest one is 500 nm.',
    ]);
  });

  it('are named with their conditions where two tables of one transistor have none in common', () => {
    const doc = amp(gainAt(300 * nm));
    const dev = cornersWith([180, 350], [200, 400]);
    const l = find(doc, dev, TWO).length!;
    const lines = foundLines(l, words(doc, TWO, dev)).map(lineText);
    expect(lines[0]).toBe(
      'The tables of M1 at tt · 27 °C and at ss · 27 °C have no length in common.',
    );
  });

  it('are none in a table without lengths', () => {
    const bare = demo();
    const axes = bare.grid.axes.filter((a) => a.name !== 'l');
    const [dev] = groupDevices([{ ...bare, grid: { ...bare.grid, axes } } as DeviceTable]);
    const doc = amp(gainAt(300 * nm));
    const l = find(doc, dev).length!;
    expect(lineText(setByText(l, words(doc)))).toBe('no lengths in the table');
    expect(said(doc, l)).toEqual(['The table of M1 has no lengths.', 'Type L of x.']);
  });
});

describe('a length between two stored ones that is worth a simulation', () => {
  const between = (doc: LinedSheet) => {
    const { between: b } = one(doc);
    return b && { lengths: b.lengths.map(um), at: um(b.at) };
  };

  it('is where the strictest requirement of the next length could just hold, and never the found one', () => {
    const doc = amp(gainAt(612 * nm));
    // A straight line over the logarithm of the length, rounded up: the gain itself passes from 612 nm.
    expect(between(doc)).toEqual({ lengths: [0.5, 0.7], at: 0.61 });
    expect(withFindResult(doc, find(doc)).params[0].found?.value).toBeCloseTo(700 * nm, 15);
    // The offset passes from 650 nm, so it is stricter than the gain.
    const strict = amp(gainAt(612 * nm), [check('offset', 'L_x', '>=', '0.65u')]);
    expect(between(strict)?.at).toBe(0.65);
    // From the longest length, the area is what fails.
    const longest = amp(1, [check('area', 'L_x', '<=', '1.5u')], { prefer: 'max' });
    expect(between(longest)).toEqual({ lengths: [2, 1], at: 1.4 });
  });

  it('is not named where it is close to the found length, or where no requirement limits that', () => {
    expect(between(amp(gainAt(690 * nm)))).toBeUndefined();
    expect(between(amp(gainAt(100 * nm)))).toBeUndefined();
  });

  it('is not named where the design has no answer at the next length', () => {
    const doc = amp(gainAt(100 * nm), [check('root', 'sqrt(L_x - 0.302u)', '>=', '-1')]);
    expect(um(one(doc).value)).toBe(0.35);
    expect(between(doc)).toBeUndefined();
    expect(one(doc).compared!.map((c) => [um(c.length), c.read])).toEqual([
      [0.35, undefined],
      [0.25, undefined],
    ]);
  });

  it('reads every condition, also one that did not stop the search', () => {
    const L_min: FileParam = {
      ...{ name: 'L_min', owner: 'spec', value: 200 * nm, unit: 'm' },
      operatingRange: { max: 640 * nm },
    };
    const swing = check('swing', 'L_x', '>=', 'L_min');
    const doc = amp(gainAt(520 * nm), [swing], {}, { params: [L_min] });
    expect(between(doc)?.at).toBe(0.64);
  });

  it('is the middle of what the requirements leave where no stored length passes', () => {
    const doc = amp(gainAt(508 * nm), [check('area', 'L_x', '<=', '0.6u')]);
    const l = one(doc);
    expect(l.value).toBeUndefined();
    expect(between(doc)).toEqual({ lengths: [0.5, 0.7], at: 0.55 });
    expect(said(doc, l).slice(-1)).toEqual([
      'A length near 550 nm could pass. Simulate it to find out.',
    ]);
    // Nothing is left between an area that needs less than 0.6 µm and a gain that needs more.
    const none = amp(gainAt(640 * nm), [check('area', 'L_x', '<=', '0.6u')]);
    expect(between(none)).toBeUndefined();
    // A gain that no length of the table reaches.
    expect(between(amp(gainAt(2500 * nm)))).toBeUndefined();
  });
});

describe('no length', () => {
  it('names the two requirements that conflict, with the lengths that each allows', () => {
    const doc = amp(gainAt(612 * nm), [check('area', 'L_x', '<=', '0.4u')]);
    const l = one(doc);
    expect(l.value).toBeUndefined();
    expect(l.none).toMatchObject({ why: 'conflict', near: { id: 'gain' }, far: { id: 'area' } });
    expect(said(doc, l)).toEqual([
      'Gain passes from 700 nm, and area only up to 350 nm.',
      'At 350 nm, the gain misses its limit by 37 % at the design point.',
      'Change one of these two requirements, or another choice.',
    ]);
    expect(lineText(setByText(l, words(doc)))).toBe('gain and area conflict');
    expect(lineText(noLengthClause(l, words(doc)))).toBe(
      'no L of x in the table meets both gain and area',
    );
  });

  it('names the same two limits from the other end', () => {
    const doc = amp(gainAt(612 * nm), [check('area', 'L_x', '<=', '0.4u')], { prefer: 'max' });
    const l = one(doc);
    expect(said(doc, l)[0]).toBe('Area passes up to 350 nm, and gain only from 700 nm.');
  });

  it('names what fails at each of two neighbours of the table, because the limits lie between them', () => {
    const between = [check('area', 'L_x', '<=', '0.6u')];
    const doc = amp(gainAt(508 * nm), between);
    const l = one(doc);
    const [first] = said(doc, l);
    expect(first).toBe(
      'Gain fails at 500 nm, and area fails at 700 nm, the next length in the table.',
    );
    const down = amp(gainAt(508 * nm), between, { prefer: 'max' });
    expect(said(down, one(down))[0]).toBe(first);
  });

  it('names the strictest requirement on each side', () => {
    const l = one(
      amp(gainAt(612 * nm), [
        check('offset', 'L_x', '>=', '1.5u'),
        check('area', 'L_x', '<=', '0.4u'),
        check('pole', 'L_x', '<=', '0.3u'),
      ]),
    );
    expect(l.none).toMatchObject({ near: { id: 'offset' }, far: { id: 'pole' } });
  });

  it('gives the best margin of a requirement that fails at every length', () => {
    const doc = amp(gainAt(2500 * nm));
    const l = one(doc);
    expect(l.none).toMatchObject({ why: 'never', by: { id: 'gain' } });
    expect(said(doc, l)).toEqual([
      'Gain fails at the design point at every length in the table.',
      'Its best margin is −19 %, at 2 µm.',
      'Change this requirement, or another choice.',
    ]);
  });

  it('leaves a requirement that the length does not move to the verdict', () => {
    const doc = amp(gainAt(612 * nm), [check('supply', '1', '>=', '2')]);
    const l = one(doc);
    expect(um(l.value)).toBe(0.7);
    expect(l.unmoved).toEqual([{ id: 'supply', at: { key: TT } }]);
    expect(said(doc, l).slice(0, 1)).toEqual(['700 nm passes every other requirement.']);
    expect(said(doc, l)).toContain('Supply fails at the design point, whatever the length is.');
  });

  it('says that a requirement hardly depends on the length, and that another choice has to change', () => {
    // It passes up to 0.4 µm, with a margin that stays within 1 % of zero over the whole table.
    const doc = amp(gainAt(612 * nm), [check('headroom', '1.002 - 5k*L_x', '>=', '1')]);
    expect(said(doc, one(doc))).toEqual([
      'Gain passes from 700 nm, and headroom only up to 350 nm.',
      'Over all lengths, the margin of headroom moves only from +0.1 % to −0.8 %.',
      'Change another choice to raise that margin.',
    ]);
  });

  it('goes on past a length where the design has no answer, and never says a requirement stops it', () => {
    // The root has no value below 0.302 µm.
    const doc = amp(gainAt(100 * nm), [check('root', 'sqrt(L_x - 0.302u)', '>=', '-1')]);
    const l = one(doc);
    expect(um(l.value)).toBe(0.35);
    expect(l.by?.id).toBeUndefined();
    expect(l.by?.reason?.length).toBeGreaterThan(0);
    expect(said(doc, l)[1]).toBe(
      'At 250 nm, the next length in the table, the design has no answer at the design point.',
    );
  });

  it('says that no length has an answer, with the reason', () => {
    const doc = amp(gainAt(100 * nm), [], {}, { m1: { gm_id: 500 } });
    const l = one(doc);
    expect(l.none?.why).toBe('no-answer');
    expect(foundLines(l, words(doc)).length).toBeGreaterThan(1);
  });

  it('says no answer where the circuit can have another operating point, and never that a requirement fails', () => {
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'two transistors that keep each other on',
      params: [{ ...{ name: 'L_x', owner: 'choice', unit: 'm' }, value: 'find' }],
      ...heldOn('L_x'),
      checks: [{ id: 'b', kind: 'critical', lhs: 'V(b)', op: '<=', rhs: 1 }],
    });
    const tables = ekvTablesFrom0V6();
    const [n, p] = [tables.n, tables.p].map((t) => groupDevices([t])[0]);
    const { none } = findLength(doc, n, [TT], lookupOf({ n, p })).length!;
    // With both transistors off, V_GS of M2 is almost 0 V. M1 can be much nearer to the end of its table.
    expect(none?.why === 'no-answer' && none.by.reason?.map(lineText)).toContainEqual(
      expect.stringMatching(
        /^Another operating point is possible where V_GS of M2 is below 0\.6\sV, outside its table\.$/,
      ),
    );
  });

  it('names the stored lengths next to a range that holds none', () => {
    const of = (range: SheetVar['range']) => {
      const doc = amp(gainAt(612 * nm), [], { range });
      const l = one(doc);
      expect(l.none).toMatchObject({ why: 'no-length' });
      expect(lineText(setByText(l, words(doc)))).toBe('no length in your range');
      return said(doc, l);
    };
    expect(of({ min: 290 * nm, max: 310 * nm })).toEqual([
      'The table has no length between 290 and 310 nm.',
      'The nearest ones are 250 nm and 350 nm.',
    ]);
    expect(of({ min: 3e-6 })).toEqual([
      'The table has no length of 3 µm or more.',
      'The nearest one is 2 µm.',
    ]);
    expect(of({ max: 100 * nm })).toEqual([
      'The table has no length of 100 nm or less.',
      'The nearest one is 150 nm.',
    ]);
  });
});

describe('a search where every stored length misses, and one by less than the table error', () => {
  // The voltages lie between stored ones, so the current that is read has an error.
  const [dev] = groupDevices([
    generateDemoDevice({
      lengths: LENGTHS,
      vds: { min: 0, max: 1.8, step: 0.2 },
      vsb: { min: 0, max: 0.9, step: 0.3 },
    }),
  ]);
  const keys = [TT];
  /** The ends that the gate voltage has to work over. */
  type Ends = { readonly min?: number; readonly max?: number };
  /** A transistor of 5 µm at typed voltages, with checks. Its current falls with its length. */
  const biased = (checks: FileCheck[], L?: number, operatingRange?: Ends) =>
    linesOfFile(
      oneTransistor(
        { W: '5u', L: 'L_x', vgs: 'V_G', vds: 0.5, vsb: 0.4, region: 'none' },
        {
          params: [
            { name: 'L_x', label: 'L of x', owner: 'choice', value: L ?? 'find', unit: 'm' },
            {
              ...{ name: 'V_G', owner: 'spec', value: 0.6, unit: 'V' },
              ...(operatingRange ? { operatingRange } : {}),
            },
          ],
          checks,
        },
      ),
    );
  const runOf = (doc: LinedSheet) => runConditions(doc, dev, keys, () => undefined)[0];
  const least = (lhs: string, rhs: number, id = 'current') => check(id, lhs, '>=', String(rhs));
  /** A number at one length, and the table error of the margin that it misses. */
  const readAt = (l: number, lhs = 'M1.id', low?: number): [number, number] => {
    const target = 2 * runOf(biased([least(lhs, 0)], l)).result!.checks[0].lhsValue;
    const { result } = runOf(biased([least(lhs, target)], l, low ? { min: low } : undefined));
    const { items } = low === undefined ? result! : result!.rangeEnds![0];
    const [cause] = items!.flatMap((i) => (i.status === 'failed' ? [i.cause] : []));
    if (cause?.kind !== 'fails') throw new Error('the requirement does not fail');
    return [cause.data.lhs, cause.data.tableError!.error];
  };
  /** What the search finds, and what the design with that length reads. */
  const found = (checks: FileCheck[], over?: Ends) => {
    const doc = biased(checks, undefined, over);
    const result = findLength(doc, dev, keys, () => undefined);
    const l = result.length!;
    const { verdict } = runOf(withFindResult(doc, result)).result!;
    const lines = foundLines(l, words(doc, keys, dev));
    for (const line of lines) expect(standardProblems(line), lineText(line)).toEqual([]);
    return {
      length: um(l.value),
      misses: l.misses?.map((m) => m.id),
      ends: l.misses?.map((m) => m.at.rangeEnd),
      why: l.none?.why,
      verdict: verdict?.verdict,
      failed: verdict?.failed.map((f) => f.name),
      lines: lines.map(lineText),
      short: lineText(setByText(l, words(doc, keys, dev))),
    };
  };
  const [most, error] = readAt(150 * nm);

  it('takes that length, and the design reads borderline there', () => {
    const near = found([least('M1.id', most + 0.5 * error)]);
    expect(near).toMatchObject({ length: 0.15, misses: ['current'], why: undefined });
    expect(near).toMatchObject({ verdict: 'borderline', failed: ['current'] });
    expect(near.lines).toEqual([
      'No length in the table passes.',
      'At 150 nm, the current misses at the design point by less than the error of the table.',
    ]);
    expect(near.short).toBe('current sets it');
  });

  it('takes none that misses by more', () => {
    const clear = found([least('M1.id', most + 2 * error)]);
    expect(clear).toMatchObject({ length: NaN, misses: undefined, why: 'never' });
  });

  it('takes the end of a conflict that misses by less', () => {
    const [at350, by] = readAt(350 * nm);
    const long = check('long', 'L_x', '>=', '0.3u');
    const near = found([least('M1.id', at350 + 0.5 * by), long]);
    expect(near).toMatchObject({ length: 0.35, misses: ['current'], verdict: 'borderline' });
    expect(found([least('M1.id', at350 + 2 * by), long]).why).toBe('conflict');
  });

  it('takes a length that passes where there is one, also behind a small miss', () => {
    const [at180, by] = readAt(180 * nm);
    const passes = found([check('current', 'M1.id', '<=', String(at180 - 0.5 * by))]);
    expect(passes).toMatchObject({ length: 0.25, misses: undefined, verdict: 'compliant' });
  });

  it('takes the smallest miss of several', () => {
    // With this power of the length, the number at 180 nm is 0.1 % above the one at 150 nm.
    const power = Math.log((1.001 * most) / readAt(180 * nm)[0]) / Math.log(180 / 150);
    const flat = `M1.id*(L_x/150n)^${power}`;
    const [at180, by] = readAt(180 * nm, flat);
    const near = found([least(flat, at180 + 0.5 * by), check('short', 'L_x', '<=', '0.2u')]);
    expect(near).toMatchObject({ length: 0.18, misses: ['current'], verdict: 'borderline' });
  });

  it('compares the misses of a limit at 0 by their table errors', () => {
    // The first number has no percentage. It misses by half its error at 150 nm, and by a third at 180 nm.
    const [a, ea] = readAt(150 * nm);
    const [b, eb] = readAt(180 * nm);
    const line = [a + 0.5 * ea, b + 0.33 * eb];
    const slope = (line[1] - line[0]) / 30;
    const limit = `(${line[0]} + ${slope}*(L_x/1n - 150))`;
    const short = check('short', 'L_x', '<=', '0.2u');
    const near = found([least(`M1.id - ${limit}`, 0), short]);
    expect(near).toMatchObject({ length: 0.18, misses: ['current'], verdict: 'borderline' });
  });

  it('leaves a small miss that the length does not move to the verdict', () => {
    const near = found([least('M1.id', most + 0.5 * error), least('V_G', 0.60001, 'gate')]);
    expect(near).toMatchObject({ length: 0.15, misses: ['current'], verdict: 'non-compliant' });
    expect(near.lines[0]).toBe('No length in the table passes.');
  });

  it('names the lengths at which the design has no answer', () => {
    // The square root has no value at 150 nm.
    const [at180, by] = readAt(180 * nm);
    const some = check('some', 'sqrt(L_x/1n - 160)', '>=', '0');
    const near = found([least('M1.id', at180 + 0.5 * by), some]);
    expect(near).toMatchObject({ length: 0.18, misses: ['current'], verdict: 'borderline' });
    expect(near.lines.slice(0, 2)).toEqual([
      'The design has no answer at 150 nm, so this one stays open.',
      'No other length in the table passes.',
    ]);
    const none = found([least('M1.id', at180 + 2 * by), some]);
    expect(none.lines[1]).toBe('The design has no answer at 150 nm, so this one stays open.');
  });

  it('compares every checked point, and leaves what the length does not move to the verdict', () => {
    const [atLow, by] = readAt(150 * nm, 'M1.id', 0.55);
    const near = found([least('M1.id', atLow + 0.5 * by)], { min: 0.55 });
    expect(near).toMatchObject({ length: 0.15, ends: ['V_G=lo'], verdict: 'borderline' });
    const fixed = found([least('M1.id', most + 0.5 * error), least('V_G', 0.7, 'gate')]);
    expect(fixed).toMatchObject({ length: 0.15, misses: ['current'], verdict: 'non-compliant' });
    // It fails at the higher voltage too, where it is not at its worst.
    const both = [least('M1.id', atLow + 0.5 * by), least('V_G', 0.7, 'gate')];
    const everywhere = found(both, { min: 0.55, max: 0.65 });
    expect(everywhere).toMatchObject({ length: 0.15, ends: ['V_G=lo'], verdict: 'non-compliant' });
  });
});

describe('the values outside a feasible range that miss by about the table error', () => {
  // The voltages lie between stored ones, so the current that is read has an error.
  const [dev] = groupDevices([
    generateDemoDevice({
      lengths: LENGTHS,
      vds: { min: 0, max: 1.8, step: 0.2 },
      vsb: { min: 0, max: 0.9, step: 0.3 },
    }),
  ]);
  const sheet = (checks: FileCheck[], L = 500 * nm, V = 0.6) =>
    linesOfFile(
      oneTransistor(
        { W: '5u', L: 'L_x', vgs: 0.6, vds: 'V_D', vsb: 0.4, region: 'none' },
        {
          params: [
            { name: 'L_x', label: 'L of x', owner: 'choice', value: L, unit: 'm' },
            { name: 'V_D', owner: 'choice', value: V, unit: 'V', range: { min: 0.5, max: 1.5 } },
          ],
          checks,
        },
      ),
    );
  /** The verdict of a design, and the margin of its current as a part of the table error. */
  const at = (checks: FileCheck[], L: number, V: number) => {
    const [{ result }] = runConditions(sheet(checks, L, V), dev, [TT], () => undefined);
    const [c] = result!.items!.flatMap((i) =>
      i.status === 'failed' && i.cause.kind === 'fails' ? [i.cause.data] : [],
    );
    return {
      verdict: result!.verdict!.verdict,
      share: c?.tableError && Math.abs(c.lhs - c.rhs) / c.tableError.error,
      lhs: result!.checks[0].lhsValue,
      error: c?.tableError?.error,
    };
  };
  const least = (rhs: number) => [check('current', 'M1.id', '>=', String(rhs))];
  const rangeOf = (name: string, checks: FileCheck[], L?: number, V?: number) => {
    const doc = sheet(checks, L, V);
    const range = feasibleRange(name, doc, dev, [TT], () => undefined);
    const p = doc.params.find((q) => q.name === name);
    return { ...range, text: nearText(range, p).replace(/\u00a0/g, ' ') };
  };
  /** The current in the middle of the range of the voltage. */
  const middle = at(least(0), 500 * nm, 0.9).lhs;

  it('go from the limit to twice the error, and the last one that is named reads borderline', () => {
    const { ends, near, text } = rangeOf('V_D', least(middle), undefined, 1.2);
    expect(ends![0].by?.id).toBe('current');
    expect(near).toHaveLength(1);
    const shares = near![0].map((s) => s.share);
    expect(shares).toEqual([...shares].sort((a, b) => b - a));
    expect(near![0].at(-1)).toMatchObject({ at: ends![0].at });
    expect(shares.at(-1)).toBeLessThan(0.01);
    // Each share is what the design with that value has.
    for (const { at: v, share } of near![0].slice(0, -1))
      expect(at(least(middle), 500 * nm, v).share ?? 0).toBeCloseTo(share, 9);
    const last = near![0].find((s) => s.share < 1)!;
    expect(at(least(middle), 500 * nm, last.at).verdict).toBe('borderline');
    expect(text === '' || text.startsWith('from ')).toBe(true);
  });

  it('are the stored lengths that read borderline, each alone', () => {
    // The current falls with the length, and at 700 nm it misses by half its error.
    const { lhs } = at(least(0), 700 * nm, 0.6);
    const { error } = at(least(2 * lhs), 700 * nm, 0.6);
    const near = rangeOf('L_x', least(lhs + 0.5 * error!));
    expect(near.ends!.map((e) => um(e.at))).toEqual([0.15, 0.5]);
    expect(near.near!.map((s) => s.map((v) => um(v.at)))).toEqual([[0.7]]);
    expect(near.near![0][0].share).toBeCloseTo(0.5, 2);
    expect(near.text).toBe('700 nm');
    expect(rangeOf('L_x', least(lhs + 1.5 * error!)).near).toBeUndefined();
  });

  it('are named where nothing passes', () => {
    const { lhs } = at(least(0), 150 * nm, 0.6);
    const { error } = at(least(2 * lhs), 150 * nm, 0.6);
    const near = rangeOf('L_x', least(lhs + 0.5 * error!), 150 * nm);
    expect(near.none?.why).toBe('never');
    expect(near.text).toBe('150 nm');
    const highest = at(least(0), 500 * nm, 1.5).lhs;
    const by = at(least(2 * highest), 500 * nm, 1.5).error!;
    const voltage = rangeOf('V_D', least(highest + 0.3 * by));
    expect(voltage.none?.why).toBe('never');
    expect(voltage.near![0].at(-1)).toMatchObject({ at: 1.5 });
    expect(voltage.near![0].at(-1)!.share).toBeCloseTo(0.3, 6);
    expect(voltage.text).toMatch(/ to 1\.5 V$|^1\.5 V$/);
  });

  it('are not named where nothing passes and the nearest one misses by more than the error', () => {
    const highest = at(least(0), 500 * nm, 1.5).lhs;
    const by = at(least(2 * highest), 500 * nm, 1.5).error!;
    const { none, near, text } = rangeOf('V_D', least(highest + 1.5 * by));
    expect(none?.why).toBe('never');
    expect(near![0].at(-1)).toMatchObject({ at: 1.5 });
    expect(near![0].at(-1)!.share).toBeCloseTo(1.5, 6);
    expect(near![0][0].share).toBeGreaterThan(1.8);
    expect(text).toBe('');
  });

  it('are named where the error of the table at the first length is a small part of the one there', () => {
    // At the longest length, this value and its error are about 1,000 times those at the shortest one.
    const steep = (rhs: number) => [check('steep', '(10u/M1.id)^3', '>=', String(rhs))];
    const [short, long] = [150 * nm, LENGTHS[LENGTHS.length - 1]].map((L) => {
      const { lhs } = at(steep(0), L, 0.6);
      return { lhs, error: at(steep(2 * lhs), L, 0.6).error! };
    });
    expect(long.error).toBeGreaterThan(100 * short.error);
    const near = rangeOf('L_x', steep(long.lhs + 0.5 * long.error));
    expect(near.none?.why).toBe('never');
    expect(near.text).toBe('2 µm');
  });

  it('are none where the choice moves no miss that is close', () => {
    expect(
      rangeOf('V_D', [...least(0), check('gate', 'M1.vgs', '>=', '0.7')]).near,
    ).toBeUndefined();
  });
});

describe('the words for those values', () => {
  const V: SheetVar = { name: 'V', value: 1, unit: 'V' };
  const searched = { lo: 0, hi: 1, scale: 'linear' } as FeasibleRange['searched'];
  const ends = (lo: number, hi: number): FeasibleRange['ends'] => [{ at: lo }, { at: hi }];
  const text = (r: Omit<FeasibleRange, 'name' | 'searched'>) =>
    nearText({ name: 'V', searched, ...r }, V).replace(/\u00a0/g, ' ');
  const down = [
    { at: 0.2, share: 2 },
    { at: 0.3, share: 0.9 },
    { at: 0.4, share: 0 },
  ];
  const up = [
    { at: 0.6, share: 0 },
    { at: 0.65, share: 0.98 },
    { at: 0.7, share: 1.9 },
  ];

  it('give the last one that is borderline on each side', () => {
    expect(text({ ends: ends(0.4, 0.6), near: [down] })).toBe('from 300 mV');
    expect(text({ ends: ends(0.4, 0.6), near: [up] })).toBe('up to 650 mV');
    expect(text({ ends: ends(0.4, 0.6), near: [down, up] })).toBe('from 300 mV and up to 650 mV');
    expect(text({ ends: ends(0.4, 0.6) })).toBe('');
  });

  it('leave out a side that reaches less than a hundredth of the bar', () => {
    const thin = [
      { at: 0.392, share: 0.99 },
      { at: 0.4, share: 0 },
    ];
    expect(text({ ends: ends(0.4, 0.6), near: [thin, up] })).toBe('up to 650 mV');
  });

  it('give all of them where nothing passes', () => {
    expect(text({ near: [down] })).toBe('300 to 400 mV');
    expect(text({ near: [[{ at: 0.5, share: 0.4 }]] })).toBe('500 mV');
    expect(text({ near: [[{ at: 0.5, share: 1.4 }]] })).toBe('');
  });
});

describe('the feasible range of a choice', () => {
  const range = (doc: LinedSheet, name: string, dev = device) => {
    const { ends, ...r } = feasibleRange(name, doc, dev, [TT], () => undefined);
    return { ...r, ends: ends?.map(({ fails: _, ...e }) => ({ ...e, by: e.by?.id })) };
  };
  /** The amplifier with every length typed, and each of `more` as a choice. */
  const typed = (
    target: number,
    checks: FileCheck[] = [],
    params: FileParam[] = [],
    more: More = {},
  ): LinedSheet => amp(target, checks, { value: 400 * nm }, { params, ...more });

  it('goes from the found length to the other limit of the search', () => {
    const doc = amp(gainAt(612 * nm), [check('area', 'L_x', '<=', '1.234u')]);
    const result = find(doc);
    const l = result.length!;
    const { ends } = feasibleRange(
      'L_x',
      withFindResult(doc, result),
      device,
      [TT],
      () => undefined,
    );
    expect(ends?.[0]).toEqual({ at: l.value, by: l.by, fails: 0.5e-6 });
    expect(ends?.[1]).toEqual(l.reasons?.far);
    expect(ends?.map((e) => um(e.at))).toEqual([0.7, 1]);
  });

  it('has no value beside a mistake in an equation, and only those that meet a critical equality', () => {
    const typo = typed(gainAt(612 * nm), [], [], {
      equations: [{ name: 'unread', expr: 'M1.gm/M1.gdz' }],
    });
    const { ends, none } = range(typo, 'L_x');
    expect(ends).toBeUndefined();
    expect(none?.why === 'no-answer' && none.by.reason?.map(lineText)).toContain(
      'unread reads M1.gdz, and M1 has no quantity or table column of that name.',
    );
    const equal = typed(1, [check('match', 'L_x', '==', '1u', { tolPct: 1 })]);
    expect(range(equal, 'L_x').ends).toEqual([
      { at: 1e-6, by: 'match' },
      { at: 1e-6, by: 'match' },
    ]);
  });

  it('tells how far a target can go, between the ends of its sweep', () => {
    const doc = typed(
      1,
      [check('floor', 'M1.gm/M1.gds', '>=', 'Av_min')],
      [{ name: 'Av_min', owner: 'spec', value: 10 }],
    );
    const { ends, searched } = range(withEnds(doc, 'Av_min', { min: 5, max: 1000 }), 'Av_min');
    expect(searched).toMatchObject({ lo: 5, hi: 1000, ends: ['sweep', 'sweep'] });
    expect(ends?.[0]).toEqual({ at: 5 });
    // The highest target is the gain at this length, down to four digits.
    expect(ends?.[1].by).toBe('floor');
    expect(ends![1].at / gainAt(400 * nm)).toBeGreaterThan(0.999);
    expect(ends![1].at).toBeLessThanOrEqual(gainAt(400 * nm));
    expect(range(doc, 'Av_min').ends).toBeUndefined();
  });

  it('goes over the lengths of the table where no requirement ends it, or over the range the designer accepts', () => {
    expect(range(typed(1), 'L_x')).toEqual({
      name: 'L_x',
      searched: {
        lo: 0.15e-6,
        hi: 2e-6,
        ends: ['table', 'table'],
        scale: 'log',
        lengths: [150, 180, 250, 350, 500, 700, 1000, 2000].map((l) => expect.closeTo(l * nm, 12)),
      },
      ends: [{ at: 0.15e-6 }, { at: 2e-6 }],
    });
    const doc = amp(1, [], { value: 400 * nm, range: { max: 0.8e-6 } });
    expect(range(doc, 'L_x').searched).toEqual({
      lo: 0.15e-6,
      hi: 0.7e-6,
      ends: ['table', 'range'],
      scale: 'log',
      lengths: [150, 180, 250, 350, 500, 700].map((l) => expect.closeTo(l * nm, 12)),
    });
  });

  /** The gm/ID as a choice, at a fixed length of 0.35 µm: the gain needs just under 15. */
  const biased = (value: number, checks: FileCheck[] = [], more: More = {}): LinedSheet => {
    const { params = [], m1, ...rest } = more;
    const gmid: FileParam = { name: 'gmid', owner: 'choice', value, unit: '1/V' };
    return typed(gainAt(350 * nm) * 0.9998, checks, [gmid, ...params], {
      m1: { L: '0.35u', gm_id: 'gmid', ...m1 },
      ...rest,
    });
  };

  it('of a gm/ID goes over what the table gives at the length of the design', () => {
    const { searched, ends } = range(biased(16), 'gmid');
    expect(searched?.ends).toEqual(['table', 'table']);
    expect(searched!.lo).toBeLessThan(5);
    expect(searched!.hi).toBeGreaterThan(20);
    expect(ends).toEqual([{ at: 15, by: 'gain' }, { at: searched!.hi }]);
    // The same range is known before the search.
    const known = searchedRanges(biased(16), device, [TT], () => undefined);
    expect([...known.keys()]).toEqual(['gmid']);
    expect(known.get('gmid')).toEqual(searched);
  });

  it('of the gm/ID of a diode-connected transistor goes over what its own sizing can reach', () => {
    // Its drain is at its gate. This device has a triode region, so the lowest gm/ID at the highest
    // gate voltage depends on the drain voltage there.
    const [triode] = groupDevices([
      generateEkvDevice({ lengths: [0.18e-6, 0.5e-6], vsb: { min: 0, max: 0.05, step: 0.05 } }),
    ]);
    const diode = (value: number) =>
      typed(0.01, [], [{ name: 'gmid', owner: 'choice', value, unit: '1/V' }], {
        m1: { L: '0.35u', gm_id: 'gmid', vds: undefined, diode: true },
      });
    const sized = (value: number) =>
      m1Of(evaluateSheet(diode(value), valuesOf(triode.conditions[0]))).sizing?.ok;
    const { searched, ends } = range(diode(12), 'gmid', triode);
    const { lo, hi } = searched!;
    expect([0.99, 1, 1.01].map((k) => sized(lo * k))).toEqual([false, true, true]);
    expect([0.99, 1, 1.01].map((k) => sized(hi * k))).toEqual([true, true, false]);
    expect(ends).toEqual([{ at: lo }, { at: hi }]);
    // The present value moves neither end.
    for (const value of [3, 25])
      expect(range(diode(value), 'gmid', triode).searched).toEqual(searched);
  });

  it('ends at the smallest width of the table, which a low gm/ID needs least of', () => {
    const doc = (value: number) =>
      typed(1, [], [{ name: 'gmid', owner: 'choice', value, unit: '1/V' }], {
        m1: { L: '0.35u', gm_id: 'gmid', id: '2u' },
      });
    const narrow = m1Of(evaluateSheet(doc(12), valuesOf(device.conditions[0]))).values.W;
    const [dev] = groupDevices([demo({ minWidth: narrow * 0.9998 })]);
    const { searched, ends } = range(doc(16), 'gmid', dev);
    expect(ends).toEqual([{ at: 12, by: 'M1.min-width' }, { at: searched!.hi }]);
  });

  it('is written with every digit of a length, and the unit once where the ends share it', () => {
    const text = (unit: string, lo: number, hi: number, displayUnit?: string): string =>
      feasibleText({ name: 'x', ends: [{ at: lo }, { at: hi }] }, {
        name: 'x',
        value: lo,
        unit,
        displayUnit,
        class: 'independent',
      } as SheetVar).replaceAll('\u00a0', ' ');
    expect(text('m', 180e-9, 515e-9)).toBe('180 to 515 nm');
    expect(text('m', 265e-9, 1.035e-6)).toBe('265 nm to 1.035 µm');
    expect(text('A', 14.683e-6, 200e-6)).toBe('14.68 to 200 µA');
    expect(text('1/V', 17.36, 23.91)).toBe('17.36 to 23.91');
    expect(text('V/V', 10, 100, 'dB')).toBe('20 to 40 dB');
  });

  it('gives both requirements where their ends cross, and no proof where nothing passes', () => {
    const cross = [check('top', 'gmid', '<=', '14.2')];
    const text = (doc: LinedSheet): string =>
      feasibleText(
        feasibleRange('gmid', doc, device, [TT], () => undefined),
        doc.params.find((p) => p.name === 'gmid'),
      ).replaceAll('\u00a0', ' ');
    expect(text(biased(16, cross))).toBe('none found · ≤ 14.2, ≥ 15');
    expect(text(biased(16, [check('never', 'gmid', '>=', '1000')]))).toBe('none found');
  });

  it('is the one nearest to the present value where that fails', () => {
    const limits = [
      check('dip', '(gmid - 17.303)*(gmid - 19)', '>=', '0'),
      check('top', 'gmid', '<=', '21.7'),
    ];
    // Every requirement passes from 15 to 17.303 and from 19 to 21.7.
    expect(range(biased(16, limits), 'gmid').ends).toEqual([
      { at: 15, by: 'gain' },
      { at: 17.3, by: 'dip', again: expect.closeTo(19.5, 0) },
    ]);
    expect(range(biased(10, limits), 'gmid').ends).toEqual([
      { at: 15, by: 'gain' },
      { at: 17.3, by: 'dip', again: expect.closeTo(19.5, 0) },
    ]);
    expect(range(biased(17.5, limits), 'gmid').ends).toEqual([
      { at: 15, by: 'gain' },
      { at: 17.3, by: 'dip', again: 19 },
    ]);
    expect(range(biased(25, limits), 'gmid').ends).toEqual([
      { at: 19, by: 'dip', again: expect.closeTo(17, 0) },
      { at: 21.7, by: 'top' },
    ]);
  });

  it('says at each end why the design has no answer beyond it', () => {
    // The drain voltage leaves the table above 1 V, and the drain current is negative below 0.2 V.
    const V_x: FileParam = {
      ...{ name: 'V_x', owner: 'choice', value: 0.5, unit: 'V' },
      range: { min: 0.01, max: 1.6 },
    };
    const doc = typed(1, [], [V_x], { m1: { vds: 'V_x', id: '20u*(V_x - 0.2)' } });
    const { ends } = feasibleRange('V_x', doc, device, [TT], () => undefined);
    expect(ends?.map((e) => e.at)).toEqual([0.2001, 1]);
    const why = ends!.map((e) => e.by?.reason?.map(lineText).join(' '));
    expect(why[0]).toContain('Transistor M1 cannot be sized, because its drain current is 0 A.');
    expect(why[1]).toMatch(/^V_DS of M1 1\.0\d*\sV\s\/\s1\sV, the end of its table\./);
  });

  it('is found where it is one value wide and no tried value is in it', () => {
    const doc = biased(8, [check('top', 'gmid', '<=', '15.004')]);
    expect(range(doc, 'gmid').ends).toEqual([
      { at: 15, by: 'gain' },
      { at: 15, by: 'top' },
    ]);
  });

  it('is found between the two limits of a ==, and none is where they lie too close together', () => {
    const equal = (tolPct: number): LinedSheet =>
      biased(24, [check('equal', 'gmid', '==', '18.7', { tolPct })]);
    const { ends } = range(equal(0.5), 'gmid');
    expect(ends!.map(({ by }) => by)).toEqual(['equal', 'equal']);
    expect(ends![0].at).toBeCloseTo(18.7 * 0.995, 1);
    expect(ends![1].at).toBeCloseTo(18.7 * 1.005, 1);
    // The search tries steps of 0.01, and none of them is this value.
    const none = range(
      biased(24, [check('equal', 'gmid', '==', '18.7037', { tolPct: 0 })]),
      'gmid',
    );
    expect(none.none).toMatchObject({ why: 'never', by: { id: 'equal' } });
  });

  it('names two requirements that ask for ends that cross, with both ends', () => {
    const { ends, none } = range(biased(16, [check('top', 'gmid', '<=', '14.2')]), 'gmid');
    expect(ends).toBeUndefined();
    expect(none).toMatchObject({
      why: 'conflict',
      near: { id: 'gain', from: 15 },
      far: { id: 'top', to: 14.2 },
    });
  });

  it('names the requirement that fails at every value, also one that the choice does not move', () => {
    const own = biased(16, [check('own', 'gmid', '>=', '90')]);
    expect(range(own, 'gmid').none).toMatchObject({ why: 'never', by: { id: 'own' } });
    const other = biased(16, [check('length', 'L_x', '>=', '1u')]);
    expect(range(other, 'gmid').none).toMatchObject({ why: 'never', by: { id: 'length' } });
  });

  it('counts only the critical requirements', () => {
    const doc = biased(16, [check('wish', 'gmid', '<=', '17', { kind: 'advisory' })]);
    expect(range(doc, 'gmid').ends?.[1].by).toBeUndefined();
  });

  it('of any other choice goes over the range that the designer accepts, and is unknown where nothing gives one', () => {
    const load = (ends?: FileRange) =>
      typed(
        1,
        [check('slow', 'C_L', '<=', '3p')],
        [
          {
            ...{ name: 'C_L', owner: 'choice', value: 1e-12, unit: 'F' },
            ...(ends ? { range: ends } : {}),
          },
        ],
      );
    expect(range(load({ min: 1e-13, max: 1e-11 }), 'C_L')).toEqual({
      name: 'C_L',
      searched: { lo: 1e-13, hi: 1e-11, ends: ['range', 'range'], scale: 'log' },
      ends: [{ at: 1e-13 }, { at: 3e-12, by: 'slow' }],
    });
    // Zero has no place on a scale of ratios.
    expect(range(load({ min: 0, max: 1e-11 }), 'C_L').ends?.map((e) => e.at)).toEqual([0, 3e-12]);
    expect(range(load(), 'C_L')).toEqual({ name: 'C_L' });
  });

  it('of a current tries values between its ends only where a node voltage moves with it', () => {
    // From 22 µA to 45 µA the dip fails.
    const stage = (more: More) =>
      typed(
        1,
        [check('dip', '(I_d - 22u)*(I_d - 45u)', '>=', '0')],
        [
          {
            ...{ name: 'I_d', owner: 'choice', value: 10e-6, unit: 'A' },
            range: { min: 2e-6, max: 82e-6 },
          },
        ],
        { ...more, m1: { ...wired('M1', 'n', 'out in gnd gnd'), id: 'I_d', vds: undefined } },
      );
    const held = stage({ imposed: { out: 0.9, in: 'find' } });
    expect(range(held, 'I_d').ends).toEqual([{ at: 2e-6 }, { at: 82e-6 }]);
    const loaded = stage({
      imposed: { vdd: 0.9, in: 'find' },
      elements: [{ name: 'load', kind: 'R', between: ['vdd', 'out'], value: '5k' }],
    });
    expect(range(loaded, 'I_d').ends).toEqual([
      { at: 2e-6 },
      { at: 22e-6, by: 'dip', again: 51.55e-6 },
    ]);
  });

  it('of a current is found where it is a small part of two decades, from both sides', () => {
    // The gain target of a common-gate stage, for example, holds only between two currents.
    const stage = (value: number) =>
      typed(
        1,
        [check('band', '(I_d - 15.2u)*(25.67u - I_d)', '>=', '0')],
        [
          {
            ...{ name: 'I_d', owner: 'choice', value, unit: 'A' },
            range: { min: 2e-6, max: 200e-6 },
          },
        ],
        { m1: { id: 'I_d' } },
      );
    for (const value of [40e-6, 3e-6])
      expect(range(stage(value), 'I_d').ends?.map((e) => e.at)).toEqual([15.2e-6, 25.67e-6]);
  });

  it('checks the ends of the operating range and every condition, and names where the limit is', () => {
    const V_in: FileParam = {
      ...{ name: 'V_in', owner: 'spec', value: 0, unit: 'V' },
      operatingRange: { max: 1.5 },
    };
    const doc = biased(16, [check('swing', 'gmid', '<=', '18 - V_in')], { params: [V_in] });
    const [both] = groupDevices([demo(), demo({}, 'ss')]);
    const keys = [TT, { corner: 'ss', temp: 27 }];
    const { ends } = feasibleRange('gmid', doc, both, keys, () => undefined);
    expect(ends?.[1]).toMatchObject({
      at: 16.5,
      by: { id: 'swing', at: { key: TT, rangeEnd: 'V_in=hi' } },
    });
  });

  it('asks each limit of a == at the point where that one is the strictest', () => {
    const V_in: FileParam = {
      ...{ name: 'V_in', owner: 'spec', value: 0, unit: 'V' },
      operatingRange: { min: -1, max: 1 },
    };
    // 0.91 at the lower end of V_in. At the upper end, it is above 1.1 between a gm/ID of 17.27 and one of 20.73.
    const swing = '1 - 0.045*V_in*(V_in - 1) + 0.5*V_in*(V_in + 1)*(0.13 - 0.01*(gmid - 19)^2)';
    const checks = [
      check('swing', swing, '==', '1', { tolPct: 10 }),
      check('top', 'gmid', '<=', '22'),
    ];
    const { ends } = feasibleRange(
      'gmid',
      biased(16, checks, { params: [V_in] }),
      device,
      [TT],
      () => undefined,
    );
    expect(ends?.[1]).toMatchObject({ by: { id: 'swing', at: { rangeEnd: 'V_in=hi' } } });
    expect(ends?.[1].at).toBeCloseTo(17.27, 1);
  });
});

describe('what is stored', () => {
  const doc = amp(gainAt(612 * nm));
  const inputs = (d: LinedSheet, dev = device, keys = [TT]) =>
    foundFor(d, dev, keys, () => undefined);

  it('writes each found length with the inputs it was found for, and takes away an old one', () => {
    const r = find(doc);
    const written = withFindResult(doc, r);
    expect(written.params[0]).toMatchObject({ found: { for: r.for } });
    expect(um(written.params[0].found?.value)).toBe(0.7);
    expect(foundIsCurrent(written, inputs(written))).toBe(true);
    const failed = withFindResult(written, find(amp(gainAt(2500 * nm))));
    expect(failed.params[0].found).toBeUndefined();
    // A sheet file holds it apart from the sheet, and gives the same length.
    const { value } = written.params[0].found!;
    const found = { for: r.for, values: { L_x: value } };
    expect(amp(gainAt(612 * nm), [], {}, { found }).params[0].found).toEqual({ value, for: r.for });
  });

  it('is found for the same inputs where a table is read without its values', () => {
    // The page asks before the values of a table are read. A transistor in a block has a device of its own.
    const named = { ...demo(), id: { ...demo().id, device: 'lvt' } };
    const child: FileSheet = oneTransistor({ L: 1e-6, id: '20u', gm_id: GM_ID, vds: VDS });
    const blocks = [{ name: 'b', ref: 'child' }];
    const parent = ampFile(
      gainAt(612 * nm),
      [],
      {},
      { sheets: [{ name: 'child', sheet: child }], blocks },
    );
    const bound = linesOnTables(parent, { 'b.M1': 'lvt' });
    const from = (read: (t: DeviceTable) => AnyTable, of = named): string => {
      const [own, lvt] = [demo(), of].map((t) => groupDevices([read(t)])[0]);
      return foundFor(bound, own, [TT], (binding) => (binding === 'lvt' ? lvt : undefined));
    };
    expect(from(headerOf)).toBe(from((t) => t));
    const slower = { ...named, meta: { ...named.meta, date: 'later' } };
    expect(from(headerOf, slower)).not.toBe(from(headerOf));
  });

  it('is out of date after a change that can move it, and not after one that cannot', () => {
    const was = inputs(doc);
    expect(inputs(amp(gainAt(613 * nm)))).not.toBe(was);
    expect(inputs(amp(gainAt(612 * nm), [], { prefer: 'max' }))).not.toBe(was);
    const [other] = groupDevices([demo({}, 'ss')]);
    expect(inputs(doc, other, [{ corner: 'ss', temp: 27 }])).not.toBe(was);
    expect(inputs({ ...doc, title: 'renamed' })).toBe(was);
    const noted = doc.params.map((p) => ({ ...p, note: 'a note', label: 'a label' }));
    expect(inputs({ ...doc, params: noted })).toBe(was);
  });

  it('is out of date after a change of a target, and not of a choice that the answer has its own number for', () => {
    const over = (range: object, limit = gainAt(612 * nm), value = 5e-7): LinedSheet =>
      amp(limit, [], { prefer: undefined, value, range });
    const hasOwn = new Set(['L_x']);
    const answer = (d: LinedSheet): string =>
      foundFor(d, device, [TT], () => undefined, undefined, { hasOwn });
    const wide = { min: 1.8e-7, max: 1e-6 };
    const was = answer(over(wide));
    expect(answer(over(wide, undefined, 7e-7))).toBe(was);
    expect(answer(over({ ...wide, max: 2e-6 }))).toBe(was);
    expect(answer(over(wide, gainAt(613 * nm)))).not.toBe(was);
    // For a number that stays, it is the other way round.
    const held = (d: LinedSheet): string =>
      foundFor(d, device, [TT], () => undefined, undefined, { hasOwn: new Set() });
    expect(held(over(wide, undefined, 7e-7))).not.toBe(held(over(wide)));
    expect(held(over({ ...wide, max: 2e-6 }))).toBe(held(over(wide)));
  });

  it('evaluates the design at the found length, and withholds what reads one that was not found', () => {
    const run = (d: LinedSheet) => runConditions(d, device, [TT], () => undefined)[0];
    const found = run(withFindResult(doc, find(doc)));
    expect(um(found.result?.values.L_x)).toBe(0.7);
    expect(found.result?.verdict?.verdict).toBe('compliant');
    const none = run(doc);
    expect(none.result?.verdict?.verdict ?? 'none').not.toBe('compliant');
    expect(none.result?.checks[0].status).toBe('na');
    // The sheet itself has no fault: only its value is missing.
    expect(validateSheet(doc).filter((w) => w.severity === 'error')).toEqual([]);
  });

  it('gives the lengths before the reasons, and the reasons change none of them', () => {
    const seen: number[] = [];
    const s = searchLength(doc, device, [TT], () => undefined, undefined, {
      onProgress: (count) => seen.push(count),
    });
    expect(s.result.length!.reasons).toBeUndefined();
    expect(seen).toEqual(seen.map((_, i) => i + 1));
    const full = s.reasons();
    expect(full.length!.value).toBe(s.result.length!.value);
    expect(full.for).toBe(s.result.for);
    expect(full.length!.reasons).toBeDefined();
  });
});

it('writes an order as a reader does', () => {
  expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal)).toEqual([
    '1st',
    '2nd',
    '3rd',
    '4th',
    '11th',
    '12th',
    '13th',
    '21st',
    '22nd',
    '103rd',
  ]);
});

describe('the next shorter and the next longer length of the table', () => {
  /** The amplifier at this length [nm], which it types. */
  const at = (value: number, range?: FileRange, more?: More): FileSheet =>
    ampFile(1, [], { value: value * nm, ...(range ? { range } : {}) }, more);
  const next = (
    doc: LinedSheet,
    dev = device,
    deviceOf: DeviceLookup = () => undefined,
  ): [name: string, shorter: number | NoStep, longer: number | NoStep][] => {
    const text = (l: number | NoStep) => (typeof l === 'number' ? um(l) : l);
    return [...nextLengths(doc, dev, TT, deviceOf)].map(([name, { more, less }]) => [
      ...([name, text(less), text(more)] as const),
    ]);
  };
  const of = (file: FileSheet) => next(linesOfFile(file));

  it('are stored, also from a length between two stored ones', () => {
    expect(of(at(500))).toEqual([['L_x', 0.35, 0.7]]);
    expect(of(at(501))).toEqual([['L_x', 0.5, 0.7]]);
    // A length of another file can differ in its last digits.
    expect(of(at(500.0001))).toEqual([['L_x', 0.35, 0.7]]);
    expect(of(at(499.9999))).toEqual([['L_x', 0.35, 0.7]]);
  });

  it('end at the last length of the table, and at the end of the typed range', () => {
    expect(of(at(2000))).toEqual([['L_x', 1, 'table']]);
    expect(of(at(150))).toEqual([['L_x', 'table', 0.18]]);
    expect(of(at(700, { min: 600 * nm, max: 900 * nm }))).toEqual([['L_x', 'range', 'range']]);
    expect(of(at(700, { min: 500 * nm, max: 1000 * nm }))).toEqual([['L_x', 0.5, 1]]);
    expect(of(at(2000, { min: 200 * nm, max: 2000 * nm }))).toEqual([['L_x', 1, 'table']]);
  });

  it('belong to each choice that a transistor has as its length, whatever its name or its unit', () => {
    const params: FileParam[] = [
      { name: 'L_wire', owner: 'choice', value: 500 * nm, unit: 'm' },
      { name: 'size', owner: 'choice', value: 180 * nm },
    ];
    const file = at(500, undefined, { params });
    const [m1] = file.transistors!;
    const transistors = [m1, { ...m1, name: 'M2', L: 'size' }, { ...m1, name: 'M3', L: '350n' }];
    expect(of({ ...file, transistors })).toEqual([
      ['L_x', 0.35, 0.7],
      ['size', 0.15, 0.25],
    ]);
  });

  /** The amplifier with a second transistor, which has its length from the first one. */
  const tied = (value: number, L: string): LinedSheet => {
    const file = at(value);
    const [m1] = file.transistors!;
    return linesOfFile({ ...file, transistors: [m1, { ...m1, name: 'M2', L, device: 'other' }] });
  };
  const other = (...lengths: number[]): DeviceLookup => {
    const stored = lengths.map((l) => l * nm);
    const [made] = groupDevices([demo({}, 'tt', stored)]);
    return (name) => (name === 'other' ? made : undefined);
  };

  it('are in every table that the length is read from', () => {
    for (const L of ['L_x', 'M1.L'])
      expect(next(tied(500, L), device, other(180, 500, 1000, 3000))).toEqual([['L_x', 0.18, 1]]);
    expect(next(tied(500, 'L_x'), device, other(180, 500))).toEqual([['L_x', 0.18, 'table']]);
    // Each table has a longer one and a shorter one, and they share none.
    expect(next(tied(500, 'L_x'), device, other(200, 500, 800, 3000))).toEqual([
      ['L_x', 'apart', 'apart'],
    ]);
  });

  it('take no account of a length that follows from it by an equation', () => {
    expect(next(tied(350, '2*L_x'), device, other(700, 900))).toEqual([['L_x', 0.25, 0.5]]);
  });
});
