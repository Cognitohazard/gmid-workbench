// What moves an input voltage that misses its limit towards it: "A lower V(x) or a larger W of M2 lowers it." Each
// typed value behind the voltage is taken 10 % larger, and then 10 % smaller, and the design is calculated with it.
// A value is named only where the voltage then moves towards its limit and the design misses nothing else. No verdict
// changes. Pure; zero DOM.

import { widthInvariant } from '../derive';
import { largestFirst } from '../smallsignal/moves';
import type { Order, Pass } from './calculate';
import { aloneIn, sumOf } from './calculated';
import { flatCircuit } from './flat';
import { lengthsIn } from './lengths';
import { lineSizedFrom, type LinedSheet, type TransistorLine } from './lines';
import { nameInFile, partsOf } from './meaning';
import type { Solution } from './search';
import type { Item } from './states';
import {
  addressOf,
  PATH_SEP,
  reportAt,
  type InputVoltage,
  type LimitEnd,
  type SheetResult,
} from './types';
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

/** A typed value that moves the voltage. */
export interface InputMove {
  /** The value, as the design writes it. */
  readonly typed: string;
  /** Whether a larger value moves the voltage towards its limit, or a smaller one. */
  readonly isLarger: boolean;
  /** Set for a width or a length. */
  readonly isSize?: true;
  /** The nearest number of this value with which the design has the input inside its limit and misses nothing else. The
   *  design was calculated with exactly this number. Absent where the value alone gives no such design. */
  readonly nearest?: {
    readonly value: number;
    readonly unit?: string;
    /** The width that the transistor of this value then has [m]. Absent where the design types it. */
    readonly W?: number;
  };
}

/** An input that misses its limit, with what moves its voltage towards it. */
export interface InputMoves extends Pick<InputVoltage, 'name'> {
  /** Whether the voltage has to go down. */
  readonly isAbove: boolean;
  /** The end of the limit that it misses. */
  readonly limit: LimitEnd;
  /** Those with a nearest design alone, where there is one. The value that changes least comes first. */
  readonly by: readonly [InputMove, ...InputMove[]];
}

/** The typed values that move each missed input of a sheet towards its limit. `design` is what sized the sheet
 *  `written`, and `designWith` calculates it again with other numbers for typed values. */
export function inputMoves(
  written: LinedSheet,
  { res, solution }: { readonly res: SheetResult; readonly solution?: Solution },
  designWith: (typed: Readonly<Record<string, number>>) => SheetResult,
): InputMoves[] {
  const missed = res.inputs?.filter((one) => one.missed) ?? [];
  if (!missed.length || !solution) return [];
  const { pass } = solution.report;
  const typed = new Map(typedNumbers(written).map((p) => [p.name, p]));
  const tried = new Map<string, SheetResult>();
  const at = (name: string, value: number): SheetResult => {
    const key = `${name} ${value}`;
    let design = tried.get(key);
    if (!design) tried.set(key, (design = designWith({ [name]: value })));
    return design;
  };
  return missed.flatMap(({ name: input, node, volts, limit, missed: end }): InputMoves[] => {
    const [isAbove, by] = [end === 'max', limit[end!]!];
    const pastBy = (v: number): number => (v - by.volts) * (isAbove ? 1 : -1);
    const past = pastBy(volts!);
    const moveOf = (one: Candidate): (InputMove & { by: number; change: number }) | undefined => {
      const { name, path, isSize } = one;
      const p = typed.get(name);
      if (!p) return undefined;
      const tryAt = (x: number): Tried => {
        const design = at(name, x);
        const there = design.inputs?.find((other) => other.name === input);
        return { x, past: pastBy(there?.volts ?? NaN), isInside: !!there && !there.missed, design };
      };
      const isVoltage = p.unit === 'V';
      const share = FIRST_STEP * Math.abs(p.value);
      const step = isVoltage ? Math.min(past, share) : share;
      const beside = (side: 1 | -1): number | undefined =>
        one.lengths ? nextIn(one.lengths, beyond(p.value, side), side) : p.value + side * step;
      const first = (one.isOnlyLarger ? ([1] as const) : ([1, -1] as const))
        .flatMap((side) => beside(side) ?? [])
        .map(tryAt)
        .find((to) => to.past < past);
      if (!first) return undefined;
      const isLarger = first.x > p.value;
      const side = isLarger ? 1 : -1;
      const found = nearestInside({ x: p.value, past }, first, tryAt, {
        isVoltage,
        typedAt: (x) =>
          one.lengths ? nextIn(one.lengths, x, side) : roundedTo(x, side, isVoltage),
        isIn: (x) => (p.range?.min ?? -Infinity) <= x && x <= (p.range?.max ?? Infinity),
      });
      const isNearest = found && !missesMore(found.design, res);
      if (!isNearest && missesMore(first.design, res)) return undefined;
      const W =
        isSize || path === undefined ? undefined : reportAt(found?.design ?? {}, path)?.values?.W;
      return {
        ...{ typed: addressOf(name), isLarger, ...(isSize && { isSize }) },
        ...(isNearest && {
          nearest: {
            value: found.x,
            ...(p.unit && { unit: p.unit }),
            ...(W !== undefined && { W }),
          },
        }),
        by: past - first.past,
        change: isNearest ? Math.abs(found.x / p.value - 1) : Infinity,
      };
    };
    const found = valuesBehind(pass, node).flatMap((part) => {
      for (const one of part) {
        const move = moveOf(one);
        if (move) return [move];
      }
      return [];
    });
    // One value can stand behind two parts of the sum.
    const moves = [...new Map(found.map((move) => [move.typed, move])).values()];
    const near = moves.filter((move) => move.nearest).sort((a, b) => a.change - b.change);
    const named = near.length
      ? near
      : largestFirst(
          moves,
          (move) => move.by,
          (move) => move.typed,
        );
    const [first, ...more] = named
      .slice(0, MOST_NAMED)
      .map(({ by: _, change: __, ...move }): InputMove => move);
    return first ? [{ name: input, isAbove, limit: by, by: [first, ...more] }] : [];
  });
}

/** A number of a typed value, with how far the voltage is past its limit in the design with it. NaN where this design
 *  has no voltage there. */
interface Tried {
  readonly x: number;
  readonly past: number;
  readonly isInside: boolean;
  readonly design: SheetResult;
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
function missesMore({ items = [] }: SheetResult, known: SheetResult): boolean {
  const idOf = ({ kind, path, name }: Item): string => [kind, ...path, name].join(PATH_SEP);
  const missedBefore = new Set(
    known.items?.flatMap((item) => (item.status === 'ok' ? [] : [idOf(item)])),
  );
  return items.some((item) => item.status !== 'ok' && !missedBefore.has(idOf(item)));
}

/** A value of the top sheet that can be typed. */
interface Candidate extends Pick<InputMove, 'isSize'> {
  readonly name: string;
  /** The transistor that it is typed for. */
  readonly path?: string;
  /** The lengths that a length can have, which are those that the table stores. */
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
    const { line, table } = circuit.levels.get(path)!;
    return typedForVgs(line!).flatMap((q): Candidate[] => {
      const name = typedAs(order, `d:${path}${q}`);
      if (name === undefined) return [];
      if (q === 'W') return [{ name, path, isSize: true }];
      if (q === 'L') return [{ name, path, isSize: true, lengths: table ? lengthsIn(table) : [] }];
      return [{ name, path, ...(q === 'gm' && { isOnlyLarger: true }) }];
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
