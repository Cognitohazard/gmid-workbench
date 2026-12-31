// The nearest design with an input inside the limit that it misses: "V(cas) passes with V(x) = 0.221 V, or with W of M2 =
// 2.03 µm." Each typed value behind the voltage is moved by itself, and the design is calculated with each number that is
// tried. A value is named only where the design then has the voltage inside its limit at every point where it is judged,
// and misses nothing that it did not miss before. No verdict changes. Pure; zero DOM.

import { widthInvariant } from '../derive';
import { largestFirst } from '../smallsignal/moves';
import type { Order, Pass } from './calculate';
import { aloneIn, sumOf } from './calculated';
import { flatCircuit } from './flat';
import { lengthsTriedIn } from './lengths';
import { lineSizedFrom, type LinedSheet, type TransistorLine } from './lines';
import { nameInFile, partsOf } from './meaning';
import type { Solution } from './search';
import type { Item } from './states';
import { addressOf, PATH_SEP, reportAt, type InputVoltage, type SheetResult } from './types';
import { nodeId } from './voltages';
import { typedNumbers } from './weak';

/** How far a typed value is moved at first: a voltage by the miss, and any value by this share of it at most. */
const FIRST_STEP = 0.1;
/** The most typed values that a hint names. */
const MOST_NAMED = 2;
/** The most designs that are calculated on the way to the nearest one. */
const MOST_TRIED = 8;
/** What is typed for a transistor that can give it another V_GS, the first choice first. The design is asked for a gm, so
 *  only a larger one counts. No other quantity that grows with the width is among them, for the same reason. */
const typedForVgs = (line: TransistorLine): string[] => {
  const by = lineSizedFrom(line);
  const isOfVgs = (q: string): boolean => q !== 'W' && widthInvariant(q);
  return ['W', ...by.filter(isOfVgs), ...by.filter((q) => q === 'gm'), 'L'];
};

/** A typed value with its nearest number for which the design has an input inside its limit and misses nothing new. The
 *  design was calculated with exactly this number. */
export interface NearestValue {
  /** The value, as the design writes it. */
  readonly typed: string;
  readonly value: number;
  readonly unit?: string;
  /** The width that the transistor of this value then has [m]. Absent where the design types it. */
  readonly W?: number;
}

/** An input that misses its limit, with the typed values that bring it inside, each by itself. */
export interface NearestValues extends Pick<InputVoltage, 'name'> {
  /** The value that changes least comes first, and equal ones are in the order of their names. */
  readonly by: readonly [NearestValue, ...NearestValue[]];
}

type Point = Pick<SheetResult, 'inputs' | 'items' | 'transistors' | 'blocks'>;
/** A design at each point where it is judged. The same place in the list is the same point. */
export type Points = readonly Point[];

/** An input with the end of its limit that it misses. */
interface Missed {
  readonly name: string;
  readonly node: string;
  readonly end: 'min' | 'max';
}

/** Each input that misses a limit at some point, once. */
const inputsMissedIn = (points: Points): Missed[] => [
  ...new Map(
    points.flatMap(({ inputs = [] }) =>
      inputs.flatMap(({ name, node, missed }): [string, Missed][] =>
        missed ? [[name, { name, node, end: missed }]] : [],
      ),
    ),
  ).values(),
];

/** The nearest values for each missed input of a sheet that has some. `points` and `solution` are of the design as it is
 *  `written`, and `designWith` calculates it again with other numbers for typed values. */
