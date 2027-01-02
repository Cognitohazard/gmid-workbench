// What the table of a transistor gives at one length while its three voltages move within ranges: the least and
// the greatest value of a quantity, and those of its slope along each voltage. The search for several values at
// once (cut.ts) asks for them many times.
//
// The engine reads a table by straight lines between the points of a finer table (read/). So a column has its
// extremes over a range at these points and at the ends of the range, and so has its slope. A narrow range holds
// few of them, and they are all read.
//
// A wide range holds too many. The curve between two stored points of an axis stays between their values, and gm is
// drawn through gm/ID. So the stored points around a range already bound the current and gm/ID in it. Trees of
// blocks of them give these bounds at once. They are wider than the exact ones, and never too narrow.
//
// A ratio of two columns, such as gm/ID, is the quotient of two columns that run straight (`gm:id`). The lookup that
// finds a gate voltage from a ratio takes the ratio itself as straight along V_GS between two points of the finer table
// (`gm/id`).
//
// Each voltage is a size, so a p-channel transistor has the same signs as an n-channel one. Pure; zero DOM.

import { Held } from '../grid';
import { fineLines, type FineLines } from '../read';
import type { DeviceTable } from '../types';
import { Block, piecesOf, type Pieces } from './block';
import type { Range } from './span';
import {
  alongDrain,
  below,
  EDGE,
  firstVdsOf,
  tableErrors,
  voltsOf,
  type Signs,
  type Volts,
} from './currentspan';
import { shiftsAnywhere } from './tableshift';
import { diodeFolded } from './transistor';

/** The ranges of V_DS, V_SB and V_GS, each as its two ends: [d0, d1, b0, b1, g0, g1]. */
export type Volts3 = Float64Array;

/** The least and the greatest value, and then those of the slope along V_DS, V_SB and V_GS. The value is undefined
 *  outside the table, and then the least one is above the greatest one. */
export type Sloping = Float64Array;
export const sloping = (): Sloping => new Float64Array(8);

/** How many points along V_GS are kept together. */
const ROW = 32;

/** The most points of the finer table that a range is read at. A wider one is bounded by the stored points. */
const MOST = 1500;

/** The places of the stored points around a range, with `by` more of them at each end. */
function storedAround({ values, stored }: Volts, lo: number, hi: number, by = 0): number[] {
  const places = [...stored.keys()];
  const first = places.filter((k) => values[stored[k]] <= lo).length - 1 - by;
  const last = places.filter((k) => values[stored[k]] < hi).length + by;
  return places.filter((k) => k >= first && k <= last);
}

/** How far gm/ID can rise below the first stored V_DS, as a multiple of what a straight line gives (riseBelowFirst). */
const MOST_TO_PEAK = 3;

/** Some ranges that end at stored voltages, with a number of their own. */
export interface Around {
  readonly key: number;
  readonly volts: Volts3;
}

/** Whether a range lies in a table, partly in it, or past an end of it. */
type Reach = 'inside' | 'partly' | 'outside';

const [RAW, RAW2, A, B] = [new Block(), new Block(), new Block(), new Block()];

/** The least and the greatest value of a column at the stored points around each block of cells: the cells
 *  themselves, and then two, four, eight and more of them along each axis. */
interface Tree {
  readonly levels: readonly {
    readonly size: readonly [number, number, number];
    readonly low: Float64Array;
    readonly high: Float64Array;
  }[];
}

