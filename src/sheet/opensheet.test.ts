// A sheet with typed values open, against the calculation of the sheet: each expression at the numbers of a design, and
// each slope against a small step of an open value.

import { describe, expect, it } from 'vitest';
import { scaleQuantities } from '../demo';
import { besideOf } from './beside';
import type { Pass, Trial } from './calculate';
import type { Circuit } from './circuit';
import { countedAs } from './conditions';
import { solveSheet } from './eval';
import type { FileSheet } from './file';
import { amplifier, linesOfFile, reversed } from './file/file.fixtures';
import { measuresOf } from './goal';
import { linesHeld } from './held';
import { loadLibrary, table, wholeFile } from './library.fixtures';
import type { LinedSheet } from './lines';
import { openSheet, type OpenSheet, type Sloped } from './opensheet';
import { readerOf, requirementsIn } from './requirements.fixtures';
import { designPointOf, numbersApart, numbersHeld, sizedDesign } from './sized';
import type { Range } from './span';
import { slopesOf } from './step';
import { rangePoints, withoutRange, withParams, type RangePoint } from './types';
import type { SaidAt } from './unknowns';

/** The typed values of a sheet that are no lengths and no targets, and that give no node its voltage, each with a wide
 *  range. */
function openedIn({ top: { at }, tree }: Circuit): ReadonlyMap<string, Range> {
  const { params, elements = [], levels = {} } = at as LinedSheet;
  const volts = [
    ...elements.filter(({ kind }) => kind === 'V').map(({ value }) => String(value)),
    ...Object.values(levels as Record<string, string>),
  ].flatMap((expr) => [...tree.reads(expr, '').ids]);
  const isOpened = ({ name, value, unit, role, open, expr }: LinedSheet['params'][number]) =>
    ![open, expr].some((x) => x !== undefined) &&
    role !== 'spec' &&
    value > 0 &&
    (unit !== 'm' || name.endsWith('W')) &&
    !name.endsWith('__L') &&
    !volts.includes(`p:${name}`);
  return new Map(
    params.filter(isOpened).map(({ name, value }) => [`p:${name}`, [value / 1e3, value * 1e3]]),
  );
}

/** Everything that a design has to meet and what its goal makes small, as expressions. */
const saidIn = (pass: Pass, doc: LinedSheet): SaidAt[] => {
  const { tree } = pass.of.circuit;
  return [
    ...requirementsIn(pass)
      .flatMap(({ left, right }) => [left, right])
      .map(({ expr, at, binds }) => ({ expr, at, binds: binds ?? tree.reads(expr, at).binds })),
    ...Object.values(measuresOf(doc)).map((measure) => ({ ...measure, at: '' })),
  ];
};

const written = (made: ReturnType<typeof openSheet>): OpenSheet => {
  if ('why' in made) throw new Error(made.why);
  return made;
};

/** What a small step of each open value changes, as a part of this value. */
const STEP = 1e-5;

/** A sheet with open values at a finished design of it, while its equations go on to hold. */
function openedAt(pass: Pass, said: readonly SaidAt[], opened: ReadonlyMap<string, Range>) {
  const { circuit } = pass.of;
  const numberOf = pass.of.numbersIn(pass);
  const sheet = written(openSheet(circuit, said, opened));
  expect(sheet.values.slice(0, opened.size)).toEqual([...opened.keys()]);
  const place = sheet.placeOf(numberOf)!;
  const misses = sheet.missesAt(place)!;
  const given = misses.map((_, i) => opened.size + i);
  const slopes = given.length
    ? slopesOf(misses.map((m) => given.map((i) => m.slopes[i])))
    : undefined;
  const movesFor = slopes?.movesFor ?? (() => []);
  const moves = [...opened.keys()].map((id, i) => {
    const step = sheet.placeOf((x) => numberOf(x)! * (x === id ? 1 + STEP : 1))!;
    return { i, size: (step[i] - place[i]) / STEP, by: movesFor(misses.map((m) => m.slopes[i])) };
  });
  return {
    missed: misses.flatMap(({ value }, i) =>
      Math.abs(value) < 1e-9 ? [] : [`${sheet.values[given[i]]} misses ${value}`],
    ),
    read: sheet.expressionsAt(place),
    /** By how much an expression changes with the whole of each open value. */
    along: ({ slopes: own }: Sloped): number[] =>
      moves.map(({ i, size, by }) => size * by.reduce((s, x, j) => s + x * own[given[j]], own[i])),
    /** The calculation where some values have other numbers, and each equation holds again. */
    movedTo: (typed: Trial): Pass => {
      const to = sheet.placeOf((id) => typed[id.slice('p:'.length)] ?? numberOf(id))!;
      for (let steps = 0; steps < 6; steps++)
        movesFor(sheet.missesAt(to)!.map(({ value }) => value)).forEach((by, i) => {
          to[given[i]] += by;
        });
      const trial = Object.entries(pass.trial).map(([name, v]) => [
        name,
        sheet.valueAt(countedAs(circuit, name), to) ?? v,
      ]);
      return pass.of.run(Object.fromEntries(trial), pass, typed);
    },
  };
}

