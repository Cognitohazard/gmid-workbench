// What one transistor gives over ranges of its voltages: its current, the columns of its table, and the quantities that
// follow from them. A value can carry the limits of its slopes along the values that a search moves (Tilted). The
// conditions of a sheet read them (conditions.ts). Pure; zero DOM.

import { CONSTANTS, thermalScalars } from '../constants';
import { derivedForm, metaScalars, tableHolds, widthInvariant, widthPower } from '../derive';
import { parse, type ExprNode } from '../expr';
import { givesWidth } from '../lookup';
import { BASE_KEYS } from '../namespace';
import type { DeviceTable } from '../types';
import { currentLimits, currentOver, readAs, waysOf } from './currentspan';
import type { Limits } from './cut';
import { add, scale, type Poly } from './linear';
import type { TransistorLine } from './lines';
import {
  hull,
  minus,
  pointSpan,
  product,
  spanOf,
  sum,
  times,
  type Range,
  type Tilted,
} from './span';
import { lengthTable, sloping, type LengthTable, type Volts3 } from './tablelines';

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
const mostGmId = ({ table: { meta }, at }: Device): number => {
  if (meta.temp === undefined || meta.filled?.includes('temp')) return Infinity;
  const most = 1 / thermalScalars(meta.temp).UT;
  return at.mostGmId <= most ? most : Infinity;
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
  // Its gate is no longer on its drain with the drain and the source exchanged.
  const [asDrawn, turned] = [isDiode, false].map((diode) =>
    currentLimits({
      ...{ polarity, table, W, L, limitsBy, isDiode: diode },
      ...{ gateOnSource: false, bodyOnSource: false, bodyOnDrain: false },
      ...waysOf(line),
    }),
  );
  if (!asDrawn || !turned) return stop(`no current for ${path}`);
  const [vds, vsb, vgs] = volts;
  const sized = (lo: number, hi: number, by: 1 | -1): Limits =>
    by > 0 ? { low: lo, high: hi } : { low: -hi, high: -lo };
  const way = polarity === 'p' ? -1 : 1;
  return {
    // The source is at 0 V here.
    current: (v, isTurned, out) => {
      const [d, g] = [sized(v[0], v[1], way), sized(v[4], v[5], way)];
      const b = sized(v[2], v[3], way > 0 ? -1 : 1);
      (isTurned ? turned : asDrawn)(d, g, { low: 0, high: 0 }, b, out);
      out.low /= W;
      out.high /= W;
    },
    volts: [scale(vds, -1), add(vsb, vds), add(vgs, vds, -1)],
  };
}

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

  /** The logarithm of the current of a transistor for each metre of width. */
  lnCurrent(dev: Device, r: Reading): Tilted {
    const v = this.volts(dev, r);
    const ln = (x: number): number => Math.log(x / dev.W0);
    if (this.proof) this.#heldIn(dev, v);
    if (!r.isClamped) {
      const wide: Limits = { low: 0, high: 0 };
      dev.current(v, wide);
      if (!(wide.low <= wide.high)) throw new NoValue();
      return { value: [ln(wide.low), ln(wide.high)], slope: [] };
    }
    const out = sloping();
    const isKnown = dev.at.clamped('id', v, out, true) && out[0] > 0;
    const error = this.#errorOf(dev, 'id', r);
    const value: Range = [ln(out[0]) - error, ln(out[1]) + error];
    return this.#along(dev, value, isKnown ? out : undefined, r);
  }

  /** Takes the part of the voltages of a transistor that counts in a proof. Its current is above zero, and so is its
   *  V_DS. */
  #heldIn(dev: Device, v: Volts3): void {
    if (v[1] < 0) throw new NoValue();
    if (v[0] < 0) v[0] = 0;
    if (this.proof!.hasOutside || dev.at.reach(v) === 'inside') return;
    if (dev.at.reach(v) === 'outside') throw new NoValue();
    v.set(dev.at.toInside(v));
  }

  /** By how much the logarithm of a column can be off in a proof. The slopes say nothing where that is not known. */
  #errorOf(dev: Device, name: string, r: Reading): number {
    if (!this.proof?.hasError) return 0;
    const v = this.volts(dev, r.around ?? r);
    if (v[0] < 0) v[0] = 0;
    const error = dev.at.errorOver(name, v);
    if (error === undefined) r.lacksSlope = true;
    return error ?? 0;
  }

  /** The current for each metre of width of a transistor that can conduct both ways. */
  #signedCurrent(dev: Device, r: Reading): Tilted {
    const at: Limits = { low: Infinity, high: -Infinity };
    // Below its table, its current is not that of the table. It stays between two limits, so its line is a flat one.
    const all = r.around ?? r;
    const isFlat = r.isClamped && this.#isBelowTable(dev, all);
    const over = isFlat ? all : r;
    const one: Limits = { low: 0, high: 0 };
    for (const { of, isTurned } of this.#waysOf(dev, over)) {
      const v = this.volts(of, over);
      if (v[0] < 0) v[0] = 0;
      dev.either!.current(v, isTurned, one);
      // One of the two ways can be outside the table while the other one is inside it.
      if (!(one.low <= one.high)) continue;
      at.low = Math.min(at.low, isTurned ? -one.high : one.low);
      at.high = Math.max(at.high, isTurned ? -one.low : one.high);
    }
    if (!(at.low <= at.high)) throw new NoValue();
    if (!r.isClamped || isFlat) return { value: [at.low, at.high], slope: [] };
    const both = this.#bothWays(dev, r, (of, isTurned) => {
      const one = this.column(of, 'id', r);
      return isTurned ? minus(one) : one;
    });
    return product(both, pointSpan(1 / dev.W0) as Tilted);
  }

  /** The ways that a transistor can conduct over some ranges: as drawn, and with the drain and the source exchanged. */
  #waysOf(dev: Device, r: Reading): { readonly of: Device; readonly isTurned: boolean }[] {
    const { either, ...own } = dev;
    // The table of a diode-connected transistor holds V_DS at V_GS, which is not so with the two nodes exchanged.
    const turned = { ...own, at: own.at.whole };
    const [least, most] = this.volts(dev, r);
    return [
      ...(most >= 0 ? [{ of: own, isTurned: false }] : []),
      ...(least < 0 ? [{ of: { ...turned, volts: either!.volts }, isTurned: true }] : []),
    ];
  }

  /** Whether the V_GS of a transistor is below its table somewhere in the ranges. */
  #isBelowTable(dev: Device, r: Reading): boolean {
    const [lowest] = dev.at.axes[2].values;
    return this.#waysOf(dev, r).some(({ of }) => this.volts(of, r)[4] < lowest);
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
    const isSloped = r.isClamped && dev.at.clamped(name, v, out);
    if (!(out[0] <= out[1])) throw new NoValue();
    const error = this.#errorOf(dev, name, r);
    const by: Range = [Math.exp(-error), Math.exp(error)];
    const slopes = out.slice();
    if (error)
      for (let i = 0; i < 8; i += 2) [slopes[i], slopes[i + 1]] = times([out[i], out[i + 1]], by);
    return this.#along(dev, [slopes[0], slopes[1]], isSloped ? slopes : undefined, r);
  }

  /** The limits of a column for a proof. */
  #columnWithError(dev: Device, name: string, v: Volts3, out: Float64Array): Tilted {
    const { at } = dev;
    this.#heldIn(dev, v);
    const { hasError } = this.proof!;
    const error = hasError || at.reach(v) !== 'inside' ? at.errorOver(name, v) : 0;
    if (error === undefined) {
      const most = name === 'gm:id' ? mostGmId(dev) : Infinity;
      return { value: [at.isPositive(name, v) ? 0 : -Infinity, most], slope: [] };
    }
    at.limits(name, v, out);
    const by = hasError ? error : 0;
    return { value: times([out[0], out[1]], [Math.exp(-by), Math.exp(by)]), slope: [] };
  }

  /** A quantity of a transistor at its size. */
  quantity(dev: Device, name: string, r: Reading): Tilted {
    if (name === dev.by?.quantity) {
      const { curve, times, beside } = dev.by;
      const at = product(this.column(dev, curve, r), pointSpan(times) as Tilted);
      return beside === undefined
        ? at
        : product(at, this.values.value(`d:${dev.path}${beside}`, r));
    }
    if (name === 'gm_id') return this.column(dev, 'gm:id', r);
    const holds = tableHolds(dev.table.grid, metaScalars(dev.table.meta));
    const scalars = metaScalars(dev.table.meta);
    const known = new Map<string, Tilted>();
    /** A quantity at the width of the table. */
    const read = (q: string): Tilted => {
      let at = known.get(q);
      if (at) return at;
      if (VOLTAGES.has(q)) at = this.values.value(`d:${dev.path}${q}`, r);
      else if (q === 'gm_id') at = this.column(dev, dev.by?.quantity === q ? 'gm/id' : 'gm:id', r);
      else if (q === 'id_w' && dev.either) at = this.#signedCurrent(dev, r);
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
    const by = widthPower(name) ?? 0;
    if (!by) return read(name);
    const size = sum(this.values.ln(`d:${dev.path}W`, r), pointSpan(-Math.log(dev.W0)) as Tilted);
    return product(read(name), exp(product(size, pointSpan(by) as Tilted)));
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