/** The table of a transistor at one length. One that is read along V_DS = V_GS has no axis V_DS. */
export class LengthTable {
  readonly #table: DeviceTable;
  readonly #L: number;
  readonly #signs: Signs;
  readonly #isDiode: boolean;
  /** The axes that count: with the gate at the drain, V_DS is V_GS. */
  readonly #over: readonly number[];
  /** V_DS, V_SB and V_GS. */
  readonly axes: readonly [Volts, Volts, Volts];
  readonly #lines = new Map<string, FineLines>();
  /** Points of the finer table by the name of the column, in rows of ROW along V_GS. */
  readonly #rows = new Map<string, Map<number, Float64Array>>();
  readonly #trees = new Map<string, Tree | undefined>();
  /** The sign of a column in the whole table, where that was asked. It is 0 for one that has both. */
  readonly #signOf = new Map<string, 1 | -1 | 0>();
  #isShown?: boolean;
  readonly #held = new Held(() => {
    this.#rows.clear();
    this.#trees.clear();
  });
  /** The same length with the axis V_DS, for one that is read along V_DS = V_GS. */
  readonly whole: LengthTable;

  constructor(table: DeviceTable, L: number, signs: Signs, isDiode = false) {
    this.#table = table;
    this.#L = L;
    this.#signs = signs;
    this.#isDiode = isDiode;
    this.#over = isDiode ? [2, 1] : [0, 1, 2];
    const lines = this.#linesOf('id');
    const axis = (name: string) => lines.axes.find((a) => a.name === name);
    const vgs = voltsOf(axis('vgs'), signs.m);
    this.axes = [
      voltsOf(axis('vds'), signs.m),
      voltsOf(axis('vsb'), signs.k),
      isDiode ? alongDrain(vgs, table, signs.m) : vgs,
    ];
    this.whole = isDiode ? lengthTable(table, L, signs) : this;
  }

  #linesOf(name: string): FineLines {
    let lines = this.#lines.get(name);
    if (!lines) {
      const { grid } = this.#isDiode ? diodeFolded(this.#table).table : this.#table;
      this.#lines.set(name, (lines = fineLines(grid, { l: this.#L }, name)));
    }
    return lines;
  }

  #places(i: number, j: number): number[] {
    const [D, B] = this.axes;
    const has = (name: string): boolean => this.#linesOf('id').axes.some((a) => a.name === name);
    return [...(has('vds') ? [D.inTable(i)] : []), ...(has('vsb') ? [B.inTable(j)] : [])];
  }

  /** Whether the table has a column, or V_GS itself. */
  hasColumn(name: string): boolean {
    return name === 'vgs' || this.#table.grid.quantities.has(name);
  }

  /** A column from the lowest V_GS to the highest one, at one place of V_DS and V_SB in the finer table. It is not
   *  kept. */
  alongGate(name: string, i: number, j: number): Float64Array {
    const [, , G] = this.axes;
    const row = this.#linesOf(name).part(this.#places(i, j), 0, G.values.length);
    return G.inTable(0) === 0 ? row : row.reverse();
  }

  #row(name: string, i: number, j: number, r: number): Float64Array {
    const [, B, G] = this.axes;
    const n = G.values.length;
    const rows = Math.ceil(n / ROW);
    const key = (i * B.values.length + j) * rows + r;
    let of = this.#rows.get(name);
    if (!of) this.#rows.set(name, (of = new Map()));
    let row = of.get(key);
    if (!row) {
      const [from, to] = [r * ROW, Math.min((r + 1) * ROW, n)];
      const isUp = G.inTable(0) === 0;
      row = this.#linesOf(name).part(
        this.#places(i, j),
        isUp ? from : n - to,
        isUp ? to : n - from,
      );
      if (!isUp) row.reverse();
      of.set(key, row);
      this.#held.grow(8 * ROW + 64);
    }
    return row;
  }

  /** A column at a stored point. */
  #stored(name: string, i: number, j: number, k: number): number {
    const [D, B, G] = this.axes;
    const at = G.stored[k];
    return this.#row(name, D.stored[i], B.stored[j], Math.floor(at / ROW))[at % ROW];
  }

  /** The points of the finer table around some pieces. */
  #read(name: string, d: Pieces, b: Pieces, g: Pieces, out: Block): Block {
    const [nd, nb, ng] = [d.count + 1, b.count + 1, g.count + 1];
    const { data } = out.shape(nd, nb, ng);
    let o = 0;
    for (let i = 0; i < nd; i++)
      for (let j = 0; j < nb; j++) {
        for (let k = 0; k < ng;) {
          const at = g.from + k;
          const r = Math.floor(at / ROW);
          const row = this.#row(name, d.from + i, b.from + j, r);
          const end = Math.min(ng, (r + 1) * ROW - g.from);
          for (; k < end; k++) data[o + k] = row[g.from + k - r * ROW];
        }
        o += ng;
      }
    return out;
  }

  /** The bounds of a column that the stored points around each cell give (Tree), or undefined where the table has no
   *  such column. `name` can be a ratio of two columns, such as `gm/id`. */
  #tree(name: string): Tree | undefined {
    if (this.#trees.has(name)) return this.#trees.get(name);
    this.#trees.set(name, undefined);
    const [over, under] = name.split('/');
    if (![over, under ?? over].every((q) => this.#table.grid.quantities.has(q))) return undefined;
    const lines = this.#linesOf(name);
    const [D, B, G] = this.axes;
    const [nd, nb, ng] = this.axes.map((a) => a.stored.length);
    const [low, high] = [0, 0].map(() => new Float64Array(nd * nb * ng));
    const isUp = G.inTable(0) === 0;
    for (let i = 0, o = 0; i < nd; i++)
      for (let j = 0; j < nb; j++, o += ng) {
        // The quotient of two columns that are zero at a V_DS of zero is the one of the next point (#ratio).
        const isNext =
          !!under &&
          i === 0 &&
          nd > 1 &&
          [over, under].every((q) => this.#stored(q, 0, j, 0) === 0);
        const places = this.#places(D.stored[i] + Number(isNext), B.stored[j]);
        const rows = lines.logs(places);
        // A capacitance between two terminals can be below zero.
        const below = rows.some((row) => row.some(Number.isNaN)) ? lines.logs(places, -1) : [];
        for (let k = 0; k < ng; k++) {
          let [lo, hi] = [Infinity, -Infinity];
          rows.forEach((row, n) => {
            const at = isUp ? k : ng - 1 - k;
            const y = row[at] === row[at] ? Math.exp(row[at]) : -Math.exp(below[n][at]);
            lo = Math.min(lo, y);
            hi = Math.max(hi, y);
          });
          // A current at a V_DS of zero has no logarithm.
          const isZero = lo !== lo && this.#stored(name, i, j, k) === 0;
          low[o + k] = isZero ? 0 : lo === lo ? lo : -Infinity;
          high[o + k] = isZero ? 0 : hi === hi ? hi : Infinity;
        }
      }
    const levels = [this.#halved({ size: [nd, nb, ng], low, high }, 1)];
    while (levels.at(-1)!.size.some((n) => n > 1)) levels.push(this.#halved(levels.at(-1)!, 2));
    const tree = { levels };
    this.#trees.set(name, tree);
    this.#held.grow(levels.reduce((sum, l) => sum + 16 * l.low.length, 0));
    return tree;
  }

  /** The next level of a tree. Each block of it holds two neighbours along each axis. They start at every point for
   *  the cells of a table, and at every second block from then on. */
  #halved(of: Tree['levels'][number], by: 1 | 2): Tree['levels'][number] {
    const [a, b, c] = of.size;
    const size = of.size.map((n) => (by === 1 ? Math.max(n - 1, 1) : Math.ceil(n / 2)));
    const [low, high] = [0, 0].map(() => new Float64Array(size[0] * size[1] * size[2]));
    for (let i = 0, o = 0; i < size[0]; i++)
      for (let j = 0; j < size[1]; j++)
        for (let k = 0; k < size[2]; k++, o++) {
          let [lo, hi] = [Infinity, -Infinity];
          for (let x = by * i; x < Math.min(by * i + 2, a); x++)
            for (let y = by * j; y < Math.min(by * j + 2, b); y++)
              for (let z = by * k; z < Math.min(by * k + 2, c); z++) {
                const at = (x * b + y) * c + z;
                if (of.low[at] < lo) lo = of.low[at];
                if (of.high[at] > hi) hi = of.high[at];
              }
          low[o] = lo;
          high[o] = hi;
        }
    return { size: size as unknown as readonly [number, number, number], low, high };
  }

  /** The bounds of a column over ranges from its tree. */
  #around(name: string, v: Volts3, out: Sloping): void {
    const tree = this.#tree(name);
    [out[0], out[1]] = [Infinity, -Infinity];
    if (!tree) return void ([out[0], out[1]] = [-Infinity, Infinity]);
    const cells = this.axes.map(({ values, stored }, a): readonly [number, number] => {
      if (stored.length === 1) return [0, 0];
      const cell = (x: number, isEnd: boolean): number => {
        let i = 0;
        while (
          i + 2 < stored.length &&
          (isEnd ? values[stored[i + 1]] < x : values[stored[i + 1]] <= x)
        )
          i++;
        return i;
      };
      const first = cell(v[2 * a], false);
      return [first, Math.max(first, cell(v[2 * a + 1], true))];
    });
    const go = (level: number, i: number, j: number, k: number): void => {
      const { size, low, high } = tree.levels[level];
      if (i >= size[0] || j >= size[1] || k >= size[2]) return;
      const o = (i * size[1] + j) * size[2] + k;
      if (low[o] >= out[0] && high[o] <= out[1]) return;
      const wide = 2 ** level;
      let isInside = true;
      for (let a = 0; a < 3; a++) {
        const at = wide * (a === 0 ? i : a === 1 ? j : k);
        const [first, last] = cells[a];
        if (at > last || at + wide - 1 < first) return;
        if (at < first || at + wide - 1 > last) isInside = false;
      }
      if (isInside || level === 0) {
        out[0] = Math.min(out[0], low[o]);
        out[1] = Math.max(out[1], high[o]);
        return;
      }
      for (const x of [0, 1])
        for (const y of [0, 1])
          for (const z of [0, 1]) go(level - 1, 2 * i + x, 2 * j + y, 2 * k + z);
    };
    go(tree.levels.length - 1, 0, 0, 0);
  }

  /** Whether some ranges lie outside the table, are inside it, or are partly inside. */
  reach(v: Volts3): Reach {
    let all: Reach = 'inside';
    for (const a of this.#over) {
      const at = this.#reachAlong(a, v);
      if (at === 'outside') return at;
      if (at === 'partly') all = at;
    }
    return all;
  }

  /** The same for one of the voltages. */
  #reachAlong(a: number, v: Volts3): Reach {
    const { values, ends } = this.axes[a];
    if (values.length === 1) return 'inside';
    const [least, most] = [ends.low - EDGE, ends.high + EDGE];
    const [lo, hi] = [v[2 * a], v[2 * a + 1]];
    if (hi < least || lo > most) return 'outside';
    return lo < least || hi > most ? 'partly' : 'inside';
  }

  /** What the table gives over the part of some ranges that it holds, or nothing where it holds none of it. The
   *  slopes are there only where the ranges are narrow, and it then gives true. With `isLog`, they are those of the
   *  logarithm of the column. */
  over(name: string, v: Volts3, out: Sloping, isLog = false): boolean {
    if (this.reach(v) === 'outside') {
      [out[0], out[1]] = [Infinity, -Infinity];
      return false;
    }
    return this.#inside(name, v, out, isLog);
  }

  /** The same without the slopes, which take most of the work. */
  limits(name: string, v: Volts3, out: Sloping): void {
    if (this.reach(v) === 'outside') [out[0], out[1]] = [Infinity, -Infinity];
    else this.#inside(name, v, out, false, false);
  }

  /** The same with each voltage past an end of the table at that end. So a range that is partly outside has slopes too.
   *  Along a voltage past an end, nothing changes. */
  clamped(name: string, v: Volts3, out: Sloping, isLog = false, hasSlopes = true): boolean {
    if (!this.#inside(name, v, out, isLog, hasSlopes)) return false;
    if (this.reach(v) !== 'inside')
      for (const a of this.#over) {
        const [i, at] = [2 * a + 2, this.#reachAlong(a, v)];
        if (at === 'outside') [out[i], out[i + 1]] = [0, 0];
        else if (at === 'partly')
          [out[i], out[i + 1]] = [Math.min(out[i], 0), Math.max(out[i + 1], 0)];
      }
    return true;
  }

  /** The V_DS from which on the table shows its error. */
  get firstVds(): number {
    return firstVdsOf(this.#table);
  }

  /** By how much the logarithm of the size of a column can be off over some ranges, with the straight lines that the
   *  engine reads between two points of the finer table. Undefined where nothing shows it, as outside the table, or
   *  where the column can have both signs. */
  errorOver(name: string, v: Volts3): number | undefined {
    if (this.reach(v) !== 'inside' || !this.#signOver(name, v) || !this.#showsError)
      return undefined;
    const [d0, d1] = this.#isDiode ? [v[4], v[5]] : [v[0], v[1]];
    if (d0 < this.firstVds) return undefined;
    const bend = this.#bend(v);
    if (!Number.isFinite(bend)) return undefined;
    const curve = name === 'gm:id' ? 'gm/id' : name;
    const errors = tableErrors(this.#table, this.#L, this.#signs);
    return errors.over(curve, d0, d1, v[2], v[3], v[4], v[5]) + bend;
  }

  /** Whether a column is nowhere below zero over some ranges, so that it has a logarithm there. */
  isPositive(name: string, v: Volts3): boolean {
    return this.#signOver(name, v) === 1;
  }

  /** The sign of a column over some ranges, or 0 where it can have both. */
  #signOver(name: string, v: Volts3): 1 | -1 | 0 {
    const column = name === 'gm:id' ? 'gm/id' : name;
    const signIn = (low: number, high: number): 1 | -1 | 0 => (low >= 0 ? 1 : high < 0 ? -1 : 0);
    let sign = this.#signOf.get(column);
    if (sign === undefined) {
      const top = this.whole.#tree(column)?.levels.at(-1);
      this.#signOf.set(column, (sign = top ? signIn(top.low[0], top.high[0]) : 0));
    }
    if (sign) return sign;
    const [low, high] = this.#overWhole(column, v);
    return signIn(low, high);
  }

  /** Whether the table shows by how much it can be off between its stored points. */
  get #showsError(): boolean {
    return (this.#isShown ??= !!shiftsAnywhere(this.#table, this.#L));
  }

  /** The largest gm/ID of the table, or infinity where a point of it has no current. */
  get mostGmId(): number {
    return this.whole.#tree('gm/id')?.levels.at(-1)!.high[0] ?? Infinity;
  }

  /** The least and the greatest gm/ID over some ranges of V_SB and V_GS as V_DS goes to zero. The current is then V_DS
   *  times the conductance of the channel, so gm/ID is the slope along V_GS of the logarithm of the gds that the table has
   *  at 0 V. The slope over each step of V_GS lies between those of the steps beside it, so these count too. Past an end
   *  of the table, a step counts in which the slope goes on to change as it does before. Undefined where the table has no
   *  such gds. */
  gmIdWithoutVds(v: Volts3): Range | undefined {
    const { axes, whole } = this;
    if (this !== whole) return whole.gmIdWithoutVds(v);
    const [D, B, G] = axes;
    if (D.values[0] !== 0 || !this.#table.grid.quantities.has('gds')) return undefined;
    const gates = storedAround(G, v[4], v[5], 1);
    const [isFirst, isLast] = [v[4] < G.values[G.stored[1]], v[5] > G.values[G.stored.at(-2)!]];
    let [low, high] = [Infinity, -Infinity];
    for (const j of storedAround(B, v[2], v[3])) {
      const slopes = gates.slice(1).map((k) => {
        const rise = Math.log(this.#stored('gds', 0, j, k) / this.#stored('gds', 0, j, k - 1));
        return rise / (G.values[G.stored[k]] - G.values[G.stored[k - 1]]);
      });
      if (slopes.length > 1) {
        if (isFirst) slopes.unshift(2 * slopes[0] - slopes[1]);
        if (isLast) slopes.push(2 * slopes.at(-1)! - slopes.at(-2)!);
      }
      if (!slopes.every(Number.isFinite)) return undefined;
      [low, high] = [Math.min(low, ...slopes), Math.max(high, ...slopes)];
    }
    return low <= high ? [low, high] : undefined;
  }

  /** The limits of gm/ID below the first stored V_DS, where the table holds a current at a V_DS of 0 V too, such as the
   *  current of a junction. gm/ID is then a mean of its value at 0 V and of the gm/ID of the current that V_DS adds, which
   *  has the limits `of`. The current at 0 V counts by its share, which is largest at the lowest V_DS. The current rises
   *  less and less with V_DS, so it is there at least what a straight line to the first stored V_DS gives. Undefined where
   *  it can be zero. */
  withCurrentAtZero(v: Volts3, of: Range): Range | undefined {
    if (this !== this.whole) return this.whole.withCurrentAtZero(this.#asWhole(v), of);
    const [D, B, G] = this.axes;
    const part = v[0] / D.values[D.stored[1]];
    let [low, high] = of;
    for (const j of storedAround(B, v[2], v[3]))
      for (const k of storedAround(G, v[4], v[5])) {
        const [id, gm] = [this.#stored('id', 0, j, k), this.#stored('gm', 0, j, k)];
        if (id === 0 && gm === 0) continue;
        const all = id + part * (this.#stored('id', 1, j, k) - id);
        if (!(all > 0)) return undefined;
        const added = 1 - id / all;
        low = Math.min(low, gm / all + added * of[0]);
        high = Math.max(high, gm / all + added * of[1]);
      }
    return [low, high];
  }

  /** By how much the logarithm of gm/ID can be higher below the first stored V_DS than it is there. It has a small
   *  maximum where the transistor saturates. From there on, V_DS lowers the threshold, so gm/ID falls, and it falls
   *  most just after the maximum. On the tables of sky130 and gf180mcu, the maximum is at most MOST_TO_PEAK times as
   *  high as a line through the first two stored points gives at 0 V. */
  riseBelowFirst(v: Volts3): number {
    if (this !== this.whole) return this.whole.riseBelowFirst(v);
    const [D, B, G] = this.axes;
    const at = [1, 2].map((i) => D.values[D.stored[i]]);
    if (at[1] === undefined) return Infinity;
    const ln = (i: number, j: number, k: number): number =>
      Math.log(this.#stored('gm', i, j, k) / this.#stored('id', i, j, k));
    let most = 0;
    for (const j of storedAround(B, v[2], v[3]))
      for (const k of storedAround(G, v[4], v[5])) {
        const fall = ln(1, j, k) - ln(2, j, k);
        if (fall > most) most = fall;
      }
    return (MOST_TO_PEAK * most * at[0]) / (at[1] - at[0]);
  }

  /** The voltages with those of a diode as the whole table has them: V_DS is V_GS there. */
  #asWhole(v: Volts3): Volts3 {
    return this.#isDiode ? Float64Array.of(v[4], v[5], v[2], v[3], v[4], v[5]) : v;
  }

  /** The bounds of a column that the stored points around some ranges give. */
  #overWhole(name: string, v: Volts3): Sloping {
    const out = sloping();
    const at = this.#asWhole(v);
    this.whole.#around(name, at, out);
    return out;
  }

  /** By how much the straight line between two points of V_GS can be above a current that is exponential there: a mean
   *  of e^x over two points a distance `rise` apart is at most e^(rise²/8) times e to the mean of x. The logarithm of the
   *  current rises by at most the largest gm/ID times the distance of the points. */
  #bend(v: Volts3): number {
    const G = this.axes[2].values;
    let step = 0;
    for (let k = below(G, v[4]); k + 1 < G.length && (k === below(G, v[4]) || G[k] < v[5]); k++)
      step = Math.max(step, G[k + 1] - G[k]);
    return (step * this.#overWhole('gm/id', v)[1]) ** 2 / 8;
  }

  /** The nearest voltages that the table holds. */
  toInside(v: Volts3): Volts3 {
    return v.map((x, i) => {
      const { values, ends } = this.axes[i >> 1];
      return values.length === 1 ? x : Math.min(Math.max(x, ends.low), ends.high);
    });
  }

  /** The stored voltages around some ranges. Along V_GS, they are at every `step`th stored point. */
  storedAround(v: Volts3, step = 1): Around {
    const volts = new Float64Array(6);
    let key = 0;
    this.axes.forEach(({ values, stored }, a) => {
      const last = stored.length - 1;
      const by = a === 2 ? step : 1;
      let [from, to] = [0, last];
      // The last stored point at or below the range, and the first one at or above it.
      for (let low = 0, high = last; low <= high;) {
        const middle = (low + high) >> 1;
        if (values[stored[middle]] <= v[2 * a]) [from, low] = [middle, middle + 1];
        else high = middle - 1;
      }
      for (let low = 0, high = last; low <= high;) {
        const middle = (low + high) >> 1;
        if (values[stored[middle]] >= v[2 * a + 1]) [to, high] = [middle, middle - 1];
        else low = middle + 1;
      }
      [from, to] = [Math.floor(from / by) * by, Math.min(Math.ceil(to / by) * by, last)];
      [volts[2 * a], volts[2 * a + 1]] = [values[stored[from]], values[stored[to]]];
      key = (key * (last + 1) + from) * (last + 1) + to;
    });
    return { key, volts };
  }

  /** The nearest voltages at which the table shows its error. */
  whereKnown(v: Volts3): Volts3 {
    const out = this.toInside(v);
    const drain = this.#isDiode ? 4 : 0;
    for (const i of [drain, drain + 1]) out[i] = Math.max(out[i], this.firstVds);
    return out;
  }

  #inside(name: string, v: Volts3, out: Sloping, isLog: boolean, hasSlopes = true): boolean {
    this.#held.use();
    const [d, b, g] = this.axes.map((axis, a) => piecesOf(axis, v[2 * a], v[2 * a + 1]));
    if ((d.count + 1) * (b.count + 1) * (g.count + 1) > MOST) {
      const wide = this.whole;
      const at = this.#asWhole(v);
      wide.#bounds(name, at, out);
      return false;
    }
    const [over, under] = name.split(/[/:]/);
    if (under) this.#ratio(over, under, name.includes('/'), d, b, g, out, hasSlopes);
    else this.#column(name, d, b, g, out, isLog, hasSlopes);
    return hasSlopes;
  }

  /** The bounds of a column over a wide range. The curve of gm is drawn for each ampere, and that of gds for each
   *  siemens of gm, except beside V_DS = 0. */
  #bounds(name: string, v: Volts3, out: Sloping): void {
    const [over, under] = name.split(/[/:]/);
    if (over === 'gm' && under === 'id') return this.#around('gm/id', v, out);
    if (under) {
      this.#bounds(under, v, out);
      const [least, most] = out;
      this.#bounds(over, v, out);
      [out[0], out[1]] = [out[0] / most, out[1] / Math.max(least, 0)];
      if (Number.isNaN(out[0])) out[0] = 0;
      if (Number.isNaN(out[1])) out[1] = Infinity;
      return;
    }
    const per = name === 'gm' ? ['gm/id', 'id'] : name === 'gds' ? ['gds/gm', 'gm/id', 'id'] : [];
    if (!per.length) return this.#around(name, v, out);
    let [low, high] = [1, 1];
    for (const q of per) {
      this.#around(q, v, out);
      low *= Math.max(out[0], 0);
      high *= out[1];
    }
    this.#around(name, v, out);
    // Each cell is drawn in one of the two ways.
    out[0] = Math.min(out[0], low);
    out[1] = Math.max(out[1], high === high ? high : Infinity);
  }

  #column(
    name: string,
    d: Pieces,
    b: Pieces,
    g: Pieces,
    out: Sloping,
    isLog: boolean,
    hasSlopes: boolean,
  ): void {
    const raw = this.#read(name, d, b, g, RAW);
    const at = [d, b, g];
    const inside = hasSlopes ? A.copy(raw) : raw;
    extremes(inside.clip(0, d).clip(1, b).clip(2, g), out);
    if (!hasSlopes) return;
    for (let a = 0; a < 3; a++) {
      [out[2 + 2 * a], out[3 + 2 * a]] = [0, 0];
      if (!at[a].count) continue;
      A.copy(raw);
      for (let c = 0; c < 3; c++) if (c !== a) A.clip(c, at[c]);
      slopesAlong(A, a, this.axes[a].values, at[a], out, isLog);
    }
  }

  /** The ratio of two columns over a narrow range. Between two points of V_GS, the factor by which it changes is that of
   *  one column over that of the other. Its slope is the same all along if the ratio runs straight (`isStraight`). If
   *  not, the slope goes with the inverse square of the lower column. Along another axis, the slope is the ratio times
   *  the difference of the relative slopes of the two. Each of these is a quotient of straight lines, so its extremes
   *  over a piece are at the corners. */
  #ratio(
    name: string,
    under: string,
    isStraight: boolean,
    d: Pieces,
    b: Pieces,
    g: Pieces,
    out: Sloping,
    hasSlopes: boolean,
  ): void {
    const gm = this.#read(name, d, b, g, RAW);
    const id = this.#read(under, d, b, g, RAW2);
    // gm and the current are zero at a V_DS of zero, and straight up to the next point. So their quotient is the same up
    // to there.
    if (gm.data[0] === 0 && id.data[0] === 0) {
      if (d.count && d.from === 0)
        for (const { data, size } of [gm, id])
          data.copyWithin(0, size[1] * size[2], 2 * size[1] * size[2]);
      else if (this.#isDiode && g.count && g.from === 0)
        for (const { data, size } of [gm, id])
          for (let o = 0; o < data.length; o += size[2]) data[o] = data[o + 1];
    }
    if (!hasSlopes)
      return ratioLimits(gm.clip(0, d).clip(1, b), id.clip(0, d).clip(1, b), isStraight, g, out);
    A.copy(gm).clip(0, d).clip(1, b);
    B.copy(id).clip(0, d).clip(1, b);
    const [nd, nb, ng] = A.size;
    const [y, i] = [A.data, B.data];
    const ends = [g.start, g.end];
    let [low, high, rise, most] = [Infinity, -Infinity, Infinity, -Infinity];
    const G = this.axes[2].values;
    for (let k = 0; k + 1 < ng; k++) {
      const [t0, t1] = [k === 0 ? ends[0] : 0, k === ng - 2 ? ends[1] : 1];
      const width = G[g.from + k + 1] - G[g.from + k];
      for (let p = 0; p < Math.max(nd - 1, 1); p++)
        for (let q = 0; q < Math.max(nb - 1, 1); q++) {
          let [q0, q1, a0, a1, c0, c1] = [
            Infinity,
            -Infinity,
            Infinity,
            -Infinity,
            Infinity,
            -Infinity,
          ];
          for (let x = p; x < Math.min(p + 2, nd); x++)
            for (let z = q; z < Math.min(q + 2, nb); z++) {
              const o = (x * nb + z) * ng + k;
              const [r0, r1] = [y[o] / i[o], y[o + 1] / i[o + 1]];
              if (!(Math.min(i[o], i[o + 1], y[o], y[o + 1]) > 0)) return none(out);
              const at = (t: number): number =>
                isStraight
                  ? r0 + (r1 - r0) * t
                  : (y[o] + (y[o + 1] - y[o]) * t) / (i[o] + (i[o + 1] - i[o]) * t);
              const [s, e] = [at(t0), at(t1)];
              low = Math.min(low, s, e);
              high = Math.max(high, s, e);
              [q0, q1] = [Math.min(q0, r0), Math.max(q1, r0)];
              const [up, by] = [y[o + 1] / y[o], i[o + 1] / i[o]];
              [a0, a1] = [Math.min(a0, up), Math.max(a1, up)];
              [c0, c1] = [Math.min(c0, by), Math.max(c1, by)];
            }
          const [least, greatest] = [a0 / c1 - 1, a1 / c0 - 1];
          const [f0, f1] = isStraight ? [1, 1] : squareIn(c0, c1, t0, t1);
          rise = Math.min(rise, (least * (least < 0 ? q1 * f1 : q0 * f0)) / width);
          most = Math.max(most, (greatest * (greatest < 0 ? q0 * f0 : q1 * f1)) / width);
        }
    }
    [out[0], out[1], out[6], out[7]] = [low, high, rise, most];
    for (const a of [0, 1]) {
      const [along, across] = a === 0 ? [d, b] : [b, d];
      [out[2 + 2 * a], out[3 + 2 * a]] = [0, 0];
      if (!along.count) continue;
      this.#ratioAlong(a, isStraight, along, across, g, gm, id, out);
    }
  }

  /**
   * The slope of a ratio along V_DS (`a` = 0) or V_SB (1). Between two points of V_GS, a straight ratio has the mean of
   * the slopes at both, by its distance from them. The quotient of two columns that are read between the points has not,
   * because the current also moves the weight of each. There, each column, its slope as a part of it, and the quotient go
   * one way along each voltage, so their extremes are at the ends.
   */
  #ratioAlong(
    a: number,
    isStraight: boolean,
    along: Pieces,
    across: Pieces,
    g: Pieces,
    gm: Block,
    id: Block,
    out: Sloping,
  ): void {
    const { values } = this.axes[a];
    A.copy(gm).clip(1 - a, across);
    B.copy(id).clip(1 - a, across);
    const [nd, nb, ng] = A.size;
    const [y, i] = [A.data, B.data];
    const step = a === 0 ? nb * ng : ng;
    const [aside, n] = a === 0 ? [ng, nb] : [nb * ng, nd];
    let [least, greatest] = [Infinity, -Infinity];
    for (let p = 0; p < along.count; p++) {
      const width = values[along.from + p + 1] - values[along.from + p];
      const [t0, t1] = [p === 0 ? along.start : 0, p === along.count - 1 ? along.end : 1];
      for (let q = 0; q < Math.max(n - 1, 1); q++) {
        /** The limits of the slope at the parts `s` and `e` of the way from the point `k` of V_GS to the next one, and
         *  between them. */
        const slopeIn = (k: number, s: number, e: number): readonly [number, number] => {
          let [r0, r1, m0, m1, c0, c1] = [
            Infinity,
            -Infinity,
            Infinity,
            -Infinity,
            Infinity,
            -Infinity,
          ];
          for (let z = q; z < Math.min(q + 2, n); z++)
            for (const u of s === e ? [s] : [s, e]) {
              const o = p * step + z * aside + k;
              const between = (of: Float64Array, at: number): number =>
                u === 0 ? of[at] : of[at] + (of[at + 1] - of[at]) * u;
              const [y0, i0] = [between(y, o), between(i, o)];
              const [dy, di] = [between(y, o + step) - y0, between(i, o + step) - i0];
              for (const t of t0 === t1 ? [t0] : [t0, t1]) {
                const [yt, it] = [y0 + dy * t, i0 + di * t];
                r0 = Math.min(r0, yt / it);
                r1 = Math.max(r1, yt / it);
                m0 = Math.min(m0, dy / yt);
                m1 = Math.max(m1, dy / yt);
                c0 = Math.min(c0, di / it);
                c1 = Math.max(c1, di / it);
              }
            }
          const [lo, hi] = [(m0 - c1) / width, (m1 - c0) / width];
          return [lo * (lo < 0 ? r1 : r0), hi * (hi < 0 ? r0 : r1)];
        };
        let next = isStraight ? slopeIn(0, 0, 0) : undefined;
        for (let k = 0; k + 1 < ng; k++) {
          const [s, e] = [k === 0 ? g.start : 0, k === ng - 2 ? g.end : 1];
          if (!next) {
            const [lo, hi] = slopeIn(k, s, e);
            [least, greatest] = [Math.min(least, lo), Math.max(greatest, hi)];
            continue;
          }
          const before = next;
          next = slopeIn(k, 1, 1);
          for (const t of [s, e]) {
            least = Math.min(least, before[0] * (1 - t) + next[0] * t);
            greatest = Math.max(greatest, before[1] * (1 - t) + next[1] * t);
          }
        }
      }
    }
    [out[2 + 2 * a], out[3 + 2 * a]] = [least, greatest];
  }
}

/** The least and the greatest ratio of two columns that are clipped along V_DS and V_SB already. Between two points of
 *  V_GS, each ratio goes one way, so its extremes are at the points and at the two ends of the range. */
function ratioLimits(
  { data: y, size: [a, b, c] }: Block,
  { data: x }: Block,
  isStraight: boolean,
  { start, end }: Pieces,
  out: Sloping,
): void {
  const at = (o: number, t: number): number => {
    const r = y[o] / x[o];
    return isStraight
      ? r + (y[o + 1] / x[o + 1] - r) * t
      : (y[o] + (y[o + 1] - y[o]) * t) / (x[o] + (x[o + 1] - x[o]) * t);
  };
  let [low, high] = [Infinity, -Infinity];
  for (let o = 0; o < a * b * c; o++) {
    if (!(y[o] > 0 && x[o] > 0)) return none(out);
    const k = o % c;
    const r = k === 0 ? at(o, start) : k === c - 1 ? at(o - 1, end) : y[o] / x[o];
    if (r < low) low = r;
    if (r > high) high = r;
  }
  [out[0], out[1]] = [low, high];
}

/** The limits of the slope of a quotient beside the straight line between its two ends, where the column below the line
 *  changes by a factor from `c0` to `c1`, at the parts `t0` to `t1` of the way. */
function squareIn(c0: number, c1: number, t0: number, t1: number): Range {
  let [low, high] = [Infinity, -Infinity];
  const add = (x: number): void => void ([low, high] = [Math.min(low, x), Math.max(high, x)]);
  for (const t of [t0, t1]) {
    for (const c of [c0, c1]) add(c / (1 + (c - 1) * t) ** 2);
    const top = (1 - t) / t;
    if (top > c0 && top < c1) add(1 / (4 * t * (1 - t)));
  }
  return [low, high];
}

/** No bound at all. */
function none(out: Sloping): void {
  for (let i = 0; i < 8; i += 2) [out[i], out[i + 1]] = [-Infinity, Infinity];
}

function extremes({ data, size: [a, b, c] }: Block, out: Sloping): void {
  let [lo, hi] = [Infinity, -Infinity];
  for (let o = 0; o < a * b * c; o++) {
    if (data[o] < lo) lo = data[o];
    if (data[o] > hi) hi = data[o];
  }
  [out[0], out[1]] = lo <= hi ? [lo, hi] : [-Infinity, Infinity];
}

/** The range of the slope of a column along one axis, between all neighbours along it. With `isLog`, it is that of the
 *  logarithm, which is the slope over the value. The value runs straight between two neighbours. */
function slopesAlong(
  { data, size }: Block,
  axis: number,
  values: Float64Array,
  { from, count, start, end }: Pieces,
  out: Sloping,
  isLog: boolean,
): void {
  const [a, b, c] = size;
  const step = axis === 0 ? b * c : axis === 1 ? c : 1;
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 0; i < (axis === 0 ? a - 1 : a); i++)
    for (let j = 0; j < (axis === 1 ? b - 1 : b); j++)
      for (let k = 0; k < (axis === 2 ? c - 1 : c); k++) {
        const p = from + (axis === 0 ? i : axis === 1 ? j : k);
        const o = (i * b + j) * c + k;
        const rise = data[o + step] - data[o];
        const slope = rise / (values[p + 1] - values[p]);
        if (!isLog) {
          if (slope < lo) lo = slope;
          if (slope > hi) hi = slope;
          continue;
        }
        const first = slope / (data[o] + rise * (p === from ? start : 0));
        const last = slope / (data[o] + rise * (p === from + count - 1 ? end : 1));
        lo = Math.min(lo, first, last);
        hi = Math.max(hi, first, last);
      }
  [out[2 + 2 * axis], out[3 + 2 * axis]] = lo <= hi ? [lo, hi] : [-Infinity, Infinity];
}

const LENGTHS = new WeakMap<DeviceTable, Map<string, LengthTable>>();

/** A table at one length. What was read stays for the next transistor of the same length. */
export function lengthTable(
  table: DeviceTable,
  L: number,
  signs: Signs,
  isDiode = false,
): LengthTable {
  let beside = LENGTHS.get(table);
  if (!beside) LENGTHS.set(table, (beside = new Map()));
  const key = `${L} ${signs.m} ${signs.k} ${isDiode}`;
  let of = beside.get(key);
  if (!of) beside.set(key, (of = new LengthTable(table, L, signs, isDiode)));
  return of;
}
