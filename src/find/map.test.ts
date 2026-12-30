// The map of two choices: where its rows end and what stops them, what it says of the designs that it
// names, and that a typed value decides none of it.
//
// The device is the demo model, whose intrinsic gain has a closed form: gm/gds = (gm/ID)·(VA + VDS)
// with VA = VA_PER_L·L. So every edge that a gain target draws over gm/ID and the length is known by
// hand. A length has only the values of the table, so the maps without one write the same law over a
// choice that can have any value. The other requirements are written on the two choices themselves.

import { describe, expect, it } from 'vitest';
import { groupDevices, runConditions } from '../corners';
import { generateDemoDevice, VA_PER_L } from '../demo';
import { lineText, runSheet, withParams } from '../sheet';
import type { SheetResult } from '../sheet';
import { wired } from '../sheet/file/circuits.fixtures';
import { linesOfFile, oneTransistor } from '../sheet/file/file.fixtures';
import { readSheet, type FileCheck, type FileParam, type FileSheet } from '../sheet/file';
import { block, sheet, table, transistorAt } from '../sheet/library.fixtures';
import { gateArea } from '../sheet/goal';
import type { LinedSheet } from '../sheet/lines';
import type { DeviceTable } from '../types';
import { choiceMap, joined, readsOn, roomAt, type ChoiceMap, type MapRow, type Span } from '.';
import { ClearPart } from './room';

/** A length in nanometres. */
const nm = (l: number): number => Number((l * 1e-9).toPrecision(12));
const VDS = 0.5;
const LENGTHS = [150, 180, 250, 350, 500, 700, 1000, 2000].map(nm);
const demo = (corner = 'tt'): DeviceTable => {
  const t = generateDemoDevice({ lengths: LENGTHS, vds: { min: 0, max: 1, step: 0.5 } });
  return { ...t, id: { device: t.id.device, condition: { corner, temp: 27 } } };
};
const tt = demo();
const TT = { corner: 'tt', temp: 27 };

type FileChoice = Extract<FileParam, { owner: 'choice' }>;
const check = (id: string, lhs: string, op: FileCheck['op'], rhs: FileCheck['rhs']): FileCheck => ({
  id,
  kind: 'critical',
  lhs,
  op,
  rhs,
});
const L_X: FileChoice = { name: 'L_x', owner: 'choice', value: nm(400), unit: 'm' };
const GMID: FileChoice = {
  name: 'gmid',
  owner: 'choice',
  value: 12,
  unit: '1/V',
  range: { min: 8, max: 20 },
};
/** One transistor with its length and its gm/ID as choices, and the requirements of `checks`. */
const ampFile = (checks: FileCheck[], params: FileParam[] = [L_X, GMID]): FileSheet =>
  oneTransistor(
    { gm_id: 'gmid', id: 20e-6, L: 'L_x', vds: VDS, region: 'none' },
    { title: 'amp', params, equations: [{ name: 'Av', expr: 'M1.gm/M1.gds' }], checks },
  );
const amp = (checks: FileCheck[], params?: FileParam[]): LinedSheet =>
  linesOfFile(ampFile(checks, params));
const K: FileChoice = { name: 'k', owner: 'choice', value: 0.4, range: { min: 0.15, max: 2 } };
/** One transistor of a fixed length, with a gain that follows the same law over the choice `k` as over the
 *  length in µm. So both choices of its map can have any value. The current grows with `k`. */
const scaledFile = (checks: FileCheck[], params: FileParam[] = [K, GMID]): FileSheet =>
  oneTransistor(
    { gm_id: 'gmid', id: '20e-6*k', L: nm(500), vds: VDS, region: 'none' },
    {
      ...{ title: 'amp', params, checks },
      equations: [{ name: 'Av', expr: `gmid*(${VA_PER_L * 1e-6}*k + ${VDS})` }],
    },
  );
const scaled = (checks: FileCheck[], params?: FileParam[]): LinedSheet =>
  linesOfFile(scaledFile(checks, params));
/** The gate area of the transistors of a sheet. */
const areaOf = ({ transistors }: SheetResult): number =>
  transistors!.reduce((sum, { values }) => sum + values.W * values.L, 0);
/** The length at which the gain is `target` at a gm/ID, and the value of `k`. */
const lengthFor = (target: number, gmid: number): number => (target / gmid - VDS) / VA_PER_L;
const kFor = (target: number, gmid: number): number => lengthFor(target, gmid) * 1e6;
/** The gm/ID at which it is, at a length or at a value of `k`. */
const gmidFor = (target: number, L: number): number => target / (VA_PER_L * L + VDS);

type Names = [string, string];
const map = (doc: LinedSheet, names: Names = ['gmid', 'k']): ChoiceMap => choiceMap(names, doc, tt);
const spans = (r: MapRow): Span[] => r.pieces.map(({ ends: [lo, hi] }) => [lo.at, hi.at]);
const rowAt = (m: Pick<ChoiceMap, 'rows'>, x: number): MapRow =>
  m.rows.find((r) => Math.abs(r.at / x - 1) < 1e-9)!;
