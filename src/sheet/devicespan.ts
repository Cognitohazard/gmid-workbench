// What one transistor gives over ranges of its voltages: its current, the columns of its table, and the quantities that
// follow from them. A value can carry the limits of its slopes along the values that a search moves (Tilted). The
// conditions of a sheet read them (conditions.ts). Pure; zero DOM.

import { CONSTANTS, thermalScalars } from '../constants';
import { derivedForm, metaScalars, tableHolds, widthInvariant, widthPower } from '../derive';
import { parse, type ExprNode } from '../expr';
import { givesWidth } from '../lookup';
import { BASE_KEYS, columnRead } from '../namespace';
import type { DeviceTable } from '../types';
import { currentLimits, currentOver, EDGE, firstVdsOf, readAs, waysOf } from './currentspan';
import type { Limits } from './cut';
import { add, scale, type Poly } from './linear';
import type { TransistorLine } from './lines';
import { mostPastWeakEnd } from './off';
import {
  hull,
  magnitude,
  minus,
  pointSpan,
  product,
  spanOf,
  sum,
  times,
  type Range,
  type Tilted,
} from './span';
import { lengthTable, sloping, type LengthTable, type Sloping, type Volts3 } from './tablelines';

/** How a proof reads the tables. The limits of every column then hold over whole ranges. */
export interface ProofReading {
  /** Outside its table, a transistor can have any current that follows from the table. If not, it has none there. */
  readonly hasOutside: boolean;
  /** Everything that a table gives takes in its estimated error. */
  readonly hasError: boolean;
}

/** The largest gm/ID that a transistor can have at any voltages [1/V]: q/kT, because its current rises with V_GS at most
 *  as fast as the density of carriers over a barrier. A device whose table goes above this has another current too, for
 *  example the one that a floating body switches on, and then nothing limits it. Nor does anything where the table states
 *  no temperature. */
const mostGmId = ({ table: { meta } }: Device, inTable: number): number => {
  if (meta.temp === undefined || meta.filled?.includes('temp')) return Infinity;
  const most = 1 / thermalScalars(meta.temp).UT;
  return inTable <= most ? most : Infinity;
};

/** The voltages at which a table is read. */
export const VOLTAGES: ReadonlySet<string> = new Set(['vgs', 'vds', 'vsb']);

/** A quantity on whose own curve the operating point of a transistor is placed, where that is a quotient of two columns
 *  of its table: the f_T is gm/cgg over 2π. The quotient runs straight along V_GS between two points of the table, which
 *  the quotient of two straight columns does not (tablelines.ts). */
export interface PlacingCurve {
  readonly quantity: string;
  /** The quotient, such as `gm/cgg`, and how often it counts. */
  readonly curve: string;
  readonly times: number;
  /** The quantity that takes the width out of it, where it grows with the width: a gds is placed by its part of the
   *  current. */
  readonly beside?: string;
}

/** The curve that two quantities, or one that the width does not change, place a transistor of a table on. Undefined
 *  where that is a column of the table itself. */
export function placingCurve(
  table: DeviceTable,
  stated: readonly string[],
): PlacingCurve | undefined {
  const free = stated.find(widthInvariant);
  const beside = free === undefined ? givesWidth(stated) : undefined;
  const quantity = free ?? stated.find((q) => q !== beside)!;
  const holds = tableHolds(table.grid, metaScalars(table.meta));
  const own = productOf(parse(quantity), holds);
  const by = beside === undefined || beside === 'W' ? undefined : productOf(parse(beside), holds);
  if (!own || (beside !== undefined && beside !== 'W' && !by))
    return stop(`${quantity} is no quotient of two columns`);
  const { times, of } = by ? over(own, by) : own;
  const powers = [...of].filter(([, n]) => n);
  if (powers.length === 1 && powers[0][1] === 1) return undefined;
  const [above, below] = [1, -1].map((n) => powers.find(([, power]) => power === n)?.[0]);
  if (powers.length !== 2 || !above || !below)
    return stop(`${quantity} is no quotient of two columns`);
  return { quantity, curve: `${above}/${below}`, times, ...(by ? { beside } : {}) };
}