/** Whether a change agrees with those of a small step up and down. A table bends at each of its points, and the slope is
 *  then that on one side. `most` is the size of what the change adds up. */
const isBetween = (change: number, [up, down]: readonly number[], most: number): boolean => {
  const margin = 1e-3 * Math.max(Math.abs(up), Math.abs(down), most);
  return change >= Math.min(up, down) - margin && change <= Math.max(up, down) + margin;
};

/** Compares a sheet with open values with a finished design of it, and gives what differs. */
function differences({ pass, doc }: { readonly pass: Pass; readonly doc: LinedSheet }): string[] {
  const [opened, said] = [openedIn(pass.of.circuit), saidIn(pass, doc)];
  const { missed, read, along, movedTo } = openedAt(pass, said, opened);
  const out = [...missed];
  const own = readerOf(pass);
  const known = said.flatMap((one): { one: SaidAt; changes: number[]; value: number }[] => {
    const [at, value] = [read(one), own(one)];
    if (value === undefined) return [];
    if ('why' in at) out.push(at.why);
    else if (Math.abs(at.value - value) > 1e-9 * Math.abs(value) + 1e-12)
      out.push(`${one.at}${one.expr} is ${at.value} in place of ${value}`);
    return 'why' in at ? [] : [{ one, changes: along(at), value }];
  });
  for (const [i, id] of [...opened.keys()].entries()) {
    const x = pass.of.numbersIn(pass)(id)!;
    const [above, below] = [1 + STEP, 1 - STEP].map((by) =>
      readerOf(movedTo({ [id.slice('p:'.length)]: x * by })),
    );
    for (const { one, changes, value } of known) {
      const sides = [above(one)! - value, value - below(one)!].map((by) => by / STEP);
      if (!isBetween(changes[i], sides, 0.01 * Math.abs(value)))
        out.push(
          `${one.at}${one.expr} along ${id}: ${changes[i]} in place of ${sides.join(' or ')}`,
        );
    }
  }
  return out;
}

/** The finished design that a sheet has on a table, with more exact values than a search leaves. */
function finished(doc: LinedSheet, ...on: Tail<Parameters<typeof solveSheet>>) {
  const { solution } = solveSheet(doc, ...on);
  // A sheet without a search has nothing to make more exact.
  return { doc, pass: besideOf(solution!)?.({}) ?? solution!.report.pass };
}
type Tail<T> = T extends [unknown, ...infer R] ? R : never;

describe('a library sheet with its typed values open', () => {
  it.each(loadLibrary())('has the numbers and the slopes of its design: $file', ({ doc }) => {
    expect(differences(finished(doc, table, undefined, {}))).toEqual([]);
  });

  it.each(loadLibrary())('has them in any order of its entries: $file', ({ file }) => {
    const other = linesOfFile(reversed(wholeFile(file.replace('.json', ''))));
    expect(differences(finished(other, table, undefined, {}))).toEqual([]);
  });

  it.each(loadLibrary())('has them with its widths open, on another table: $file', ({ doc }) => {
    const { pass } = finished(withoutRange(doc), table, undefined, {});
    for (const end of [undefined, ...rangePoints(doc)])
      expect(differences(heldAt(doc, pass, end)), end?.name).toEqual([]);
  });
});

/** The same circuit where every transistor carries less current and has another gm/ID. */
const slow = scaleQuantities(table, { id: 0.8, gm: 0.85, gds: 0.8 });

/** The lines that a design has at its own point or at an end of its operating range, with its sizes. */
function linesFrom(doc: LinedSheet, pass: Pass, end?: RangePoint): LinedSheet {
  const at = designPointOf(pass);
  const { doc: held, unrecorded } = sizedDesign(doc, at, { ownNames: true });
  expect(unrecorded).toEqual([]);
  return linesHeld(held, at, end)!;
}
const heldAt = (...of: Parameters<typeof linesFrom>) =>
  finished(linesFrom(...of), slow, undefined, { cornerCheck: true });