/** The verdict of an ordinary run of the design at two values. */
const passes = (doc: LinedSheet, values: Record<string, number>): boolean =>
  runSheet(withParams(doc, values), tt).verdict?.verdict === 'compliant';
/** The lengths of the table and those of the sheet, shortest first. */
const withTyped = (...typed: number[]): number[] => [...LENGTHS, ...typed].sort((a, b) => a - b);
/** How close an edge comes to where a requirement holds exactly: one step of four digits. */
const STEP = 1.0011;

describe('the rows of a map', () => {
  const TARGET = 45.3;
  const doc = scaled([
    check('gain', 'Av', '>=', String(TARGET)),
    check('long', 'k', '<=', '1.2345'),
  ]);
  const m = map(doc);

  it('are the values that the feasible range of the first choice tries, over what both can take', () => {
    expect(m.rowsOf).toBe('x');
    expect(m.x.searched).toMatchObject({ lo: 8, hi: 20, scale: 'linear' });
    expect(m.y.searched).toMatchObject({ lo: 0.15, hi: 2, scale: 'log' });
    for (const x of [8, 9.5, 11, 12.5, 14, 15.5, 17, 18.5, 20])
      expect(rowAt(m, x), `${x}`).toBeDefined();
    expect(m.rowsLeft).toBe(0);
  });

  it('end where a requirement just holds, and name what fails one step beyond', () => {
    for (const row of m.rows) {
      const [{ ends }] = row.pieces;
      const exact = kFor(TARGET, row.at);
      expect(ends[0].at / exact, `${row.at}`).toBeGreaterThan(1 - 1e-9);
      expect(ends[0].at / exact).toBeLessThan(STEP);
      expect(ends[0].by).toEqual({ id: 'gain', at: { key: TT } });
      expect(ends[0].beyond!).toBeLessThan(exact);
      expect(ends[0].at / ends[0].beyond!).toBeLessThan(STEP);
      expect(ends[1].at).toBeCloseTo(1.234, 9);
      expect(ends[1].by?.id).toBe('long');
    }
  });

  it('end without a requirement at the end of the range', () => {
    const free = map(scaled([check('gain', 'Av', '>=', String(TARGET))]));
    for (const { pieces } of free.rows) {
      expect(pieces[0].ends[1]).toEqual({ at: 2 });
      expect(pieces[0].sides).toEqual([undefined, undefined]);
    }
  });

  it('agree with a grid of complete designs', () => {
    const clear = new ClearPart(
      m.rows.map((r) => ({ x: r.at, pieces: spans(r) })),
      readsOn('linear'),
      readsOn('log'),
    );
    for (let i = 0; i <= 12; i++)
      for (let j = 0; j <= 12; j++) {
        const [gmid, k] = [8.5 + (i * 11) / 12, 0.15 * (2 / 0.15) ** ((j + 0.5) / 13)];
        const edge = Math.abs(k / kFor(TARGET, gmid) - 1);
        // The edge is straight between two rows on the scale of the map, and curved in fact.
        if (edge < 0.02) continue;
        const inside = clear.around(gmid, k) > 1;
        expect(inside, `${gmid} ${k}`).toBe(passes(doc, { gmid, k }));
      }
  });

  it('are closer together where the clear part begins, down to 1 %', () => {
    const cut = scaled([
      check('gain', 'Av', '>=', String(TARGET)),
      check('bias', 'gmid', '>=', '10.3'),
      check('swing', 'gmid', '<=', '16'),
    ]);
    const { rows } = map(cut);
    const clear = rows.filter((r) => r.pieces.length);
    const [first, last] = [clear[0], clear[clear.length - 1]];
    expect(first.at).toBeGreaterThanOrEqual(10.3);
    expect(first.at).toBeLessThan(10.3 * 1.01);
    expect(first.pieces[0].sides[0]?.by?.id).toBe('bias');
    expect(first.pieces[0].sides[0]!.beyond).toBeLessThan(10.3);
    expect(last.at).toBeGreaterThan(16 / 1.01);
    expect(last.pieces[0].sides[1]?.by?.id).toBe('swing');
    const turned = map(cut, ['k', 'gmid']).rows.filter((r) => r.pieces.length);
    // The lowest value that the gain allows is the one at gm/ID of 16.
    const lowest = turned[0].at / kFor(TARGET, 16);
    expect(lowest).toBeGreaterThan(1 - 1e-9);
    expect(lowest).toBeLessThan(1.011);
    expect(turned[0].pieces[0].sides[0]?.by?.id).toBe('gain');
  });

  it('have a piece on each side of a value that fails between two that pass', () => {
    // A hole from 0.4 to 0.6, only where gm/ID is above 14.
    const dip = check('dip', '(k - 0.4)*(k - 0.6) + max(0, 14 - gmid)', '>=', '0');
    const { rows } = map(scaled([dip]));
    const [below, above] = [rows.filter((r) => r.at < 13.9), rows.filter((r) => r.at > 14.01)];
    for (const r of below) expect(spans(r)).toEqual([[0.15, 2]]);
    for (const r of above) {
      expect(r.pieces).toHaveLength(2);
      expect(r.pieces[0].ends[1].by?.id).toBe('dip');
      expect(r.pieces[1].ends[0].by?.id).toBe('dip');
    }
    expect(spans(rowAt({ rows }, 20))[0][1]).toBeCloseTo(0.4, 9);
    expect(spans(rowAt({ rows }, 20))[1][0]).toBeCloseTo(0.6, 9);
  });

  it('say why no value passes, where none does', () => {
    const cross = map(
      scaled([check('gain', 'Av', '>=', String(TARGET)), check('long', 'k', '<=', '0.3')]),
    );
    // The gain needs 1.0325 at a gm/ID of 8.
    expect(rowAt(cross, 8).none).toMatchObject({
      why: 'conflict',
      near: { id: 'gain', from: expect.closeTo(1.033, 9) },
      far: { id: 'long', to: expect.closeTo(0.3, 9) },
    });
    const never = map(scaled([check('gain', 'Av', '>=', '1e6')]));
    // Nine values that are always tried, and the design of the sheet.
    expect(never.rows.map((r) => r.none?.why)).toEqual(Array(10).fill('never'));
    expect(never.best).toBeUndefined();
    expect(never.roomiest).toBeUndefined();
    expect(never.typed?.by?.id).toBe('gain');
  });

  it('have no design that passes beside a mistake in an equation that no requirement reads', () => {
    const typo = { ...doc, equations: [...doc.equations, { name: 'unread', expr: 'gm/gdz' }] };
    const none = map(typo);
    expect(none.rows.flatMap((r) => r.pieces)).toEqual([]);
    const reasons = none.rows.map(({ none: by }) => (by?.why === 'no-answer' ? by.by.reason : []));
    for (const reason of reasons)
      expect(reason?.map(lineText)).toContain('Nothing defines gdz, which unread reads.');
  });

  it('pass only where a critical equality is met', () => {
    const equal = { ...check('match', 'k', '==', '1'), tolPct: 1 };
    // The value is one of those that are always tried.
    const { rows } = map(scaled([equal], [{ ...K, range: { min: 0.25, max: 4 } }, GMID]));
    for (const row of rows) expect(spans(row)).toEqual([[0.99, 1.01]]);
  });
});

