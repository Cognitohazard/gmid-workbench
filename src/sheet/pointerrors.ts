// The points of a transistor's table (tablepoints.ts) for a proof. Each point has by how much the table itself can be off
// there, besides the distance between the points and the read of the table. A limit that holds with both rules out a
// design also where the error of the table would make it look impossible.
//
// The error of a table is known at some voltages (LengthTable.errorOver): by how much the logarithm of a column can be
// off. A point stands at a current density. Where the current is off, the transistor has this density at another V_GS,
// and each quantity moves along its curve with it. Pure; zero DOM.

import { widthPower } from '../derive';
import { Held } from '../grid';
import type { Around, LengthTable } from './tablelines';
import { tablePoints, type Asked, type PointValues, type TablePoints } from './tablepoints';

/** What the calculation of a limit takes from the points of a table. */
export type Points = Pick<
  TablePoints,
  'densities' | 'vds' | 'vsb' | 'leastVds' | 'leastVgs' | 'mostVgs' | 'isFromZero' | 'over'
>;

/** What an error counts where the table doesn't show it. Nothing can be said of the quantity then. */
const UNKNOWN = 50;

/** The slopes of a curve are taken at the points around a place. This covers what they change between two of them. */
const MORE = 1.1;

/** The voltages around a point end at every fourth stored V_GS, so that more points share them. */
const GATES = 4;

const GATE: Asked = { of: new Map([['vgs', 1]]) };

/** The places of an axis beside one, as far as there are some. */
const beside = (i: number, count: number, by = 1): [from: number, to: number] => [
  Math.max(i - by, 0),
  Math.min(i + by, count - 1),
];

class PointsWithError implements Points {
  readonly densities: Float64Array;
  readonly vds: Float64Array;
  readonly vsb: Float64Array;
  /** Below its first stored V_DS, a table doesn't show its error. */
  readonly leastVds: number;
  readonly leastVgs: number;
  readonly mostVgs: number;
  readonly isFromZero: boolean;
  readonly #points: TablePoints;
  readonly #table: LengthTable;
  /** By quantity and place of V_SB, at each point. It is NaN where nothing asked for it yet. */
  readonly #errors = new Map<string, Float32Array>();
  /** The stored voltages around each point, by the place of V_SB. */
  readonly #around = new Map<number, readonly Around[]>();
  /** By column, and then by the key of some stored voltages. */
  readonly #ofColumn = new Map<string, Map<number, number>>();
  readonly #held = new Held(() => {
    for (const kept of [this.#errors, this.#around, this.#ofColumn]) kept.clear();
  });

  constructor(table: LengthTable, W: number) {
    const points = tablePoints(table, W);
    this.#points = points;
    this.#table = table.whole;
    this.densities = points.densities;
    this.vds = points.vds;
    this.vsb = points.vsb;
    this.leastVds = Math.max(points.leastVds, table.firstVds);
    this.leastVgs = points.leastVgs;
    this.mostVgs = points.mostVgs;
    this.isFromZero = points.isFromZero;
  }