/** A product of columns of a table, each to a power, and a number. */
interface Product {
  readonly times: number;
  readonly of: ReadonlyMap<string, number>;
}
function over(a: Product, b: Product, by = -1): Product {
  const of = new Map(a.of);
  for (const [q, n] of b.of) of.set(q, (of.get(q) ?? 0) + by * n);
  return { times: a.times * b.times ** by, of };
}
function productOf(n: ExprNode, holds: (name: string) => boolean): Product | undefined {
  if (n.type === 'Literal') return { times: Number(n.value), of: new Map() };
  if (n.type === 'Identifier') {
    if (Object.hasOwn(CONSTANTS, n.name)) return { times: CONSTANTS[n.name], of: new Map() };
    // A column is taken at one width.
    if (n.name === 'w') return { times: 1, of: new Map() };
    const form = BASE_KEYS.has(n.name) ? undefined : derivedForm(n.name, holds);
    return form
      ? productOf(parse(form.compiled.src), holds)
      : { times: 1, of: new Map([[n.name, 1]]) };
  }
  if (n.type !== 'BinaryExpression' || !['*', '/'].includes(n.operator)) return undefined;
  const [a, b] = [n.left, n.right].map((of) => productOf(of, holds));
  return a && b && over(a, b, n.operator === '*' ? 1 : -1);
}

/** A transistor, with its voltages as straight lines of node voltages. */
export interface Device {
  readonly path: string;
  readonly by: PlacingCurve | undefined;
  readonly at: LengthTable;
  readonly current: (v: Volts3, out: Limits) => void;
  readonly table: DeviceTable;
  readonly L: number;
  /** V_DS, V_SB and V_GS. */
  readonly volts: readonly Poly[];
  readonly W0: number;
  /** For a transistor whose current can flow both ways. */
  readonly either?: {
    /** The current for each metre of width, as drawn or with the drain and the source exchanged. V_DS is not below
     *  zero. */
    readonly current: (v: Volts3, isTurned: boolean, out: Limits) => void;
    /** The three voltages with the drain and the source exchanged. */
    readonly volts: readonly Poly[];
  };
}

/** One reading of the values: the ranges that they have, and what was calculated in them. */
export interface Reading {
  readonly low: Float64Array;
  readonly high: Float64Array;
  readonly known: Map<string, Tilted>;
  /** Whether a slope is asked for. */
  readonly isSloped: boolean;
  /** Each voltage past an end of a table counts as that end (LengthTable.clamped). */
  readonly isClamped: boolean;
  /** A table was read over a range that is too wide for its slopes, or where nothing shows its error. */
  lacksSlope: boolean;
  /** An expression is read beside the conditions. What none of them gives follows from the sheet or from a table then. */
  readonly isBeside: boolean;
  /** The ranges that the error of the tables is taken over, where they are not its own. */
  readonly around?: Reading;
}

/** Thrown where a term has no value for any of the present values, as outside a table. */
export class NoValue extends Error {}
/** Thrown where something can't be read over ranges, with the expression that can't where it is one. */
export class NotWritten extends Error {
  constructor(
    why: string,
    readonly expr?: string,
  ) {
    super(why);
  }
}
/** Stops where something can't be read over ranges, with the reason. */
export const stop = (why: string, expr?: string): never => {
  throw new NotWritten(why, expr);
};

/** What a transistor is, for reading it over ranges. */
interface DeviceAsked extends Pick<Device, 'path' | 'by' | 'table' | 'L' | 'volts'> {
  readonly line: TransistorLine;
  /** Whether its gate is on its drain. */
  readonly isDiode: boolean;
  /** Whether its current can flow both ways. */
  readonly isEither: boolean;
  /** Its width, where that is known. */
  readonly W: number | undefined;
  readonly proof: ProofReading | undefined;
}

/** A transistor to read over ranges. */
export function deviceOf({ line, isDiode, isEither, W, proof, ...of }: DeviceAsked): Device {
  const { path, table, L } = of;
  const polarity = line.polarity ?? 'n';
  const asked = readAs(polarity, { table, L, isChecked: false });
  const limitsBy = proof ? (proof.hasError ? 'with-error' : 'table') : 'in-table';
  const current = currentOver({ polarity, table, L, isDiode }, limitsBy);
  if (!asked || !current || !table.meta.W) return stop(`no signs for ${path}`);
  return {
    ...(isEither ? { either: eitherWay({ ...of, W, isDiode }, line, limitsBy) } : {}),
    ...of,
    at: lengthTable(table, L, asked.signs, isDiode),
    current,
    W0: table.meta.W,
  };
}

