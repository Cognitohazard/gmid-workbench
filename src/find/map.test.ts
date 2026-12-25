// The map of two choices: where its rows end and what stops them, what it says of the designs that it
// names, and that a typed value decides none of it.
//
// The device is the demo model, whose intrinsic gain has a closed form: gm/gds = (gm/ID)·(VA + VDS)
// with VA = VA_PER_L·L. So every edge that a gain target draws over the length and gm/ID is known by
// hand. The other requirements are written on the two choices themselves.

import { describe, expect, it } from 'vitest';
import { groupDevices, runConditions } from '../corners';
import { generateDemoDevice, VA_PER_L } from '../demo';
import { lineText, resolvedSheet, runSheet, withParams } from '../sheet';
import type { SheetDoc, SheetResult } from '../sheet';
import { linesOfFile, m1Of, oneTransistor } from '../sheet/file/file.fixtures';
import { readSheet, type FileCheck, type FileParam, type FileSheet } from '../sheet/file';
import { REFS, sheet, table } from '../sheet/library.fixtures';
import type { LinedSheet } from '../sheet/lines';
import { olderForm } from '../sheet/lines.fixtures';
import type { DeviceTable } from '../types';
import { choiceMap, gateArea, joined, readsOn, type ChoiceMap, type MapRow, type Span } from '.';
import { ClearPart } from './room';