  over(asked: readonly Asked[], from: number, to: number): (PointValues | undefined)[] {
    this.#held.use();
    return this.#points.over(asked, from, to).map((exact, q) => {
      if (!exact) return undefined;
      const { of } = asked[q];
      const errors = exact.values.map((_, k) => this.#errorsIn(of, from + k));
      return {
        values: exact.values,
        marginAt: (body, at) => {
          const own = errors[body];
          if (Number.isNaN(own[at]))
            own[at] = this.#errorAt(of, exact.values[body], from + body, at);
          return exact.marginAt(body, at) + own[at];
        },
      };
    });
  }

  #errorsIn(of: ReadonlyMap<string, number>, body: number): Float32Array {
    const key = `${[...of].map(([name, times]) => `${times}*${name}`).join()} ${body}`;
    let own = this.#errors.get(key);
    if (!own) {
      own = new Float32Array(this.densities.length * this.vds.length).fill(NaN);
      this.#errors.set(key, own);
      this.#held.grow(own.byteLength);
    }
    return own;
  }

  /** By how much a sum of columns can be off at a point. */
  #errorAt(
    of: ReadonlyMap<string, number>,
    values: Float32Array,
    body: number,
    at: number,
  ): number {
    const volts = this.#aroundIn(body)[at];
    const current = this.#errorOver('id', volts);
    const names = [...of.keys()].filter((name) => of.get(name));
    const power = widthPower(names[0]) ?? 0;
    const along = MORE * this.#steepest(values, at, current);
    if (power === 0) {
      const own = names.map((name) =>
        name === 'vgs' ? 0 : Math.abs(values[at]) * this.#errorOver(name, volts),
      );
      return Math.min(along * current + own.reduce((a, b) => a + b, 0), UNKNOWN);
    }
    // The points have a column for each ampere. Where the current is off, the column moves along its own curve.
    const withWidth = MORE * this.#steepest(values, at, current, power);
    const error = this.#errorOfSum(of, values, body, at, volts) + withWidth * current;
    const isGm = names.length === 1 && names[0] === 'gm';
    const asRatio = isGm ? this.#errorOver('gm:id', volts) + along * current : Infinity;
    return Math.min(error, asRatio, UNKNOWN);
  }

  /** By how much the logarithm of a sum of columns can be off at some voltages. */
  #errorOfSum(
    of: ReadonlyMap<string, number>,
    values: Float32Array,
    body: number,
    at: number,
    volts: Around,
  ): number {
    const all = [...of].filter(([, times]) => times);
    const errors = all.map(([name]) => this.#errorOver(name, volts));
    if (all.length === 1) return errors[0];
    // A part of the sum can be below zero. In a difference that is nearly zero, a small part of each is a large part
    // of the sum.
    const signs = [1, -1];
    const parts = this.#points.over(
      all.flatMap(([name]) => signs.map((sign) => ({ of: new Map([[name, sign]]) }))),
      body,
      body,
    );
    let [low, high] = [0, 0];
    all.forEach(([, times], i) => {
      const n = signs.findIndex((_, n) => parts[2 * i + n]);
      if (n < 0) [low, high] = [-Infinity, Infinity];
      else {
        const size = Math.exp(parts[2 * i + n]!.values[0][at] - values[at]);
        const part = signs[n] * times * size;
        low += part * Math.exp(part > 0 ? -errors[i] : errors[i]);
        high += part * Math.exp(part > 0 ? errors[i] : -errors[i]);
      }
    });
    return low > 0 ? Math.max(Math.log(high), -Math.log(low)) : UNKNOWN;
  }

  /** By how much the logarithm of a column can be off. Points beside one another have the same stored voltages around
   *  them, so they share it. */
  #errorOver(name: string, { key, volts }: Around): number {
    let known = this.#ofColumn.get(name);
    if (!known) this.#ofColumn.set(name, (known = new Map()));
    let error = known.get(key);
    if (error === undefined) {
      error = this.#table.errorOver(name, this.#table.whereKnown(volts)) ?? UNKNOWN;
      known.set(key, error);
    }
    return error;
  }

  /** The stored voltages around the cells of each point at one place of V_SB, as far as the table holds them. */
  #aroundIn(body: number): readonly Around[] {
    let all = this.#around.get(body);
    if (all) return all;
    const { vds, vsb, densities } = this;
    const [b0, b1] = beside(body, vsb.length);
    const [gate] = this.#points.over([GATE], b0, b1);
    const clipped = (x: number): number => Math.min(Math.max(x, this.leastVgs), this.mostVgs);
    all = Array.from({ length: densities.length * vds.length }, (_, at) => {
      const [drain, level] = [at % vds.length, Math.floor(at / vds.length)];
      const [d0, d1] = beside(drain, vds.length);
      const [j0, j1] = beside(level, densities.length);
      let [low, high] = [Infinity, -Infinity];
      gate!.values.forEach((plane, k) => {
        for (let j = j0; j <= j1; j++)
          for (let d = d0; d <= d1; d++) {
            const place = j * vds.length + d;
            const margin = gate!.marginAt(k, place);
            low = Math.min(low, plane[place] - margin);
            high = Math.max(high, plane[place] + margin);
          }
      });
      return this.#table.storedAround(
        Float64Array.of(vds[d0], vds[d1], vsb[b0], vsb[b1], clipped(low), clipped(high)),
        GATES,
      );
    });
    this.#around.set(body, all);
    this.#held.grow(100 * all.length);
    return all;
  }

  /** The steepest slope of a quantity along ln(I/W) near a point, as far as a current that is `off` by this much goes.
   *  With `power`, it is that of the quantity by itself and not for each ampere. */
  #steepest(values: Float32Array, at: number, off: number, power = 0): number {
    const { vds, densities } = this;
    const [drain, level] = [at % vds.length, Math.floor(at / vds.length)];
    const [d0, d1] = beside(drain, vds.length);
    let from = level;
    let to = level;
    while (from > 0 && (from === level || densities[level] - densities[from] < off)) from--;
    while (to < densities.length - 1 && (to === level || densities[to] - densities[level] < off))
      to++;
    let most = 0;
    for (let j = from; j < to; j++)
      for (let d = d0; d <= d1; d++) {
        const place = j * vds.length + d;
        const rise = values[place + vds.length] - values[place];
        most = Math.max(most, Math.abs(rise / (densities[j + 1] - densities[j]) + power));
      }
    return most;
  }
}

const KEPT = new WeakMap<LengthTable, PointsWithError>();

/** The points of a table at one length with its error. They stay for the next transistor of the same length. */
export function pointsWithError(table: LengthTable, W: number): Points {
  let of = KEPT.get(table.whole);
  if (!of) KEPT.set(table.whole, (of = new PointsWithError(table, W)));
  return of;
}
