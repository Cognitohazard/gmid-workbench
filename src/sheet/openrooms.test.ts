// The ranges that the targets leave a sheet with open typed values, against finished designs of it.

import { describe, expect, it } from 'vitest';
import type { Pass } from './calculate';
import type { Compared, Conditions } from './conditions';
import { joined, roomsOf, type Box, type Problem } from './cut';
import type { FileSheet } from './file';
import { linesOfFile, numbersFrom } from './file/file.fixtures';
import { loadLibrary, table } from './library.fixtures';
import { openConditions } from './opensheet';
import { finished, heldAt, heldBy, openedIn, saidIn } from './opensheet.fixtures';
import { requirementsIn } from './readings';
import { readerOf } from './requirements.fixtures';
import type { Range } from './span';
import { withoutRange } from './types';
import type { SaidAt } from './unknowns';

/** A range that shrinks by less than this part of its width is not cut again. */
const NARROW = 1e-3;

const conditionsOf = (...of: Parameters<typeof openConditions>): Conditions => {
  const made = openConditions(...of);
  if ('why' in made) throw new Error(made.why);
  return made;
};
/** The requirements that a finished design meets. */
function metIn(pass: Pass): Compared[] {
  const read = readerOf(pass);
  const { tree } = pass.of.circuit;
  return requirementsIn(pass).flatMap(({ left, right, check: { op } }) => {
    const [a, b] = [left, right].map(({ expr, at, binds }) => ({
      ...{ expr, at, binds: binds ?? tree.reads(expr, at).binds },
    }));
    const [x, y] = [read(a), read(b)];
    const isMet = x !== undefined && y !== undefined && (op === '<=' ? x <= y : x >= y);
    return isMet && op !== '==' ? [{ left: a, op, right: b }] : [];
  });
}
const placeIn = (conditions: Conditions, pass: Pass): number[] => [
  ...conditions.placeOf(pass.of.numbersIn(pass))!,
];
const outside = (names: readonly string[], place: readonly number[], room: Box): string[] =>
  names.filter((_, i) => !(place[i] >= room.low[i] - 1e-9 && place[i] <= room.high[i] + 1e-9));
const widthOf = ({ low, high }: Box): number => high.reduce((sum, x, i) => sum + x - low[i], 0);
const roomOf = (problem: Problem): Box => roomsOf(problem, NARROW)()!;

describe('the ranges of a sheet with its typed values open', () => {
  it.each(loadLibrary())('hold the design that meets the requirements: $file', ({ doc }) => {
    const { pass } = finished(doc, table, undefined, {});
    const conditions = conditionsOf(pass.of.circuit, saidIn(pass, doc), openedIn(pass.of.circuit));
    const meeting = conditions.meeting(metIn(pass));
    const [free, left] = [conditions.problem, conditions.and(meeting)].map(roomOf);
    expect(outside(conditions.names, placeIn(conditions, pass), left)).toEqual([]);
    expect(widthOf(left)).toBeLessThanOrEqual(widthOf(free) + 1e-9);
  });

  it.each(loadLibrary())('hold it at another corner too, with its sizes: $file', ({ doc }) => {
    const { pass } = finished(withoutRange(doc), table, undefined, {});
    const held = heldAt(doc, pass);
    const opened = openedIn(pass.of.circuit);
    const saidOf = heldBy(pass, held.doc);
    const numberOf = held.pass.of.numbersIn(held.pass);
    const own = [...saidOf].filter(([id]) => numberOf(id) !== undefined);
    const wide = (x: number): Range => (x < 0 ? [x * 1e3, x / 1e3] : [x / 1e3, x * 1e3]);
    // A number that the design point does not change is a typed value there.
    const moving = [...opened.keys()].filter((id) => numberOf(id) !== undefined && !saidOf.has(id));
    const ids = [...own.map(([id]) => id), ...moving];
    const design = conditionsOf(pass.of.circuit, [...saidOf.values()], opened);
    const corner = conditionsOf(
      held.pass.of.circuit,
      saidIn(held.pass, held.doc),
      new Map(ids.map((id) => [id, wide(numberOf(id)!)])),
    );
    const idAsSaid = (id: string): SaidAt => ({ expr: 'x', at: '', binds: { x: id } });
    const between = ids.map((id) => {
      const isLog = numberOf(id)! > 0;
      const [is] = corner.termOf({ ...idAsSaid(id), at: id }, isLog);
      return [
        design.termOf(saidOf.get(id) ?? { ...idAsSaid(id), at: id }, isLog),
        [{ ...is, times: -1 }],
      ];
    });
    const all = joined([design.and([]), corner.and([])], between);
    const left = roomOf(all);
    const names = [...design.names, ...corner.names.map((name) => `at the corner ${name}`)];
    const place = [...placeIn(design, pass), ...placeIn(corner, held.pass)];
    expect(outside(names, place, left)).toEqual([]);
    // The sizes of the corner are those of the design point, so most of their ranges go.
    const alone = roomOf(corner.problem);
    const from = design.names.length;
    const wider = ids.filter((id) => {
      const i = corner.names.indexOf(id);
      const [before, after] = [
        alone.high[i] - alone.low[i],
        left.high[from + i] - left.low[from + i],
      ];
      return after > before + 1e-9;
    });
    expect(wider).toEqual([]);
  });
});

/** The places of a term's value, and of 1 less the exponential of its negative. A target has the first form where both of its
 *  sides are above zero, and else the second one. */
const inBothForms = ([low, high]: Range): Range[] => [
  [low, high],
  [low, high].map((x) => -Math.expm1(-x)) as [number, number],
];

