// The part of a drawn curve on which another quantity lies in a range, such as the part of gm/gds along
// ID/W on which gm/ID is feasible.

/** A point of a chart, in the units of its axes. */
export interface PlotPoint {
  readonly x: number;
  readonly y: number;
}

type Values = ArrayLike<number | null>;

/** The value of a line at `x`, between two of its points. */
function valueAt(xs: ArrayLike<number>, ys: Values, x: number): number | undefined {
  for (let i = 1; i < xs.length; i++) {
    const [x0, x1, y0, y1] = [xs[i - 1], xs[i], ys[i - 1], ys[i]];
    if (x < x0 || x > x1 || y0 === null || y1 === null) continue;
    const v = x1 === x0 ? y0 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
    if (Number.isFinite(v)) return v;
  }
  return undefined;
}

/** The pieces of the curve `line` on which `along` is between `lo` and `hi`. Both are read along x, and
 *  each piece ends where `along` is at an end of the range. */
export function stretchOf(
  line: { readonly x: ArrayLike<number>; readonly y: Values },
  along: { readonly x: ArrayLike<number>; readonly y: Values },
  [lo, hi]: readonly [number, number],
): PlotPoint[][] {
  const pieces: PlotPoint[][] = [];
  let piece: PlotPoint[] = [];
  const end = (): void => {
    if (piece.length > 1) pieces.push(piece);
    piece = [];
  };
  let before: (PlotPoint & { g: number }) | undefined;
  for (let i = 0; i < line.x.length; i++) {
    const [x, y] = [line.x[i], line.y[i]];
    const g = valueAt(along.x, along.y, x);
    if (y === null || !Number.isFinite(y) || g === undefined) {
      end();
      before = undefined;
      continue;
    }
    // The places between the two points where the range starts or ends, in the order that they come.
    const from = before;
    const cuts = from
      ? [lo, hi]
          .map((v) => (v - from.g) / (g - from.g))
          .filter((t) => t > 0 && t < 1)
          .sort((a, b) => a - b)
      : [];
    const isIn = (v: number): boolean => v >= lo && v <= hi;
    let inside = from !== undefined && isIn(from.g);
    for (const t of cuts) {
      piece.push({ x: from!.x + t * (x - from!.x), y: from!.y + t * (y - from!.y) });
      if (inside) end();
      inside = !inside;
    }
    if (isIn(g)) piece.push({ x, y });
    before = { x, y, g };
  }
  end();
  return pieces;
}