/** A length in nanometres. */
const nm = (l: number): number => Number((l * 1e-9).toPrecision(12));
const VDS = 0.5;
const GRID = nm(5);
const LENGTHS = [150, 180, 250, 350, 500, 700, 1000, 2000].map(nm);
const demo = (corner = 'tt'): DeviceTable => {
  const t = generateDemoDevice({ lengths: LENGTHS, vds: { min: 0, max: 1, step: 0.5 } });
  return {
    ...t,
    id: { device: t.id.device, condition: { corner, temp: 27 } },
    meta: { ...t.meta, drawingGrid: GRID },
  };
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
/** The same transistor in the older form, with the keys of `over`. */
const older = (over: Partial<SheetDoc> = {}): SheetDoc =>
  olderForm({
    formatVersion: 2,
    nodes: 'none',
    title: 'amp',
    params: [
      { name: 'L_x', value: nm(400), unit: 'm', role: 'choice' },
      { name: 'gmid', value: 12, unit: '1/V', role: 'choice', range: { min: 8, max: 20 } },
    ],
    givens: { gm_id: 'gmid', id: '20u', L: 'L_x', vds: String(VDS), region: 'none' },
    equations: [{ name: 'Av', expr: 'gm/gds' }],
    checks: [],
    ...over,
  });
/** The gate area of M1. */
const areaOf = (res: SheetResult): number => {
  const { W, L } = m1Of(res).sizing!;
  return W * L;
};
/** The length at which the gain is `target` at a gm/ID. */
const lengthFor = (target: number, gmid: number): number => (target / gmid - VDS) / VA_PER_L;

const map = (doc: SheetDoc | LinedSheet, names: [string, string] = ['gmid', 'L_x']): ChoiceMap =>
  choiceMap(names, doc, tt);
const spans = (r: MapRow): Span[] => r.pieces.map(({ ends: [lo, hi] }) => [lo.at, hi.at]);
const at = (m: ChoiceMap, x: number): MapRow => m.rows.find((r) => Math.abs(r.x / x - 1) < 1e-9)!;
/** The verdict of an ordinary run of the design at two values. */
const passes = (doc: LinedSheet, values: Record<string, number>): boolean =>
  runSheet(withParams(doc, values), tt).verdict?.verdict === 'feasible';

describe('the rows of a map', () => {
  const TARGET = 45.3;
  const doc = amp([
    check('gain', 'Av', '>=', String(TARGET)),
    check('long', 'L_x', '<=', '1.234u'),
  ]);
  const m = map(doc);

  it('are the values that the feasible range of the first choice tries, over what both can take', () => {
    expect(m.x.searched).toMatchObject({ lo: 8, hi: 20, scale: 'linear' });
    expect(m.y.searched).toMatchObject({ lo: nm(150), hi: nm(2000), scale: 'log' });
    for (const x of [8, 9.5, 11, 12.5, 14, 15.5, 17, 18.5, 20])
      expect(at(m, x), `${x}`).toBeDefined();
    expect(m.rowsLeft).toBe(0);
  });

  it('end where a requirement just holds, and name what fails one step beyond', () => {
    for (const row of m.rows) {
      const [{ ends }] = row.pieces;
      const exact = lengthFor(TARGET, row.x);
      // The gain is read between the stored points, which moves the edge by less than one step.
      expect(ends[0].at, `${row.x}`).toBeGreaterThan(exact - GRID);
      expect(ends[0].at).toBeLessThan(exact + 2 * GRID);
      expect(ends[0].by).toEqual({ id: 'gain', at: { key: TT } });
      expect(ends[0].beyond).toBeCloseTo(ends[0].at - GRID, 12);
      expect(ends[1].at).toBeCloseTo(nm(1230), 12);
      expect(ends[1].by?.id).toBe('long');
    }
  });

  it('end without a requirement at the end of the range', () => {
    const free = map(amp([check('gain', 'Av', '>=', String(TARGET))]));
    for (const { pieces } of free.rows) {
      expect(pieces[0].ends[1]).toEqual({ at: nm(2000) });
      expect(pieces[0].sides).toEqual([undefined, undefined]);
    }
  });

  it('agree with a grid of complete designs', () => {
    const clear = new ClearPart(
      m.rows.map((r) => ({ x: r.x, pieces: spans(r) })),
      readsOn('linear'),
      readsOn('log'),
    );
    for (let i = 0; i <= 12; i++)
      for (let k = 0; k <= 12; k++) {
        const [gmid, L] = [8.5 + (i * 11) / 12, nm(150) * (2000 / 150) ** ((k + 0.5) / 13)];
        const edge = Math.abs(L / lengthFor(TARGET, gmid) - 1);
        // The edge is straight between two rows on the scale of the map, and curved in fact.
        if (edge < 0.02) continue;
        const inside = clear.around(gmid, L) > 1;
        expect(inside, `${gmid} ${L}`).toBe(passes(doc, { gmid, L_x: L }));
      }
  });

  it('are closer together where the clear part begins, down to 1 % or one step of the grid', () => {
    const cut = amp([
      check('gain', 'Av', '>=', String(TARGET)),
      check('bias', 'gmid', '>=', '10.3'),
      check('swing', 'gmid', '<=', '16'),
    ]);
    const { rows } = map(cut);
    const clear = rows.filter((r) => r.pieces.length);
    const [first, last] = [clear[0], clear[clear.length - 1]];
    expect(first.x).toBeGreaterThanOrEqual(10.3);
    expect(first.x).toBeLessThan(10.3 * 1.01);
    expect(first.pieces[0].sides[0]?.by?.id).toBe('bias');
    expect(first.pieces[0].sides[0]!.beyond).toBeLessThan(10.3);
    expect(last.x).toBeGreaterThan(16 / 1.01);
    expect(last.pieces[0].sides[1]?.by?.id).toBe('swing');
    const turned = map(cut, ['L_x', 'gmid']).rows.filter((r) => r.pieces.length);
    // The shortest length that the gain allows is the one at gm/ID of 16.
    const exact = lengthFor(TARGET, 16);
    expect(turned[0].x - exact).toBeGreaterThanOrEqual(-1e-12);
    expect(turned[0].x - exact).toBeLessThan(GRID * 1.001);
    expect(turned[0].pieces[0].sides[0]?.by?.id).toBe('gain');
  });

  it('have a piece on each side of a value that fails between two that pass', () => {
    // A hole from 0.4 to 0.6 µm, only where gm/ID is above 14.
    const dip = check('dip', '(L_x - 0.4u)*(L_x - 0.6u)*1e12 + max(0, 14 - gmid)', '>=', '0');
    const { rows } = map(amp([dip]));
    const [below, above] = [rows.filter((r) => r.x < 13.9), rows.filter((r) => r.x > 14.01)];
    for (const r of below) expect(spans(r)).toEqual([[nm(150), nm(2000)]]);
    for (const r of above) {
      expect(r.pieces).toHaveLength(2);
      expect(r.pieces[0].ends[1].by?.id).toBe('dip');
      expect(r.pieces[1].ends[0].by?.id).toBe('dip');
    }
    expect(spans(at({ rows } as ChoiceMap, 20))[0][1]).toBeCloseTo(nm(400), 12);
    expect(spans(at({ rows } as ChoiceMap, 20))[1][0]).toBeCloseTo(nm(600), 12);
  });

  it('say why no value passes, where none does', () => {
    const cross = map(
      amp([check('gain', 'Av', '>=', String(TARGET)), check('long', 'L_x', '<=', '0.3u')]),
    );
    // The gain needs 1.0325 µm at a gm/ID of 8.
    expect(at(cross, 8).none).toMatchObject({
      why: 'conflict',
      near: { id: 'gain', from: expect.closeTo(nm(1035), 12) },
      far: { id: 'long', to: expect.closeTo(nm(300), 12) },
    });
    const never = map(amp([check('gain', 'Av', '>=', '1e6')]));
    // Nine values that are always tried, and the design of the sheet.
    expect(never.rows.map((r) => r.none?.why)).toEqual(Array(10).fill('never'));
    expect(never.smallest).toBeUndefined();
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
    const equal = { ...check('match', 'L_x', '==', '1u'), tolPct: 1 };
    const { rows } = map(amp([equal]));
    for (const row of rows) expect(spans(row)).toEqual([[nm(990), nm(1010)]]);
  });
});

describe('what decides a map', () => {
  const checks = [
    check('gain', 'Av', '>=', '45'),
    check('long', 'L_x', '<=', '1.2u'),
    check('swing', 'gmid*L_x', '<=', '14u'),
  ];
  const drawn = ({ typed: _typed, pairs: _pairs, ...m }: ChoiceMap) => m;
  const base = map(amp(checks, [L_X, { ...GMID, value: 11 }]));

  it('is no typed value of the two choices, and not the order of the entries', () => {
    for (const [l, g] of [
      [nm(150), 8],
      [nm(2000), 20],
      // A design outside the values of the map adds no row.
      [nm(777), 6],
    ]) {
      const params = [
        { ...GMID, value: g },
        { ...L_X, value: l },
      ];
      expect(drawn(map(amp(checks, params)))).toEqual(drawn(base));
    }
  });

  it('has one more row through the design of the sheet, which leaves the other rows as they are', () => {
    for (const [l, g] of [
      [nm(777), 13.37],
      [nm(401.3), 18.9],
    ]) {
      const m = map(withParams(amp(checks), { L_x: l, gmid: g }));
      expect(at(m, g)).toBeDefined();
      expect(m.rows.filter((r) => r.x !== g)).toEqual(base.rows);
      expect(m.smallest!.area!).toBeLessThanOrEqual(base.smallest!.area!);
    }
  });

  it('says on which side of an edge the design of the sheet is, where the edge is curved', () => {
    const target = 90;
    const doc = amp([check('gain', 'Av', '>=', String(target))]);
    // The table holds no length from 1 to 2 µm. At 1.503 µm the gain needs a gm/ID of 11.22, and the
    // straight edge between the rows of those two lengths is at 11.8.
    for (const [L_x, gmid, passing] of [
      [nm(1503), 11.5, true],
      [nm(1503), 11, false],
    ] as const) {
      const m = map(withParams(doc, { L_x, gmid }), ['L_x', 'gmid']);
      expect(passes(doc, { L_x, gmid })).toBe(passing);
      const row = at(m, L_x);
      expect(gmid >= row.pieces[0].ends[0].at).toBe(passing);
      expect(m.typed?.room === undefined).toBe(!passing);
      if (passing) expect(m.typed!.room!).toBeGreaterThan(1.01);
      // Each row but this one is a length that the drawing grid has.
      for (const { x } of m.rows)
        if (x !== L_x) expect(Math.abs(x / GRID - Math.round(x / GRID))).toBeLessThan(1e-6);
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
    const row = at(m, nm(1000));
    expect(row.pieces[0].ends[1]).toMatchObject({
      at: 16.5,
      by: { id: 'swing', at: { key: TT, rangeEnd: 'V_in=hi' } },
    });
    // Without a list of conditions, all that the device has are checked.
    expect(choiceMap(['L_x', 'gmid'], doc, both)).toEqual(m);
    const { x, y } = m.smallest!;
    const runs = runConditions(
      withParams(doc, { L_x: x, gmid: y }),
      both,
      keys,
      () => undefined,
      undefined,
      TT,
    );
    for (const p of runs.flatMap((r) => r.points))
      expect(['feasible', 'compliant']).toContain(p.verdict?.verdict);
  });

  it('is nothing on a sheet that is not well formed, and in a block that is not found', () => {
    const noAnswer = Array(10).fill('no-answer');
    // The reader names both, and what it reads still goes to the map.
    const rowsOf = (file: unknown): readonly MapRow[] => map(readSheet(file).lines!).rows;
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

  it('is nothing where an end of the operating range has a name that is not allowed', () => {
    const named = older({ operatingRange: [{ name: 'bad@name', set: { gmid: '10' } }] });
    expect(map(named).rows.map((r) => r.none?.why)).toEqual(Array(10).fill('no-answer'));
  });

  it('is the choice of the parent where a block has a length that was given to the search', () => {
    const gain = [check('gain', 'Av', '>=', '40')];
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
    const doc = amp([check('gain', 'Av', '>=', 'Av_target')], [L_X, GMID, target]);
    const m = map(doc, ['Av_target', 'L_x']);
    expect(m.x.searched).toMatchObject({ lo: 20, hi: 60, ends: ['range', 'range'] });
    for (const { x, pieces } of m.rows) {
      const exact = Math.max(lengthFor(x, 12), nm(150));
      expect(pieces[0].ends[0].at - exact).toBeGreaterThan(-1e-12);
      expect(pieces[0].ends[0].at - exact).toBeLessThan(GRID * 1.001);
    }
  });

  const empty = (doc: SheetDoc | LinedSheet, second: string): void => {
    const m = map(doc, ['gmid', second]);
    expect(m.rows, second).toEqual([]);
    expect(m.y).toEqual({ name: second });
  };

  it('are empty where nothing gives a range, for the same param twice, and for an unknown name', () => {
    const doc = amp([], [L_X, GMID, { name: 'I_x', owner: 'choice', value: 1e-6, unit: 'A' }]);
    for (const second of ['I_x', 'gmid', 'nothing']) empty(doc, second);
  });

  it('are empty for a param that an equation gives', () => {
    const doc = older();
    doc.params.push({ name: 'k', value: 1, min: 0, max: 2, role: 'choice', solveFor: 'Av' });
    empty(doc, 'k');
  });
});

describe('the designs of a map', () => {
  const doc = amp([
    check('gain', 'Av', '>=', '45'),
    check('long', 'L_x', '<=', '1.2u'),
    check('swing', 'gmid', '<=', '17'),
  ]);
  const m = map(doc);

  it('carry the gate area and the results of an ordinary run, or none where the run has none', () => {
    // After the equation come the values of the transistor.
    expect(m.results[0].name).toBe('Av');
    expect(m.results.slice(1).every((r) => r.name.startsWith('M1__'))).toBe(true);
    for (const p of m.pairs.slice(0, 12)) {
      const run = runSheet(withParams(doc, { gmid: p.x, L_x: p.y }), tt);
      expect(p.values[0]).toBe(run.values.Av);
      expect(p.area).toBe(areaOf(run));
      expect(p.state).toBe(run.verdict?.verdict === 'feasible' ? 'passes' : 'fails');
    }
    const clear = m.pairs.filter((p) => p.state === 'passes').map((p) => p.values[0]!);
    expect(m.results[0].span).toEqual([Math.min(...clear), Math.max(...clear)]);
  });

  it('give one value for a result that neither choice moves', () => {
    // The two choices cancel, but for the rounding of the arithmetic.
    const fixed = { name: 'fixed', expr: '1.1*(L_x*gmid)/gmid/L_x' };
    const d = ampFile([check('size', 'L_x', '<=', '1u')]);
    const { results } = map(linesOfFile({ ...d, equations: [...d.equations!, fixed] }));
    const [lo, hi] = results.find((r) => r.name === 'fixed')!.span!;
    expect(lo).toBeCloseTo(1.1, 9);
    expect(hi).toBe(lo);
  });

  it('name the smallest gate area that was found, within 1 % of the best of a fine grid', () => {
    let best = Infinity;
    for (let gmid = 8; gmid <= 17; gmid += 0.05) {
      const L = Math.ceil(lengthFor(45, gmid) / GRID - 1e-9) * GRID;
      const r = runSheet(withParams(doc, { gmid, L_x: L }), tt);
      if (r.verdict?.verdict === 'feasible') best = Math.min(best, areaOf(r));
    }
    expect(m.smallest!.area! / best).toBeLessThan(1.01);
    expect(m.smallest!.area! / best).toBeGreaterThan(0.99);
    expect(m.smallest!.by).toBeUndefined();
    // It lies on an edge, so it has no room.
    expect(m.smallest!.room).toBeCloseTo(1, 1);
  });

  it('name the one with the most room, whose four corners pass and which has more than the others', () => {
    const { x, y, room } = m.roomiest!;
    for (const gmid of [x / room!, x * room!])
      for (const L_x of [y / room!, y * room!]) expect(passes(doc, { gmid, L_x })).toBe(true);
    // With gm/ID up to 17 and the length up to 1.2 µm, one corner is on the edge of the gain.
    const more = room! * 1.03;
    expect(
      [x / more, x * more].every((gmid) =>
        [y / more, y * more].every((L_x) => passes(doc, { gmid, L_x })),
      ),
    ).toBe(false);
    expect(room!).toBeGreaterThan(m.typed?.room ?? 1);
  });

  it('name the room of the design that the sheet has, or what fails there', () => {
    const typed = (gmid: number, L_x: number): ChoiceMap['typed'] =>
      map(withParams(doc, { gmid, L_x })).typed;
    // From a gm/ID of 16, 17 is 6.25 % away, and nothing else is as near.
    expect(typed(16, nm(900))!.room).toBeCloseTo(17 / 16, 3);
    expect(typed(16, nm(300))).toMatchObject({ by: { id: 'gain' } });
    expect(typed(16, nm(300))!.room).toBeUndefined();
    // Outside the values of the map, its room is not known.
    const outside = typed(6, nm(1200))!;
    expect(outside.x).toBe(6);
    expect(outside.room).toBeUndefined();
  });

  it('come with each row as it is done, and the two that need every row come last', () => {
    const seen: ChoiceMap[] = [];
    const last = choiceMap(['gmid', 'L_x'], doc, tt, undefined, undefined, undefined, undefined, {
      onRow: (r) => seen.push(r),
    });
    // The axes come first, before any row. The last row goes through the design of the sheet.
    expect(seen[0]).toMatchObject({ rows: [], rowsLeft: 10, x: { searched: { lo: 8, hi: 20 } } });
    expect(seen[1].rows.map((r) => r.x)).toEqual([12.5]);
    expect(seen[1].rowsLeft).toBe(9);
    expect(seen.every((s) => !s.smallest && !s.roomiest)).toBe(true);
    expect(seen.map((s) => s.rows.length)).toEqual(seen.map((_, i) => i));
    expect(seen[seen.length - 1].rowsLeft).toBe(0);
    expect(last.rows.map((r) => r.x)).toEqual(seen[seen.length - 1].rows.map((r) => r.x));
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
      expect(Math.abs(lo / (24 / row.x) - 1)).toBeLessThan(2e-3);
      expect(hi).toBe(4);
      if (typed.rows.some(({ x }) => x === row.x))
        expect(spans(at(typed, row.x))).toEqual([[lo, hi]]);
    }
  });
});

describe('the gate area of a design', () => {
  it('counts each transistor of the circuit once for each place it stands in', () => {
    const { doc } = resolvedSheet(sheet('otas/five-transistor-ota.json'), REFS);
    const res = runSheet(doc, table);
    const area = (name: string): number => {
      const { W, L } = res.blocks!.find((b) => b.name === name)!.sizing!;
      return W * L;
    };
    const { blocks } = doc;
    const all = blocks!.reduce(
      (sum, b) => sum + area(b.name) * (Array.isArray(b.nodes) ? b.nodes.length : 1),
      0,
    );
    expect(gateArea(doc, res)! / all).toBeCloseTo(1, 12);
  });

  it('counts the transistor of the sheet itself as often as its nodes are written', () => {
    const one = older();
    const nodes = { d: 'out', g: 'in', s: 'gnd', b: 'gnd' };
    const pair: SheetDoc = { ...one, nodes: [nodes, { ...nodes, d: 'out2' }] };
    const res = runSheet(one, tt);
    expect(gateArea(pair, res)! / gateArea(one, res)!).toBeCloseTo(2, 12);
    expect(gateArea(older(), { ...res, sizing: undefined })).toBeUndefined();
  });

  it('is not known where a transistor has no size', () => {
    const file = sheet('otas/five-transistor-ota.json');
    const { doc } = resolvedSheet(file, REFS);
    // The tables hold no length of 1 m, so nothing sizes the load and the transistors that wait for it.
    const res = runSheet(withParams(doc, { L_ld: 1 }), table);
    expect(res.blocks!.filter((b) => b.sizing?.ok).map((b) => b.name)).toEqual(['bias']);
    expect(gateArea(doc, res)).toBeUndefined();
    // The transistors of a block whose sheet is not there are not known either.
    expect(gateArea(file, runSheet(doc, table))).toBeUndefined();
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
