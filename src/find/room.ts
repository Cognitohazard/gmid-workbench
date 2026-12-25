// The clear part of a map of two choices, as an area: the stretches of its rows, joined from each row
// to the next. And the room of a design in it: the largest ratio by which both choices can move at the
// same time, in any combination. Pure; zero DOM.

/** The values from the first to the second, both included. */
export type Span = readonly [number, number];

/** A row of the map: the stretches of the second choice that pass at one value of the first. */
export interface Stretches {
  readonly x: number;
  readonly pieces: readonly Span[];
}

/** A stretch of one row that goes on in the next one, with the index of each. Where a stretch goes on
 *  in several, `from` and `to` are the part of it that belongs to this one. */
export interface Join {
  readonly pieces: readonly [number, number];
  readonly from: Span;
  readonly to: Span;
}

const overlap = (a: Span, b: Span): boolean => a[0] <= b[1] && b[0] <= a[1];

/** The part of the stretch `own` that goes on in the `k`-th of `others`: where it goes on in several,
 *  it is cut in the middle of each gap between them. */
function partOf(own: Span, others: readonly Span[], k: number): Span {
  const cut = (i: number): number =>
    Math.min(Math.max((others[i][1] + others[i + 1][0]) / 2, own[0]), own[1]);
  return [k > 0 ? cut(k - 1) : own[0], k < others.length - 1 ? cut(k) : own[1]];
}

/** How the stretches of one row go on in the next row: each two that overlap. */
export function joined(a: readonly Span[], b: readonly Span[]): Join[] {
  return a.flatMap((own, i) => {
    const next = b.filter((other) => overlap(own, other));
    return next.map((other, k): Join => {
      const back = a.filter((o) => overlap(o, other));
      return {
        pieces: [i, b.indexOf(other)],
        from: partOf(own, next, k),
        to: partOf(other, back, back.indexOf(own)),
      };
    });
  });
}

/** The scale that a choice is read on, which the edges are straight on between two rows. */
export interface Reads {
  readonly to: (value: number) => number;
  readonly from: (at: number) => number;
}
export const readsOn = (scale: 'log' | 'linear'): Reads =>
  scale === 'log' ? { to: Math.log, from: Math.exp } : { to: (v) => v, from: (v) => v };

/** The design with room `k` around it: both values can move by the ratio `k`, up and down. */
export interface Roomy {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

/** A ratio is found to this part of itself. */
const RATIO_STEP = 1e-4;
/** How many values of the first choice are tried between two rows for the design with the most room. */
const BETWEEN = 16;

/** The largest ratio from 1 on for which `fits` holds, which holds for each smaller one too. */
function largest(fits: (k: number) => boolean): number {
  if (!fits(1)) return 1;
  let [good, bad] = [1, 1 + RATIO_STEP];
  while (fits(bad)) [good, bad] = [bad, 1 + (bad - 1) * 2];
  while (bad - good > RATIO_STEP) {
    const k = (good + bad) / 2;
    if (fits(k)) good = k;
    else bad = k;
  }
  return good;
}

/** The clear part between the first and the last of `rows`, the lowest first. */
export class ClearPart {
  readonly #gaps: readonly { readonly x: Span; readonly joins: readonly Join[] }[];
  readonly #xs: readonly number[];

  constructor(
    rows: readonly Stretches[],
    private readonly x: Reads,
    private readonly y: Reads,
  ) {
    const on = rows.map((r) => ({
      x: x.to(r.x),
      pieces: r.pieces.map((p): Span => [y.to(p[0]), y.to(p[1])]),
    }));
    this.#xs = on.map((r) => r.x);
    this.#gaps = on.slice(1).map((b, i) => ({
      x: [on[i].x, b.x],
      joins: joined(on[i].pieces, b.pieces),
    }));
  }

  /** The stretches of the second choice that pass at every value of the first from `lo` to `hi`. */
  #through(lo: number, hi: number): Span[] {
    const [a, b] = [this.x.to(lo), this.x.to(hi)];
    const [first, last] = [this.#xs[0], this.#xs[this.#xs.length - 1]];
    // A value on an end of the range is inside it, whatever the last digit of its logarithm.
    const slack = 1e-9 * (last - first);
    if (!(a >= first - slack && b <= last + slack)) return [];
    let out: Span[] = [[-Infinity, Infinity]];
    for (const { x, joins } of this.#gaps) {
      const [from, to] = [Math.max(a, x[0]), Math.min(b, x[1])];
      if (from > to) continue;
      const at = (s: number, e: number, v: number): number =>
        s + ((e - s) * (v - x[0])) / (x[1] - x[0]);
      const here = joins.map(({ from: f, to: t }): Span => {
        const ends = [from, to].map((v) => [at(f[0], t[0], v), at(f[1], t[1], v)]);
        return [Math.max(ends[0][0], ends[1][0]), Math.min(ends[0][1], ends[1][1])];
      });
      out = out.flatMap((s) =>
        here
          .map((h): Span => [Math.max(s[0], h[0]), Math.min(s[1], h[1])])
          .filter(([l, h]) => l <= h),
      );
    }
    return out;
  }

  /** The ratio by which both values can move around `x` and `y`: 1 where they can't. */
  around(x: number, y: number): number {
    return largest((k) => {
      const [lo, hi] = [this.y.to(y / k), this.y.to(y * k)];
      return this.#through(x / k, x * k).some((s) => s[0] <= lo && hi <= s[1]);
    });
  }

  /** The middle of the widest stretch at a value of the first choice with the ratio `k` around it. */
  #best(x: number): Roomy | undefined {
    const ends = (k: number): Span[] =>
      this.#through(x / k, x * k).map(([l, h]) => [this.y.from(l), this.y.from(h)]);
    const k = largest((r) => ends(r).some(([l, h]) => h / l >= r * r));
    const [widest] = ends(k).sort((p, q) => q[1] / q[0] - p[1] / p[0]);
    return k > 1 && widest ? { x, y: Math.sqrt(widest[0] * widest[1]), k } : undefined;
  }

  /** The design with the most room. Undefined where no design has any. A choice that can only have the
   *  values of a list is given as that list. */
  most(xs?: readonly number[], ys?: readonly number[]): Roomy | undefined {
    const over =
      xs ??
      this.#gaps.flatMap(({ x }) =>
        Array.from({ length: BETWEEN + 1 }, (_, i) =>
          this.x.from(x[0] + ((x[1] - x[0]) * i) / BETWEEN),
        ),
      );
    return over
      .flatMap((x) =>
        ys ? ys.map((y): Roomy => ({ x, y, k: this.around(x, y) })) : (this.#best(x) ?? []),
      )
      .reduce<Roomy | undefined>((a, b) => (b.k > (a?.k ?? 1) ? b : a), undefined);
  }
}