/** What a transistor has besides, where its current can flow both ways. */
function eitherWay(
  {
    path,
    table,
    L,
    volts,
    isDiode,
    W: known,
  }: Pick<DeviceAsked, 'path' | 'table' | 'L' | 'volts' | 'isDiode' | 'W'>,
  line: TransistorLine,
  limitsBy: 'with-error' | 'table' | 'in-table',
): Device['either'] {
  const polarity = line.polarity ?? 'n';
  // A switch counts as off by the current that it has at its own width.
  const W = known !== undefined && known > 0 ? known : 1;
  const currentIn = currentLimits({
    ...{ polarity, table, W, L, limitsBy, isDiode },
    ...{ gateOnSource: false, bodyOnSource: false, bodyOnDrain: false },
    ...waysOf(line),
  });
  if (!currentIn) return stop(`no current for ${path}`);
  const [vds, vsb, vgs] = volts;
  const sized = (lo: number, hi: number, by: 1 | -1): Limits =>
    by > 0 ? { low: lo, high: hi } : { low: -hi, high: -lo };
  const way = polarity === 'p' ? -1 : 1;
  const zero: Limits = { low: 0, high: 0 };
  return {
    // The end that the current leaves at is at 0 V here.
    current: (v, isTurned, out) => {
      const [d, g] = [sized(v[0], v[1], way), sized(v[4], v[5], way)];
      const b = sized(v[2], v[3], way > 0 ? -1 : 1);
      if (isTurned) {
        currentIn(zero, g, d, b, out);
        [out.low, out.high] = [-out.high, -out.low];
      } else currentIn(d, g, zero, b, out);
      out.low /= W;
      out.high /= W;
    },
    volts: [scale(vds, -1), add(vsb, vds), add(vgs, vds, -1)],
  };
}

/** Puts the limits of a current in order. Rounding can put the smallest above the largest where the two are the same. A
 *  transistor without a current has none that are finite. */
function inOrder(out: Limits): void {
  if (out.low > out.high && Number.isFinite(out.low)) [out.low, out.high] = [out.high, out.low];
}

/** The slopes of the current along the voltages of a transistor. */
const CONDUCTANCES: ReadonlySet<string> = new Set(['gm', 'gds', 'gmb']);
const ANY: Range = [-Infinity, Infinity];
/** What a conductance or V_DSAT can be past the last stored V_SB, as a multiple of its value there. Both mostly fall. In
 *  strong inversion, more V_SB makes the vertical field smaller and the mobility larger, so gm can rise by some per
 *  cent, and so can V_DSAT in weak inversion. */
const MOST_BY_BODY = 2;
/** By what factor gm/ID can be past its limits past the ends of V_GS and V_SB. A second effect can turn round the way
 *  that it moves there: a leakage far below threshold, a V_SB that takes a transistor back into weak inversion, or the
 *  vertical field in triode. On the tables of sky130 and gf180mcu, this gives at most 14 %. */
const MOST_BY_OTHERS = 1.2;

/** Between which V_DS, V_SB and V_GS a table has values. One with a single value of a voltage counts at any. */
const endsOf = ({ axes }: LengthTable): readonly Range[] =>
  axes.map(({ values, ends: { low, high } }) =>
    values.length === 1 ? ANY : [low - EDGE, high + EDGE],
  );

/** What gives the values of the sheet over ranges (conditions.ts). */
interface ValuesOver {
  /** The range of a sum of values. */
  readonly rangeOf: (form: Poly, r: Reading) => Range;
  /** The same with its slopes. */
  readonly poly: (form: Poly, r: Reading) => Tilted;
  /** An unknown by its id, and its logarithm. */
  readonly value: (id: string, r: Reading) => Tilted;
  readonly ln: (id: string, r: Reading) => Tilted;
}

/** The quantities that are below zero where the current of a transistor is turned round. */
const SIGNED: ReadonlySet<string> = new Set(['id', 'id_w']);

/** Reads transistors over ranges of the values of a sheet. */
export class DeviceSpans {
  constructor(
    readonly values: ValuesOver,
    readonly proof: ProofReading | undefined,
  ) {}

  /** The ranges of the three voltages of a transistor. One that can't conduct both ways has a V_DS that is not below
   *  zero. */
  volts({ volts }: Pick<Device, 'volts'>, r: Reading): Volts3 {
    const out = new Float64Array(6);
    for (let a = 0; a < 3; a++) {
      const [lo, hi] = this.values.rangeOf(volts[a], r);
      out[2 * a] = lo;
      out[2 * a + 1] = hi;
    }
    return out;
  }

