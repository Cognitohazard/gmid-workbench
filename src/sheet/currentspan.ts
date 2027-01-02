// The smallest and the largest current that a transistor of known width and length can carry while its
// nodes move within ranges. The search for node voltages (cut.ts) asks for them many times.
//
// The current rises with V_GS and V_DS and falls with V_SB, so its two limits over a range are at two
// corners of it. The engine reads a table by straight lines between the points of a finer table (read/), so
// two reads there give them exactly. The few places where the current of a table moves the other way are
// found once for each table and length, and a limit there takes in by how much it does.
//
// The table itself can be off between its stored points. A caller that needs a proof asks for limits that take
// in the estimate of this error too (currenterror.ts).
//
// Outside its table, a transistor has no exact current. A limit there is the nearest edge of the table on
// the side where the edge is the larger or the smaller one, and 0 or no limit on the other side. Below the
// lowest V_GS, the error of the table widens the limit of the edge (mostPastWeakEnd).
//
// A MOS transistor is symmetric. Where the drain is below the source, the two change places, and the
// current flows backward. Pure; zero DOM.

import { Held } from '../grid';
import { fineLines, type FineLines, type PointAxis, type Shift } from '../read';
import type { DeviceTable, OutsideTable } from '../types';
import { errorOf, type CurrentError } from './currenterror';
import { BODY, DRAIN, GATE, LEVEL, NO_CURRENT, turnsOf, type Turns } from './currentturns';
import type { Limits } from './cut';
import { axesOf, signsOf } from './forms';
import { readsBelowFirstStep, shifted, shiftsAnywhere } from './tableshift';
import { isSwitch, type TransistorLine } from './lines';
import { isOffAt, mostPastEnd, mostPastWeakEnd, offFrom } from './off';
import { isAtStart, outsideBy } from './outsidetable';
import { diodeFolded } from './transistor';

/** A voltage this close to the end of a table counts as inside it [V]. */
export const EDGE = 1e-9;

/** A range of a voltage wider than this many steps of the table ends at the next stored point, so that the
 *  limits read fewer points of the finer table. */
const WIDE = 3;

/** How many points along V_GS are kept together. The limits read only a small part of a table. */
const BLOCK = 32;
/** The memory that one of them takes. */
const BLOCK_BYTES = 8 * BLOCK + 128;

/** The most points along an axis that are read one by one where the current is not shown to rise. */
const FEW = 8;

// --- one axis of the table ------------------------------------------------------------------------

/** An axis of the finer table by the size of its voltage, from the lowest up. A table of a p-channel transistor
 *  can hold negative voltages. */
export interface Volts {
  readonly values: Float64Array;
  /** The place in `values` of each stored point. */
  readonly stored: Int32Array;
  /** The place in the table of a place in `values`. */
  readonly inTable: (i: number) => number;
  /** Where the table starts and ends. */
  readonly ends: Range;
}

/** An axis that the table does not have: the current is the same everywhere along it. */
const NO_AXIS: Volts = {
  values: Float64Array.of(0),
  stored: Int32Array.of(0),
  inTable: () => 0,
  ends: { low: 0, high: 0 },
};

export function voltsOf(axis: PointAxis | undefined, sign: 1 | -1): Volts {
  if (!axis || axis.values.length === 1) return NO_AXIS;
  const { values, storedAt } = axis;
  const last = values.length - 1;
  if (sign === 1)
    return {
      ...{ values, stored: storedAt, inTable: (i) => i },
      ends: { low: values[0], high: values[last] },
    };
  return {
    values: values.map((_, i) => -values[last - i]),
    stored: storedAt.map((_, i, all) => last - all[all.length - 1 - i]),
    inTable: (i) => last - i,
    ends: { low: -values[last], high: -values[0] },
  };
}

/** The V_GS of a table that is read along V_DS = V_GS. It ends where the V_DS of the `table` ends, because a point past
 *  that end has the current of another V_DS. */
export function alongDrain(vgs: Volts, table: DeviceTable, sign: 1 | -1): Volts {
  const { values = [] } = table.grid.axes.find((a) => a.name === 'vds') ?? {};
  if (values.length < 2) return vgs;
  const [a, b] = [sign * values[0], sign * values[values.length - 1]];
  const { low, high } = vgs.ends;
  return {
    ...vgs,
    ends: { low: Math.max(low, Math.min(a, b)), high: Math.min(high, Math.max(a, b)) },
  };
}