describe('a map with a length', () => {
  const TARGET = 45.3;
  const gain = check('gain', 'Av', '>=', String(TARGET));
  const doc = amp([
    gain,
    check('long', 'L_x', '<=', '1.234u'),
    check('swing', 'gmid', '<=', '17.5'),
  ]);

  it('has a row at each stored length and at the typed one, on whichever side the length stands', () => {
    const [across, up] = [map(doc, ['L_x', 'gmid']), map(doc, ['gmid', 'L_x'])];
    expect([across.rowsOf, up.rowsOf]).toEqual(['x', 'y']);
    expect(across.x.searched?.lengths).toEqual(LENGTHS);
    for (const m of [across, up]) expect(m.rows.map((r) => r.at)).toEqual(withTyped(nm(400)));
    expect(up.rows).toEqual(across.rows);
    // The other choice is searched exactly along each of them.
    for (const { at, pieces } of up.rows) {
      const exact = gmidFor(TARGET, at);
      if (exact > 17.5 || at > 1.234e-6) expect(pieces).toEqual([]);
      else {
        const [lo, hi] = pieces[0].ends;
        // The demo table gives the gain to within 0.1 % of its closed form.
        expect(lo.at / Math.max(exact, 8)).toBeCloseTo(1, 2);
        expect([lo.by?.id, hi.at, hi.by?.id]).toEqual([
          exact > 8 ? 'gain' : undefined,
          17.5,
          'swing',
        ]);
      }
    }
  });

  it('names no design that the goal prefers where the goal names its length', () => {
    const goalOf = (length: string): ChoiceMap =>
      map({ ...doc, goal: { length } }, ['L_x', 'gmid']);
    const own = goalOf('L_x');
    expect([own.best, own.goal]).toEqual([undefined, undefined]);
    expect(own.roomiest).toBeDefined();
    // At one length, the goal about another one leaves the choice to the current and the gate area.
    expect(goalOf('L_y').best).toEqual(map(doc, ['L_x', 'gmid']).best);
  });

  it('names the same designs with its sides turned', () => {
    const [across, up] = [map(doc, ['L_x', 'gmid']), map(doc, ['gmid', 'L_x'])];
    for (const kind of ['typed', 'best', 'roomiest'] as const) {
      const [a, b] = [across[kind]!, up[kind]!];
      expect({ ...b, x: b.y, y: b.x }).toEqual(a);
      expect(LENGTHS.includes(a.x)).toBe(kind !== 'typed');
      expect(roomAt(up, b.x, b.y)).toBe(roomAt(across, a.x, a.y));
    }
    const turned = up.pairs.map((p) => ({ ...p, x: p.y, y: p.x }));
    expect(turned).toEqual(across.pairs);
  });

  it('names the smallest gate area and the most room of the stored lengths', () => {
    const m = map(doc, ['gmid', 'L_x']);
    const best = Math.min(
      ...m.rows.flatMap(({ at, pieces }) =>
        (LENGTHS.includes(at) ? pieces : []).map((p) => {
          const r = runSheet(withParams(doc, { gmid: p.ends[0].at, L_x: at }), tt);
          return areaOf(r);
        }),
      ),
    );
    expect(m.best!.area).toBeCloseTo(best, 20);
    const { x, y, room } = m.roomiest!;
    expect(room!).toBeGreaterThan(1);
    for (const L of LENGTHS)
      for (let gmid = 8; gmid <= 17.5; gmid += 0.05)
        expect(roomAt(m, gmid, L) ?? 1).toBeLessThan(room! * 1.002);
    expect(roomAt(m, x, y)).toBe(room);
    // The rows say it, so no design is calculated between two stored lengths, except at the typed one.
    expect([...new Set(m.pairs.map((p) => p.y))].sort((a, b) => a - b)).toEqual(withTyped(nm(400)));
  });

  it('keeps a typed length between two stored ones, with the values that pass there', () => {
    const typed = withParams(doc, { L_x: nm(600), gmid: 14 });
    const run = runSheet(typed, tt);
    for (const names of [
      ['L_x', 'gmid'],
      ['gmid', 'L_x'],
    ] as Names[]) {
      const m = map(typed, names);
      expect(m.rows.map((r) => r.at)).toEqual(withTyped(nm(600)));
      const [{ ends }] = rowAt(m, nm(600)).pieces;
      expect(passes(doc, { L_x: nm(600), gmid: ends[0].at })).toBe(true);
      expect(passes(doc, { L_x: nm(600), gmid: ends[0].beyond! })).toBe(false);
      const own = names[0] === 'L_x' ? [m.typed!.x, m.typed!.y] : [m.typed!.y, m.typed!.x];
      expect(own).toEqual([expect.closeTo(nm(600), 15), 14]);
      expect(m.typed!.area).toBeCloseTo(areaOf(run), 20);
      expect(m.typed!.values[0]).toBe(run.values.Av);
      expect(m.typed!.room!).toBeGreaterThan(1.01);
    }
  });

  it('has the stored lengths and the typed one on both sides where both choices are lengths', () => {
    // The second length is the one of a transistor beside it, and the gain needs a sum of the two.
    const L_Y: FileChoice = { ...L_X, name: 'L_y', value: nm(600) };
    const file = ampFile(
      [check('sum', 'L_x + L_y', '>=', '0.8u'), check('long', 'max(L_x, L_y)', '<=', '1.5u')],
      [{ ...L_X, value: nm(850) }, L_Y, GMID],
    );
    const [m1] = file.transistors!;
    const both = linesOfFile({
      ...file,
      transistors: [m1, { ...m1, name: 'M2', L: 'L_y', gm_id: 15 }],
    });
    const m = map(both, ['L_x', 'L_y']);
    expect([m.rowsOf, m.x.searched?.lengths, m.y.searched?.lengths]).toEqual([
      'x',
      LENGTHS,
      LENGTHS,
    ]);
    const tried = withTyped(nm(600));
    expect(m.rows.map((r) => r.at)).toEqual(withTyped(nm(850)));
    for (const { at, pieces } of m.rows) {
      const clear = tried.filter((l) => at + l >= 0.8e-6 && Math.max(at, l) <= 1.5e-6);
      expect(pieces.length, `${at}`).toBe(clear.length ? 1 : 0);
      if (!clear.length) continue;
      const [lo, hi] = pieces[0].ends;
      expect([lo.at, hi.at]).toEqual([clear[0], clear[clear.length - 1]]);
      // What fails next to each end stands at the next length that was tried.
      expect(hi).toMatchObject({ by: { id: 'long' }, beyond: nm(2000) });
      expect(lo.beyond).toBe(tried[tried.indexOf(clear[0]) - 1]);
    }
    // At 250 nm the typed length passes, and the shortest stored one that does is 700 nm. The room
    // counts from there.
    expect(spans(rowAt(m, nm(250)))[0][0]).toBe(nm(600));
    expect(roomAt(m, nm(250), nm(600))).toBe(1);
    expect(roomAt(m, nm(350), nm(700))).toBeGreaterThan(1);
    /** The gate area at two lengths, where the design passes. */
    const areaAt = (L_x: number, L_y: number): number => {
      const run = runSheet(withParams(both, { L_x, L_y }), tt);
      if (run.verdict?.verdict !== 'compliant') return Infinity;
      return areaOf(run);
    };
    // The typed design has a length between two stored ones on both sides, and it keeps its gate area.
    expect(m.typed!.area! / areaAt(nm(850), nm(600))).toBeCloseTo(1, 12);
    const areas = LENGTHS.flatMap((x) => LENGTHS.map((y) => areaAt(x, y)));
    expect(m.best!.area! / Math.min(...areas)).toBeCloseTo(1, 12);
    expect(m.roomiest!.room!).toBeGreaterThan(1);
    for (const d of [m.best!, m.roomiest!])
      expect([d.x, d.y].every((l) => LENGTHS.includes(l))).toBe(true);
    for (const p of m.pairs)
      expect([withTyped(nm(850)).includes(p.x), tried.includes(p.y)]).toEqual([true, true]);
  });
});