  /** What a table gives along the three voltages, as a quantity along the values to find. */
  #along(
    { volts }: Pick<Device, 'volts'>,
    value: Range,
    slopes: Float64Array | undefined,
    r: Reading,
  ): Tilted {
    if (!r.isSloped) return { value, slope: [] };
    if (!slopes) {
      r.lacksSlope = true;
      return { value, slope: [] };
    }
    return volts.reduce<Tilted>(
      (all, form, a) => {
        const { slope } = this.values.poly(form, r);
        return sum(all, {
          value: [0, 0],
          slope: product({ value: [slopes[2 + 2 * a], slopes[3 + 2 * a]], slope: [] } as Tilted, {
            value: [1, 1],
            slope,
          }).slope,
        });
      },
      { value, slope: [] },
    );
  }

  /** The limits of the current of a transistor for each metre of width while its voltages lie in the ranges `v`. For one
   *  that can conduct both ways, `turned` are the ranges with the drain and the source exchanged. The smallest is above
   *  the largest one where the transistor has no current. */
  current(dev: Device, v: Volts3, turned: Volts3 | undefined, out: Limits): void {
    if (!dev.either) {
      if (this.proof && !this.#heldIn(dev, v)) [out.low, out.high] = [Infinity, -Infinity];
      else dev.current(v, out);
      out.low /= dev.W0;
      out.high /= dev.W0;
      inOrder(out);
      return;
    }
    let [low, high] = [Infinity, -Infinity];
    // One of the two ways can be outside the table while the other one is inside it.
    if (v[1] >= 0) {
      if (v[0] < 0) v[0] = 0;
      dev.either.current(v, false, out);
      inOrder(out);
      if (out.low <= out.high) [low, high] = [out.low, out.high];
    }
    if (turned && turned[1] >= 0) {
      if (turned[0] < 0) turned[0] = 0;
      dev.either.current(turned, true, out);
      inOrder(out);
      if (out.low <= out.high) [low, high] = [Math.min(low, -out.high), Math.max(high, -out.low)];
    }
    [out.low, out.high] = [low, high];
  }

  /** The current of a transistor for each metre of width, or its logarithm, while its voltages lie in the ranges `v`: its
   *  limits, and then those of its slopes along the voltages. A voltage past an end of the table counts as that end. The
   *  error of a proof is the one over `around`. Where the transistor can be outside its table there, its slopes are not
   *  known, but its current stays between two limits. So its line is a flat one between them. False where nothing is
   *  known. */
  line(
    dev: Device,
    v: Volts3,
    around: Volts3,
    { isLog, hasSlopes }: { readonly isLog: boolean; readonly hasSlopes: boolean },
    out: Sloping,
  ): boolean {
    const isBelow = dev.either && around[4] < dev.at.axes[2].ends.low;
    if (isBelow || this.#isPast(dev, around)) return false;
    let isKnown = dev.at.clamped('id', v, out, isLog, hasSlopes) || !hasSlopes;
    const error = this.#errorOver(dev, 'id', around);
    isKnown &&= error !== undefined && (!isLog || out[0] > 0);
    const by = error ?? 0;
    const jump = this.proof && !dev.either ? this.#jumpOf(dev, around) : 0;
    if (isLog) {
      isKnown &&= !jump;
      out[0] = Math.log(out[0] / dev.W0) - by;
      out[1] = Math.log(out[1] / dev.W0) + by;
      return isKnown;
    }
    const [least, most] = [Math.exp(-by) / dev.W0, Math.exp(by) / dev.W0];
    for (let i = 0; i < 8; i += 2) {
      out[i] *= out[i] < 0 ? most : least;
      out[i + 1] *= out[i + 1] < 0 ? least : most;
    }
    out[0] -= jump;
    return isKnown;
  }

  /** The current of a transistor for each metre of width. */
  density(dev: Device, r: Reading): Tilted {
    return dev.either ? this.#signedCurrent(dev, r) : this.#oneWay(dev, r, false);
  }

  /** The logarithm of the current of a transistor for each metre of width. */
  lnCurrent(dev: Device, r: Reading): Tilted {
    return this.#oneWay(dev, r, true);
  }

  #oneWay(dev: Device, r: Reading, isLog: boolean): Tilted {
    const v = this.volts(dev, r);
    if (!r.isClamped) {
      const wide: Limits = { low: 0, high: 0 };
      this.current(dev, v, undefined, wide);
      if (!(wide.low <= wide.high)) throw new NoValue();
      const { low, high } = wide;
      return { value: isLog ? [Math.log(low), Math.log(high)] : [low, high], slope: [] };
    }
    if (this.proof && !this.#heldIn(dev, v)) throw new NoValue();
    const out = sloping();
    const around = r.around ? this.volts(dev, r.around) : v;
    const isKnown = this.line(dev, v, around, { isLog, hasSlopes: true }, out);
    return this.#along(dev, [out[0], out[1]], isKnown ? out : undefined, r);
  }

  /** Takes the part of the voltages of a transistor that counts in a proof. Its current is above zero, and so is its
   *  V_DS. False where no part does. */
  #heldIn(dev: Device, v: Volts3): boolean {
    if (v[1] < 0) return false;
    if (v[0] < 0) v[0] = 0;
    if (this.proof!.hasOutside || dev.at.reach(v) === 'inside') return true;
    if (dev.at.reach(v) === 'outside') return false;
    v.set(dev.at.toInside(v));
    return true;
  }

  /** Whether a transistor can be outside its table, where a proof takes in more than what the table has at its end. */
  #isPast(dev: Device, v: Volts3): boolean {
    if (!this.proof?.hasOutside) return false;
    return dev.at.reach(v[0] < 0 ? v.map((x, i) => (i ? x : 0)) : v) !== 'inside';
  }

  /** By how much the logarithm of a column can be off in a proof. The slopes say nothing where that is not known. */
  #errorOf(dev: Device, name: string, r: Reading): number {
    if (!this.proof?.hasError) return 0;
    const error = this.#errorOver(dev, name, this.volts(dev, r.around ?? r));
    if (error === undefined) r.lacksSlope = true;
    return error ?? 0;
  }
  #errorOver(dev: Device, name: string, v: Volts3): number | undefined {
    if (!this.proof?.hasError) return 0;
    if (v[0] < 0) {
      v = v.slice();
      v[0] = 0;
    }
    return dev.at.errorOver(name, v);
  }

  /** The current for each metre of width of a transistor that can conduct both ways. */
  #signedCurrent(dev: Device, r: Reading): Tilted {
    if (!r.isClamped) {
      const at: Limits = { low: 0, high: 0 };
      const turned = this.volts({ volts: dev.either!.volts }, r);
      this.current(dev, this.volts(dev, r), turned, at);
      if (!(at.low <= at.high)) throw new NoValue();
      return { value: [at.low, at.high], slope: [] };
    }
    const both = this.#bothWays(dev, r, (of, isTurned) => {
      const one = this.column(of, 'id', r);
      return isTurned ? minus(one) : one;
    });
    const around = r.around ?? r;
    const jump =
      this.#jumpOf(dev, this.volts(dev, around), this.volts({ volts: dev.either!.volts }, around)) *
      dev.W0;
    const [low, high] = both.value;
    const held = jump ? { ...both, value: [low - jump, high + jump] as Range } : both;
    return product(held, pointSpan(1 / dev.W0) as Tilted);
  }

  /** By how much the current of a transistor can jump at a V_DS of 0 V, for each metre of width. A table can hold a
   *  current there, although none flows without a V_DS. The slopes say nothing of this jump. For a transistor that can
   *  conduct both ways, `turned` are the ranges with the drain and the source exchanged. */
  #jumpOf(dev: Device, volts: Volts3, turned?: Volts3): number {
    if (volts[0] > 0 || volts[1] < 0) return 0;
    const v = volts.slice();
    v[0] = v[1] = 0;
    // A gate on the drain is at 0 V there too.
    if (dev.at !== dev.at.whole) v[4] = v[5] = 0;
    if (turned) {
      turned[0] = turned[1] = 0;
      // The drain and the source are at one voltage there, so the two ways have the same V_SB and V_GS.
      for (const i of [2, 4]) {
        v[i] = turned[i] = Math.max(v[i], turned[i]);
        v[i + 1] = turned[i + 1] = Math.min(v[i + 1], turned[i + 1]);
        if (!(v[i] <= v[i + 1])) return 0;
      }
    }
    const at: Limits = { low: 0, high: 0 };
    this.current(dev, v, turned, at);
    return at.low <= at.high ? at.high - at.low : 0;
  }

  /** The ways that a transistor can conduct over some ranges: as drawn, and with the drain and the source exchanged. */
  #waysOf(dev: Device, r: Reading): { readonly of: Device; readonly isTurned: boolean }[] {
    const { either, ...own } = dev;
    // The table of a diode-connected transistor holds V_DS at V_GS, which is not so with the two nodes exchanged.
    const turned = { ...own, at: own.at.whole };
    const [least, most] = this.volts(dev, r);
    return [
      ...(most >= 0 ? [{ of: own, isTurned: false }] : []),
      ...(least <= 0 ? [{ of: { ...turned, volts: either!.volts }, isTurned: true }] : []),
    ];
  }

  /** Whether the V_GS of a transistor is below its table somewhere in the ranges. */
  #isBelowTable(dev: Device, r: Reading): boolean {
    const { low } = dev.at.axes[2].ends;
    return this.#waysOf(dev, r).some(({ of }) => this.volts(of, r)[4] < low);
  }

  /** What a transistor has over all of its voltages, where its current can flow both ways. The operating point is the
   *  one with the drain and the source exchanged where V_DS is below zero. */
  #bothWays(dev: Device, r: Reading, read: (of: Device, isTurned: boolean) => Tilted): Tilted {
    const all: Tilted[] = [];
    for (const { of, isTurned } of this.#waysOf(dev, r))
      try {
        all.push(read(of, isTurned));
      } catch (e) {
        // One of the two ways can be outside the table while the other one is inside it.
        if (!(e instanceof NoValue)) throw e;
      }
    if (!all.length) throw new NoValue();
    if (r.isSloped && this.#isBelowTable(dev, r)) r.lacksSlope = true;
    const [a, b] = all;
    if (!b) return a;
    return {
      value: hull(a.value, b.value),
      slope: Array.from({ length: Math.max(a.slope.length, b.slope.length) }, (_, i) =>
        (i % 2 ? Math.max : Math.min)(a.slope[i] ?? 0, b.slope[i] ?? 0),
      ),
    };
  }

  /** A column of the table of a transistor, or gm/ID. */
  column(dev: Device, name: string, r: Reading): Tilted {
    if (dev.either) return this.#bothWays(dev, r, (of) => this.column(of, name, r));
    const v = this.volts(dev, r);
    const out = sloping();
    if (this.proof && !r.isClamped) return this.#columnWithError(dev, name, v, out);
    if (!r.isClamped) dev.at.limits(name, v, out);
    const isSloped =
      r.isClamped &&
      dev.at.clamped(name, v, out) &&
      !this.#isPast(dev, r.around ? this.volts(dev, r.around) : v);
    if (!(out[0] <= out[1])) throw new NoValue();
    const error = this.#errorOf(dev, name, r);
    const by: Range = [Math.exp(-error), Math.exp(error)];
    const slopes = out.slice();
    if (error)
      for (let i = 0; i < 8; i += 2) [slopes[i], slopes[i + 1]] = times([out[i], out[i + 1]], by);
    return this.#along(dev, [slopes[0], slopes[1]], isSloped ? slopes : undefined, r);
  }

  /** What a column can be at some voltages, with the error of the table and past the ends of it. */
  limitsInProof(dev: Device, name: string, v: Volts3): Range {
    const spans = new DeviceSpans(this.values, { hasError: true, hasOutside: true });
    return spans.#columnWithError(dev, name, v, sloping()).value;
  }

  /** The limits of a column for a proof. */
  #columnWithError(dev: Device, name: string, v: Volts3, out: Float64Array): Tilted {
    const { at } = dev;
    if (!this.#heldIn(dev, v)) throw new NoValue();
    const { hasError } = this.proof!;
    const error = hasError || at.reach(v) !== 'inside' ? at.errorOver(name, v) : 0;
    if (error === undefined) {
      const most = name === 'gm:id' ? mostGmId(dev, at.mostGmId) : Infinity;
      const [low, high] = name === 'vdsat' ? this.#vdsatAtEnd(dev, v) : this.#beside(dev, name, v);
      const least = at.isPositive(name, v) ? 0 : -Infinity;
      return { value: [Math.max(least, low), Math.min(most, high)], slope: [] };
    }
    at.limits(name, v, out);
    const by = hasError ? error : 0;
    return { value: times([out[0], out[1]], [Math.exp(-by), Math.exp(by)]), slope: [] };
  }

  /** What a table says of a column where it does not show its error, past an end or below the first stored V_DS. Below the
   *  lowest V_GS, the current goes on to fall as in weak inversion, and each conductance falls with it. So gm/ID is there
   *  at least what it is at that end. Above the highest V_GS, it is at most that. At one V_GS, more V_SB makes the
   *  inversion weaker, and more V_DS too. A conductance then falls, or it rises a little (MOST_BY_BODY). */
  #beside(dev: Device, name: string, v: Volts3): Range {
    const { at, table } = dev;
    const isRatio = name === 'gm/id' || name === 'gm:id';
    const [D, B, G] = endsOf(at);
    const isDiode = at !== at.whole;
    const isBelow = v[4] < G[0];
    const isUnknown =
      !(isRatio || CONDUCTANCES.has(name)) ||
      (!isDiode && (v[0] < D[0] || v[1] > D[1])) ||
      v[2] < B[0] ||
      (isBelow && mostPastWeakEnd(table) === Infinity);
    if (isUnknown) return ANY;
    const first = firstVdsOf(table);
    const over = (of: Volts3): Range => {
      const isFirst = of[isDiode ? 4 : 0] < first;
      const start = isFirst && isRatio ? at.gmIdWithoutVds(of) : undefined;
      if (isFirst && !start) return ANY;
      const on = isFirst ? at.whole : at;
      const by = isFirst
        ? Float64Array.of(first, Math.max(first, of[isDiode ? 5 : 1]), ...of.slice(2))
        : of;
      const error = this.proof!.hasError ? on.errorOver(name, by) : 0;
      if (error === undefined) return ANY;
      const out = sloping();
      on.limits(name, by, out);
      const rise = isFirst && isRatio ? Math.exp(on.riseBelowFirst(of)) : 1;
      const most: Range = [out[0], out[1] * rise];
      const limits = start ? on.withCurrentAtZero(of, hull(start, most)) : most;
      return limits ? times(limits, [Math.exp(-error), Math.exp(error)]) : ANY;
    };
    const held = at.toInside(v);
    const [low, high] = over(held);
    const isAbove = v[5] > G[1];
    const isPastBody = v[3] > B[1];
    if (isRatio) {
      const isWeaker = isBelow || isPastBody;
      return [
        isAbove ? -Infinity : low / (isWeaker ? MOST_BY_OTHERS : 1),
        isWeaker ? mostGmId(dev, high) : high * (isAbove ? MOST_BY_OTHERS : 1),
      ];
    }
    if (isAbove) return ANY;
    const most = (isPastBody ? MOST_BY_BODY : 1) * high;
    if (!isBelow) return [-Infinity, most];
    held[5] = held[4];
    return [-Infinity, Math.max(most, mostPastWeakEnd(table) * over(held)[1])];
  }

  /** What a table says of V_DSAT past an end. It rises with the inversion, so with V_GS and with V_DS, and it falls with
   *  V_SB or rises a little (MOST_BY_BODY). Below the first stored V_DS it has the error of that step. */
  #vdsatAtEnd({ at, table }: Device, v: Volts3): Range {
    if (at !== at.whole) return ANY;
    const [D, B, G] = endsOf(at);
    const held = at.toInside(v);
    const first = firstVdsOf(table);
    const from = Float64Array.of(
      Math.max(held[0], first),
      Math.max(held[1], first),
      ...held.slice(2),
    );
    const error = this.proof!.hasError ? at.errorOver('vdsat', from) : 0;
    if (error === undefined) return ANY;
    const out = sloping();
    at.limits('vdsat', held, out);
    const [low, high] = times([out[0], out[1]], [Math.exp(-error), Math.exp(error)]);
    const isPastBody = v[3] > B[1];
    return [
      v[4] < G[0] || isPastBody ? -Infinity : low,
      v[1] > D[1] || v[2] < B[0] || v[5] > G[1] ? Infinity : (isPastBody ? MOST_BY_BODY : 1) * high,
    ];
  }

  /** Whether a table gives a quantity, as a column or by a form that it holds. */
  #hasQuantity({ table: { grid, meta } }: Device, name: string): boolean {
    return grid.quantities.has(name) || !!derivedForm(name, tableHolds(grid, metaScalars(meta)));
  }

  /** What stands for a quantity where the calculation has no number for it. In a proof it can have any value. */
  #withoutNumber(r: Reading): Tilted {
    if (!this.proof) throw new NoValue();
    r.lacksSlope = true;
    return { value: ANY, slope: [] };
  }

  /** A quantity of a transistor at its size. Where its current is turned round, a quantity of one end, such as C_gd, is
   *  that of the other end of its channel. */
  quantity(dev: Device, name: string, r: Reading): Tilted {
    if (dev.either && !SIGNED.has(name))
      return this.#ofEither(dev, name, r, (of, column) => this.quantity(of, column, r));
    if (name === dev.by?.quantity) {
      const { curve, times, beside } = dev.by;
      const at = product(this.column(dev, curve, r), pointSpan(times) as Tilted);
      return beside === undefined
        ? at
        : product(at, this.values.value(`d:${dev.path}${beside}`, r));
    }
    if (name === 'gm_id') return this.column(dev, 'gm:id', r);
    const at = this.atTableWidth(dev, name, r);
    const by = widthPower(name) ?? 0;
    if (!by) return at;
    const size = sum(this.values.ln(`d:${dev.path}W`, r), pointSpan(-Math.log(dev.W0)) as Tilted);
    return product(at, exp(product(size, pointSpan(by) as Tilted)));
  }

  /** What a quantity of a transistor can be over all of its voltages, where its current can flow both ways. */
  #ofEither(
    dev: Device,
    name: string,
    r: Reading,
    read: (of: Device, column: string) => Tilted,
  ): Tilted {
    return this.#bothWays(dev, r, (of, isTurned) => {
      const column = columnRead(name, isTurned);
      return column === name || this.#hasQuantity(of, column)
        ? read(of, column)
        : this.#withoutNumber(r);
    });
  }

  /** A quantity that a transistor has at its voltages with the width of its table. */
  atTableWidth(dev: Device, name: string, r: Reading): Tilted {
    if (dev.either && !SIGNED.has(name))
      return this.#ofEither(dev, name, r, (of, column) => this.atTableWidth(of, column, r));
    const holds = tableHolds(dev.table.grid, metaScalars(dev.table.meta));
    const scalars = metaScalars(dev.table.meta);
    const known = new Map<string, Tilted>();
    const read = (q: string): Tilted => {
      let at = known.get(q);
      if (at) return at;
      if (VOLTAGES.has(q)) at = this.values.value(`d:${dev.path}${q}`, r);
      else if (q === 'gm_id') at = this.column(dev, dev.by?.quantity === q ? 'gm/id' : 'gm:id', r);
      else if (q === 'id_w' && dev.either) at = this.#signedCurrent(dev, r);
      // The sheet calculates gm from the gm/ID that places the operating point. What is derived from gm has the one of
      // the table.
      else if (name === 'gm' && q === name && dev.by?.quantity === 'gm_id')
        at = product(read('gm_id'), magnitude(read('id')));
      else if (q === 'id')
        at = product(
          dev.either ? this.#signedCurrent(dev, r) : exp(this.lnCurrent(dev, r)),
          pointSpan(dev.W0) as Tilted,
        );
      else {
        const hasColumn = dev.table.grid.quantities.has(q);
        const form = hasColumn && BASE_KEYS.has(q) ? undefined : derivedForm(q, holds);
        if (form) at = spanOf<Tilted>(parse(form.compiled.src), read, true);
        else if (hasColumn) at = this.column(dev, q, r);
        else if (Object.hasOwn(scalars, q)) at = pointSpan(scalars[q]);
        else if (Object.hasOwn(CONSTANTS, q)) at = pointSpan(CONSTANTS[q]);
        else return stop(`${dev.path}${q} has no column`);
      }
      known.set(q, at);
      return at;
    };
    return read(name);
  }
}

/** The exponential of a value. */
export const exp = (a: Tilted): Tilted => {
  const value: Range = [Math.exp(a.value[0]), Math.exp(a.value[1])];
  return { value, slope: slopesBy(a.slope, value) };
};

/** The logarithm of a value, down to minus infinity at zero. */
export const ln = (a: Tilted): Tilted => {
  const [lo, hi] = a.value;
  if (!(hi > 0)) throw new NoValue();
  if (!(lo > 0))
    return {
      value: [-Infinity, Math.log(hi)],
      slope: a.slope.map((_, i) => (i % 2 ? Infinity : -Infinity)),
    };
  return { value: [Math.log(lo), Math.log(hi)], slope: slopesBy(a.slope, [1 / hi, 1 / lo]) };
};
function slopesBy(slopes: readonly number[], by: Range): number[] {
  const out: number[] = [];
  for (let i = 0; i < slopes.length; i += 2) out.push(...times([slopes[i], slopes[i + 1]], by));
  return out;
}
