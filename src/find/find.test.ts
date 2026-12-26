// The search for a length: which length it finds, what it says stops it, and what it leaves alone.
//
// The device is the demo model, whose intrinsic gain has a closed form: gm/gds = (gm/ID)·(VA + VDS)
// with VA = VA_PER_L·L. A gain target therefore sets a length by hand, and every expected length here is
// worked out from it. The other requirements are written on the length itself, so where they pass
// and fail is known exactly.

import { describe, expect, it } from 'vitest';
import { headerOf } from '../content';
import { conditionLabelIn, groupDevices, runConditions, valuesOf } from '../corners';
import { generateDemoDevice, VA_PER_L } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import {
  lineText as rawText,
  evaluateSheet,
  sanitizeSheet,
  standardProblems,
  sweepSheet,
  validateSheet,
  withParams,
} from '../sheet';
import type { Line, SheetCheck, SheetDoc, SheetVar } from '../sheet';
import type { FileCheck, FileParam, FileSheet } from '../sheet/file';
import { wired } from '../sheet/file/circuits.fixtures';
import { linesOfFile, m1Of, oneTransistor, linesOnTables } from '../sheet/file/file.fixtures';
import type { LinedSheet } from '../sheet/lines';
import { olderForm } from '../sheet/lines.fixtures';
import type { AnyTable, DeviceTable, TableMeta } from '../types';
import {
  allowedRows,
  feasibleText,
  foundLines,
  noLengthClause,
  ordinal,
  setByText,
  simulateClause,
} from './describe';
import {
  feasibleRange,
  findableLengths,
  findLengths,
  findOrderOf,
  foundFor,
  foundIsCurrent,
  searchLengths,
  searchedRanges,
  withFindPlace,
  withFindResult,
  withPreferred,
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
/** The same sheet in the older form, which can find more than one length. */
const older = (
  target: number,
  checks: SheetCheck[] = [],
  length: Partial<SheetVar> = {},
): SheetDoc =>
  olderForm({
    formatVersion: 2,
    nodes: 'none',
    title: 'amp',
    description: '',
    params: [
      {
        ...{ name: 'L_x', label: 'L of x', value: 400 * nm, unit: 'm', role: 'choice' },
        prefer: 'min',
        ...length,
      },
      { name: 'Av_target', value: target, role: 'spec' },
    ],
    givens: { gm_id: String(GM_ID), id: '20u', L: 'L_x', vds: String(VDS), region: 'none' },
    equations: [{ name: 'Av', expr: 'gm/gds' }],
    checks: [{ id: 'gain', kind: 'spec', lhs: 'Av', op: '>=', rhs: 'Av_target' }, ...checks],
  });

type Sheet = SheetDoc | LinedSheet;
const find = (doc: Sheet, dev = device, keys = [TT]): FindResult =>
  findLengths(doc, dev, keys, () => undefined);
const one = (doc: Sheet): LengthFound => find(doc).lengths[0];
const words = (doc: Sheet, keys = [TT], dev = device) => ({ doc, keys, device: dev });
const said = (doc: Sheet, l = one(doc)): string[] => {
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
      return runConditions(doc, device, [TT], () => undefined)[0].result?.checks[0].status;
    };
    expect(at(700 * nm)).toBe('pass');
    expect(at(500 * nm)).toBe('fail');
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
      ).sizing!.W;
    const [dev] = groupDevices([demo({ minWidth: width(612 * nm) })]);
    const [l] = find(doc, dev).lengths;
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

  it('ignores an advisory check and an equality', () => {
    const l = one(
      amp(gainAt(612 * nm), [
        check('hint', 'L_x', '>=', '1u', { kind: 'advisory' }),
        check('match', 'L_x', '==', '1u', { tolPct: 1 }),
      ]),
    );
    expect(um(l.value)).toBe(0.7);
    expect(l.unmoved).toEqual([]);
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
    const l = find(doc, two, keys).lengths[0];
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
    const [l] = find(doc, dev, TWO).lengths;
    expect(l.range?.stored.map(um)).toEqual([0.18, 0.7]);
    expect(um(l.value)).toBe(0.7);
    // At one corner alone, its own lengths count.
    expect(um(find(doc, dev).lengths[0].value)).toBe(0.35);
  });

  it('are the same where they differ by the rounding of a simulator, and not where they are apart', () => {
    const stored = (other: number): number[] | undefined =>
      find(
        amp(gainAt(300 * nm)),
        cornersWith([180, 500], [180, other]),
        TWO,
      ).lengths[0].range?.stored.map(um);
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
    expect(lineText(simulateClause(one(conflict)) ?? [])).toBe(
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
      const [l] = findLengths(doc, own, [TT], (d) => (d === 'other' ? other : undefined)).lengths;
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
    const [l] = find(doc, dev, TWO).lengths;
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
    const [l] = find(doc, dev).lengths;
    expect(lineText(setByText(l, words(doc)))).toBe('no lengths in the table');
    expect(said(doc, l)).toEqual(['The table of M1 has no lengths.', 'Type L of x.']);
  });
});