describe('what decides a map', () => {
  const checks = [
    check('gain', 'Av', '>=', '45'),
    check('long', 'k', '<=', '1.2'),
    check('swing', 'gmid*k', '<=', '14'),
  ];
  const drawn = ({ typed: _typed, pairs: _pairs, ...m }: ChoiceMap) => m;
  const base = map(scaled(checks, [K, { ...GMID, value: 11 }]));

  it('is no typed value of the two choices, and not the order of the entries', () => {
    for (const [k, g] of [
      [0.15, 8],
      [2, 20],
      // A design outside the values of the map adds no row.
      [0.777, 6],
    ]) {
      const params = [
        { ...GMID, value: g },
        { ...K, value: k },
      ];
      expect(drawn(map(scaled(checks, params)))).toEqual(drawn(base));
    }
  });

  it('has one more row through the design of the sheet, which leaves the other rows as they are', () => {
    for (const [k, g] of [
      [0.777, 13.37],
      [0.4013, 18.9],
    ]) {
      const m = map(withParams(scaled(checks), { k, gmid: g }));
      expect(rowAt(m, g)).toBeDefined();
      expect(m.rows.filter((r) => r.at !== g)).toEqual(base.rows);
      expect(m.best!.area!).toBeLessThanOrEqual(base.best!.area!);
    }
  });

  it('says on which side of an edge the design of the sheet is, where the edge is curved', () => {
    const target = 90;
    const doc = scaled([check('gain', 'Av', '>=', String(target))]);
    // Between the rows at 1.047 and 1.447 the edge is straight, and the gain itself is curved there.
    const k = 1.23;
    const exact = gmidFor(target, k * 1e-6);
    for (const [gmid, passing] of [
      [Number((exact * 1.002).toPrecision(5)), true],
      [Number((exact * 0.998).toPrecision(5)), false],
    ] as const) {
      const m = map(withParams(doc, { k, gmid }), ['k', 'gmid']);
      expect(passes(doc, { k, gmid })).toBe(passing);
      const row = rowAt(m, k);
      expect(gmid >= row.pieces[0].ends[0].at).toBe(passing);
      expect(m.typed?.room === undefined).toBe(!passing);
      if (passing) expect(m.typed!.room!).toBeGreaterThan(1);
    }
  });

  it('is every condition and every end of the operating range that the verdict checks', () => {
    const doc = amp(
      [check('gain', 'Av', '>=', '45'), check('swing', 'gmid', '<=', '18 - V_in')],
      [
        L_X,
        GMID,
        { name: 'V_in', owner: 'spec', value: 0, unit: 'V', operatingRange: { max: 1.5 } },
      ],
    );
    const [both] = groupDevices([demo(), demo('ss')]);
    const keys = [TT, { corner: 'ss', temp: 27 }];
    const m = choiceMap(['L_x', 'gmid'], doc, both, keys);
    const row = rowAt(m, nm(1000));
    expect(row.pieces[0].ends[1]).toMatchObject({
      at: 16.5,
      by: { id: 'swing', at: { key: TT, rangeEnd: 'V_in=hi' } },
    });
    // Without a list of conditions, all that the device has are checked.
    expect(choiceMap(['L_x', 'gmid'], doc, both)).toEqual(m);
    const { x, y } = m.best!;
    const runs = runConditions(
      withParams(doc, { L_x: x, gmid: y }),
      both,
      keys,
      () => undefined,
      TT,
    );
    for (const p of runs.flatMap((r) => r.points)) expect(p.verdict?.verdict).toBe('compliant');
  });

  it('is nothing on a sheet that is not well formed, and in a block that is not found', () => {
    const noAnswer = Array(withTyped(nm(400)).length).fill('no-answer');
    // The reader names both, and what it reads still goes to the map.
    const rowsOf = (file: unknown): readonly MapRow[] =>
      map(readSheet(file).lines!, ['gmid', 'L_x']).rows;
    const odd = { id: 'odd', kind: 'critical', lhs: 'Av', op: '=>', rhs: 1 };
    expect(rowsOf({ ...ampFile([]), checks: [odd] }).map((r) => r.none?.why)).toEqual(noAnswer);
    const withRef = (ref: string): readonly MapRow[] =>
      rowsOf({
        ...ampFile([]),
        blocks: [{ name: 'c', ref }],
        sheets: [{ name: 'leaf', sheet: { formatVersion: 3, title: 'leaf' } }],
      });
    expect(withRef('leaf').every((r) => r.pieces.length === 1)).toBe(true);
    expect(withRef('nope').map((r) => r.none?.why)).toEqual(noAnswer);
  });

  it('is nothing where an end of the operating range has no number', () => {
    const operatingRange = { min: 'nothing', max: 3 };
    const named = amp([], [L_X, GMID, { name: 'V_x', owner: 'spec', value: 2, operatingRange }]);
    const { rows } = map(named, ['gmid', 'L_x']);
    expect(rows.map((r) => r.none?.why)).toEqual(Array(rows.length).fill('no-answer'));
  });

  it('is the choice of the parent where a block has a length that was given to the search', () => {
    const gain = [check('gain', 'Av', '>=', '40')];
    const map = (d: LinedSheet): ChoiceMap => choiceMap(['gmid', 'L_x'], d, tt);
    const inside = (own: Partial<FileChoice>): MapRow[] => {
      const sheet = ampFile(gain, [{ ...L_X, ...own }, GMID]);
      const params = { L_x: 'L_x', gmid: 'gmid' };
      return [
        ...map(
          linesOfFile({
            ...ampFile([]),
            blocks: [{ name: 'c', ref: 'amp', params }],
            sheets: [{ name: 'amp', sheet }],
          }),
        ).rows,
      ];
    };
    const rows = inside({ value: 'find' });
    expect(rows.some((r) => r.pieces.length)).toBe(true);
    expect(rows).toEqual(inside({}));
    // The edges are those of the same requirement on the sheet itself.
    expect(rows.map(spans)).toEqual(map(amp(gain)).rows.map(spans));
  });
});

