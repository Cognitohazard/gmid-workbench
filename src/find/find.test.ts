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
  withOverrides,
} from '../sheet';
import type { Line, SheetCheck, SheetDoc, SheetVar } from '../sheet';
import type { FileCheck, FileParam, FileSheet } from '../sheet/file';
import { wired } from '../sheet/file/circuits.fixtures';
import { linesOfFile, m1Of, oneTransistor } from '../sheet/file/file.fixtures';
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
const demo = (meta: TableMeta = {}, corner = 'tt'): DeviceTable => {
  const t = generateDemoDevice({ lengths: LENGTHS, vds: { min: 0, max: 1, step: 0.5 } });
  return {
    ...t,
    id: { device: t.id.device, condition: { corner, temp: 27 } },
    meta: { ...t.meta, drawingGrid: 5 * nm, ...meta },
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
const amp = (
  target: number,
  checks: FileCheck[] = [],
  { value, prefer, range }: Length = {},
  { m1, params = [], equations = [], ...more }: More = {},
): LinedSheet =>
  linesOfFile(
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
    ),
  );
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
const said = (doc: Sheet, l: LengthFound): string[] => {
  const lines = foundLines(l, words(doc));
  for (const line of lines) expect(standardProblems(line), lineText(line)).toEqual([]);
  return lines.map(lineText);
};
const um = (l: number | undefined): number => Number(((l ?? NaN) * 1e6).toFixed(6));

describe('the length it finds', () => {
  it('is the first step of the drawing grid where the gain passes, and the step before it fails', () => {
    const l = one(amp(gainAt(612 * nm)));
    expect(um(l.value)).toBe(0.615);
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
    expect(at(615 * nm)).toBe('amber');
    expect(at(610 * nm)).toBe('fail');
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
    expect(um(l.value)).toBe(0.615);
    expect(l.by).toEqual({ id: 'M1.min-width', at: { key: TT } });
    expect(foundLines(l, words(doc, [TT], dev)).map(lineText)[1]).toBe(
      'One 5 nm step shorter, the smallest width of M1 fails at the design point.',
    );
  });

  it('is on its limit where the target falls on the grid', () => {
    expect(um(one(amp(gainAt(600 * nm))).value)).toBe(0.6);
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
    expect(um(l.value)).toBe(1.23);
    expect(l.by?.id).toBe('area');
    expect(l.reasons?.far).toMatchObject({ by: { id: 'gain' } });
    expect(um(l.reasons?.far?.at)).toBe(0.615);
    expect(said(doc, l)[1]).toBe('One 5 nm step longer, the area fails at the design point.');
  });

  it('says where the other limit is, and what each requirement allows', () => {
    const doc = amp(gainAt(612 * nm), [
      check('area', 'L_x', '<=', '1.234u'),
      check('offset', 'L_x', '>=', '0.3u'),
      check('never-near', 'L_x', '>=', '1n'),
    ]);
    const l = one(doc);
    expect(um(l.reasons?.far?.at)).toBe(1.23);
    expect(
      allowedRows(l, words(doc)).map((r) => [lineText(r.name), r.allows.replace(/\s/g, ' ')]),
    ).toEqual([
      ['gain', 'from 615 nm'],
      ['offset', 'from 300 nm'],
      ['area', 'up to 1.23 µm'],
    ]);
    expect(said(doc, l)).toEqual([
      '615 nm passes every requirement.',
      'One 5 nm step shorter, the gain fails at the design point.',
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
    expect(um(l.value)).toBe(0.2);
    expect([um(l.reasons?.far?.at), um(l.reasons?.far?.again)]).toEqual([0.4, 0.7]);
    // The lengths beyond the one where it passes again were not tried.
    expect(l.tried.map((t) => um(t.at))).toEqual([0.15, 0.18, 0.25, 0.35, 0.5]);
    expect(said(doc, l).slice(2)).toEqual([
      'At 405 nm, the dip fails again.',
      'At 700 nm, the dip passes again.',
      'The other requirements were not checked there.',
      'To search the longer lengths, start the range at 700 nm.',
    ]);
  });

  it('is found between two lengths of the table where none of them passes', () => {
    const l = one(amp(gainAt(508 * nm), [check('area', 'L_x', '<=', '0.6u')]));
    expect(um(l.value)).toBe(0.51);
    expect(um(l.reasons?.far?.at)).toBe(0.6);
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
    expect([um(l.value), um(l.range?.lo), um(l.range?.hi)]).toEqual([0.305, 0.305, 0.9]);
    const doc = amp(gainAt(100 * nm), [], { range });
    expect(lineText(setByText(l, words(doc)))).toBe('your range sets it');
    expect(said(doc, l)).toEqual([
      '305 nm is the shortest length of the range, and it passes every requirement.',
    ]);
  });

  it('is on the coarsest grid that a table gives, or on 5 nm where none does', () => {
    const [coarse] = groupDevices([demo({ drawingGrid: 20 * nm })]);
    const doc = amp(gainAt(612 * nm));
    expect(um(find(doc, coarse).lengths[0].value)).toBe(0.62);
    const [silent] = groupDevices([demo({ drawingGrid: undefined })]);
    const l = find(doc, silent).lengths[0];
    expect([um(l.value), l.range?.gridAssumed]).toEqual([0.615, true]);
    expect(said(doc, l)).toContain('No table states its drawing grid, so the search assumes 5 nm.');
  });

  it('ignores an advisory check and an equality', () => {
    const l = one(
      amp(gainAt(612 * nm), [
        check('hint', 'L_x', '>=', '1u', { kind: 'advisory' }),
        check('match', 'L_x', '==', '1u', { tolPct: 1 }),
      ]),
    );
    expect(um(l.value)).toBe(0.615);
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
    expect(um(l.value)).toBe(0.8);
    expect(l.by).toMatchObject({ id: 'area', at: { rangeEnd: 'L_min=hi' } });
    expect(lineText(setByText(l, words(doc, keys, two)))).toBe(
      `area sets it at ${conditionLabelIn(two, TT)} · 27 °C`,
    );
  });
});

describe('no length', () => {
  it('names the two requirements that conflict, with the length each needs', () => {
    const doc = amp(gainAt(612 * nm), [check('area', 'L_x', '<=', '0.4u')]);
    const l = one(doc);
    expect(l.value).toBeUndefined();
    expect(l.none).toMatchObject({ why: 'conflict', near: { id: 'gain' }, far: { id: 'area' } });
    expect(said(doc, l)).toEqual([
      'Gain needs 615 nm or more, and area needs 400 nm or less.',
      'At 400 nm, the gain misses its limit by 30 % at the design point.',
      'Change one of these two requirements, or another choice.',
    ]);
    expect(lineText(setByText(l, words(doc)))).toBe('gain and area conflict');
    expect(lineText(noLengthClause(l, words(doc)))).toBe(
      'no tried L of x meets both gain and area',
    );
  });

  it('names the same two limits from the other end', () => {
    const doc = amp(gainAt(612 * nm), [check('area', 'L_x', '<=', '0.4u')], { prefer: 'max' });
    const l = one(doc);
    expect(said(doc, l)[0]).toBe('Area needs 400 nm or less, and gain needs 615 nm or more.');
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
      'Gain fails at the design point at every length that was tried.',
      'Its best margin is −19 %, at 2 µm.',
      'Change this requirement, or another choice.',
    ]);
  });

  it('leaves a requirement that the length does not move to the verdict', () => {
    const doc = amp(gainAt(612 * nm), [check('supply', '1', '>=', '2')]);
    const l = one(doc);
    expect(um(l.value)).toBe(0.615);
    expect(l.unmoved).toEqual([{ id: 'supply', at: { key: TT } }]);
    expect(said(doc, l).slice(0, 1)).toEqual(['615 nm passes every other requirement.']);
    expect(said(doc, l)).toContain('Supply fails at the design point, whatever the length is.');
  });

  it('says that a requirement hardly depends on the length, and that another choice has to change', () => {
    // It passes up to 0.4 µm, with a margin that stays within 1 % of zero over the whole table.
    const doc = amp(gainAt(612 * nm), [check('headroom', '1.002 - 5k*L_x', '>=', '1')]);
    expect(said(doc, one(doc))).toEqual([
      'Gain needs 615 nm or more, and headroom needs 400 nm or less.',
      'Over all lengths, the margin of headroom moves only from +0.1 % to −0.8 %.',
      'Change another choice to raise that margin.',
    ]);
  });

  it('goes on past a length where the design has no answer, and never says a requirement stops it', () => {
    // The root has no value below 0.302 µm.
    const doc = amp(gainAt(100 * nm), [check('root', 'sqrt(L_x - 0.302u)', '>=', '-1')]);
    const l = one(doc);
    expect(um(l.value)).toBe(0.305);
    expect(l.by?.id).toBeUndefined();
    expect(l.by?.reason?.length).toBeGreaterThan(0);
    expect(said(doc, l)[1]).toBe(
      'One 5 nm step shorter, the design has no answer at the design point.',
    );
  });

  it('says that no length has an answer, with the reason', () => {
    const doc = amp(gainAt(100 * nm), [], {}, { m1: { gm_id: 500 } });
    const l = one(doc);
    expect(l.none?.why).toBe('no-answer');
    expect(foundLines(l, words(doc)).length).toBeGreaterThan(1);
  });

  it('says that the range holds no length of the table', () => {
    const doc = amp(gainAt(612 * nm), [], { range: { min: 3e-6 } });
    const l = one(doc);
    expect(l.none).toMatchObject({ why: 'no-length' });
    expect(said(doc, l)[1]).toBe('Type a range between 150 nm and 2 µm.');
    // A range inside the table that is shorter than a step of the grid.
    const narrow = amp(gainAt(612 * nm), [], { range: { min: 301 * nm, max: 304 * nm } });
    expect(said(narrow, one(narrow))[1]).toBe('Type a wider range.');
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
    expect(ends?.map((e) => um(e.at))).toEqual([0.615, 1.23]);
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
      { at: 0.99e-6, by: 'match' },
      { at: 1.01e-6, by: 'match' },
    ]);
  });

  it('goes over the lengths of the table where no requirement ends it, or over the range the designer accepts', () => {
    expect(range(typed(1), 'L_x')).toEqual({
      name: 'L_x',
      searched: { lo: 0.15e-6, hi: 2e-6, ends: ['table', 'table'], scale: 'log' },
      ends: [{ at: 0.15e-6 }, { at: 2e-6 }],
    });
    const doc = amp(1, [], { value: 400 * nm, range: { max: 0.8e-6 } });
    expect(range(doc, 'L_x').searched).toEqual({
      lo: 0.15e-6,
      hi: 0.8e-6,
      ends: ['table', 'range'],
      scale: 'log',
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
    expect([um(a.value), um(b.value)]).toEqual([0.4, 0.8]);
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
      const set = withOverrides(found, { L_x: 800 * nm });
      expect([set.findOrder, verdict(set)]).toEqual([['L_y'], 'compliant']);
      expect(verdict(withOverrides(found, { L_x: 600 * nm }))).toBe('non-compliant');
      const both = withOverrides(found, { L_x: 700 * nm, L_y: 500 * nm });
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
    expect(um(written.params[0].found?.value)).toBe(0.615);
    expect(foundIsCurrent(written, inputs(written))).toBe(true);
    const failed = withFindResult(written, find(amp(gainAt(2500 * nm))));
    expect(failed.params[0].found).toBeUndefined();
    // A sheet file holds it apart from the sheet, and gives the same length.
    const { value } = written.params[0].found!;
    const found = { for: r.for, values: { L_x: value } };
    expect(amp(gainAt(612 * nm), [], {}, { found }).params[0].found).toEqual({ value, for: r.for });
  });

  it('is found for the same inputs where a table is read without its values', () => {
    // The page asks before the values of a table are read. A block has a device of its own.
    const named = { ...demo(), id: { ...demo().id, device: 'lvt' } };
    const child: FileSheet = oneTransistor({ L: 1e-6, id: '20u', gm_id: GM_ID, vds: VDS });
    const bound = amp(
      gainAt(612 * nm),
      [],
      {},
      {
        sheets: [{ name: 'child', sheet: child }],
        blocks: [{ name: 'b', ref: 'child', device: 'lvt' }],
      },
    );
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
    expect(um(found.result?.values.L_x)).toBe(0.615);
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
