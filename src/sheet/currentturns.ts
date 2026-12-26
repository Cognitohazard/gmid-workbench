// Where the current of a table does not move as that of a transistor, which rises with V_GS and V_DS and
// falls with V_SB. The smooth curves through the stored points of one axis need not keep the order of the
// stored points of another axis, so the current can fall a little between points that all rise. Leakage from
// the drain to the body can make it fall with V_GS where the channel is off.
//
// Along V_SB, the difference of two such curves is a cubic with known ends and slopes, which gives its limits.
// Along V_GS, a point of a curve is a weighted sum of four stored points. The weights add up to 1, and the
// steps between the points limit how far the negative ones can go. So the rises of four rows give a limit for
// the rise between the two in the middle. No point between the stored ones has to be read. The curve itself
// stays between the values of these two rows. Pure; zero DOM.

import { curveSlopes } from '../read';

/** The points of a table at one length at which the check reads the logarithm of the current. */
export interface TableShape {
  /** The place of each stored point among the points of the finer table along V_DS. */
  readonly vds: ArrayLike<number>;
  /** The stored voltages V_SB. */
  readonly vsb: ArrayLike<number>;
  /** The stored voltages V_GS. */
  readonly vgs: ArrayLike<number>;
  /** The logarithms at the stored points of V_GS, for a point of the finer table along V_DS and a stored point
   *  of V_SB. A length between two points of its axis gives one row for each of them. */
  readonly logs: (vds: number, vsb: number) => readonly Float64Array[];
}

/** By how much the current of a table moves against its direction. A cell lies between a stored point of V_SB
 *  (`j`) or V_GS (`k`) and the next one. */
export interface Turns {
  /** By how much the logarithm of the current at a lower V_DS can be above that at the point `f` of V_DS. It is
   *  undefined where the current rises with V_DS everywhere. */
  readonly before?: (f: number, j: number, k: number) => number;
  /** By how much the logarithm of the current at a higher V_DS can be below it. */
  readonly after?: (f: number, j: number, k: number) => number;
  /** The largest current in the cells where the way along V_GS or V_SB is not shown: in the first `i` cells of
   *  V_DS, the first `k` cells of V_GS and the cells of V_SB from `j` on. 0 without such a cell. Undefined where
   *  the table has none. */
  readonly most?: (i: number, j: number, k: number) => number;
  /** The smallest current in such cells: in those of V_DS from `i` on, those of V_GS from `k` on and the first
   *  `j` cells of V_SB. Infinity without such a cell. */
  readonly least?: (i: number, j: number, k: number) => number;
  /** What is not shown in a cell, as a sum of the marks below: that the current moves in its direction and is
   *  level nowhere. V_DS goes from the point `f` to the next one. The others are at the point `f` itself. */
  readonly unshown: (f: number, j: number, k: number) => number;
  /** How many numbers it keeps. */
  readonly numbers: number;
}

/** The marks of `unshown`, one for each voltage. A cell without any current has a mark of its own, because the
 *  current of every transistor is 0 at a V_DS of 0. */
export const [DRAIN, GATE, BODY, NO_CURRENT] = [1, 2, 4, 8];

/** The logarithm that stands for no current. It is below that of every current. */
const NONE = -750;

/** Two logarithms closer than this are level: the rounding of a curve point. */
export const LEVEL = 1e-12;

/** The number of cells along an axis with this many stored points. One point alone counts as a cell. */
const cellsOf = (stored: number): number => Math.max(stored - 1, 1);

/** The rows of a table at one point of V_DS, one row for each stored point of V_SB. */
interface Rows {
  /** The logarithm of the current at each stored point of V_GS. */
  logs: readonly Float64Array[];
  /** The slope of the curve along V_SB there, for each stored point of V_SB. */
  readonly slopes: readonly Float64Array[];
}