describe('the axes', () => {
  it('take any param with a range, also the target of a requirement', () => {
    const target: FileChoice = {
      name: 'Av_target',
      owner: 'choice',
      value: 40,
      range: { min: 20, max: 60 },
    };
    const doc = scaled([check('gain', 'Av', '>=', 'Av_target')], [K, GMID, target]);
    const m = map(doc, ['Av_target', 'k']);
    expect(m.x.searched).toMatchObject({ lo: 20, hi: 60, ends: ['range', 'range'] });
    for (const { at, pieces } of m.rows) {
      const exact = Math.max(kFor(at, 12), 0.15);
      expect(pieces[0].ends[0].at / exact).toBeGreaterThan(1 - 1e-9);
      expect(pieces[0].ends[0].at / exact).toBeLessThan(STEP);
    }
  });

  const empty = (doc: LinedSheet, second: string): void => {
    const m = map(doc, ['gmid', second]);
    expect(m.rows, second).toEqual([]);
    expect(m.y).toEqual({ name: second });
  };

  it('are empty where nothing gives a range, for the same param twice, and for an unknown name', () => {
    const doc = amp([], [L_X, GMID, { name: 'I_x', owner: 'choice', value: 1e-6, unit: 'A' }]);
    for (const second of ['I_x', 'gmid', 'nothing']) empty(doc, second);
  });

  it('are empty for a param that the tool finds', () => {
    const file = ampFile([], [L_X, GMID, { ...K, value: 'find' }]);
    empty(linesOfFile({ ...file, required: { 'k*2': 1 } }), 'k');
  });
});

