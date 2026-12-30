// One transistor from the values that a designer types: what they fix, what is left to set, and the transistor. Five
// values fix a transistor. These are its length, its drain and body voltages, and two more, at least one of which
// grows with the width. Each of the first three can stay open where another value gives it. A length is then one that
// the table stores, because only these were simulated. The calculation of a sheet with this transistor alone finds a
// voltage. Pure.

import {
  evaluateSheet,
  fixTable,
  givesWidth,
  independentOf,
  LookupError,
  LookupRangeError,
  sheetFile,
  sizeableLengths,
  sizeDevice,
  sizedFrom,
  turnBetween,
  TYPED_ERROR,
  weakFrom,
  widthInvariant,
  type AnyTable,
  type DeviceTable,
  type MoveBy,
  type SizeResult,
  type Stated,
  type WeakValue,
} from '@gmid/mostab-core';
import { havingHtml, sharedQuantity, type Common, type Fitting } from './alsofits';
import { LENGTH_AXIS, SWEEP_AXIS } from './dashboard';
import { axisUnit } from './labels';

/** The least and the greatest value that a designer accepts of a quantity. */
export interface Limit {
  readonly min?: number;
  readonly max?: number;
}

export interface Typed {
  /** The typed values by their quantity: the length, the drain and body voltages, and any other one. None of them
   *  follows from the others (independentOf). */
  readonly values: Readonly<Record<string, number>>;
  readonly limits: Readonly<Record<string, Limit>>;
}

/** The length, the drain voltage and the body voltage of a transistor, the ones that its table has as axes. */
export type Place = Readonly<Record<string, number>>;

/** A transistor that has the typed values. */
export interface Fit {
  readonly at: Place;
  /** The table at its voltages. */
  readonly slice: DeviceTable;
  readonly result: SizeResult;
}

export interface FiveValues {
  /** How many values are still to be typed. */
  readonly left: number;
  /** Whether a quantity follows from the typed ones, or is one of them. */
  readonly isFixed: (quantity: string) => boolean;
  /** Where the table is read: the typed length and voltages, the one that was found, and else the last ones. */
  readonly at: Place;
  /** The transistor. While a value is left to set, only its quantities that follow from the typed ones count. */
  readonly fit?: Fit;
  /** The other transistors that have the typed values and keep the limits, the one that comes next first. */
  readonly others: readonly Fit[];
  /** The two typed quantities that set it on its table. */
  readonly pair: readonly string[];
  /** The length or the voltage that was found, and the typed quantity that gives it. */
  readonly found?: { readonly axis: string; readonly by: string };
  /** The voltage that was found, or else the width, where the typed values fix it only weakly. */
  readonly weak?: WeakValue;
  /** Why there is no such transistor. */
  readonly problem?: Problem;
}

export type Problem =
  /** The table does not reach a typed value at this length. `works` has the lengths at which it does. */
  | {
      readonly kind: 'outside';
      readonly error: LookupRangeError;
      readonly works: readonly number[];
    }
  /** No transistor with the typed values keeps this limit, or no length of the table does. */
  | { readonly kind: 'limit'; readonly quantity: string }
  /** No stored length has this typed value beside the others. */
  | { readonly kind: 'steps'; readonly quantity: string }
  /** No value of the open voltage was found that gives the typed values together. */
  | { readonly kind: 'not-found'; readonly axis: string }
  /** The calculation finds no drain or body voltage from a gm/ID and a gate voltage. */
  | { readonly kind: 'alike'; readonly axis: string }
  /** Only one length or voltage is found at a time. */
  | { readonly kind: 'several-open'; readonly axes: readonly string[] }
  | { readonly kind: 'refused'; readonly text: string };

/** The length and the voltages that are axes of a table, without the gate voltage. */
export const placeAxes = (table: AnyTable): string[] =>
  table.grid.axes.map((a) => a.name).filter((a) => a !== SWEEP_AXIS);

/** How many values fix a transistor on a table with these axes. The other voltages are the ones of the table. */
export const valuesNeeded = (axes: readonly string[]): number => axes.length + 2;

/** A quantity of a transistor by its name in the tool. */
export const valueIn = ({ at, result }: Fit, q: string): number | undefined =>
  q in at ? at[q] : q === SWEEP_AXIS ? result.vgs : result.quantities[q];

const isWithin = (v: number | undefined, { min = -Infinity, max = Infinity }: Limit): boolean =>
  v !== undefined && v >= min && v <= max;