it.each(loadLibrary())('the lines of each target hold its number: $file', ({ doc }) => {
  const { pass } = finished(doc, table, undefined, {});
  const conditions = conditionsOf(pass.of.circuit, saidIn(pass, doc), openedIn(pass.of.circuit));
  const { names } = conditions;
  const place = placeIn(conditions, pass);
  const next = numbersFrom(1);
  const met = metIn(pass);
  // Each target counts with either side first.
  const turned = met.map(({ left, op, right }): Compared => ({
    ...{ left: right, op: op === '<=' ? '>=' : '<=', right: left },
  }));
  const off: string[] = [];
  for (const one of [...met, ...turned]) {
    const sums = conditions.meeting([one]);
    const { values, terms } = conditions.and(sums);
    for (const [{ term }] of sums.map((sum) => sum.terms)) {
      const { reads, limits, line } = terms[term];
      for (const width of [1e-3, 0.02, 0.2, 3]) {
        const low = Float64Array.from(place, (x, i) => Math.max(values[i].low, x - width * next()));
        const high = Float64Array.from(place, (x, i) =>
          Math.min(values[i].high, x + width * next()),
        );
        const lines = new Float64Array(2 * reads.length + 2);
        if (!line(low, high, lines)) continue;
        for (let k = 0; k < 4; k++) {
          const at = low.map((x, i) => (k ? x + (high[i] - x) * next() : place[i]));
          const own = { low: 0, high: 0 };
          limits(at, at, own);
          if (!Number.isFinite(own.low) || !Number.isFinite(own.high)) continue;
          let [least, most] = [lines[0], lines[1]];
          reads.forEach((v, i) => {
            const from = at[v] - (low[v] + high[v]) / 2;
            const ends = [from * lines[2 * i + 2], from * lines[2 * i + 3]];
            least += Math.min(...ends);
            most += Math.max(...ends);
          });
          const room = 1e-9 * (1 + Math.abs(own.low));
          const isHeld = inBothForms([own.low, own.high]).some(
            ([a, b]) => b >= least - room && a <= most + room,
          );
          if (!isHeld)
            off.push(
              `${one.left.expr} ${one.op} ${one.right.expr} over ${names[reads[0]]}, ${width}`,
            );
        }
      }
    }
  }
  expect(off).toEqual([]);
});

describe('the ranges that one target leaves', () => {
  const amplifier = (checks: readonly object[]) => {
    const doc = linesOfFile({
      ...{ formatVersion: 3, title: 'test' },
      params: [
        { name: 'I', owner: 'choice', value: 1e-4, unit: 'A' },
        { name: 'GM', owner: 'spec', value: 6e-4, unit: 'S' },
      ],
      imposed: { out: 0.9, in: 'find' },
      transistors: [
        {
          ...{ name: 'M1', type: 'n', d: 'out', g: 'in', s: 'gnd', b: 'gnd' },
          ...{ L: 5e-7, id: 'I', gm_id: 12 },
        },
      ],
      equations: [{ name: 'noise', expr: '1/M1.gm', unit: 'ohm' }],
      checks,
    } as unknown as FileSheet);
    const { pass } = finished(doc, table, undefined, {});
    const { circuit } = pass.of;
    const conditions = conditionsOf(
      circuit,
      saidIn(pass, doc),
      new Map([['p:I', [1e-6, 1e-2]]] as const),
    );
    const said = (expr: string): SaidAt => ({
      expr,
      at: '',
      binds: circuit.tree.reads(expr, '').binds,
    });
    return (...[left, op, right]: [string, Compared['op'], string]): Range | undefined => {
      const meeting = conditions.meeting([{ left: said(left), op, right: said(right) }]);
      const room = roomsOf(conditions.and(meeting), 1e-6)();
      const [low, high] = [room?.low, room?.high].map((at) => at && conditions.valueAt('p:I', at));
      return low === undefined || high === undefined ? undefined : [low, high];
    };
  };
  const checks = [{ id: 'gm', kind: 'critical', lhs: 'M1.gm', op: '>=', rhs: 'GM' }];

  it('end where the target is met exactly', () => {
    const left = amplifier(checks);
    const isAbout = ([low, high]: Range, [a, b]: Range, digits = 2): void => {
      expect(low / a).toBeCloseTo(1, digits);
      expect(high / b).toBeCloseTo(1, digits);
    };
    // gm is 12 S/A times the current, so 600 uS takes 50 uA.
    isAbout(left('M1__gm', '>=', 'GM')!, [5e-5, 1e-2]);
    isAbout(left('M1__gm', '<=', 'GM')!, [1e-6, 5e-5]);
    isAbout(left('GM', '<=', 'M1__gm')!, [5e-5, 1e-2]);
    isAbout(left('M1__gm', '==', 'GM')!, [5e-5, 5e-5]);
    isAbout(left('noise', '<=', '2e3')!, [1e-2 / 240, 1e-2]);
    // A target below zero has no logarithm, so the cuts end a little earlier.
    isAbout(left('1e-3 - M1__gm', '>=', '-2e-4')!, [1e-6, 1e-4], 1);
  });

  it('are none where no value meets the target', () => {
    const left = amplifier(checks);
    expect(left('M1__gm', '>=', '1')).toBeUndefined();
    expect(left('M1__gm - GM', '<=', '-1')).toBeUndefined();
  });

  it('keep each value that meets a requirement with a jump', () => {
    const left = amplifier(checks);
    // The reciprocal is above 1 only where gm is above its target, and it jumps at the target.
    const [low, high] = left('1/(M1__gm - GM)', '>=', '1')!;
    expect(low).toBeLessThanOrEqual(5e-5);
    expect(high).toBeCloseTo(1e-2, 6);
  });
});