export function nearestValues(
  written: LinedSheet,
  { points, solution }: { readonly points: Points; readonly solution?: Solution },
  designWith: (typed: Readonly<Record<string, number>>) => Points,
): NearestValues[] {
  const missed = inputsMissedIn(points);
  if (!missed.length || !solution) return [];
  const { pass } = solution.report;
  const typed = new Map(typedNumbers(written).map((p) => [p.name, p]));
  const tried = new Map<string, Points>();
  const at = (name: string, value: number): Points => {
    const key = `${name} ${value}`;
    let design = tried.get(key);
    if (!design) tried.set(key, (design = designWith({ [name]: value })));
    return design;
  };
  return missed.flatMap(({ name: input, node, end }): NearestValues[] => {
    const inputIn = ({ inputs }: Point) => inputs?.find((other) => other.name === input);
    // How far the voltage is past its limit at the point where this is the most.
    const pastIn = (design: Points): number =>
      Math.max(
        ...design.map((point) => {
          const { volts = NaN, limit } = inputIn(point) ?? {};
          return (volts - (limit?.[end]?.volts ?? NaN)) * (end === 'max' ? 1 : -1);
        }),
      );
    const past = pastIn(points);
    const nearestOf = (one: Candidate): (NearestValue & { change: number }) | undefined => {
      const { name, widthOf, lengths } = one;
      const p = typed.get(name);
      if (!p) return undefined;
      const tryAt = (x: number): Tried => {
        const design = at(name, x);
        const isInside = design.every((point) => {
          const there = inputIn(point);
          return there?.volts !== undefined && !there.missed;
        });
        return { x, past: pastIn(design), isInside, design };
      };
      const isVoltage = p.unit === 'V';
      const share = FIRST_STEP * Math.abs(p.value);
      const step = isVoltage ? Math.min(past, share) : share;
      const beside = (side: 1 | -1): number | undefined =>
        lengths ? nextIn(lengths, beyond(p.value, side), side) : p.value + side * step;
      const first = (one.isOnlyLarger ? ([1] as const) : ([1, -1] as const))
        .flatMap((side) => beside(side) ?? [])
        .map(tryAt)
        .find((to) => to.past < past);
      if (!first) return undefined;
      const side = first.x > p.value ? 1 : -1;
      const found = nearestInside({ x: p.value, past }, first, tryAt, {
        isVoltage,
        typedAt: (x) => (lengths ? nextIn(lengths, x, side) : roundedTo(x, side, isVoltage)),
        isIn: (x) => (p.range?.min ?? -Infinity) <= x && x <= (p.range?.max ?? Infinity),
      });
      if (!found || found.design.some((point, i) => missesMore(point, points[i]))) return undefined;
      const W = widthOf && reportAt(found.design[0], widthOf)?.values?.W;
      return {
        ...{ typed: addressOf(name), value: found.x },
        ...(p.unit && { unit: p.unit }),
        ...(W && { W }),
        change: Math.abs(found.x / p.value - 1),
      };
    };
    const found = valuesBehind(pass, node).flatMap((part) => {
      for (const one of part) {
        const nearest = nearestOf(one);
        if (nearest) return [nearest];
      }
      return [];
    });
    // One value can stand behind two parts of the sum.
    const [first, ...more] = largestFirst(
      [...new Map(found.map((one) => [one.typed, one])).values()],
      ({ change }) => 1 / change,
      ({ typed }) => typed,
    )
      .slice(0, MOST_NAMED)
      .map(({ change: _, ...one }): NearestValue => one);
    return first ? [{ name: input, by: [first, ...more] }] : [];
  });
}

/** A number of a typed value, with how far the voltage is past its limit in the design with it. NaN where this design
 *  has no voltage there. */
interface Tried {
  readonly x: number;
  readonly past: number;
  readonly isInside: boolean;
  readonly design: Points;
}

/** The nearest number that brings the voltage inside its limit, from the typed one towards `first` and on. The straight
 *  line through the last two designs gives the next number to try. It ends at a number that `typedAt` allows, where the
 *  line through the closest designs on both sides of the limit gives no nearer one. */
function nearestInside(
  typed: Pick<Tried, 'x' | 'past'>,
  first: Tried,
  tryAt: (x: number) => Tried,
  {
    isVoltage,
    typedAt,
    isIn,
  }: {
    /** V_GS follows the logarithm of a size or of a gm/ID, and another voltage itself. */
    readonly isVoltage: boolean;
    /** The nearest number that a designer can type, at `x` or past it. */
    readonly typedAt: (x: number) => number | undefined;
    readonly isIn: (x: number) => boolean;
  },
): Tried | undefined {
  const isLarger = first.x > typed.x;
  const isPast = (x: number, of: number): boolean => (isLarger ? x > of : x < of);
  const [to, back] = isVoltage ? [(x: number) => x, (u: number) => u] : [Math.log, Math.exp];
  let before = typed;
  let outside = first.isInside ? typed : first;
  let inside = first.isInside ? first : undefined;
  let end: number | undefined;
  for (let i = 0; i < MOST_TRIED; i++) {
    const [a, b] = inside ? [outside, inside] : [before, outside];
    const u = to(b.x) - (b.past * (to(b.x) - to(a.x))) / (b.past - a.past);
    // Beyond a number without a design, half of the way is left.
    const isBeyond = end !== undefined && !isPast(end, back(u));
    let x = typedAt(isBeyond ? back((to(outside.x) + to(end!)) / 2) : back(u));
    if (x !== undefined && !isPast(x, outside.x)) x = typedAt(beyond(outside.x, isLarger ? 1 : -1));
    if (x === undefined || !Number.isFinite(x) || x === end) return undefined;
    if (inside && !isPast(inside.x, x)) x = typedAt(inside.x);
    if (x === undefined || !isIn(x)) return undefined;
    const next = tryAt(x);
    if (Number.isNaN(next.past)) {
      end = x;
      continue;
    }
    if (next.isInside) {
      if (inside && next.x === inside.x) return next;
      inside = next;
      continue;
    }
    if (next.past >= outside.past) return undefined;
    [before, outside] = [outside, next];
  }
  return undefined;
}