/** Where the current of a table moves against its direction, and by how much. */
export function turnsOf(shape: TableShape): Turns {
  const { vds, vsb, vgs, logs } = shape;
  const points = vds[vds.length - 1] + 1;
  const [cellsJ, cellsK] = [vsb.length, vgs.length].map(cellsOf);
  const shares = Array.from({ length: cellsK }, (_, k) => negativeShare(vgs, k));
  const cells = cellsJ * cellsK;
  /** The least rise from each point along V_DS to the next one, in each cell of V_SB and V_GS. */
  const steps = new Float64Array(points * cells).fill(Infinity);
  /** The points along V_DS and the cells at which the way along V_GS or V_SB is not shown. */
  const open = new Set<number>();
  const unshown = new Uint8Array(points * cells);
  let falls = false;

  // The limits of a rise along V_DS in one cell of V_SB, at each stored point of V_GS.
  const [low, high] = [new Float64Array(vgs.length), new Float64Array(vgs.length)];
  /** The coefficients of the fall along V_SB, at each stored point of V_GS. */
  const falling = [0, 1, 2].map(() => new Float64Array(vgs.length));
  // The rows at two points of V_DS in turn.
  const pair = [0, 1].map((): Rows => ({
    logs: [],
    slopes: Array.from(vsb, () => new Float64Array(vgs.length)),
  }));
  for (let length = 0; length < logs(0, 0).length; length++) {
    let last: Rows | undefined;
    for (let f = 0; f < points; f++) {
      const rows = pair[f % 2];
      rows.logs = Array.from(vsb, (_, j) => withNone(logs(f, j)[length]));
      rows.slopes.forEach((slopes, j) => curveSlopes(vsb, rows.logs, j, slopes));
      for (let j = 0; j < cellsJ; j++) {
        const at = f * cells + j * cellsK;
        if (last) {
          rangeOfRises(last, rows, j, vsb, low, high);
          for (let k = 0; k < cellsK; k++) {
            const rise = riseBetween(low, high, k, shares[k]);
            // Rounding is no fall.
            const least = rise < -LEVEL ? rise : Math.max(rise, 0);
            const to = at - cells + k;
            if (least < steps[to]) steps[to] = least;
            if (least < 0) falls = true;
            if (least <= LEVEL) unshown[to] |= DRAIN;
          }
        }
        readOwnWays(open, unshown, at, rows, j, vsb, shares, falling, low, high);
      }
      last = rows;
    }
  }
  const [along, where] = [
    falls ? alongVds(steps, points, cells, cellsK) : undefined,
    open.size ? whereOpen(open, shape) : undefined,
  ];
  return {
    ...along,
    ...where,
    unshown: (f, j, k) => unshown[f * cells + j * cellsK + k],
    numbers: (along?.numbers ?? 0) + (where?.numbers ?? 0) + unshown.length / 8,
  };
}

/**
 * The limits of the rise from the rows `last` to `rows` between the stored points `j` and `j` + 1 of V_SB. Each
 * of the two curves there is a cubic, and so is their difference. A cubic stays between the smallest and the
 * largest of its four Bernstein coefficients, which follow from its values and its slopes at the two ends.
 */
function rangeOfRises(
  last: Rows,
  rows: Rows,
  j: number,
  vsb: ArrayLike<number>,
  low: Float64Array,
  high: Float64Array,
): void {
  const n = Math.min(j + 1, vsb.length - 1);
  const third = (vsb[n] - vsb[j]) / 3;
  const [y0, y1, m0, m1] = [last.logs[j], last.logs[n], last.slopes[j], last.slopes[n]];
  const [z0, z1, p0, p1] = [rows.logs[j], rows.logs[n], rows.slopes[j], rows.slopes[n]];
  for (let k = 0; k < low.length; k++) {
    const a = z0[k] - y0[k];
    const d = z1[k] - y1[k];
    const b = a + third * (p0[k] - m0[k]);
    const c = d - third * (p1[k] - m1[k]);
    low[k] = Math.min(a, b, c, d);
    high[k] = Math.max(a, b, c, d);
  }
}

/**
 * The largest sum of the negative weights of a point between the stored points `k` and `k` + 1 of V_GS, without
 * its sign. Only the points beyond these two can have a negative weight, through the slope of the curve at `k`
 * and at `k` + 1. Such a slope takes the rise over the step beside it with a factor of 3x(x + 1) / (2x + 1) at
 * most, where x is this step over that one. The two slopes together count a quarter at most, in the middle.
 */
function negativeShare(vgs: ArrayLike<number>, k: number): number {
  const step = (i: number): number =>
    i < 0 || i + 1 >= vgs.length ? Infinity : vgs[i + 1] - vgs[i];
  const shareOf = (x: number): number => (3 * x * (x + 1)) / (4 * (2 * x + 1));
  return Math.max(shareOf(step(k) / step(k - 1)), shareOf(step(k) / step(k + 1)));
}

/** The least rise between the stored points `k` and `k` + 1 of V_GS, from the limits at each stored point and the
 *  `share` of the negative weights there. */
function riseBetween(low: Float64Array, high: Float64Array, k: number, share: number): number {
  let most = Math.max(high[k], high[k + 1]);
  if (k > 0 && high[k - 1] > most) most = high[k - 1];
  if (k + 2 < high.length && high[k + 2] > most) most = high[k + 2];
  return (1 + share) * Math.min(low[k], low[k + 1]) - share * most;
}

/** Reads whether the current rises with V_GS and falls with V_SB in the cells of V_GS in the cell `j` of V_SB. The
 *  cells of the row start at `at`. Those where it can move the other way go to `open`. */