describe('the designs of a map', () => {
  const doc = scaled([
    check('gain', 'Av', '>=', '45'),
    check('long', 'k', '<=', '1.2'),
    check('swing', 'gmid', '<=', '17'),
  ]);
  const m = map(doc);

  it('carry the gate area and the results of an ordinary run, or none where the run has none', () => {
    // After the equation come the values of the transistor.
    expect(m.results[0].name).toBe('Av');
    expect(m.results.slice(1).every((r) => r.name.startsWith('M1__'))).toBe(true);
    for (const p of m.pairs.slice(0, 12)) {
      const run = runSheet(withParams(doc, { gmid: p.x, k: p.y }), tt);
      expect(p.values[0]).toBe(run.values.Av);
      expect(p.area).toBe(areaOf(run));
      expect(p.state).toBe(run.verdict?.verdict === 'compliant' ? 'passes' : 'fails');
    }
    const clear = m.pairs.filter((p) => p.state === 'passes').map((p) => p.values[0]!);
    expect(m.results[0].span).toEqual([Math.min(...clear), Math.max(...clear)]);
  });

  it('give one value for a result that neither choice moves', () => {
    // The two choices cancel, but for the rounding of the arithmetic.
    const fixed = { name: 'fixed', expr: '1.1*(k*gmid)/gmid/k' };
    const d = scaledFile([check('size', 'k', '<=', '1')]);
    const { results } = map(linesOfFile({ ...d, equations: [...d.equations!, fixed] }));
    const [lo, hi] = results.find((r) => r.name === 'fixed')!.span!;
    expect(lo).toBeCloseTo(1.1, 9);
    expect(hi).toBe(lo);
  });

  it('name the smallest gate area that was found, within 1 % of the best of a fine grid', () => {
    let best = Infinity;
    for (let gmid = 8; gmid <= 17; gmid += 0.05) {
      const r = runSheet(withParams(doc, { gmid, k: kFor(45, gmid) * (1 + 1e-9) }), tt);
      if (r.verdict?.verdict === 'compliant') best = Math.min(best, areaOf(r));
    }
    expect(m.best!.area! / best).toBeLessThan(1.01);
    expect(m.best!.area! / best).toBeGreaterThan(0.99);
    expect(m.best!.by).toBeUndefined();
    // It lies on an edge, so it has no room.
    expect(m.best!.room).toBeCloseTo(1, 1);
  });

  it('name the least cost where it lies between two edges, with either choice along the rows', () => {
    // The two gm/ID add up to 27 at one current, so the gate area is smallest where they are equal, at 13.5.
    const size = { id: '20e-6*k', L: nm(500), region: 'none' } as const;
    const pairOf = (goal?: 'none', sum = 27, more: FileCheck[] = []): LinedSheet =>
      linesOfFile({
        ...{ formatVersion: 3, title: 'pair', params: [K, GMID] },
        checks: [check('size', 'k', '>=', '0.3'), ...more],
        imposed: { d: VDS, in1: 'find', in2: 'find' },
        transistors: [
          { ...wired('M1', 'n', 'd in1 gnd gnd'), ...size, gm_id: 'gmid' },
          { ...wired('M2', 'n', 'd in2 gnd gnd'), ...size, gm_id: `${sum} - gmid` },
        ],
        ...(goal ? { goal } : {}),
      });
    const pair = pairOf();
    const least = areaOf(runSheet(withParams(pair, { gmid: 13.5, k: 0.3 }), tt));
    for (const names of [
      ['gmid', 'k'],
      ['k', 'gmid'],
    ] as Names[]) {
      const { best, goal, x } = map(pair, names);
      expect(goal).toBe('current-area');
      expect(best!.area! / least).toBeLessThan(1.01);
      expect(best!.current! / (2 * 20e-6 * 0.3)).toBeCloseTo(1, 3);
      expect(Math.abs((x.name === 'gmid' ? best!.x : best!.y) - 13.5)).toBeLessThan(0.8);
    }
    const bestOf = (sheet: LinedSheet): number => map(sheet, ['k', 'gmid']).best!.y;
    // The two tried values beside the least cost, 12.5 and 14, cost the same.
    expect(Math.abs(bestOf(pairOf(undefined, 26.5)) - 13.25)).toBeLessThan(0.3);
    // A requirement that fails only between two tried values.
    const hole = check('hole', 'abs(gmid - 13.1)', '>=', '0.45');
    const beside = map(pairOf(undefined, 27, [hole]), ['k', 'gmid']).best!;
    expect(beside.by).toBeUndefined();
    expect(Math.abs(beside.y - 13.1)).toBeGreaterThan(0.45);
    const none = map(pairOf('none'));
    expect(none.goal).toBeUndefined();
    expect(none.best).toBeUndefined();
    expect(none.roomiest).toBeDefined();
  });

  it('name the one with the most room, whose four corners pass and which has more than the others', () => {
    const { x, y, room } = m.roomiest!;
    for (const gmid of [x / room!, x * room!])
      for (const k of [y / room!, y * room!]) expect(passes(doc, { gmid, k })).toBe(true);
    // With gm/ID up to 17 and `k` up to 1.2, one corner is on the edge of the gain.
    const more = room! * 1.03;
    expect(
      [x / more, x * more].every((gmid) =>
        [y / more, y * more].every((k) => passes(doc, { gmid, k })),
      ),
    ).toBe(false);
    expect(room!).toBeGreaterThan(m.typed?.room ?? 1);
  });

  it('name the room of the design that the sheet has, or what fails there', () => {
    const typed = (gmid: number, k: number): ChoiceMap['typed'] =>
      map(withParams(doc, { gmid, k })).typed;
    // From a gm/ID of 16, 17 is 6.25 % away, and nothing else is as near.
    expect(typed(16, 0.9)!.room).toBeCloseTo(17 / 16, 3);
    expect(typed(16, 0.3)).toMatchObject({ by: { id: 'gain' } });
    expect(typed(16, 0.3)!.room).toBeUndefined();
    // Outside the values of the map, its room is not known.
    const outside = typed(6, 1.2)!;
    expect(outside.x).toBe(6);
    expect(outside.room).toBeUndefined();
  });

  it('come with each row as it is done, and the two that need every row come last', () => {
    const seen: ChoiceMap[] = [];
    const last = choiceMap(['gmid', 'k'], doc, tt, undefined, undefined, undefined, {
      onRow: (r) => seen.push(r),
    });
    // The axes come first, before any row. The last row goes through the design of the sheet.
    expect(seen[0]).toMatchObject({ rows: [], rowsLeft: 10, x: { searched: { lo: 8, hi: 20 } } });
    expect(seen[1].rows.map((r) => r.at)).toEqual([12.5]);
    expect(seen[1].rowsLeft).toBe(9);
    const edges = seen.filter((s) => s.best);
    const rows = seen.slice(0, -edges.length);
    expect(rows.every((s) => !s.best && !s.roomiest)).toBe(true);
    expect(rows.map((s) => s.rows.length)).toEqual(rows.map((_, i) => i));
    expect(rows[rows.length - 1].rowsLeft).toBe(0);
    expect(last.rows.map((r) => r.at)).toEqual(rows[rows.length - 1].rows.map((r) => r.at));
    // What lies beyond the edges comes after all of them.
    expect(edges.map((s) => s.edgesLeft)).toEqual(edges.map((_, i) => edges.length - i));
    expect(edges.length).toBe(last.rows.length);
    expect(edges[0]).toMatchObject({ best: last.best, roomiest: last.roomiest });
    expect(last.edgesLeft).toBe(0);
  });
});