/** Two numbers are the same where they are this close, as a part of them. */
const SAME_NUMBER = 1e-6;
const beyond = (x: number, side: 1 | -1): number => x + side * SAME_NUMBER * Math.abs(x);

/** The number with three digits, or the voltage in whole millivolts, that is `x` or the next one above or below it. */
function roundedTo(x: number, side: 1 | -1, isVoltage: boolean): number {
  const unit = isVoltage ? 1e-3 : 10 ** (Math.floor(Math.log10(Math.abs(x))) - 2);
  const steps = side * Math.ceil((side * x) / unit - SAME_NUMBER / 10);
  return Number((steps * unit).toPrecision(6));
}

/** The one of some lengths that is `x` or the next one above or below it. */
const nextIn = (lengths: readonly number[], x: number, side: 1 | -1): number | undefined =>
  side > 0 ? lengths.find((l) => l >= x) : lengths.filter((l) => l <= x).at(-1);

/** Whether a design misses something that `known` does not miss. */
function missesMore({ items = [] }: Point, known: Point): boolean {
  const idOf = ({ kind, path, name }: Item): string => [kind, ...path, name].join(PATH_SEP);
  const missedBefore = new Set(
    known.items?.flatMap((item) => (item.status === 'ok' ? [] : [idOf(item)])),
  );
  return items.some((item) => item.status !== 'ok' && !missedBefore.has(idOf(item)));
}

/** A value of the top sheet that can be typed. */
interface Candidate {
  readonly name: string;
  /** The transistor whose width follows from it, because the design doesn't type that width. */
  readonly widthOf?: string;
  /** The lengths that a length can have. The tables of all transistors that follow from it store them. */
  readonly lengths?: readonly number[];
  readonly isOnlyLarger?: true;
}

/** What can stand behind the voltage of a node, for each part of its sum: the voltage of another node, or what is typed
 *  for a transistor. Where no sum gives the voltage, a requirement on the transistors at the node does. A supply is not
 *  among them, because it is what the limit comes from. */
function valuesBehind(pass: Pass, wire: string): Candidate[][] {
  const { order, circuit } = pass.of;
  const { devices, supplies } = flatCircuit(circuit.tree.levels.values());
  const ofTransistor = (path: string): Candidate[] => {
    const { line } = circuit.levels.get(path)!;
    const typedFor = (q: string): string | undefined => typedAs(order, `d:${path}${q}`);
    const follows = typedFor('W') === undefined ? { widthOf: path } : {};
    return typedForVgs(line!).flatMap((q): Candidate[] => {
      const name = typedFor(q);
      if (name === undefined) return [];
      if (q === 'L')
        return [{ name, ...follows, lengths: lengthsTriedIn(circuit, name, [0, Infinity]) }];
      return [{ name, ...follows, ...(q === 'gm' && { isOnlyLarger: true }) }];
    });
  };
  const parts = new Set(sumOf(pass, nodeId(wire))?.parts.map(({ name }) => name));
  if (!parts.size)
    return devices.flatMap(({ at, on }) =>
      on.g === wire || on.s === wire ? [ofTransistor(at.path)] : [],
    );
  const ofSupplies = new Set([...(supplies ?? [])].map((w) => typedAs(order, nodeId(w))));
  return [...order.cell.keys()].flatMap((id): Candidate[][] => {
    if (!parts.has(nameInFile(id))) return [];
    const { kind, path } = partsOf(id);
    if (kind === 'device') return [ofTransistor(path)];
    const typed = typedAs(order, id);
    return typed === undefined || ofSupplies.has(typed) ? [] : [[{ name: typed }]];
  });
}

/** The value of the top sheet that another one has as it is. */
function typedAs(order: Order, id: string): string | undefined {
  const { kind, path, name } = partsOf(id);
  if (kind === 'param' && path === '') return name;
  // What a transistor has of a quantity follows from what is stated about it.
  const step = order.givenBy.get(
    order.cell.get(kind === 'device' ? `s:${path}${name}` : id) as number,
  );
  const by = step && 'reading' in step ? aloneIn(order, step.reading) : undefined;
  return by === undefined ? undefined : typedAs(order, by);
}