describe('a length between two stored ones that is worth a simulation', () => {
  const between = (doc: Sheet) => {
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
    const part = (name: string, nodes: string, L: number | string) => ({
      ...{ ...wired(name, 'n', nodes), L, W: 1e-5, region: 'none' as const },
    });
    // The required gm sets V(bias), so not every value of the other two voltages can be tried.
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'pair',
      imposed: { vdd: 1.2, in: 0.8, bias: 'find' },
      params: [{ ...{ name: 'L_x', owner: 'choice', unit: 'm' }, value: 'find' }],
      transistors: [
        part('M1', 'out in tail gnd', 'L_x'),
        part('M2', 'vdd in tail gnd', 'L_x'),
        part('M3', 'tail bias gnd gnd', 1e-6),
      ],
      elements: [{ name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 2e4 }],
      required: { 'M3.gm': 2e-4 },
      checks: [{ id: 'out', kind: 'critical', lhs: 'V(out)', op: '<=', rhs: 1 }],
    });
    const [dev] = groupDevices([generateEkvDevice({ lengths: [0.5e-6, 1e-6] })]);
    const { none } = find(doc, dev).lengths[0];
    expect(none?.why === 'no-answer' && none.by.reason?.map(lineText)).toContain(
      'Not every value of V(tail) and V(out) was tried. Another operating point is possible.',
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

describe('the feasible range of a choice', () => {
  const range = (doc: Sheet, name: string, dev = device) => {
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
    const [l] = result.lengths;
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
    const narrow = m1Of(evaluateSheet(doc(12), valuesOf(device.conditions[0]))).sizing!.W;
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
    expect(why[1]).toMatch(/drain-source voltage of 1\.0/);
  });

  it('is found where it is one value wide and no tried value is in it', () => {
    const doc = biased(8, [check('top', 'gmid', '<=', '15.004')]);
    expect(range(doc, 'gmid').ends).toEqual([
      { at: 15, by: 'gain' },
      { at: 15, by: 'top' },
    ]);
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
});

describe('several lengths', () => {
  /** Two transistors whose gains add, so the sum of the two lengths has to reach the target. */
  const pair = (sum: number, order: string[], start = 500 * nm): SheetDoc => {
    const doc = older(0, [{ id: 'sum', kind: 'spec', lhs: 'L_x + L_y', op: '>=', rhs: 'L_sum' }]);
    const given = { gm_id: '15', id: '20u', vds: '0.5', region: 'none' } as const;
    return {
      ...doc,
      findOrder: order,
      params: [
        ...doc.params.map((p) => (p.name === 'L_x' ? { ...p, value: start } : p)),
        { name: 'L_y', label: 'L of y', value: start, unit: 'm', role: 'choice', prefer: 'min' },
        { name: 'L_sum', value: sum, unit: 'm', role: 'spec' },
      ],
      blocks: [
        {
          name: 'y',
          params: { L: 'L_y' },
          doc: olderForm({
            formatVersion: 2,
            nodes: 'none',
            title: 'y',
            description: '',
            params: [{ name: 'L', value: 1e-6, unit: 'm', role: 'choice' }],
            givens: { ...given, L: 'L' },
            equations: [],
            checks: [],
          }),
        },
      ],
    } as SheetDoc;
  };

  it('finds them one after the other in the order of the sheet, each with the others beside it', () => {
    const [a, b] = find(pair(1200 * nm, ['L_x', 'L_y'])).lengths;
    expect([a.name, um(a.value), b.name, um(b.value)]).toEqual(['L_x', 0.7, 'L_y', 0.5]);
    expect(a.beside).toEqual({ L_y: 500 * nm });
    expect(um(b.beside.L_x)).toBe(0.7);
    const [c, d] = find(pair(1200 * nm, ['L_y', 'L_x'])).lengths;
    expect([c.name, um(c.value), d.name, um(d.value)]).toEqual(['L_y', 0.7, 'L_x', 0.5]);
  });

  it('reads the typed value of the second while it finds the first', () => {
    const [a, b] = find(pair(1200 * nm, ['L_x', 'L_y'], 800 * nm)).lengths;
    expect([um(a.value), um(b.value)]).toEqual([0.5, 0.7]);
  });

  it('gives a length to the search last, moves it in the order, and types it again at what was found', () => {
    const typed = { ...pair(1200 * nm, []), findOrder: undefined };
    typed.params = typed.params.map(({ prefer: _prefer, ...p }) => p);
    const y = withPreferred(typed, 'L_y', 'max');
    expect([findOrderOf(y), y.findOrder]).toEqual([['L_y'], undefined]);
    const both = withPreferred(y, 'L_x', 'min');
    expect(both.findOrder).toEqual(['L_y', 'L_x']);
    expect(withPreferred(both, 'L_y', 'min').findOrder).toEqual(['L_y', 'L_x']);
    expect(withFindPlace(both, 'L_x', 0).findOrder).toEqual(['L_x', 'L_y']);
    const found = withFindResult(both, find(both));
    const again = withPreferred(found, 'L_x');
    const x = again.params.find((p) => p.name === 'L_x')!;
    expect(x.value).toBe(found.params.find((p) => p.name === 'L_x')!.found!.value);
    expect([x.prefer, x.found, again.findOrder]).toEqual([undefined, undefined, undefined]);
  });

  describe('after both are found, one of them set', () => {
    const doc = pair(1200 * nm, ['L_x', 'L_y']); // 700 nm and 500 nm
    const found = withFindResult(doc, find(doc));
    const verdict = (d: SheetDoc) =>
      runConditions(d, device, [TT], () => undefined)[0].points[0].verdict?.verdict;

    it('by a sweep: each sample is a design, with the other at the length found for it', () => {
      const verdicts = (name: string) => {
        const params = found.params.map((p) =>
          p.name === name ? { ...p, min: 400 * nm, max: 800 * nm } : p,
        );
        return sweepSheet({ ...found, params }, name, demo(), 5).verdicts;
      };
      // The two add up to 1.2 µm or more from 700 nm and from 500 nm.
      const [no, ok] = ['non-compliant', 'feasible'];
      expect(verdicts('L_x')).toEqual([no, no, no, ok, ok]);
      expect(verdicts('L_y')).toEqual([no, ok, ok, ok, ok]);
    });

    it('by an override: it leaves the order of the searches', () => {
      const set = withParams(found, { L_x: 800 * nm });
      expect([set.findOrder, verdict(set)]).toEqual([['L_y'], 'compliant']);
      expect(verdict(withParams(found, { L_x: 600 * nm }))).toBe('non-compliant');
      const both = withParams(found, { L_x: 700 * nm, L_y: 500 * nm });
      expect(['findOrder' in both, verdict(both)]).toEqual([false, 'compliant']);
    });

    it('by a parent: the block takes that length, and the other as found', () => {
      const parent = (L_x: string): SheetDoc =>
        olderForm({
          formatVersion: 2,
          nodes: 'none',
          title: 'parent',
          description: '',
          params: [],
          equations: [],
          checks: [],
          blocks: [{ name: 'a', params: { L_x }, doc: found }],
        });
      expect(verdict(parent('800n'))).toBe('compliant');
      expect(verdict(parent('600n'))).toBe('non-compliant');
    });
  });

  it('names the devices of each length that can be given to the search', () => {
    expect([...findableLengths(pair(1200 * nm, []))]).toEqual([
      ['L_x', ['']],
      ['L_y', ['y']],
    ]);
  });

  it('does not search the second where the first was not found', () => {
    const doc = pair(5000 * nm, ['L_x', 'L_y']);
    const [a, b] = find(doc).lengths;
    expect(a.none?.why).toBe('never');
    expect(b.none).toEqual({ why: 'waits', on: 'L_x' });
    // The first was searched with the second at its typed value, which the reasons say.
    expect(said(doc, a).slice(-2)).toEqual([
      'In this search, L of y was at 500 nm, the length you typed.',
      'Change this requirement or another choice, or start L of y at a different length.',
    ]);
    expect(said(doc, b)).toHaveLength(1);
    expect(lineText(setByText(b, words(doc)))).toBe('waits for L of x');
  });
});

describe('what is stored', () => {
  const doc = amp(gainAt(612 * nm));
  const inputs = (d: Sheet, dev = device, keys = [TT]) => foundFor(d, dev, keys, () => undefined);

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

  it('evaluates the design at the found length, and withholds what reads one that was not found', () => {
    const run = (d: Sheet) => runConditions(d, device, [TT], () => undefined)[0];
    const found = run(withFindResult(doc, find(doc)));
    expect(um(found.result?.values.L_x)).toBe(0.7);
    expect(found.result?.verdict?.verdict).toBe('feasible');
    const none = run(doc);
    expect(none.result?.verdict?.verdict ?? 'none').not.toBe('feasible');
    expect(none.result?.checks[0].status).toBe('na');
    // The sheet itself has no fault: only its value is missing.
    expect(validateSheet(doc).filter((w) => w.severity === 'error')).toEqual([]);
  });

  it('gives the lengths before the reasons, and the reasons change none of them', () => {
    const seen: number[] = [];
    const s = searchLengths(doc, device, [TT], () => undefined, undefined, undefined, {
      onProgress: (p) => seen.push(p.count),
    });
    expect(s.result.lengths[0].reasons).toBeUndefined();
    expect(seen).toEqual(seen.map((_, i) => i + 1));
    const full = s.reasons();
    expect(full.lengths[0].value).toBe(s.result.lengths[0].value);
    expect(full.for).toBe(s.result.for);
    expect(full.lengths[0].reasons).toBeDefined();
  });
});

describe('the inputs of a found length', () => {
  it('hold a parameter of a block and a node whose name is also a key for words', () => {
    const child = (title: string, note: string): SheetDoc => ({
      ...older(gainAt(612 * nm)),
      levels: { note },
      blocks: [
        {
          name: 'b',
          params: { title },
          doc: {
            ...older(1),
            params: [{ name: 'title', value: 1 }],
            givens: undefined,
            checks: [],
          },
        },
      ],
    });
    const inputs = (d: SheetDoc) => foundFor(d, device, [TT], () => undefined);
    const was = inputs(child('1', '0.5'));
    expect(inputs(child('2', '0.5'))).not.toBe(was);
    expect(inputs(child('1', '0.6'))).not.toBe(was);
  });
});

describe('the keys', () => {
  const problems = (d: SheetDoc): string[] =>
    validateSheet(d)
      .filter((w) => w.rule === 'sheet-param')
      .map((w) => w.message);

  it('refuses an end that is not one, a value nobody chooses, and one that is no length', () => {
    const doc = older(10);
    const change = (i: number, p: Partial<SheetVar>): SheetDoc => ({
      ...doc,
      params: doc.params.map((q, k) => (k === i ? { ...q, ...p } : q)),
    });
    expect(problems(doc)).toEqual([]);
    expect(problems(change(0, { prefer: 'short' as never }))[0]).toMatch(/must be "min" or "max"/);
    expect(problems(change(0, { role: 'spec' }))[0]).toMatch(/not a choice/);
    expect(problems(change(1, { role: 'choice', prefer: 'min' })).join()).toMatch(
      /no device's length/,
    );
    expect(problems(change(0, { range: { min: 2e-6, max: 1e-6 } }))[0]).toMatch(/holds no value/);
  });

  it('asks for the order of the searches where there are two', () => {
    const doc = older(10);
    const two: SheetDoc = {
      ...doc,
      params: [...doc.params, { ...doc.params[0], name: 'L_z' }],
      givens: { ...doc.givens!, L: 'L_x + 0*L_z' },
    };
    expect(problems(two).join()).toMatch(/"findOrder" must name each value/);
    expect(problems({ ...two, findOrder: ['L_z', 'L_x'] }).join()).not.toMatch(/findOrder/);
    expect(findOrderOf({ ...two, findOrder: ['L_z', 'L_x'] })).toEqual(['L_z', 'L_x']);
    expect(findOrderOf(two)).toEqual(['L_x', 'L_z']);
  });

  it('keeps what a file writes, and reports what it cannot read', () => {
    const lost: string[] = [];
    const raw = { ...older(10), findOrder: 'L_x' } as unknown as Record<string, unknown>;
    sanitizeSheet(raw, 0, lost as never);
    expect(lost.length).toBe(1);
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