/** What a transistor costs, as the goal of a sheet has it: its current times its gate area. */
const costOf = ({ at, result }: Fit): number => result.id * result.W * (at[LENGTH_AXIS] ?? 1);

function sliceAt(table: DeviceTable, at: Place): DeviceTable {
  const bias = Object.fromEntries(Object.entries(at).filter(([a]) => a !== LENGTH_AXIS));
  return Object.keys(bias).length ? fixTable(table, bias) : table;
}

/** The transistors at one length and its voltages that have the two values of `pair`. */
function fitsAt(table: DeviceTable, at: Place, pair: Readonly<Record<string, number>>): Fit[] {
  const slice = sliceAt(table, at);
  const query = { table: slice, L: at[LENGTH_AXIS], ...pair };
  const result = sizeDevice(query);
  return [result, ...result.others.map((near) => sizeDevice({ ...query, near }))].map((result) => ({
    at,
    slice,
    result,
  }));
}

/** The transistor that has the typed values, or what is left to set. `last` has the length and the voltages that the
 *  tool read before. */
export function fiveValues(table: DeviceTable, { values, limits }: Typed, last: Place): FiveValues {
  const axes = placeAxes(table);
  const typed = Object.keys(values);
  const known = independentOf(typed, axes).length;
  const left = valuesNeeded(axes) - known;
  const isFixed = (q: string): boolean => independentOf([...typed, q], axes).length === known;
  const at = Object.fromEntries(axes.map((a) => [a, values[a] ?? last[a]]));
  const open = axes.filter((a) => !(a in values));
  const sizes = typed.filter((q) => !axes.includes(q));
  const pair = sizedFrom(sizes);
  const none: FiveValues = { left, isFixed, at, pair, others: [] };
  const lengths = [...(table.grid.axes.find((a) => a.name === LENGTH_AXIS)?.values ?? [])];
  // Without a quantity that gives the width, the transistor has the width of the table. What does not grow with the
  // width is right then too.
  const isWide = givesWidth(pair) !== undefined;
  const width: Typed['values'] = isWide ? {} : { W: table.meta.W ?? 1e-6 };
  const stated = { ...Object.fromEntries(pair.map((q) => [q, values[q]])), ...width };
  if (Object.keys(stated).length < 2) return none;

  /** The transistors that have the values of the pair at a place of the table, or none. */
  const reached = (place: Place): Fit[] => {
    try {
      return fitsAt(table, place, stated);
    } catch (e) {
      if (e instanceof LookupError) return [];
      throw e;
    }
  };

  /** The answer among the transistors that have the typed values. */
  const among = (fits: readonly Fit[], more: Partial<FiveValues> = {}): FiveValues => {
    const all = [...fits].sort((a, b) => costOf(a) - costOf(b));
    // Two of them have different values of all that is not typed, and the width decides which one is taken.
    if (!isWide && all.length > 1) return none;
    const asked = left === 0 || more.found ? Object.keys(limits) : [];
    const kept = all.filter((fit) => asked.every((q) => isWithin(valueIn(fit, q), limits[q])));
    const [fit, ...others] = kept.length ? kept : all.slice(0, 1);
    const missed = asked.find((q) => !isWithin(valueIn(fit, q), limits[q]));
    const problem =
      missed === undefined ? {} : { problem: { kind: 'limit', quantity: missed } as const };
    const isWhole = left === 0 || more.left === 0;
    const weak = isWhole ? weaklyFixed(table, fit, values, stated, more.found) : undefined;
    return { ...none, at: fit.at, fit, others, ...(weak && { weak }), ...problem, ...more };
  };

  try {
    const given = open.filter(isFixed);
    if (given.length > 1) return { ...none, problem: { kind: 'several-open', axes: given } };
    if (given.length) {
      const [axis] = given;
      const by = sizes.find((q) => !pair.includes(q)) ?? pair[0];
      const isLength = axis === LENGTH_AXIS;
      const found = isLength ? lengths : voltagesOf(table, { ...values, ...width }, at, axis);
      if (found === 'alike') return { ...none, problem: { kind: 'alike', axis } };
      const fits = found
        .flatMap((x) => reached({ ...at, [axis]: x }))
        .filter((fit) => hasAll(fit, values, sizes));
      if (fits.length) return among(fits, { found: { axis, by } });
      return {
        ...none,
        problem: isLength ? { kind: 'steps', quantity: by } : { kind: 'not-found', axis },
      };
    }
    if (left === 1 && open[0] === LENGTH_AXIS) {
      const setting = Object.keys(limits).filter((q) => !isFixed(q));
      if (setting.length) return shortest(setting);
    }
    return among(fitsAt(table, at, stated));
  } catch (e) {
    // A length or a voltage that is still open can reach the values that the last one does not.
    if (left) return none;
    if (e instanceof LookupRangeError) {
      const query = { table: sliceAt(table, at), L: at[LENGTH_AXIS], ...stated };
      return { ...none, problem: { kind: 'outside', error: e, works: sizeableLengths(query) } };
    }
    if (e instanceof LookupError) return { ...none, problem: { kind: 'refused', text: e.message } };
    throw e;
  }

  /** The transistor at the shortest stored length at which it keeps the typed limits. A longer one takes more area. */
  function shortest(setting: readonly string[]): FiveValues {
    const [by] = setting;
    for (const L of lengths) {
      const kept = reached({ ...at, [LENGTH_AXIS]: L }).filter((fit) =>
        Object.keys(limits).every((q) => isWithin(valueIn(fit, q), limits[q])),
      );
      const all = { left: 0, isFixed: () => true };
      if (kept.length) return among(kept, { ...all, found: { axis: LENGTH_AXIS, by } });
    }
    return { ...none, problem: { kind: 'limit', quantity: by } };
  }
}