/** The last place whose value is at or below `x`, but never the last place of all. */
export function below(values: Float64Array, x: number): number {
  let [lo, hi] = [0, values.length - 1];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (values[mid] <= x) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** The next stored voltage at or above `x`, or at or below it. */
function toStored(axis: Volts, x: number, up: boolean): number {
  const { values, stored } = axis;
  if (stored.length === 1) return x;
  const i = cellBelow(axis, x);
  const [a, b] = [values[stored[i]], values[stored[i + 1]]];
  return up ? (x <= a ? a : b) : x >= b ? b : a;
}

// --- the current of a table at one length ----------------------------------------------------------

/** How a table holds the voltages of its transistor: the sign of V_GS and V_DS, and that of V_SB. */
export interface Signs {
  readonly m: 1 | -1;
  readonly k: 1 | -1;
}

/** A table as one transistor reads it. */
interface TableAtLength {
  readonly table: DeviceTable;
  readonly L: number;
  readonly signs: Signs;
  /** It is read along V_DS = V_GS. */
  readonly isDiode: boolean;
  /** It is checked for a current that turns. */
  readonly isChecked: boolean;
}

/** The current of a table at one length, over ranges of V_DS, V_SB and V_GS. Each voltage is a size, so a
 *  p-channel transistor has the same signs as an n-channel one. A table that is read along V_DS = V_GS has no
 *  axis V_DS. */
class CurrentTable {
  readonly #of: TableAtLength;
  readonly #vds: Volts;
  readonly #vsb: Volts;
  readonly #vgs: Volts;
  readonly #lines: FineLines;
  /** The points that were read, in blocks of BLOCK along V_GS. The others are NaN. */
  readonly #read = new Map<number, number[]>();
  /** Where the current turns. It is found at the first use. */
  #turns?: Turns;
  /** What counts all of them. */
  readonly #held = new Held(() => this.#drop());
  /** The number of blocks along V_GS. */
  readonly #blocks: number;
  readonly #hasVds: boolean;
  readonly #hasVsb: boolean;
  /** For a table that is read along V_DS = V_GS, the same table with its axis V_DS. */
  whole?: CurrentTable;

  constructor(of: TableAtLength) {
    this.#of = of;
    const { m, k } = of.signs;
    this.#lines = this.#linesOf(of.table);
    const axis = (name: string): PointAxis | undefined =>
      this.#lines.axes.find((a) => a.name === name);
    this.#hasVds = axis('vds') !== undefined;
    this.#hasVsb = axis('vsb') !== undefined;
    this.#vds = voltsOf(axis('vds'), m);
    this.#vsb = voltsOf(axis('vsb'), k);
    const vgs = voltsOf(axis('vgs'), m);
    this.#vgs = of.isDiode ? alongDrain(vgs, of.table, m) : vgs;
    this.#blocks = Math.ceil(this.#vgs.values.length / BLOCK);
  }

  /** The current of a table at this length, along V_DS = V_GS for a transistor that is connected as a diode. */
  #linesOf(table: DeviceTable): FineLines {
    const { grid } = this.#of.isDiode ? diodeFolded(table).table : table;
    return fineLines(grid, { l: this.#of.L }, 'id');
  }

  /** The logarithms of the current at the stored points of V_GS, at the places `i` and `j`. */
  #logs(lines: FineLines, i: number, j: number): readonly Float64Array[] {
    return upward(this.#vgs, lines.logs(this.#places(i, j)));
  }

  /** Undefined where the table is not checked for a current that turns. Along V_DS = V_GS, the current moves as it
   *  does along V_GS and then along V_DS, so the check of the whole table holds there too. */
  #turning(): Turns | undefined {
    if (this.whole) return this.whole.#turning();
    if (this.#turns || !this.#of.isChecked) return this.#turns;
    const storedOf = ({ values, stored }: Volts): number[] =>
      Array.from(stored, (at) => values[at]);
    const turns = turnsOf({
      vds: this.#vds.stored,
      vsb: storedOf(this.#vsb),
      vgs: storedOf(this.#vgs),
      logs: (f, j) => this.#logs(this.#lines, f, this.#vsb.stored[j]),
    });
    this.#turns = turns;
    this.#held.grow(8 * turns.numbers);
    return turns;
  }

  /** By how much the logarithm of the current can be off over a range. */
  #errorOver(d0: number, d1: number, b0: number, b1: number, g0: number, g1: number): number {
    if (this.whole) return this.whole.#errorOver(g0, g1, b0, b1, g0, g1);
    const { table, L, signs } = this.#of;
    return tableErrors(table, L, signs).over('id', d0, d1, b0, b1, g0, g1);
  }

  #places(i: number, j: number): number[] {
    const places: number[] = [];
    if (this.#hasVds) places.push(this.#vds.inTable(i));
    if (this.#hasVsb) places.push(this.#vsb.inTable(j));
    return places;
  }

  /** The current between the points `a` and `b` along V_GS, `z` of the way, at the places `i` and `j`. */
  #onLine(i: number, j: number, a: number, b: number, z: number): number {
    const line = (i * this.#vsb.values.length + j) * this.#blocks;
    const [p, q] = [Math.floor(a / BLOCK), Math.floor(b / BLOCK)];
    const first = this.#blockAt(line + p);
    const second = p === q ? first : this.#blockAt(line + q);
    let [low, high] = [first[a - p * BLOCK], second[b - q * BLOCK]];
    if (low !== low) first[a - p * BLOCK] = low = this.#lines.value(this.#places(i, j), a);
    if (high !== high) second[b - q * BLOCK] = high = this.#lines.value(this.#places(i, j), b);
    return low * (1 - z) + high * z;
  }

  #blockAt(key: number): number[] {
    let block = this.#read.get(key);
    if (!block) {
      this.#read.set(key, (block = new Array<number>(BLOCK).fill(NaN)));
      this.#held.grow(BLOCK_BYTES);
    }
    return block;
  }

  use(): void {
    this.#held.use();
  }

  /** Lets go of all that was read. A later read calculates what it needs again. */
  #drop(): void {
    this.#read.clear();
    this.#turns = undefined;
  }

  /** The current at one point inside the table. */
  at(vds: number, vsb: number, vgs: number): number {
    const [D, B, G] = [this.#vds.values, this.#vsb.values, this.#vgs.values];
    const [i, j, k] = [below(D, vds), below(B, vsb), below(G, vgs)];
    const x = D.length > 1 ? (vds - D[i]) / (D[i + 1] - D[i]) : 0;
    const y = B.length > 1 ? (vsb - B[j]) / (B[j + 1] - B[j]) : 0;
    const z = (vgs - G[k]) / (G[k + 1] - G[k]);
    const [a, b] = [this.#vgs.inTable(k), this.#vgs.inTable(k + 1)];
    const on = (p: number, q: number): number => this.#onLine(p, q, a, b, z);
    const across = (p: number): number =>
      y === 0 ? on(p, j) : y === 1 ? on(p, j + 1) : on(p, j) * (1 - y) + on(p, j + 1) * y;
    return x === 0 ? across(i) : x === 1 ? across(i + 1) : across(i) * (1 - x) + across(i + 1) * x;
  }

  /** The largest current over a range, `withError` with the error of the table. */
  high(
    d0: number,
    d1: number,
    b0: number,
    b1: number,
    g0: number,
    g1: number,
    withError: boolean,
  ): number {
    const [D, B, G] = [this.#vds, this.#vsb, this.#vgs];
    // Without a V_DS, no current flows, also where nothing limits it past the end.
    if (isAbove(D, d1) || isAbove(G, g1) || isBelow(B, b0)) return d1 > 0 ? Infinity : 0;
    if (!withError) return this.#highIn(d0, d1, b0, b1, g0, g1);
    // Below the first V_DS with a known error, the current is at most the one there.
    const first = firstVdsOf(this.#of.table);
    if (this.#hasVds) [d0, d1] = [Math.max(d0, first), Math.max(d1, first)];
    else [g0, g1] = [Math.max(g0, first), Math.max(g1, first)];
    const error = this.#errorOver(d0, d1, b0, b1, g0, g1);
    return this.#highIn(d0, d1, b0, b1, g0, g1) * Math.exp(error);
  }

  /** The largest current over a range that no voltage leaves on the side of the larger currents. */
  #highIn(d0: number, d1: number, b0: number, b1: number, g0: number, g1: number): number {
    const [D, B, G] = [this.#vds, this.#vsb, this.#vgs];
    const vds = inside(D, isWide(D, d0, d1) ? toStored(D, d1, true) : d1);
    const vsb = inside(B, b0);
    const vgs = inside(G, isWide(G, g0, g1) ? toStored(G, g1, true) : g1);
    const out = this.#highest(d0, vds, vsb, g0, vgs);
    if (!isBelow(G, g0)) return out;
    const first = G.ends.low;
    // A transistor with its gate on its drain carries less at the same V_GS, because its V_DS is smaller too.
    const most = mostPastWeakEnd(this.#of.table);
    const end = this.#highest(d0, vds, vsb, first, first);
    if (!end) return most === Infinity && d1 > 0 ? Infinity : out;
    return Math.max(out, most * end);
  }

  /** The largest current inside the table up to `vds` and `vgs` and from `vsb` on. */
  #highest(d0: number, vds: number, vsb: number, g0: number, vgs: number): number {
    const [D, B, G] = [this.#vds, this.#vsb, this.#vgs];
    const turns = this.#turning();
    const { before, most } = turns ?? {};
    const [V, drain] = this.whole ? [this.whole.#vds, vgs] : [D, vds];
    let out = this.at(vds, vsb, vgs);
    if (!turns) out = Math.max(out, this.at(inside(D, d0), vsb, vgs));
    const by = before ? this.#offBy(before, vds, vsb, vgs) : 0;
    if (by > 0)
      out =
        (this.whole
          ? this.#between(G, g0, vgs)?.map((v) => this.at(vds, vsb, v))
          : this.#between(D, d0, vds)?.map((v) => this.at(v, vsb, vgs))
        )?.reduce((m, id) => Math.max(m, id), out) ?? out * Math.exp(by);
    return most
      ? Math.max(out, most(cellAbove(V, drain), cellBelow(B, vsb), cellAbove(G, vgs)))
      : out;
  }

  /** The smallest current over a range, `withError` with the error of the table. */
  low(
    d0: number,
    d1: number,
    b0: number,
    b1: number,
    g0: number,
    g1: number,
    withError: boolean,
  ): number {
    const [D, B, G] = [this.#vds, this.#vsb, this.#vgs];
    if (isBelow(D, d0) || isBelow(G, g0) || isAbove(B, b1)) return 0;
    if (!withError) return this.#lowIn(d0, d1, b0, b1, g0, g1);
    if ((this.#hasVds ? d0 : g0) < firstVdsOf(this.#of.table)) return 0;
    const error = this.#errorOver(d0, d1, b0, b1, g0, g1) + this.#bendAt(d0, b1, g0);
    return this.#lowIn(d0, d1, b0, b1, g0, g1) * Math.exp(-error);
  }

  /** By how much the straight line between two points of V_GS can be above a current that is exponential there: a
   *  mean of e^x over two points a distance `rise` apart is at most e^(rise²/8) times e to the mean of x. */
  #bendAt(vds: number, vsb: number, vgs: number): number {
    const G = this.#vgs.values;
    const k = below(G, vgs);
    const [low, high] = [k, k + 1].map((i) =>
      this.at(inside(this.#vds, vds), inside(this.#vsb, vsb), G[i]),
    );
    const rise = low > 0 ? Math.log(high / low) : 0;
    return (rise * rise) / 8;
  }

  /** The smallest current over a range that no voltage leaves on the side of the smaller currents. */
  #lowIn(d0: number, d1: number, b0: number, b1: number, g0: number, g1: number): number {
    const [D, B, G] = [this.#vds, this.#vsb, this.#vgs];
    const vds = inside(D, isWide(D, d0, d1) ? toStored(D, d0, false) : d0);
    const vsb = inside(B, b1);
    const vgs = inside(G, isWide(G, g0, g1) ? toStored(G, g0, false) : g0);
    const turns = this.#turning();
    const { after, least } = turns ?? {};
    const [V, drain] = this.whole ? [this.whole.#vds, vgs] : [D, vds];
    let out = this.at(vds, vsb, vgs);
    if (!turns) out = Math.min(out, this.at(inside(D, d1), vsb, vgs));
    const by = after ? this.#offBy(after, vds, vsb, vgs) : 0;
    if (by > 0)
      out =
        (this.whole
          ? this.#between(G, vgs, g1)?.map((v) => this.at(vds, vsb, v))
          : this.#between(D, vds, d1)?.map((v) => this.at(v, vsb, vgs))
        )?.reduce((m, id) => Math.min(m, id), out) ?? out * Math.exp(-by);
    return least
      ? Math.min(out, least(cellBelow(V, drain), cellAbove(B, vsb), cellBelow(G, vgs)))
      : out;
  }

  /** The limits over the part of a range that the table holds. The smallest current is above the largest one
   *  where it holds none of the range. Where the transistor `isOff`, a lower V_GS and a higher V_SB than the table
   *  holds count as its ends. */
  within(
    d0: number,
    d1: number,
    b0: number,
    b1: number,
    g0: number,
    g1: number,
    isOff: boolean,
    out: Limits,
  ): void {
    const [D, B, G] = [this.#vds, this.#vsb, this.#vgs];
    const isPast = [
      ...[isAbove(D, d0), isBelow(D, d1), isBelow(B, b1), isAbove(G, g0)],
      ...(isOff ? [] : [isAbove(B, b0), isBelow(G, g1)]),
    ];
    if (isPast.includes(true)) {
      [out.low, out.high] = [Infinity, -Infinity];
      return;
    }
    const of = [
      inside(D, d0),
      inside(D, d1),
      inside(B, b0),
      inside(B, b1),
      inside(G, g0),
      inside(G, g1),
    ] as const;
    out.low = this.#lowIn(...of);
    out.high = this.#highIn(...of);
  }

  /** Whether the current rises with V_DS and V_GS and falls with V_SB over a range, and is level nowhere. It
   *  tells nothing of a voltage that can't move there. */
  movesOneWay(d0: number, d1: number, b0: number, b1: number, g0: number, g1: number): boolean {
    const [D, B, G] = [this.#vds, this.#vsb, this.#vgs];
    const { unshown } = this.#turning()!;
    const { values } = D;
    const [body, gate] = [isSwept(B) && b1 > b0 ? BODY : 0, g1 > g0 ? GATE : 0];
    const asked = (d1 > d0 ? DRAIN : 0) | body | gate;
    const [first, end] = isSwept(D) ? [below(values, d0), below(values, d1)] : [0, 0];
    const last = isSwept(D) && values[end] < d1 ? end + 1 : end;
    const [[j0, j1], [k0, k1]] = [cellsIn(B, b0, b1), cellsIn(G, g0, g1)];
    for (let f = first; f <= last; f++) {
      const marks = f < last ? asked : asked & ~DRAIN;
      const wrong = isSwept(D) && values[f] === 0 ? marks : marks | NO_CURRENT;
      for (let j = j0; j <= j1; j++)
        for (let k = k0; k <= k1; k++)
          if (!this.#isShownByPoints(f, j, k, unshown(f, j, k) & wrong)) return false;
    }
    return true;
  }

  /** Whether the points of the finer table in one cell show what the limits of its curves leave open there, which
   *  `marks` names. */
  #isShownByPoints(f: number, j: number, k: number, marks: number): boolean {
    if (!marks || marks & NO_CURRENT) return !marks;
    const [B, G] = [this.#vsb.stored, this.#vgs.stored];
    const [toB, toG] = [B[Math.min(j + 1, B.length - 1)], G[k + 1]];
    const read = (i: number, b: number, g: number): number =>
      this.#lines.value(this.#places(i, b), this.#vgs.inTable(g));
    const isAbove = (high: number, low: number): boolean => high > low * (1 + LEVEL);
    for (let b = B[j]; b <= toB; b++)
      for (let g = G[k]; g <= toG; g++) {
        const id = read(f, b, g);
        if (marks & DRAIN && !isAbove(read(f + 1, b, g), id)) return false;
        if (marks & GATE && g < toG && !isAbove(read(f, b, g + 1), id)) return false;
        if (marks & BODY && b < toB && !isAbove(id, read(f, b + 1, g))) return false;
      }
    return true;
  }

  /** By how much the current at a point can be on the wrong side of that at a lower or a higher V_DS. */
  #offBy(by: NonNullable<Turns['before']>, vds: number, vsb: number, vgs: number): number {
    const [j, k] = [cellBelow(this.#vsb, vsb), cellBelow(this.#vgs, vgs)];
    // The current along V_DS = V_GS runs straight between two points of V_GS.
    const g = below(this.#vgs.values, vgs);
    const [from, to] = this.whole ? this.#vgs.values.subarray(g, g + 2) : [vds, vds];
    const { values } = (this.whole ?? this).#vds;
    let f = values.length > 1 ? below(values, from) : 0;
    if (from >= values[f + 1]) f++;
    let most = by(f, j, k);
    while (values[f] < to && f + 1 < values.length) most = Math.max(most, by(++f, j, k));
    return most;
  }

  /** The points of an axis between two voltages, or undefined where they are more than a few. */
  #between(axis: Volts, from: number, to: number): readonly number[] | undefined {
    const { values } = axis;
    const [a, b] = [below(values, from) + 1, below(values, to)];
    if (b - a >= FEW) return undefined;
    return [from, ...values.subarray(a, b + 1), to].map((v) => inside(axis, v));
  }
}

const isSwept = ({ values }: Volts): boolean => values.length > 1;
const isAbove = (axis: Volts, x: number): boolean => isSwept(axis) && x > axis.ends.high + EDGE;
const isBelow = (axis: Volts, x: number): boolean => isSwept(axis) && x < axis.ends.low - EDGE;
const inside = ({ ends: { low, high } }: Volts, x: number): number =>
  Math.min(Math.max(x, low), high);

/** The place among the stored points of the last one at or below `x`, but never the last one of all. */
function cellBelow({ values, stored }: Volts, x: number): number {
  let [lo, hi] = [0, stored.length - 1];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (values[stored[mid]] <= x) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** The number of cells between stored points up to `x`. The one that `x` is inside counts, and so does the first
 *  one where `x` is at its lower end. */
function cellAbove(axis: Volts, x: number): number {
  const i = cellBelow(axis, x);
  return i > 0 && x <= axis.values[axis.stored[i]] ? i : i + 1;
}

/** The first and the last cell between stored points that a range has a part of. */
function cellsIn(axis: Volts, lo: number, hi: number): readonly [number, number] {
  const first = cellBelow(axis, lo);
  return [first, Math.max(cellAbove(axis, hi) - 1, first)];
}

/** Whether a range is wider than a few steps of the table there. */
function isWide(axis: Volts, lo: number, hi: number): boolean {
  const { values, stored } = axis;
  if (stored.length === 1) return false;
  const i = cellBelow(axis, hi);
  return hi - lo > WIDE * (values[stored[i + 1]] - values[stored[i]]);
}

// --- the error of a table ---------------------------------------------------------------------------

const FIRST_VDS = new WeakMap<DeviceTable, number>();

/** The V_DS from which on the error of a table is known. */
export function firstVdsOf(table: DeviceTable): number {
  let first = FIRST_VDS.get(table);
  if (first === undefined) {
    const { values = [] } = table.grid.axes.find((a) => a.name === 'vds') ?? {};
    const sizes = Array.from(values, Math.abs).sort((a, b) => a - b);
    first = sizes.length > 1 && sizes[0] === 0 && !readsBelowFirstStep(table) ? sizes[1] : 0;
    FIRST_VDS.set(table, first);
  }
  return first;
}

/** How far the columns of a table can be off at one length. The error of a column is found at its first use. */
class TableErrors {
  readonly #of: Pick<TableAtLength, 'table' | 'L' | 'signs'>;
  readonly #by = new Map<string, CurrentError>();
  readonly #held = new Held(() => this.#by.clear());

  constructor(of: Pick<TableAtLength, 'table' | 'L' | 'signs'>) {
    this.#of = of;
  }

  /** By how much the logarithm of a column, or of a ratio such as `gm/id`, can be off over ranges of V_DS, V_SB and
   *  V_GS. */
  over(
    name: string,
    d0: number,
    d1: number,
    b0: number,
    b1: number,
    g0: number,
    g1: number,
  ): number {
    this.#held.use();
    const [D, B, G] = this.#axes();
    let error = this.#by.get(name);
    if (!error) {
      this.#by.set(name, (error = this.#inCells(name)));
      this.#held.grow(8 * error.numbers);
    }
    const gates = [cellBelow(G, g0), cellAbove(G, g1)] as const;
    return error.over(cellsIn(D, d0, d1), cellsIn(B, b0, b1), gates);
  }

  #known?: readonly [Volts, Volts, Volts];
  #axes(): readonly [Volts, Volts, Volts] {
    if (this.#known) return this.#known;
    const { table, L, signs } = this.#of;
    const { axes } = fineLines(table.grid, { l: L }, 'id');
    const axis = (name: string, sign: 1 | -1): Volts =>
      voltsOf(
        axes.find((a) => a.name === name),
        sign,
      );
    return (this.#known = [axis('vds', signs.m), axis('vsb', signs.k), axis('vgs', signs.m)]);
  }

  #inCells(name: string): CurrentError {
    const { table, L } = this.#of;
    const [D, B, G] = this.#axes();
    const lines = new Map<Shift | undefined, FineLines>();
    const linesBy = (by?: Shift): FineLines => {
      let of = lines.get(by);
      if (!of) {
        const { grid } = by ? shifted(table, by) : table;
        lines.set(by, (of = fineLines(grid, { l: L }, name)));
      }
      return of;
    };
    const has = (axis: string): boolean => linesBy().axes.some((a) => a.name === axis);
    const [hasVds, hasVsb] = [has('vds'), has('vsb')];
    const places = (i: number, j: number): number[] => [
      ...(hasVds ? [D.inTable(i)] : []),
      ...(hasVsb ? [B.inTable(j)] : []),
    ];
    // A capacitance between two terminals can be below zero, and the error is a part of its size.
    return errorOf({
      ...{ vds: D, vsb: B, vgs: G, shifts: shiftsAnywhere(table, L) ?? [] },
      logs: (f, g, by) => {
        const [above, below] = ([1, -1] as const).map((sign) =>
          linesBy(by).logs(places(f, g), sign),
        );
        return upward(
          G,
          above.map((row, n) =>
            row.some(Number.isNaN) ? row.map((x, k) => (x === x ? x : below[n][k])) : row,
          ),
        );
      },
      value: (f, g, k, by) => Math.abs(linesBy(by).value(places(f, g), G.inTable(k))),
    });
  }
}

const ERRORS = new WeakMap<DeviceTable, Map<string, TableErrors>>();

export function tableErrors(table: DeviceTable, L: number, signs: Signs): TableErrors {
  let beside = ERRORS.get(table);
  if (!beside) ERRORS.set(table, (beside = new Map()));
  const key = `${L} ${signs.m} ${signs.k}`;
  let of = beside.get(key);
  if (!of) beside.set(key, (of = new TableErrors({ table, L, signs })));
  return of;
}

/** Rows along V_GS from its lowest size up. Those of a table that runs downward are turned round. */
const upward = (vgs: Volts, rows: readonly Float64Array[]): readonly Float64Array[] =>
  vgs.inTable(0) === 0 ? rows : rows.map((row) => row.slice().reverse());

// --- the current of a transistor -------------------------------------------------------------------

/** The currents of each table at the lengths that were read, for the next transistor of the same length. */
const LENGTHS = new WeakMap<DeviceTable, Map<string, CurrentTable>>();

function currentTable(asked: TableAtLength): CurrentTable {
  const { table, L, isDiode, isChecked } = asked;
  let beside = LENGTHS.get(table);
  if (!beside) LENGTHS.set(table, (beside = new Map()));
  const key = `${L} ${isDiode} ${isChecked}`;
  let current = beside.get(key);
  if (!current) beside.set(key, (current = new CurrentTable(asked)));
  current.use();
  return current;
}

/** The range of a voltage. */
export interface Range {
  low: number;
  high: number;
}

/**
 * What the limits of a current take in:
 *  - `table`: what the table gives, and what follows from it past its ends.
 *  - `in-table`: only a transistor inside its table with its drain on the right side, or on either side where it
 *    conducts both ways. Every other one has no current at all. The table is not checked for a current that turns, so the limits are right where the
 *    current rises with V_GS and falls with V_SB, and rises or falls with V_DS.
 *  - `with-error`: what `table` takes in, and the estimated error of the table.
 */
export type LimitsBy = 'table' | 'in-table' | 'with-error';

/** A transistor of known size. Two of its terminals can be on one node. */
export interface SizedTransistor {
  readonly polarity: 'n' | 'p';
  readonly table: DeviceTable;
  readonly W: number;
  readonly L: number;
  /** What the limits take in. The default is `table`. */
  readonly limitsBy?: LimitsBy;
  /** Which pairs of terminals are on one node. */
  readonly isDiode: boolean;
  readonly gateOnSource: boolean;
  readonly bodyOnSource: boolean;
  readonly bodyOnDrain: boolean;
  /** For a switch, the region that it states and what a calculation takes it for. */
  readonly switch?: Pick<TransistorLine, 'region' | 'switchIs'>;
  /** Whether its current may flow both ways. */
  readonly bothWays?: boolean;
}

/** What the line of a transistor says about the ways that it can conduct: the line of a switch that can be off
 *  (SizedTransistor.switch), and whether its current may flow both ways. */
export const waysOf = (line: TransistorLine): Pick<SizedTransistor, 'switch' | 'bothWays'> => ({
  ...(isSwitch(line) && line.switchIs !== 'on' ? { switch: line } : {}),
  ...(line.bothWays ? { bothWays: true } : {}),
});

/** The limits of the current of a transistor while each of its four nodes lies in a range. The current is
 *  positive where it flows as in normal operation: from the drain of an n-channel transistor to its source, and
 *  from the source of a p-channel one to its drain. */
export type CurrentLimits = (d: Range, g: Range, s: Range, b: Range, out: Limits) => void;

/** The axis that a table needs to show how far the current of a transistor can be off. Without it, the table gives
 *  one current for each voltage along the axis. */
export const lackingAxis = ({
  table,
  bodyOnSource,
}: Pick<SizedTransistor, 'table' | 'bodyOnSource'>): string | undefined =>
  (bodyOnSource ? ['vds'] : ['vds', 'vsb']).find(
    (name) => !table.grid.axes.some((a) => a.name === name && a.values.length > 1),
  );

/** Whether a V_GS lies past the end where the table starts. The transistor carries less than anywhere in its table
 *  there, so another voltage beyond a table says more about why there is no solution. */
const isPastWeakEnd = (read: Pick<OutsideTable, 'quantity' | 'asked' | 'held'>): boolean =>
  read.quantity === 'vgs' && isAtStart(read);

/** The one of some voltages that is the farthest outside its table. Two that are equally far go by the name of their
 *  transistor, so that the order of a file changes nothing. */
export const farthestOf = (found: readonly OutsideTable[]): OutsideTable | undefined =>
  found.reduce<OutsideTable | undefined>((best, x) => {
    if (best && isPastWeakEnd(x) !== isPastWeakEnd(best)) return isPastWeakEnd(x) ? best : x;
    const more = best ? outsideBy(x) - outsideBy(best) : Infinity;
    const isBefore = Math.abs(more) <= EDGE && x.device < best!.device;
    return more > EDGE || isBefore ? x : best;
  }, undefined);

/** The largest voltage of a table, 0 without one. */
export const largestIn = (table: DeviceTable | undefined): number =>
  Math.max(
    0,
    ...(table?.grid.axes ?? []).flatMap(({ name, values }) =>
      name === 'l' ? [] : Array.from(values, Math.abs),
    ),
  );

/** Where the four nodes of a transistor are. */
type NodesAt = Readonly<Record<'d' | 'g' | 's' | 'b', number>>;
type InCircuit = Pick<SizedTransistor, 'polarity' | 'table' | 'W' | 'L' | 'switch' | 'bothWays'>;

/** The voltages of the channel of a transistor as its table writes them. The end that its current leaves at counts as
 *  its source, so the drain and the source can be exchanged. Undefined where the table doesn't say which way its
 *  voltages count. */
function channelAt(of: InCircuit, drawn: NodesAt) {
  const { polarity, table } = of;
  const signs = signsOf(polarity, axesOf(table));
  if (typeof signs === 'string') return undefined;
  const isExchanged = (drawn.d - drawn.s) * (polarity === 'p' ? -1 : 1) < 0;
  const at = isExchanged ? { ...drawn, d: drawn.s, s: drawn.d } : drawn;
  const volts = {
    vgs: signs.m * (at.g - at.s),
    vds: signs.m * (at.d - at.s),
    vsb: signs.k * (at.b - at.s),
  };
  const isOff = !!of.switch && isOffAt({ ...of.switch, ...of, vsb: volts.vsb }, volts.vgs);
  return { volts, isExchanged, isOff };
}

/** Whether a transistor conducts backward with more than `least` volts across it, although its line doesn't allow that.
 *  A switch that is off can have a voltage of either sign across it. */
export function isAgainst(of: InCircuit, drawn: NodesAt, least: number): boolean {
  const { isExchanged, isOff } = channelAt(of, drawn) ?? {};
  return !!isExchanged && !of.bothWays && !isOff && Math.abs(drawn.d - drawn.s) > least;
}

/** The voltage of a transistor that is the farthest outside its table while its nodes are at `drawn`, as the table
 *  writes it. Undefined where each voltage is inside, and where the transistor conducts backward and its line doesn't
 *  allow that. For one that conducts both ways, the voltages are those of its channel. The V_GS of a switch that is
 *  off can be outside, because its current is known there too (off.ts). */
export function farthestOutside(
  of: InCircuit,
  drawn: NodesAt,
): Pick<OutsideTable, 'quantity' | 'asked' | 'held' | 'isExchanged'> | undefined {
  const { volts, isExchanged, isOff } = channelAt(of, drawn) ?? {};
  if (!volts || (isExchanged && !of.bothWays)) return undefined;
  const reads = (['vgs', 'vds', 'vsb'] as const).flatMap((quantity) => {
    const { values = [] } = of.table.grid.axes.find((a) => a.name === quantity) ?? {};
    if (values.length < 2 || (isOff && quantity === 'vgs')) return [];
    const asked = volts[quantity];
    const held: [number, number] = [Math.min(...values), Math.max(...values)];
    return [{ quantity, asked, held, ...(isExchanged ? { isExchanged: true as const } : {}) }];
  });
  const [farthest] = reads
    .filter((read) => outsideBy(read) > EDGE)
    .sort(
      (a, b) => Number(isPastWeakEnd(a)) - Number(isPastWeakEnd(b)) || outsideBy(b) - outsideBy(a),
    );
  return farthest;
}

/** A table as a transistor of `polarity` reads it, or undefined where it does not say which way its voltages count.
 *  The voltages of a p-channel transistor are turned round, so that it conducts as an n-channel one does. */
export function readAs(
  polarity: 'n' | 'p',
  of: Pick<TableAtLength, 'table' | 'L' | 'isChecked'>,
): TableAtLength | undefined {
  const signs = signsOf(polarity, axesOf(of.table));
  if (typeof signs === 'string') return undefined;
  const channel = polarity === 'p' ? -1 : 1;
  const [m, k] = [(signs.m * channel) as 1 | -1, (-signs.k * channel) as 1 | -1];
  return { ...of, isDiode: false, signs: { m, k } };
}

/** The range of a voltage with its sign turned round. */
function turned(from: Range, to: Range): Range {
  to.low = -from.high;
  to.high = -from.low;
  return to;
}

/** Whether the current of a transistor rises with V_GS and V_DS and falls with V_SB, and is level nowhere, while
 *  its nodes move within ranges. Only the voltages inside its table count, with the drain on the right side. */
export function movesOneWay(
  of: Omit<SizedTransistor, 'W' | 'limitsBy' | 'isDiode' | 'bodyOnDrain'>,
  d: Range,
  g: Range,
  s: Range,
  b: Range,
): boolean {
  const asked = readAs(of.polarity, { table: of.table, L: of.L, isChecked: true });
  if (!asked) return false;
  if (of.polarity === 'p')
    [d, g, s, b] = [d, g, s, b].map((range) => turned(range, { low: 0, high: 0 }));
  const [b0, b1] = of.bodyOnSource ? [0, 0] : [s.low - b.high, s.high - b.low];
  const [g0, g1] = of.gateOnSource ? [0, 0] : [g.low - s.high, g.high - s.low];
  const [d0, d1] = [Math.max(0, d.low - s.high), Math.max(0, d.high - s.low)];
  return currentTable(asked).movesOneWay(d0, d1, b0, b1, g0, g1);
}

/** The limits of the current while the voltages V_DS, V_SB and V_GS lie in ranges, for a transistor of the width of its
 *  table. Each voltage is a size. With the limits `in-table`, only what the table holds counts. */
export function currentOver(
  of: Pick<SizedTransistor, 'polarity' | 'table' | 'L' | 'isDiode'>,
  limitsBy: LimitsBy,
): ((v: Float64Array, out: Limits) => void) | undefined {
  const isInTable = limitsBy === 'in-table';
  const withError = limitsBy === 'with-error';
  const asked = readAs(of.polarity, { table: of.table, L: of.L, isChecked: !isInTable });
  if (!asked) return undefined;
  const forward = currentTable({ ...asked, isDiode: of.isDiode });
  if (of.isDiode) forward.whole = currentTable(asked);
  if (isInTable) return (v, out) => forward.within(v[0], v[1], v[2], v[3], v[4], v[5], false, out);
  return (v, out) => {
    // Without a V_DS, no current flows, also where the table has one.
    out.low = v[0] > 0 ? forward.low(v[0], v[1], v[2], v[3], v[4], v[5], withError) : 0;
    out.high = forward.high(v[0], v[1], v[2], v[3], v[4], v[5], withError);
  };
}

/** The limits of the current of one transistor, or undefined where its table does not say which way its
 *  voltages count, or how far it can be off. */
export function currentLimits(of: SizedTransistor): CurrentLimits | undefined {
  const { table, L, polarity, limitsBy = 'table' } = of;
  const withError = limitsBy === 'with-error';
  const W0 = table.meta.W;
  const asked = readAs(polarity, { table, L, isChecked: limitsBy !== 'in-table' });
  if (!W0 || !asked) return undefined;
  if (withError && (lackingAxis(of) || !shiftsAnywhere(table, L))) return undefined;
  const whole = currentTable(asked);
  const forward = of.isDiode ? currentTable({ ...asked, isDiode: true }) : whole;
  if (of.isDiode) forward.whole = whole;
  const scale = of.W / W0;
  /** The largest current from `d` to `s`, where `isTurned` says that the two have changed places. */
  const most = (d: Range, g: Range, s: Range, b: Range, isTurned: boolean): number => {
    const [dl, dh, sl, sh] = [d.low, d.high, s.low, s.high];
    const [onSource, onDrain, body, bodyD] = isTurned
      ? [of.isDiode, of.gateOnSource, of.bodyOnDrain, of.bodyOnSource]
      : [of.gateOnSource, of.isDiode, of.bodyOnSource, of.bodyOnDrain];
    // The current rises with V(d) and falls with V(s), so it is the largest at the highest `d` and the lowest `s`.
    if (dh >= sl) {
      const [b0, b1] = body ? [0, 0] : [sl - b.high, sh - b.low];
      const [g0, g1] = onSource ? [0, 0] : [g.low - sh, g.high - sl];
      const from = onDrain && !isTurned ? forward : whole;
      return from.high(Math.max(0, dl - sh), dh - sl, b0, b1, g0, g1, withError);
    }
    const [b0, b1] = bodyD ? [0, 0] : [dl - b.high, dh - b.low];
    const [g0, g1] = onDrain ? [0, 0] : [g.low - dh, g.high - dl];
    const from = onSource && isTurned ? forward : whole;
    return -from.low(sl - dh, sh - dl, b0, b1, g0, g1, withError);
  };
  const [d1, g1, s1, b1] = [0, 1, 2, 3].map((): Range => ({ low: 0, high: 0 }));
  /** A switch at the lowest and at the highest body voltage of its table. */
  const bodies = table.grid.axes.find((a) => a.name === 'vsb')?.values ?? [0];
  const switches = [bodies[0], bodies[bodies.length - 1]].flatMap((vsb) =>
    of.switch ? [{ ...of.switch, ...of, vsb }] : [],
  );
  /** The highest V_GS below which a switch can be off, at any of the body voltages of it. */
  const offBelow = Math.max(
    ...switches.flatMap((at) => {
      const from = offFrom(at);
      return from === undefined ? [] : [from * asked.signs.m];
    }),
  );
  const isLeaking = of.switch?.switchIs === 'leaks';
  const partOfEnd = new Map<number, (vgs: number) => number>();
  /** The largest part of the current at the end of its table that a switch can have, at a V_SB and a V_GS. */
  const partAt = (sb: number, gs: number): number => {
    const [first, last] = [bodies[0], bodies[bodies.length - 1]];
    const vsb = Math.min(Math.max(sb * asked.signs.k, first), last);
    let part = partOfEnd.get(vsb);
    if (!part) partOfEnd.set(vsb, (part = mostPastEnd({ ...of.switch!, ...of, vsb })));
    return part(gs * asked.signs.m);
  };
  /** The limits of the current from `d` to `s` while the table holds the voltages. Below its table, a switch that is
   *  off counts with its current at the end of it, or with the largest one that it can have, as in the calculation of
   *  its size (offCurrent). Its current can flow either way, and `isTurned` says that `d` and `s` have changed
   *  places. */
  const within = (d: Range, g: Range, s: Range, b: Range, isTurned: boolean, out: Limits): void => {
    const [onSource, body] = isTurned
      ? [of.isDiode, of.bodyOnDrain]
      : [of.gateOnSource, of.bodyOnSource];
    const [sb0, sb1] = body ? [0, 0] : [s.low - b.high, s.high - b.low];
    const [gs0, gs1] = onSource ? [0, 0] : [g.low - s.high, g.high - s.low];
    const isOff = gs0 < offBelow;
    if (isTurned && !isOff && !of.bothWays && of.switch?.switchIs !== 'unknown')
      [out.low, out.high] = [Infinity, -Infinity];
    else forward.within(d.low - s.high, d.high - s.low, sb0, sb1, gs0, gs1, isOff, out);
    if (!isOff || !isLeaking || out.low > out.high) return;
    out.low *= Math.min(partAt(sb0, gs0), partAt(sb1, gs0));
    out.high *= Math.max(partAt(sb0, gs1), partAt(sb1, gs1));
  };
  const back: Range = { low: 0, high: 0 };
  return (d, g, s, b, out) => {
    if (polarity === 'p')
      [d, g, s, b] = [turned(d, d1), turned(g, g1), turned(s, s1), turned(b, b1)];
    if (limitsBy === 'in-table') {
      within(d, g, s, b, false, out);
      within(s, g, d, b, true, back);
      const { low, high } = out;
      out.low = scale * Math.min(low, -back.high);
      out.high = scale * Math.max(high, -back.low);
      return;
    }
    out.high = scale * most(d, g, s, b, false);
    out.low = -scale * most(s, g, d, b, true);
  };
}
