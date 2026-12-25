// The smallest and the largest current that a transistor of known width and length can carry while its
// nodes move within ranges. The search for node voltages (cut.ts) asks for them many times.
//
// The current rises with V_GS and V_DS and falls with V_SB, so its two limits over a range are at two
// corners of it. The engine reads a table by straight lines between the points of a finer table (read/), so
// two reads there give them exactly. The few places where the current of a table moves the other way are
// found once for each table and length, and a limit there takes in by how much it does.
//
// Outside its table, a transistor has no exact current. A limit there is the nearest edge of the table on
// the side where the edge is the larger or the smaller one, and 0 or no limit on the other side. Below the
// lowest V_GS, the error of the table widens the limit of the edge (tablespan.ts).
//
// A MOS transistor is symmetric. Where the drain is below the source, the two change places, and the
// current flows backward. Pure; zero DOM.

import { fineLines, type FineLines, type PointAxis } from '../read';
import type { DeviceTable } from '../types';
import { turnsOf, type Turns } from './currentturns';
import type { Limits } from './cut';
import { axesOf, signsOf } from './forms';
import { mostPastWeakEnd } from './tablespan';
import { diodeFolded } from './transistor';

/** A voltage this close to the end of a table counts as inside it [V]. */
const EDGE = 1e-9;

/** A range of a voltage wider than this many steps of the table ends at the next stored point, so that the
 *  limits read fewer points of the finer table. */
const WIDE = 3;

/** How many points along V_GS are kept together. The limits read only a small part of a table. */
const BLOCK = 32;

/** The most points along an axis that are read one by one where the current is not shown to rise. */
const FEW = 8;

// --- one axis of the table ------------------------------------------------------------------------

/** An axis of the finer table by the size of its voltage, from the lowest up. A table of a p-channel transistor
 *  can hold negative voltages. */
interface Volts {
  readonly values: Float64Array;
  /** The place in `values` of each stored point. */
  readonly stored: Int32Array;
  /** The place in the table of a place in `values`. */
  readonly inTable: (i: number) => number;
}

/** An axis that the table does not have: the current is the same everywhere along it. */
const NO_AXIS: Volts = {
  values: Float64Array.of(0),
  stored: Int32Array.of(0),
  inTable: () => 0,
};

function voltsOf(axis: PointAxis | undefined, sign: 1 | -1): Volts {
  if (!axis || axis.values.length === 1) return NO_AXIS;
  if (sign === 1) return { values: axis.values, stored: axis.storedAt, inTable: (i) => i };
  const last = axis.values.length - 1;
  return {
    values: axis.values.map((_, i) => -axis.values[last - i]),
    stored: axis.storedAt.map((_, i, all) => last - all[all.length - 1 - i]),
    inTable: (i) => last - i,
  };
}