function readOwnWays(
  open: Set<number>,
  unshown: Uint8Array,
  at: number,
  { logs, slopes }: Rows,
  j: number,
  vsb: ArrayLike<number>,
  shares: readonly number[],
  falls: readonly Float64Array[],
  low: Float64Array,
  high: Float64Array,
): void {
  const n = Math.min(j + 1, vsb.length - 1);
  const third = (vsb[n] - vsb[j]) / 3;
  const [y0, y1, m0, m1] = [logs[j], logs[n], slopes[j], slopes[n]];
  // The slope of a cubic stays between the coefficients of the slope, here times a third of the step.
  const [first, middle, last] = falls;
  for (let k = 0; k < y0.length; k++) {
    first[k] = -third * m0[k];
    middle[k] = y0[k] - y1[k] + third * (m0[k] + m1[k]);
    last[k] = -third * m1[k];
    low[k] = Math.min(first[k], middle[k], last[k]);
    high[k] = Math.max(first[k], middle[k], last[k]);
  }
  for (let k = 0; k + 1 < y0.length; k++) {
    const a = y0[k + 1] - y0[k];
    const d = y1[k + 1] - y1[k];
    const gate = Math.min(a, a + third * (m0[k + 1] - m0[k]), d - third * (m1[k + 1] - m1[k]), d);
    // The limits of all three together say enough in most cells.
    let body = riseBetween(low, high, k, shares[k]);
    if (body <= LEVEL)
      body = Math.max(body, Math.min(...falls.map((of) => riseBetween(of, of, k, shares[k]))));
    if (gate < -LEVEL || body < -LEVEL) open.add(at + k);
    const isOff = Math.max(y0[k], y0[k + 1], y1[k], y1[k + 1]) === NONE;
    unshown[at + k] |= isOff ? NO_CURRENT : (gate > LEVEL ? 0 : GATE) | (body > LEVEL ? 0 : BODY);
  }
}

/** A row of logarithms with NONE where there is no current. */
const withNone = (row: Float64Array): Float64Array =>
  row.some((x) => x !== x) ? row.map((x) => (x === x ? x : NONE)) : row;

/** By how much a lower, or a higher, V_DS can give a current on the wrong side, from the least rise of each
 *  step along V_DS. The rises of several steps add up, also where some of them are below zero. */
function alongVds(
  steps: Float64Array,
  points: number,
  cells: number,
  cellsK: number,
): Pick<Turns, 'before' | 'after' | 'numbers'> {
  const [before, after] = [0, 1].map(() => new Float64Array(points * cells));
  for (let at = cells; at < before.length; at++)
    before[at] = Math.max(0, before[at - cells] - steps[at - cells]);
  for (let at = after.length - cells - 1; at >= 0; at--)
    after[at] = Math.max(0, after[at + cells] - steps[at]);
  return {
    before: (f, j, k) => before[f * cells + j * cellsK + k],
    after: (f, j, k) => after[f * cells + j * cellsK + k],
    numbers: before.length + after.length,
  };
}

/** The largest and the smallest current in the cells of the table that hold an `open` place, on one side of a
 *  corner of the table. */
function whereOpen(
  open: ReadonlySet<number>,
  { vds, vsb, vgs, logs }: TableShape,
): Pick<Turns, 'most' | 'least' | 'numbers'> {
  const [cellsI, cellsJ, cellsK] = [vds.length, vsb.length, vgs.length].map(cellsOf);
  const cells = cellsJ * cellsK;
  // One more row at the end of each axis stands for no cell.
  const at = (i: number, j: number, k: number): number => (i * (cellsJ + 1) + j) * (cellsK + 1) + k;
  const size = (cellsI + 1) * (cellsJ + 1) * (cellsK + 1);
  const largest = new Float64Array(size);
  const smallest = new Float64Array(size).fill(Infinity);
  /** The largest and the smallest current of a cell. The current stays between those at its corners. */
  const inCell = (i: number, j: number, k: number): readonly [number, number] | undefined => {
    const [from, to] = [vds[i], vds[i + 1] ?? vds[i]];
    const places = Array.from({ length: to - from + 1 }, (_, n) => from + n);
    if (!places.some((f) => open.has(f * cells + j * cellsK + k))) return undefined;
    const all = places.flatMap((f) =>
      [j, Math.min(j + 1, vsb.length - 1)].flatMap((row) =>
        logs(f, row).flatMap((x) => [x[k], x[k + 1]].map((y) => (y === y ? Math.exp(y) : 0))),
      ),
    );
    return [Math.min(...all), Math.max(...all)];
  };
  for (let i = 0; i < cellsI; i++)
    for (let j = 0; j < cellsJ; j++)
      for (let k = 0; k < cellsK; k++) {
        const own = inCell(i, j, k);
        if (!own) continue;
        smallest[at(i, j + 1, k)] = own[0];
        largest[at(i + 1, j, k + 1)] = own[1];
      }
  for (let i = 1; i <= cellsI; i++)
    for (let j = cellsJ - 1; j >= 0; j--)
      for (let k = 1; k <= cellsK; k++)
        largest[at(i, j, k)] = Math.max(
          largest[at(i, j, k)],
          largest[at(i - 1, j, k)],
          largest[at(i, j + 1, k)],
          largest[at(i, j, k - 1)],
        );
  for (let i = cellsI - 1; i >= 0; i--)
    for (let j = 1; j <= cellsJ; j++)
      for (let k = cellsK - 1; k >= 0; k--)
        smallest[at(i, j, k)] = Math.min(
          smallest[at(i, j, k)],
          smallest[at(i + 1, j, k)],
          smallest[at(i, j - 1, k)],
          smallest[at(i, j, k + 1)],
        );
  return {
    most: (i, j, k) => largest[at(i, j, k)],
    least: (i, j, k) => smallest[at(i, j, k)],
    numbers: 2 * size,
  };
}
