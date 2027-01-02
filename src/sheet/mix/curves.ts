// Straight lines above and below a curve of one value. A calculation with straight lines alone takes them in place of the
// curve, and no point of the curve lies outside of them. Pure; zero DOM.

import type { Range } from '../span';

/** A curve that bends one way. */
export interface Curve {
  readonly of: (x: number) => number;
  readonly slope: (x: number) => number;
  /** 1 where it bends upward, and -1 where it bends downward. */
  readonly bends: 1 | -1;
}

export const CURVES = {
  exp: { of: Math.exp, slope: Math.exp, bends: 1 },
  ln: { of: Math.log, slope: (x) => 1 / x, bends: -1 },
  /** The logarithm of 1 + e^u. It adds two values that stand as logarithms. */
  lnOfSum: {
    of: (u) => (u > 0 ? u + Math.log1p(Math.exp(-u)) : Math.log1p(Math.exp(u))),
    slope: (u) => 1 / (1 + Math.exp(-u)),
    bends: 1,
  },
  abs: { of: Math.abs, slope: Math.sign, bends: 1 },
} satisfies Record<string, Curve>;

/** The straight line `at + slope * (x - from)`. */
export interface Straight {
  readonly from: number;
  readonly at: number;
  readonly slope: number;
}

/** What a curve can be over a range of its value: it lies on each line of `below` or above it, and on each line of `above`
 *  or below it. */
export interface Hull {
  readonly below: readonly Straight[];
  readonly above: readonly Straight[];
  /** The closest line above the curve at one place, or below it with `side` -1. */
  readonly touching: (x: number, side: 1 | -1) => Straight;
}

/** What the rounding of a line can leave, relative to its numbers. */
const ROUNDING = 1e-13;

/** The lines around a curve over a range, with `count` of them where the curve can be touched. */
export function hullOf({ of, slope, bends }: Curve, [low, high]: Range, count: number): Hull {
  const away = (from: number, along: number, side: 1 | -1): Straight => {
    const at = of(from);
    const size = Math.abs(at) + Math.abs(along) * (high - low);
    return { from, at: at + side * ROUNDING * (size + 1e-3), slope: along };
  };
  const width = high - low;
  const chord = away(low, width > 0 ? (of(high) - of(low)) / width : 0, bends);
  const touching = (x: number, side: 1 | -1): Straight =>
    side === bends ? chord : away(x, slope(x), side);
  const side = bends > 0 ? -1 : 1;
  const touches = Array.from({ length: count }, (_, k) =>
    touching(low + (width * (k + 0.5)) / count, side),
  );
  return {
    ...(bends > 0 ? { below: touches, above: [chord] } : { below: [chord], above: touches }),
    touching,
  };
}