describe('two choices of a sheet file that have a range and no value', () => {
  it('have the same limits as with a value', () => {
    const ranged = { gmid: { min: 8, max: 20 }, k: { min: 1, max: 4 } };
    const of = (values: Record<string, number>): ChoiceMap => {
      const params = Object.entries(ranged).map(([name, range]) => ({
        ...{ name, owner: 'choice', range },
        ...(name in values ? { value: values[name] } : {}),
      }));
      const M1 = { name: 'M1', type: 'n', L: 5e-7, gm_id: 'gmid', vds: VDS, vsb: 0, id: 1e-5 };
      const checks = [{ id: 'c', kind: 'critical', lhs: 'k*gmid', op: '>=', rhs: 24 }];
      const file = { formatVersion: 3, title: 'two', params, transistors: [M1], checks };
      return choiceMap(['gmid', 'k'], readSheet(file).lines!, tt);
    };
    const [without, typed] = [of({}), of({ gmid: 12, k: 2 })];
    expect(without.rows.length).toBeGreaterThan(8);
    for (const row of without.rows) {
      const [[lo, hi]] = spans(row);
      expect(Math.abs(lo / (24 / row.at) - 1)).toBeLessThan(2e-3);
      expect(hi).toBe(4);
      if (typed.rows.some(({ at }) => at === row.at))
        expect(spans(rowAt(typed, row.at))).toEqual([[lo, hi]]);
    }
  });
});

