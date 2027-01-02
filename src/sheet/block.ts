// A quantity of a table over ranges of its three voltages: the points inside the ranges, and the ends of the ranges. Pure;
// zero DOM.

import { below, type Volts } from './currentspan';

/** Part of one axis of a table: the points from `from` on that hold a range, and where the range starts in
 *  the first piece and ends in the last one, from 0 to 1. */
export interface Pieces {
  readonly from: number;
  readonly count: number;
  readonly start: number;
  readonly end: number;
}

export function piecesOf({ values }: Pick<Volts, 'values'>, lo: number, hi: number): Pieces {
  if (values.length === 1) return { from: 0, count: 0, start: 0, end: 0 };
  const last = values.length - 1;
  const [a, b] = [lo, hi].map((x) => Math.min(Math.max(x, values[0]), values[last]));
  const from = below(values, a);
  let to = from;
  while (to + 1 < last && values[to + 1] < b) to++;
  const part = (x: number, i: number): number => (x - values[i]) / (values[i + 1] - values[i]);
  return { from, count: to - from + 1, start: part(a, from), end: part(b, to) };
}

/** A column over the points of three axes, the last one fastest. */
export class Block {
  data = new Float64Array(0);
  readonly size = [1, 1, 1];

  shape(a: number, b: number, c: number): this {
    [this.size[0], this.size[1], this.size[2]] = [a, b, c];
    if (this.data.length < a * b * c) this.data = new Float64Array(2 * a * b * c);
    return this;
  }

  copy(from: Block): this {
    const [a, b, c] = from.size;
    this.shape(a, b, c).data.set(from.data.subarray(0, a * b * c));
    return this;
  }

  /** Moves the first and the last points along `axis` to the ends of a range. The column runs straight between two
   *  points. */
  clip(axis: number, { count, start, end }: Pieces): this {
    if (count === 0) return this;
    const { data } = this;
    const [a, b, c] = this.size;
    const step = axis === 0 ? b * c : axis === 1 ? c : 1;
    const last = (this.size[axis] - 1) * step;
    // The points of the other two axes, for the first point along this one.
    const [n, by, m] = axis === 0 ? [b, c, c] : axis === 1 ? [a, b * c, c] : [a * b, c, 1];
    for (let i = 0; i < n; i++)
      for (let at = i * by; at < i * by + m; at++) {
        const y = data[at];
        const z = data[at + last];
        const before = data[at + last - step];
        data[at] = y + (data[at + step] - y) * start;
        data[at + last] = before + (z - before) * end;
      }
    return this;
  }
}