/** Compares what the choices of a sized design change at another point, through the sizes that follow from them, with the
 *  designs beside it at that point. */
function differencesAt(doc: LinedSheet, pass: Pass, end?: RangePoint): string[] {
  const { circuit } = pass.of;
  const opened = openedIn(circuit);
  const held = heldAt(doc, pass, end);
  const saidOf = new Map(
    [...numbersHeld(held.doc)].flatMap(([id, side]): [string, SaidAt][] => {
      if ('why' in side) throw new Error(side.why);
      if (side.expr.endsWith('__L')) return [];
      return [[id, { ...side, binds: circuit.tree.reads(side.expr, side.at).binds }]];
    }),
  );
  const design = openedAt(pass, [...saidOf.values()], opened);

  // The choices that the held lines read themselves, and the numbers that follow from the choices.
  const numberOf = held.pass.of.numbersIn(held.pass);
  const moving = [...opened.keys(), ...saidOf.keys()].filter((id) => numberOf(id) !== undefined);
  const wide = (x: number): Range => (x < 0 ? [x * 1e3, x / 1e3] : [x / 1e3, x * 1e3]);
  const out: string[] = [];
  const changes = moving.map((id) => {
    const said = saidOf.get(id);
    if (!said) return [...opened.keys()].map((own) => (own === id ? 1 : 0));
    const [at, x] = [design.read(said), numberOf(id)!];
    if ('why' in at) return [out.push(at.why)];
    if (Math.abs(at.value / x - 1) > 1e-9) out.push(`${id} is ${at.value} in place of ${x}`);
    return design.along(at).map((by) => by / x);
  });
  const said = saidIn(held.pass, held.doc);
  const there = openedAt(held.pass, said, new Map(moving.map((id) => [id, wide(numberOf(id)!)])));
  out.push(...there.missed);
  if (out.length) return out;

  const own = readerOf(held.pass);
  for (const [i, id] of [...opened.keys()].entries()) {
    const x = pass.of.numbersIn(pass)(id)!;
    const [above, below] = [1 + STEP, 1 - STEP].map((by) => {
      const typed = { [id.slice('p:'.length)]: x * by };
      const beside = linesFrom(withParams(doc, typed), design.movedTo(typed), end);
      return readerOf(there.movedTo(numbersApart(beside, held.doc)));
    });
    for (const one of said) {
      const [at, value] = [there.read(one), own(one)];
      if ('why' in at || value === undefined) continue;
      const parts = there.along(at).map((by, j) => by * changes[j][i]);
      const change = parts.reduce((sum, by) => sum + by, 0);
      const sides = [above(one)! - value, value - below(one)!].map((by) => by / STEP);
      if (!isBetween(change, sides, Math.max(0.01 * Math.abs(value), ...parts.map(Math.abs))))
        out.push(`${one.at}${one.expr} along ${id}: ${change} in place of ${sides.join(' or ')}`);
    }
  }
  return out;
}