describe('the gate area of a design', () => {
  it('counts each transistor of the circuit once for each place it stands in', () => {
    const doc = sheet('otas/five-transistor-ota.json');
    const res = runSheet(doc, table);
    const names = ['bias.ref', 'tail', 'in', 'inr', 'ld', 'ldr'];
    const all = names.reduce((sum, name) => {
      const { W, L } = block(res, name);
      return sum + W * L;
    }, 0);
    expect(gateArea(doc, res)! / all).toBeCloseTo(1, 12);
  });

  it('is not known where a transistor has no size', () => {
    const doc = sheet('otas/five-transistor-ota.json');
    // The tables hold no length of 1 m, so nothing sizes the load and the transistors that wait for it.
    const res = runSheet(withParams(doc, { L_ld: 1 }), table);
    expect(transistorAt(res, 'ld').sizing?.ok).not.toBe(true);
    expect(gateArea(doc, res)).toBeUndefined();
  });
});

describe('stretches of one row that go on in the next', () => {
  it('are those that overlap, and one that splits is cut in the middle of the gap', () => {
    expect(joined([[1, 4]], [[2, 6]])).toEqual([{ pieces: [0, 0], from: [1, 4], to: [2, 6] }]);
    expect(joined([[1, 4]], [[5, 6]])).toEqual([]);
    expect(
      joined(
        [[1, 9]],
        [
          [1, 3],
          [5, 9],
        ],
      ),
    ).toEqual([
      { pieces: [0, 0], from: [1, 4], to: [1, 3] },
      { pieces: [0, 1], from: [4, 9], to: [5, 9] },
    ]);
  });
});