/** How far a drain or body voltage is moved to read how a quantity changes with it [V]. */
const STEP = 1e-3;

/**
 * The voltage that was found, or else the width, where the typed values fix it only weakly. Each typed value is taken
 * TYPED_ERROR larger, and the slopes of the table say how far the other one then moves. `pair` are the two values that
 * set the transistor at its place, and `found.by` is the one that gives its voltage.
 */
function weaklyFixed(
  table: DeviceTable,
  { at, result }: Fit,
  values: Typed['values'],
  pair: Readonly<Record<string, number>>,
  found?: FiveValues['found'],
): WeakValue | undefined {
  /** The same transistor with other values, or none where the table ends. */
  const sized = (place: Place, stated: typeof pair): Fit | undefined => {
    const slice = sliceAt(table, place);
    try {
      const query = { table: slice, L: place[LENGTH_AXIS], ...stated, near: result.vgs };
      return { at: place, slice, result: sizeDevice(query) };
    } catch (e) {
      if (e instanceof LookupError) return undefined;
      throw e;
    }
  };
  const own = Object.entries(values).filter(([q]) => q in at || q in pair);
  /** How far each of these values moves something, where `moveIn` reads it from the transistor with the larger one. */
  const movesOf = (moveIn: (fit: Fit) => number): MoveBy[] =>
    own.flatMap(([typed, v]) => {
      const larger = { [typed]: v * (1 + TYPED_ERROR) };
      const fit =
        typed in at ? sized({ ...at, ...larger }, pair) : sized(at, { ...pair, ...larger });
      const isVoltage = axisUnit(typed) === 'V';
      return fit
        ? [{ typed, by: moveIn(fit), ...(isVoltage && { own: TYPED_ERROR * Math.abs(v) }) }]
        : [];
    });

  if (found && found.axis !== LENGTH_AXIS) {
    const { axis, by } = found;
    const here = valueIn({ at, result } as Fit, by)!;
    const beside = [-STEP, STEP].flatMap((d) => {
      const read = sized({ ...at, [axis]: at[axis] + d }, pair);
      const v = read && valueIn(read, by);
      return v === undefined ? [] : [{ d, v }];
    });
    const [low, high] = beside.length > 1 ? beside : [{ d: 0, v: here }, ...beside];
    const slope = high && (high.v - low.v) / (high.d - low.d);
    if (!slope) return undefined;
    const moves = movesOf((fit) => (here - valueIn(fit, by)!) / slope);
    return weakFrom({ name: axis, of: { node: axis }, value: at[axis], isOpen: true }, [
      ...moves,
      { typed: by, by: (TYPED_ERROR * here) / slope },
    ]);
  }
  if ('W' in values || result.steep || givesWidth(Object.keys(pair)) === undefined)
    return undefined;
  return weakFrom(
    { name: 'W', of: { transistor: 'W' }, value: result.W, isOpen: true },
    movesOf((fit) => Math.log(fit.result.W / result.W)),
  );
}

/** How near a transistor has to be to each typed value, where its length or a voltage was found [relative]. */
const AS_TYPED = 1e-3;