describe('a sized design at other points', () => {
  it.each(loadLibrary())('moves with the choices of its design point: $file', ({ doc }) => {
    const { pass } = finished(withoutRange(doc), table, undefined, {});
    for (const end of [undefined, ...rangePoints(doc)])
      expect(differencesAt(doc, pass, end), end?.name).toEqual([]);
  });

  const line = (name: string, states: object) => ({
    ...{ name, type: 'n', d: 'out', g: `in${name}`, s: 'gnd', b: 'gnd', L: 5e-7, ...states },
  });
  const choice = (name: string, value: number, unit?: string) => ({
    ...{ name, owner: 'choice', value, unit },
  });
  const out = {
    ...{ name: 'V_out', owner: 'spec', value: 0.9, unit: 'V' },
    operatingRange: { min: 0.6, max: 1.2 },
  };
  /** The design of a sheet with an output voltage, compared at another corner and at each end of its range. */
  const everywhere = (sheet: object) => {
    const file = { formatVersion: 3, title: 'test', ...sheet } as unknown as FileSheet;
    const doc = linesOfFile(file);
    const { pass } = finished(withoutRange(doc), table, undefined, {});
    const ends = rangePoints(doc);
    expect(ends).toHaveLength(2);
    return {
      ...{ doc, pass },
      held: [...numbersHeld(linesFrom(doc, pass)).values()].map((n) =>
        'expr' in n ? n.expr : n.why,
      ),
      wrong: [undefined, ...ends].flatMap((end) => differencesAt(doc, pass, end)),
    };
  };

  it('moves with each of two choices that have the same number', () => {
    const { doc, pass, held, wrong } = everywhere({
      params: [out, choice('gm1', 2e-4, 'S'), choice('gm2', 2e-4, 'S')],
      imposed: { out: 'V_out', inM1: 'find', inM2: 'find' },
      transistors: [line('M1', { gm: 'gm1', gm_id: 12 }), line('M2', { gm: 'gm2', gm_id: 12 })],
      checks: [{ id: 'ratio', kind: 'critical', lhs: 'M1.gm/M2.gm', op: '>=', rhs: 0.5 }],
    });
    expect(held).toEqual(expect.arrayContaining(['M1__W', 'M2__W', 'M1__id', 'M2__id']));
    expect(wrong).toEqual([]);
    // Without names of their own, the two currents share one, and this is said.
    const shared = [...numbersHeld(sizedDesign(doc, designPointOf(pass)).doc).values()];
    expect(shared).toContainEqual({ why: 'M1__id and M2__id share one number' });
  });

  it('moves with a width that several widths follow from', () => {
    const { held, wrong } = everywhere({
      params: [out, choice('W1', 1e-5, 'm'), choice('k', 3)],
      imposed: { out: 'V_out', inM1: 0.7, inM2: 0.7 },
      transistors: [line('M1', { W: 'W1' }), line('M2', { W: 'k*M1.W' })],
      checks: [{ id: 'gm', kind: 'critical', lhs: 'M1.gm + M2.gm', op: '>=', rhs: 1e-5 }],
    });
    expect(held).toEqual(expect.arrayContaining(['M1__W', 'M2__W']));
    expect(wrong).toEqual([]);
  });

  it('moves with the ratio of a mirror in a block', () => {
    const { held, wrong } = everywhere({
      params: [out, choice('I', 2e-5, 'A'), choice('ratio', 3)],
      imposed: { out: 'V_out' },
      blocks: [
        { name: 'a', ref: 'mirror', params: { I1: 'I', k: 'ratio' }, ports: { out: 'out' } },
      ],
      checks: [{ id: 'gm', kind: 'critical', lhs: 'a.gm', op: '>=', rhs: 1e-5 }],
      sheets: [
        {
          name: 'mirror',
          sheet: {
            ...{ formatVersion: 3, title: 'mirror', ports: ['out'] },
            params: [choice('I1', 2e-5, 'A'), choice('k', 2)],
            elements: [{ name: 'Iref', kind: 'I', between: ['vdd', 'g'], value: 'I1' }],
            imposed: { vdd: 1.8 },
            transistors: [
              line('M1', { d: 'g', g: 'g', gm_id: 12 }),
              line('M2', { g: 'g', W: 'k*M1.W' }),
            ],
            equations: [{ name: 'gm', expr: 'M2.gm', unit: 'S' }],
          },
        },
      ],
    });
    expect(held).toEqual(expect.arrayContaining(['M1__W', 'M2__W']));
    expect(wrong).toEqual([]);
  });

  it('moves with them in both copies of a block', () => {
    const doc = linesOfFile({
      formatVersion: 3,
      title: 'two references',
      params: [
        { name: 'VDD', owner: 'spec', value: 1.8, unit: 'V' },
        { name: 'I', owner: 'choice', value: 2e-5, unit: 'A' },
        { name: 'gm_id', owner: 'choice', value: 12, unit: 'S/A' },
      ],
      imposed: { vdd: 'VDD' },
      blocks: [
        { name: 'a', ref: 'ref', params: { I1: 'I', gm_id1: 'gm_id' }, ports: { vdd: 'vdd' } },
        { name: 'b', placed: 'a', ports: { vdd: 'vdd' } },
      ],
      checks: [{ id: 'gm', kind: 'critical', lhs: 'a.gm + b.gm', op: '>=', rhs: 1e-5 }],
      sheets: [
        {
          name: 'ref',
          sheet: {
            formatVersion: 3,
            title: 'reference',
            ports: ['vdd'],
            params: [
              { name: 'I1', owner: 'choice', value: 2e-5, unit: 'A' },
              { name: 'gm_id1', owner: 'choice', value: 12, unit: 'S/A' },
            ],
            elements: [{ name: 'Iref', kind: 'I', between: ['vdd', 'g'], value: 'I1' }],
            transistors: [
              {
                ...{ name: 'M1', type: 'n', d: 'g', g: 'g', s: 'gnd', b: 'gnd' },
                ...{ L: 5e-7, gm_id: 'gm_id1' },
              },
            ],
            equations: [{ name: 'gm', expr: 'M1.gm', unit: 'S' }],
          },
        },
      ],
    } as unknown as FileSheet);
    expect(differencesAt(doc, finished(doc, table, undefined, {}).pass)).toEqual([]);
  });
});

