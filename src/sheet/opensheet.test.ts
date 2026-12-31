// A sheet with typed values open, against the calculation of the sheet: each expression at the numbers of a design, and
// each slope against a small step of an open value.

import { describe, expect, it } from 'vitest';
import { scaleQuantities } from '../demo';
import { besideOf } from './beside';
import type { Pass } from './calculate';
import type { Circuit } from './circuit';
import { countedAs } from './conditions';
import { solveSheet } from './eval';
import { amplifier, linesOfFile, reversed } from './file/file.fixtures';
import { measuresOf } from './goal';
import { holdDesign } from './held';
import { loadLibrary, table, wholeFile } from './library.fixtures';
import type { LinedSheet } from './lines';
import { openSheet, type OpenSheet, type Sloped } from './opensheet';
import { readerOf, requirementsIn } from './requirements.fixtures';
import { setAt } from './rangeset';
import { atRangeEnd } from './sized';
import type { Range } from './span';
import { slopesOf } from './step';
import { rangePoints } from './types';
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

/** Compares a sheet with open values with a finished design of it, and gives what differs. */
function differences({ pass, doc }: { readonly pass: Pass; readonly doc: LinedSheet }): string[] {
  const { circuit } = pass.of;
  const [opened, said, numberOf] = [openedIn(circuit), saidIn(pass, doc), pass.of.numbersIn(pass)];
  const sheet = written(openSheet(circuit, said, opened));
  expect(sheet.values.slice(0, opened.size)).toEqual([...opened.keys()]);
  const place = sheet.placeOf(numberOf)!;
  const misses = sheet.missesAt(place)!;
  const given = misses.map((_, i) => opened.size + i);
  const slopes = given.length
    ? slopesOf(misses.map((m) => given.map((i) => m.slopes[i])))
    : undefined;
  const movesFor = slopes?.movesFor ?? (() => []);
  const out = misses.flatMap(({ value }, i) =>
    Math.abs(value) < 1e-9 ? [] : [`${sheet.values[given[i]]} misses ${value}`],
  );

  const read = sheet.expressionsAt(place);
  const own = readerOf(pass);
  const known = said.flatMap((one): { one: SaidAt; at: Sloped; value: number }[] => {
    const [at, value] = [read(one), own(one)];
    if (value === undefined) return [];
    if ('why' in at) out.push(at.why);
    else if (Math.abs(at.value - value) > 1e-9 * Math.abs(value) + 1e-12)
      out.push(`${one.at}${one.expr} is ${at.value} in place of ${value}`);
    return 'why' in at ? [] : [{ one, at, value }];
  });

  /** The calculation where an open value has another number, and each equation holds again. */
  const movedTo = (id: string, x: number): Pass => {
    const to = sheet.placeOf((other) => (other === id ? x : numberOf(other)))!;
    for (let steps = 0; steps < 6; steps++)
      movesFor(sheet.missesAt(to)!.map(({ value }) => value)).forEach((by, i) => {
        to[given[i]] += by;
      });
    const trial = Object.entries(pass.trial).map(([name, v]) => [
      name,
      sheet.valueAt(countedAs(circuit, name), to) ?? v,
    ]);
    return pass.of.run(Object.fromEntries(trial), pass, { [id.slice('p:'.length)]: x });
  };
  for (const [i, id] of [...opened.keys()].entries()) {
    const x = numberOf(id)!;
    const [above, below] = [1 + STEP, 1 - STEP].map((by) => readerOf(movedTo(id, x * by)));
    const step = sheet.placeOf((other) => (other === id ? x * (1 + STEP) : numberOf(other)))!;
    const moves = movesFor(misses.map((m) => m.slopes[i]));
    for (const { one, at, value } of known) {
      const along = moves.reduce((sum, by, j) => sum + by * at.slopes[given[j]], at.slopes[i]);
      const slope = (along * (step[i] - place[i])) / STEP;
      // A table bends at each of its points, and the slope is then that on one side.
      const sides = [above(one)! - value, value - below(one)!].map((by) => by / STEP);
      const size = Math.max(...sides.map(Math.abs), 0.01 * Math.abs(value));
      const [least, most] = [Math.min(...sides), Math.max(...sides)];
      if (!(slope >= least - 1e-3 * size && slope <= most + 1e-3 * size))
        out.push(`${one.at}${one.expr} along ${id}: ${slope} in place of ${sides.join(' or ')}`);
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

  // The same circuit where every transistor carries less current and has another gm/ID.
  const slow = scaleQuantities(table, { id: 0.8, gm: 0.85, gds: 0.8 });
  it.each(loadLibrary())('has them with its widths open, on another table: $file', ({ doc }) => {
    const design = holdDesign(
      doc,
      solveSheet(doc, table, undefined, {}).res,
      slow,
      () => undefined,
      undefined,
    );
    for (const end of [undefined, ...rangePoints(doc)]) {
      const set = end ? setAt(end, doc, design.sized.values).set : {};
      const tables = Object.assign((path: string) => design.tables.get(path), {
        wasSized: true as const,
      });
      const at = finished(atRangeEnd(design.sheet, set), tables(''), tables, { cornerCheck: true });
      expect(differences(at), end?.name).toEqual([]);
    }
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
