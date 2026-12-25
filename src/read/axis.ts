// The curve between the stored points of one axis: a monotone cubic. Pure.
//
// The curve is the piecewise cubic Hermite interpolant whose slope at a point is the weighted
// harmonic mean of the slopes of the two intervals beside it, or zero where those have opposite
// signs (Fritsch and Carlson; Fritsch and Butland). At an end of the axis the slope is the
// three-point estimate, limited in the same way. The curve passes through every stored point, and
// between two points it stays between their values: it rises where the table rises and never
// overshoots.

/** A position on an axis: `t` from 0 to 1 across the interval that starts at stored point `i`, with
 *  the width of the interval and of its neighbours (0 where the axis ends). A stored point itself has
 *  `t` 0. */
export interface AxisRead {
  readonly i: number;
  readonly t: number;
  readonly width: number;
  readonly below: number;
  readonly above: number;
}

export function axisRead(values: ArrayLike<number>, i: number, t: number): AxisRead {
  const gap = (k: number): number =>
    k < 0 || k + 1 >= values.length ? 0 : values[k + 1] - values[k];
  return { i, t, width: gap(i), below: gap(i - 1), above: gap(i + 1) };
}

/** The slope at a point between two intervals of widths `ha`, `hb` and slopes `da`, `db`. */
function innerSlope(ha: number, hb: number, da: number, db: number): number {
  if (!(da * db > 0)) return 0;
  const wa = 2 * hb + ha;
  const wb = hb + 2 * ha;
  return (wa + wb) / (wa / da + wb / db);
}

/** The slope at an end point, from the first interval inward (`h0`, `d0`) and the second. */
function endSlope(h0: number, h1: number, d0: number, d1: number): number {
  const m = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
  if (!(m * d0 > 0)) return 0;
  return d0 * d1 < 0 && Math.abs(m) > 3 * Math.abs(d0) ? 3 * d0 : m;
}

/** The slope at the stored point `i` of the curve through the points `y` of a whole axis (curveAt). */
export function slopeAt(values: ArrayLike<number>, y: ArrayLike<number>, i: number): number {
  const gap = (k: number): number => values[k + 1] - values[k];
  const mean = (k: number): number => (y[k + 1] - y[k]) / gap(k);
  const last = values.length - 1;
  if (last === 0) return 0;
  if (last === 1) return mean(0);
  if (i === 0) return endSlope(gap(0), gap(1), mean(0), mean(1));
  if (i === last) return endSlope(gap(last - 1), gap(last - 2), mean(last - 1), mean(last - 2));
  return innerSlope(gap(i - 1), gap(i), mean(i - 1), mean(i));
}

/**
 * The curve at `r`, through `y0` and `y1` at the two ends of the interval and `yBelow` and `yAbove`
 * at the stored points beyond them. NaN stands for a point there is none of: beyond the interval
 * the curve does without it, as at an end of the axis, and at an end of the interval it leaves the
 * curve with no value. `slope0` and `slope1` are the slopes at the two ends where they are known, and
 * NaN where the curve estimates them. The curve takes the size of a known slope and up to three times the
 * mean slope of the interval, so it still runs between the two values.
 */
export function curveAt(
  r: AxisRead,
  yBelow: number,
  y0: number,
  y1: number,
  yAbove: number,
  slope0 = NaN,
  slope1 = NaN,
): number {
  const { t, width: w, below: ha, above: hb } = r;
  const d = (y1 - y0) / w;
  const da = (y0 - yBelow) / ha;
  const db = (yAbove - y1) / hb;
  const hasBelow = da === da;
  const hasAbove = db === db;
  const known = (m: number): number => Math.sign(d) * Math.min(Math.abs(m), 3 * Math.abs(d));
  const m0 =
    slope0 === slope0
      ? known(slope0)
      : hasBelow
        ? innerSlope(ha, w, da, d)
        : hasAbove
          ? endSlope(w, hb, d, db)
          : d;
  const m1 =
    slope1 === slope1
      ? known(slope1)
      : hasAbove
        ? innerSlope(w, hb, d, db)
        : hasBelow
          ? endSlope(w, ha, d, da)
          : d;
  const s = 1 - t;
  // The Hermite form about the lower point: the straight line, then the bend at each end. Rounding
  // must not carry it past the two values it runs between.
  const v = y0 + (t * d + t * s * (s * (m0 - d) - t * (m1 - d))) * w;
  return y0 <= y1 ? Math.min(Math.max(v, y0), y1) : Math.max(Math.min(v, y0), y1);
}

/**
 * Locate `x` within strictly-ascending `values`: returns the lower node index `i`
 * and interpolation weight `w` such that the result is values[i]*(1-w)+values[i+1]*w.
 * Out-of-range clamps to the nearest edge (w pinned to 0 or 1).
 */
export function locate(values: Float64Array, x: number): { i: number; w: number } {
  const n = values.length;
  if (n === 1) return { i: 0, w: 0 };
  if (x <= values[0]) return { i: 0, w: 0 };
  if (x >= values[n - 1]) return { i: n - 2, w: 1 };
  // binary search for the interval [values[i], values[i+1]] containing x
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (values[mid] <= x) lo = mid;
    else hi = mid;
  }
  const i = lo;
  const span = values[i + 1] - values[i];
  const w = span === 0 ? 0 : (x - values[i]) / span;
  return { i, w };
}