/** Whether a transistor has the typed values. */
const hasAll = (fit: Fit, values: Typed['values'], quantities: readonly string[]): boolean =>
  quantities.every(
    (q) => Math.abs((valueIn(fit, q) ?? NaN) - values[q]) <= AS_TYPED * Math.abs(values[q] || 1),
  );

/** The values of an open drain or body voltage at which a transistor has all the typed ones. They come from a sheet
 *  with this transistor alone, and its source stands so high that its drain and its body have room on both sides. */
function voltagesOf(
  table: DeviceTable,
  values: Readonly<Record<string, number>>,
  at: Place,
  axis: string,
): number[] | 'alike' {
  const isP = table.meta.polarity?.device === 'p';
  const held = (a: string): readonly number[] =>
    Array.from(table.grid.axes.find((x) => x.name === a)?.values ?? [0]);
  const largest = (a: string): number => Math.max(...held(a).map(Math.abs));
  const source = largest(isP ? 'vds' : 'vsb');
  const top = largest('vds') + largest('vsb');
  /** The voltage of the node on the other end of a drain or body voltage, and back. The table states a voltage with
   *  either sign. */
  const up = (a: string): number => ((a === 'vds') === isP ? -1 : 1);
  const nodeAt = (a: string, v: number): number => source + up(a) * Math.abs(v);
  const sign = held(axis).some((v) => v < 0) ? -1 : 1;
  const ends = [source, nodeAt(axis, largest(axis))];
  const X = 'x';
  const node = (a: string): string | number => (a === axis ? X : nodeAt(a, at[a] ?? 0));
  const own = Object.entries(values).filter(([q]) => !(q in at));
  const { sheet, design } = sheetFile.split({
    formatVersion: 3,
    title: X,
    imposed: { d: node('vds'), b: node('vsb'), s: source, top, g: 'find' },
    params: [
      {
        ...{ name: X, owner: 'choice', unit: 'V', value: 'find' },
        range: { min: Math.min(...ends), max: Math.max(...ends) },
      },
    ],
    transistors: [
      {
        ...{ name: 'M', type: isP ? 'p' : 'n', d: 'd', g: 'g', s: 's', b: 'b', region: 'none' },
        L: at[LENGTH_AXIS],
        ...Object.fromEntries(own),
      },
    ],
  } as sheetFile.FileSheet);
  const { lines } = sheetFile.readSheet(sheet, design);
  if (!lines) return [];
  if (sheetFile.countStatements(lines).tooMany.length) return 'alike';
  const { values: result, ranges } = evaluateSheet(lines, table);
  const others = ranges?.find((r) => r.param === X)?.others ?? [];
  return [result[X], ...others.filter((o) => !o.breaks).map((o) => o.value)]
    .filter(Number.isFinite)
    .map((v) => sign * up(axis) * (v - source));
}

/** Several transistors that have the same typed values, as the list compares them. `stated` has the pair that sets them
 *  with its values. */
export function compared(
  fits: readonly Fit[],
  stated: readonly Stated[],
): { readonly fits: readonly Fitting[]; readonly common: Common } {
  const axes = Object.keys(fits[0].at);
  const isOnePlace = (a: Fit, b: Fit): boolean => axes.every((axis) => a.at[axis] === b.at[axis]);
  const canTurn = stated.length === 2 && givesWidth(stated.map(([q]) => q)) !== undefined;
  const fitting = (fit: Fit): Fitting => ({
    valueOf: (q) => valueIn(fit, q),
    turnTo: (to) => {
      const other = fits[all.indexOf(to)];
      return other && canTurn && isOnePlace(fit, other)
        ? turnBetween(fit.slice, fit.at[LENGTH_AXIS], stated, [fit.result.vgs, other.result.vgs])
        : undefined;
    },
    cost: { current: fit.result.id, area: fit.result.W * fit.at[LENGTH_AXIS] },
  });
  const all = fits.map(fitting);
  // A value that gives the operating point is the one that they share. Two that grow with the width give it together.
  const free = stated.filter(([q]) => widthInvariant(q));
  const shared = (free.length ? free : stated).map(([q, v]) => sharedQuantity(q, v));
  return {
    fits: all,
    common: {
      haveHtml: fits.every((fit) => isOnePlace(fits[0], fit))
        ? havingHtml(shared)
        : 'have these values',
      sharedOf: (q) =>
        stated.flatMap(([name, v]) => (name === q ? [sharedQuantity(name, v)] : []))[0],
      axes,
      hasGoal: true,
    },
  };
}