/** The last place whose value is at or below `x`, but never the last place of all. */
function below(values: Float64Array, x: number): number {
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

const lastOf = (values: Float64Array): number => values[values.length - 1];

// --- the current of a table at one length ----------------------------------------------------------

/** The current of a table at one length, over ranges of V_DS, V_SB and V_GS. Each voltage is a size, so a
 *  p-channel transistor has the same signs as an n-channel one. A table that is read along V_DS = V_GS has no
 *  axis V_DS. */
class CurrentTable {
  readonly #vds: Volts;
  readonly #vsb: Volts;
  readonly #vgs: Volts;
  readonly #lines: FineLines;
  /** The points that were read, in blocks of BLOCK along V_GS. The others are NaN. */
  readonly #read = new Map<number, number[]>();
  readonly #isChecked: boolean;
  /** Where the current turns. It is found at the first use. */
  #turns?: Turns;
  /** The number of blocks along V_GS. */
  readonly #blocks: number;
  readonly #hasVds: boolean;
  readonly #hasVsb: boolean;
  /** The largest current below the lowest V_GS, as a multiple of the one there. */
  readonly #mostBelow: () => number;
  /** For a table that is read along V_DS = V_GS, the same table with its axis V_DS. */
  whole?: CurrentTable;

  constructor(
    table: DeviceTable,
    L: number,
    { m, k }: Signs,
    mostBelow: () => number,
    isChecked: boolean,
  ) {
    this.#mostBelow = mostBelow;
    this.#lines = fineLines(table.grid, { l: L }, 'id');
    const axis = (name: string): PointAxis | undefined =>
      this.#lines.axes.find((a) => a.name === name);
    this.#hasVds = axis('vds') !== undefined;
    this.#hasVsb = axis('vsb') !== undefined;
    this.#vds = voltsOf(axis('vds'), m);
    this.#vsb = voltsOf(axis('vsb'), k);
    this.#vgs = voltsOf(axis('vgs'), m);
    this.#blocks = Math.ceil(this.#vgs.values.length / BLOCK);
    this.#isChecked = isChecked;
  }

  /** Undefined where the table is not checked for a current that turns. Along V_DS = V_GS, the current moves as it
   *  does along V_GS and then along V_DS, so the check of the whole table holds there too. */
  #turning(): Turns | undefined {
    if (this.whole) return this.whole.#turning();
    if (this.#turns || !this.#isChecked) return this.#turns;
    const storedOf = ({ values, stored }: Volts): number[] =>
      Array.from(stored, (at) => values[at]);
    // The rows of a table that runs downward are turned round.
    const isTurned = this.#vgs.inTable(0) !== 0;
    this.#turns = turnsOf({
      vds: this.#vds.stored,
      vsb: storedOf(this.#vsb),
      vgs: storedOf(this.#vgs),
      logs: (f, j) => {
        const rows = this.#lines.logs(this.#places(f, this.#vsb.stored[j]));
        return isTurned ? rows.map((row) => row.slice().reverse()) : rows;
      },
    });
    return this.#turns;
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
    if (!block) this.#read.set(key, (block = new Array<number>(BLOCK).fill(NaN)));
    return block;
  }

  /** How many numbers it keeps. */
  get numbers(): number {
    return this.#read.size * BLOCK + (this.#turns?.numbers ?? 0);
  }

  /** Lets go of all of them. A later read calculates what it needs again. */
  drop(): void {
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

  /** The largest current over a range. */
  high(d0: number, d1: number, b0: number, b1: number, g0: number, g1: number): number {
    const [D, B, G] = [this.#vds, this.#vsb, this.#vgs];
    if (isAbove(D, d1) || isAbove(G, g1) || isBelow(B, b0)) return Infinity;
    const vds = inside(D, isWide(D, d0, d1) ? toStored(D, d1, true) : d1);
    const vsb = inside(B, b0);
    const vgs = inside(G, isWide(G, g0, g1) ? toStored(G, g1, true) : g1);
    const out = this.#highest(d0, vds, vsb, g0, vgs);
    if (!isBelow(G, g0)) return out;
    const first = G.values[0];
    return Math.max(out, this.#mostBelow() * this.#highest(d0, vds, vsb, first, first));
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

  /** The smallest current over a range. */
  low(d0: number, d1: number, b0: number, b1: number, g0: number, g1: number): number {
    const [D, B, G] = [this.#vds, this.#vsb, this.#vgs];
    if (isBelow(D, d0) || isBelow(G, g0) || isAbove(B, b1)) return 0;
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
   *  where it holds none of the range. */
  within(
    d0: number,
    d1: number,
    b0: number,
    b1: number,
    g0: number,
    g1: number,
    out: Limits,
  ): void {
    const [D, B, G] = [this.#vds, this.#vsb, this.#vgs];
    const isOutside = (axis: Volts, lo: number, hi: number): boolean =>
      isAbove(axis, lo) || isBelow(axis, hi);
    if (isOutside(D, d0, d1) || isOutside(B, b0, b1) || isOutside(G, g0, g1)) {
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
    out.low = this.low(...of);
    out.high = this.high(...of);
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

const isAbove = ({ values }: Volts, x: number): boolean =>
  values.length > 1 && x > lastOf(values) + EDGE;
const isBelow = ({ values }: Volts, x: number): boolean =>
  values.length > 1 && x < values[0] - EDGE;
const inside = ({ values }: Volts, x: number): number =>
  Math.min(Math.max(x, values[0]), lastOf(values));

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

/** Whether a range is wider than a few steps of the table there. */
function isWide(axis: Volts, lo: number, hi: number): boolean {
  const { values, stored } = axis;
  if (stored.length === 1) return false;
  const i = cellBelow(axis, hi);
  return hi - lo > WIDE * (values[stored[i + 1]] - values[stored[i]]);
}

// --- the current of a transistor -------------------------------------------------------------------

/** How a table holds the voltages of its transistor: the sign of V_GS and V_DS, and that of V_SB. */
interface Signs {
  readonly m: 1 | -1;
  readonly k: 1 | -1;
}

/** The currents of a table at one length that are kept for the next transistor of this length. */
interface KeptLength {
  readonly current: CurrentTable;
  /** The other lengths of the same table, and the name of this one among them. */
  readonly beside: Map<string, KeptLength>;
  readonly key: string;
  /** The place of its last use among the uses of all lengths. */
  lastUse: number;
}

/** The most numbers that all the kept lengths hold together, 64 MB. One evaluation of a large sheet needs 8 MB.
 *  Without this limit, the memory grows each time that the designer tries another length. */
const MOST_NUMBERS = 8e6;

const LENGTHS = new WeakMap<DeviceTable, Map<string, KeptLength>>();
/** The lengths of all tables. A table that nothing else uses still leaves the memory. */
const KEPT = new Set<WeakRef<KeptLength>>();
let uses = 0;

/** Drops the lengths that were not used for the longest time, until the others hold at most `most` numbers.
 *  Returns how many they hold. */
export function dropLengths(most: number): number {
  const kept = [...KEPT].flatMap((ref) => {
    const of = ref.deref();
    if (of && of.beside.get(of.key) === of) return [of];
    KEPT.delete(ref);
    return [];
  });
  let numbers = kept.reduce((sum, { current }) => sum + current.numbers, 0);
  for (const { current, beside, key } of kept.sort((a, b) => a.lastUse - b.lastUse)) {
    if (numbers <= most) break;
    numbers -= current.numbers;
    current.drop();
    beside.delete(key);
  }
  return numbers;
}

function currentTable(
  table: DeviceTable,
  L: number,
  signs: Signs,
  mostBelow: () => number,
  isChecked: boolean,
): CurrentTable {
  let beside = LENGTHS.get(table);
  if (!beside) LENGTHS.set(table, (beside = new Map()));
  const key = `${L} ${isChecked}`;
  let of = beside.get(key);
  if (!of) {
    dropLengths(MOST_NUMBERS);
    const current = new CurrentTable(table, L, signs, mostBelow, isChecked);
    of = { current, beside, key, lastUse: 0 };
    beside.set(key, of);
    KEPT.add(new WeakRef(of));
  }
  of.lastUse = ++uses;
  return of.current;
}

/** The range of a voltage. */
export interface Range {
  low: number;
  high: number;
}

/** A transistor of known size. Two of its terminals can be on one node. */
export interface SizedTransistor {
  readonly polarity: 'n' | 'p';
  readonly table: DeviceTable;
  readonly W: number;
  readonly L: number;
  /** Only a transistor inside its table with its drain on the right side counts, and every other one has no
   *  current at all. The table is not checked for a current that turns, so the limits are right where the current
   *  rises with V_GS and falls with V_SB, and rises or falls with V_DS. */
  readonly onlyInTable?: boolean;
  /** Which pairs of terminals are on one node. */
  readonly isDiode: boolean;
  readonly gateOnSource: boolean;
  readonly bodyOnSource: boolean;
  readonly bodyOnDrain: boolean;
}

/** The limits of the current of a transistor while each of its four nodes lies in a range. The current is
 *  positive where it flows as in normal operation: from the drain of an n-channel transistor to its source, and
 *  from the source of a p-channel one to its drain. */
export type CurrentLimits = (d: Range, g: Range, s: Range, b: Range, out: Limits) => void;

/** The limits of the current of one transistor, or undefined where its table does not say which way its
 *  voltages count. */
export function currentLimits(of: SizedTransistor): CurrentLimits | undefined {
  const { table, L, polarity, onlyInTable = false } = of;
  const W0 = table.meta.W;
  const signs = signsOf(polarity, axesOf(table));
  if (!W0 || typeof signs === 'string') return undefined;
  // The voltages of a p-channel transistor are turned round, so that it conducts as an n-channel one does.
  const channel = polarity === 'p' ? -1 : 1;
  const by: Signs = {
    m: (signs.m * channel) as 1 | -1,
    k: (-signs.k * channel) as 1 | -1,
  };
  // A transistor with its gate on its drain carries less at the same V_GS, because its V_DS is smaller too.
  const mostBelow = (): number => mostPastWeakEnd(table);
  const whole = currentTable(table, L, by, mostBelow, !onlyInTable);
  const forward = of.isDiode
    ? currentTable(diodeFolded(table).table, L, by, mostBelow, !onlyInTable)
    : whole;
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
      return from.high(Math.max(0, dl - sh), dh - sl, b0, b1, g0, g1);
    }
    const [b0, b1] = bodyD ? [0, 0] : [dl - b.high, dh - b.low];
    const [g0, g1] = onDrain ? [0, 0] : [g.low - dh, g.high - dl];
    const from = onSource && isTurned ? forward : whole;
    return -from.low(sl - dh, sh - dl, b0, b1, g0, g1);
  };
  const [d1, g1, s1, b1] = [0, 1, 2, 3].map((): Range => ({ low: 0, high: 0 }));
  const turned = (from: Range, to: Range): Range => {
    to.low = -from.high;
    to.high = -from.low;
    return to;
  };
  return (d, g, s, b, out) => {
    if (channel === -1) [d, g, s, b] = [turned(d, d1), turned(g, g1), turned(s, s1), turned(b, b1)];
    if (onlyInTable) {
      const [sb0, sb1] = of.bodyOnSource ? [0, 0] : [s.low - b.high, s.high - b.low];
      const [gs0, gs1] = of.gateOnSource ? [0, 0] : [g.low - s.high, g.high - s.low];
      forward.within(d.low - s.high, d.high - s.low, sb0, sb1, gs0, gs1, out);
      out.low *= scale;
      out.high *= scale;
      return;
    }
    out.high = scale * most(d, g, s, b, false);
    out.low = -scale * most(s, g, d, b, true);
  };
}