describe('an amplifier with its typed values open', () => {
  const { pass } = finished(linesOfFile(amplifier()), table, undefined, {});
  const { circuit } = pass.of;
  const saying = (expr: string): SaidAt => ({
    expr,
    at: '',
    binds: circuit.tree.reads(expr, '').binds,
  });
  const reading = (expr: string) => {
    const sheet = written(openSheet(circuit, [saying(expr)], openedIn(circuit)));
    return sheet.expressionsAt(sheet.placeOf(pass.of.numbersIn(pass))!)(saying(expr));
  };

  it('says why an expression has no number with slopes', () => {
    const why = (expr: string) => (reading(expr) as { why?: string }).why;
    expect(why('M1__gm')).toBeUndefined();
    expect(why('floor(M1__gm*1e5)')).toBe('floor(M1__gm*1e5) has no slope');
    expect(why('1/(M1__vds - 0.9)')).toBe('1/(M1__vds - 0.9) can jump there');
    expect(why('ln(-M1__gm)')).toBe('ln(-M1__gm) has no value there');
  });
});

describe('a transistor of known size on its own', () => {
  const between = (drain: number, source: number, bidirectional?: true): LinedSheet =>
    linesOfFile({
      formatVersion: 3,
      title: 'A',
      ports: ['d', 'g', 's'],
      imposed: { d: drain, g: 'V_g', s: source },
      params: [
        { name: 'V_g', owner: 'choice', value: 1.2, unit: 'V' },
        { name: 'W', owner: 'choice', value: 1e-5, unit: 'm' },
      ],
      transistors: [
        {
          ...{ name: 'M1', type: 'n', d: 'd', g: 'g', s: 's', b: 'gnd', region: 'none' },
          ...{ L: 5e-7, W: 'W', bidirectional },
        },
      ],
    });
  const opened = new Map<string, Range>([
    ['p:V_g', [0, 5]],
    ['p:W', [1e-8, 1e-2]],
  ]);
  const readingOf = (doc: LinedSheet, names: readonly string[]) => {
    const { pass } = finished(doc, table, undefined, {});
    const { circuit } = pass.of;
    const said = names.map((name): SaidAt => {
      const expr = `M1__${name}`;
      return { expr, at: '', binds: circuit.tree.reads(expr, '').binds };
    });
    const sheet = written(openSheet(circuit, said, opened));
    const place = sheet.placeOf(pass.of.numbersIn(pass))!;
    const at = (gate: number): Sloped[] => {
      const to = Float64Array.from(place, (x, i) => (sheet.values[i] === 'p:V_g' ? gate : x));
      const read = sheet.expressionsAt(to);
      return said.map((one) => read(one) as Sloped);
    };
    return { at, gate: sheet.values.indexOf('p:V_g'), sized: pass.sized.get('M1.')!.quantities! };
  };

  it('has the slopes along its other voltages where one is past the end of its table', () => {
    const drain = 2 * Math.max(...table.grid.axes.find(({ name }) => name === 'vds')!.values);
    const { at, gate } = readingOf(between(drain, 0), ['gm', 'gds']);
    const [above, own, below] = [1.0131, 1.013, 1.0129].map(at);
    own.forEach(({ slopes }, i) => {
      const step = (above[i].value - below[i].value) / 2e-4;
      expect(step).not.toBe(0);
      expect(slopes[gate] / step).toBeCloseTo(1, 6);
    });
  });

  it('has the capacitances of its drawn ends where its current is turned round', () => {
    // The table has the capacitances of the drain alone. They are at the drawn source where the current is turned round.
    for (const [drain, source, names] of [
      [0.6, 0.5, ['cdd', 'cgd', 'cdg', 'vstar']],
      [0.5, 0.6, ['css', 'cgs', 'csg', 'vstar']],
    ] as const) {
      const { at, sized } = readingOf(between(drain, source, true), names);
      const read = at(1.2);
      names.forEach((name, i) => expect(read[i].value / sized[name], name).toBeCloseTo(1, 9));
    }
  });
});
