// Family-of-curves preparation for charting. Hold one axis as X, sweep another
// axis as the "family", and evaluate an expression along X for each family
// value — yielding one Y curve per family member, all aligned to the shared X
// lattice. Pure, deterministic, zero DOM imports. Reuses sliceGrid (fix the
// family + any other axes) + deriveColumn (evaluate the expression).

import type { AnyTable, DeviceTable, Grid, GridHeader } from '../types';
import { conditionOf } from '../condition';
import { orient, orientFrom, interp1, offHull, type Fold, type Oriented } from '../grid';
import { isFold, strongFirst } from '../lookup';
import { columnOf, fineGrid, quantitiesOf, sliceGrid, slopeEndAt } from '../read';
import {
  DERIVED_FORMS,
  compileExpr,
  derivedForm,
  evalColumn,
  expressionNeeds,
  metaScalars,
  readsNoted,
} from '../derive';
import { BASE_QUANTITIES } from '../namespace';
import { formatQuantity, andList } from '../units';

/** Why a chart draws no curve where X does not move along the sweep, and what to do instead. */
export const constantXText = (xExpr: string, sweepName: string): string =>
  `X (${xExpr}) does not vary with ${sweepName}, so nothing is drawn. Choose an X that does.`;

/** How many points of a chart are not drawn because they give no number, and the column read
 *  there that is zero, where one is. */
export const notDrawnText = (n: number, of: number, yExpr: string, zero?: string): string =>
  `${n} of ${of} points are not drawn: ${yExpr} has no value there${zero ? ` (${zero} is 0)` : ''}`;

/** What a chart against gm/ID or V* draws where the table's gm/ID turns back toward weak inversion.
 *  `at` holds the family values of the curves that do, and is empty on a chart with no family. The
 *  values are written as the buttons that pick the curves write them. */
export const foldedText = (famName: string, at: readonly number[]): string => {
  const base = BASE_QUANTITIES.find((q) => q.key === famName);
  const where = andList(at.map((v) => formatQuantity(v, base?.unit)));
  return (
    `${where ? `At ${base ? famName.toUpperCase() : famName} = ${where}, several` : 'Several'} VGS ` +
    `give the same gm/ID. The curve shows the one nearest strong inversion, so it has a step.`
  );
};

/** Why a chart is drawn on a linear scale where a logarithmic one was asked: how many values are
 *  zero or negative. */
export const linearScaleText = (axis: 'X' | 'Y', n: number): string =>
  `${axis} is drawn on a linear scale: ${n} value${n === 1 ? ' is' : 's are'} zero or negative`;

/** The stored columns an expression reads, through each derived name to the form the table
 *  computes it by. */
function leafColumns(
  names: readonly string[],
  has: (n: string) => boolean,
  seen = new Set<string>(),
): string[] {
  const out: string[] = [];
  for (const n of names) {
    if (seen.has(n)) continue;
    seen.add(n);
    const form = has(n) ? undefined : (derivedForm(n, has) ?? DERIVED_FORMS.get(n)?.[0]);
    if (form) out.push(...leafColumns(form.compiled.names, has, seen));
    else out.push(n);
  }
  return out;
}

/** A small percentage as a note quotes it: two significant digits, "under 0.001%" for less. */
const percentOf = (pct: number): string =>
  pct > 0 && pct < 1e-3 ? 'under 0.001%' : `${Number(pct.toPrecision(2))}%`;

/**
 * Collapse the named axes of a table — fixing each at a coordinate (read
 * by sliceGrid, clamped at the edges) — into a lower-dimensional table, keeping
 * identity and metadata. Lets a consumer reduce an N-D table to the shape a tool
 * needs (e.g. an [l × vgs] table for sizeDevice) without hand-rebuilding the type.
 */
export function fixTable(table: DeviceTable, fixed: Record<string, number>): DeviceTable {
  return { ...table, grid: sliceGrid(table.grid, fixed) };
}

export interface FamilyCurves {
  readonly xName: string;
  readonly x: Float64Array; // shared X lattice (the X axis nodes)
  readonly famName: string; // '' when there is no family (a single curve)
  readonly famValues: Float64Array; // one per curve; empty when famName is ''
  readonly lines: Float64Array[]; // lines[k] = expr along x at famValues[k]
}

/**
 * Build one Y curve per value of the `famName` axis: fix that axis, fix every
 * other non-X axis at the coordinate given in `fixed` (or its first node when
 * absent), slice to a 1-D grid over `xName`, and evaluate `expr` over the slice.
 * Every curve aligns to the shared X lattice.
 *
 * Pass `famName = null` for a SINGLE curve over X (every other axis fixed) — e.g.
 * a table whose only sweep axis is X. The result then has `famName: ''`, empty
 * `famValues`, and one line.
 *
 * `expr` is any expression over the base namespace + constants (e.g. "gm/id",
 * "gm*gds", "2*id/gm"). `fixed` carries the coordinate for each extra axis (vds,
 * vsb, …) — a slider value; coordinates between table points are read by
 * sliceGrid. Throws on a missing axis or an invalid expression. Non-finite
 * expression points pass through as NaN — the consumer decides how to render gaps.
 */
export function familyCurves(
  table: DeviceTable,
  expr: string,
  xName = 'vgs',
  famName: string | null = 'l',
  fixed: Record<string, number> = {},
): FamilyCurves {
  const grid = table.grid;
  const xAxis = grid.axes.find((a) => a.name === xName);
  if (!xAxis) throw new Error(`familyCurves: table has no "${xName}" axis`);
  const compiled = compileExpr(expr); // parse once; reused across every curve
  const scalars = metaScalars(table.meta); // so `id/w` and T-dependent exprs resolve, as in the XY path

  // Coordinates for every axis except X and `keep` (the family), interpolated.
  const fixOthers = (at: Record<string, number>, keep: string): void => {
    for (const a of grid.axes) {
      if (a.name !== xName && a.name !== keep) at[a.name] = fixed[a.name] ?? a.values[0];
    }
  };

  if (famName === null) {
    const at: Record<string, number> = {};
    fixOthers(at, xName); // fix everything but X (the would-be family included)
    const line = evalColumn(sliceGrid(grid, at), compiled, scalars);
    return { xName, x: xAxis.values, famName: '', famValues: new Float64Array(0), lines: [line] };
  }

  if (xName === famName) {
    throw new Error(`familyCurves: xName and famName must differ (both "${xName}")`);
  }
  const famAxis = grid.axes.find((a) => a.name === famName);
  if (!famAxis) throw new Error(`familyCurves: table has no "${famName}" axis`);

  const lines: Float64Array[] = [];
  for (const fv of famAxis.values) {
    const at: Record<string, number> = { [famName]: fv };
    fixOthers(at, famName);
    lines.push(evalColumn(sliceGrid(grid, at), compiled, scalars));
  }

  return { xName, x: xAxis.values, famName, famValues: famAxis.values, lines };
}

/** A family value that has no curve: X or Y gives no number there, or X does not vary along the sweep.
 *  At V_DS = 0 V, for example, a transistor carries no current, so it has no gm/ID. */
export interface UndrawnValue {
  readonly famValue: number;
  /** The expression that gives no number, or null where X has one and does not vary. */
  readonly missing: string | null;
}

export interface FamilyCurvesXY {
  readonly xExpr: string;
  readonly xLabel: string; // display label for the X axis (currently the expression)
  readonly sweepName: string; // the bias axis traversed to parameterize each curve
  readonly x: Float64Array; // common, monotonic-ascending lattice shared by all curves
  readonly famName: string; // '' when there is no family (a single curve)
  readonly famValues: Float64Array; // one per curve; empty when famName is ''
  readonly lines: Float64Array[]; // lines[k] = yExpr resampled onto x; NaN outside curve k's native X range
  readonly degenerate: boolean; // true when X barely varies (or is non-monotonic) along the sweep
  readonly reason: string; // human-readable cause when degenerate, else ''
  readonly undrawn: readonly UndrawnValue[]; // the family values with no curve, where others have one
  readonly warning: string; // non-fatal note (X nearly constant ⇒ curves pile up), else ''
}

/** A curve ordered by its X, and the turns of X where it is read from strong inversion. */
type BiasCurve = Oriented & { readonly folds?: readonly Fold[] };

/** The quantities read from strong inversion, and whether each rises (1) or falls (-1) from there
 *  toward weak inversion. `gm/id` is gm_id as a chart's X can be written. */
const FROM_STRONG_INVERSION: ReadonlyMap<string, 1 | -1> = new Map([
  ['gm_id', 1],
  ['gm/id', 1],
  ['vstar', -1],
]);

/**
 * The curve of a chart over the vgs points of `grid`, ordered by its X, `key`. `xs` holds X there and `ys` what is
 * drawn or read back at each. gm/ID and V* are walked from the end that carries the most current. Where gm/ID falls
 * again toward weak inversion, one gm/ID has several gate voltages, and the curve shows the one nearest strong
 * inversion, which has the smallest transistor. Any other X is ordered as orient does.
 */
function orientBias(grid: Grid, key: string, xs: Float64Array, ys: Float64Array): BiasCurve {
  const way = FROM_STRONG_INVERSION.get(key.replace(/\s/g, ''));
  return way ? orientFrom(xs, ys, strongFirst(grid) ? 'first' : 'last', way) : orient(xs, ys);
}

/** One curve with its points counted: how many the sweep has, and how many give no number. */
interface CountedCurve extends BiasCurve {
  readonly total: number;
  readonly dropped: number;
  readonly missingSide: string | undefined;
  readonly zeroAt: string | undefined;
}

// X must vary by more than this (relative) over the sweep to be a usable axis.
const DEGEN_TOL = 1e-6;
// Below this relative span X still draws, but it's so narrow the curves pile up — warn.
const NEAR_TOL = 0.02;

/** `n` ascending values from `lo` to `hi` at equal steps, or at equal ratios for a logarithmic axis
 *  where both ends are positive. */
function evenlySpaced(lo: number, hi: number, n: number, log: boolean): Float64Array {
  const x = new Float64Array(n).fill(lo);
  if (n < 2 || !(hi > lo)) return x;
  const byRatio = log && lo > 0;
  for (let j = 1; j < n - 1; j++) {
    const at = j / (n - 1);
    x[j] = byRatio ? lo * (hi / lo) ** at : lo + (j * (hi - lo)) / (n - 1);
  }
  x[n - 1] = byRatio ? hi : lo + ((n - 1) * (hi - lo)) / (n - 1);
  return x;
}

/**
 * Like familyCurves, but X is an arbitrary EXPRESSION (e.g. "gm/id") evaluated
 * along a swept bias axis (`sweepName`, default "vgs"), not a raw axis. Each family
 * curve is the parametric locus (xExpr, yExpr) as the sweep advances; because the X
 * values differ per curve, every curve is resampled onto one shared ascending
 * lattice so the result can drive an aligned-data chart (uPlot wants a single X).
 *
 * This is the defining gm/ID view: X is the efficiency coordinate (gm/ID), Y a
 * figure of merit (ID/W, fT, gm/gds, …), one curve per L. Reuses the same
 * expression resolution as Y (compileExpr/evalColumn over the slice namespace, plus
 * device-metadata scalars so `id/w` resolves) and the same axis-fixing as
 * familyCurves: `fixed` pins every axis that is neither the sweep nor the family.
 *
 * Degeneracy: if X is ~constant along the sweep (e.g. gm/ID against a vds sweep —
 * gm/ID is vds-independent, the CLM factor cancels) or non-monotonic, the curves
 * collapse and a shared X lattice is meaningless. Rather than draw a smear, the
 * result is flagged `degenerate` with a `reason`; the caller shows the message and
 * keeps its last good chart. Genuine compile/axis errors still throw, as before.
 * Where X varies at some family values only, the others get no curve: their line holds no
 * number, and `undrawn` names them.
 *
 * `extra` is one more value of the family axis to draw, such as the length of a transistor between
 * two characterized ones. The table is read there as at any other point between its own. A value the
 * table stores, or one past an end of the axis, adds no curve.
 *
 * `logX` spaces the lattice evenly on a logarithmic X axis. A current runs over many decades, and
 * steps that are equal in value would put nearly every point in the last one.
 */
export function familyCurvesXY(
  table: DeviceTable,
  xExpr: string,
  yExpr: string,
  sweepName = 'vgs',
  famName: string | null = 'l',
  fixed: Record<string, number> = {},
  lattice = 0,
  extra?: number,
  logX = false,
): FamilyCurvesXY {
  const grid = table.grid;
  const sweepAxis = grid.axes.find((a) => a.name === sweepName);
  if (!sweepAxis) throw new Error(`familyCurvesXY: table has no "${sweepName}" sweep axis`);
  if (famName !== null && famName === sweepName) {
    throw new Error(`familyCurvesXY: sweep and family must differ (both "${sweepName}")`);
  }
  const scalars = metaScalars(table.meta);
  const cx = compileExpr(xExpr);
  const cy = compileExpr(yExpr);

  // Fix every axis except the sweep and `keep` (the family) at `fixed`/first node.
  const fixOthers = (at: Record<string, number>, keep: string): void => {
    for (const a of grid.axes) {
      if (a.name !== sweepName && a.name !== keep) at[a.name] = fixed[a.name] ?? a.values[0];
    }
  };
  // Evaluate (xExpr, yExpr) along the sweep for one fixed bias point. A point either side gives no
  // number at is not drawn, and is counted, with a column read there that is zero, which is what
  // makes a ratio such as gm/gds give none.
  let points = 0;
  const stored = new Set([...grid.quantities.keys(), ...grid.axes.map((a) => a.name)]);
  const has = (n: string): boolean => stored.has(n) || n in scalars;
  const readX = leafColumns(cx.names, has).filter((n) => stored.has(n));
  const readY = leafColumns(cy.names, has).filter((n) => stored.has(n));
  // Every table leaves a slope of gm without a number at the two ends of the vgs sweep, so a curve of
  // one ends there, and those points are not counted.
  const slopeOf = ({ names }: { names: readonly string[] }): boolean =>
    sweepName === 'vgs' && names.some((n) => readsNoted('gm-slope', n));
  const [slopeX, slopeY] = [slopeOf(cx), slopeOf(cy)];
  // Table points along vgs are close enough together for straight lines. Along any other axis the
  // read bends visibly between them, so a curve there takes every point of the read.
  const curveAt = (at: Record<string, number>): CountedCurve => {
    const slice = sliceGrid(grid, at);
    const g = sweepName === 'vgs' ? slice : fineGrid(slice);
    const xs = evalColumn(g, cx, scalars);
    const ys = evalColumn(g, cy, scalars);
    points = Math.max(points, xs.length);
    let total = 0;
    let dropped = 0;
    // The side that gave no number first, and a column it reads that is zero there.
    let missingSide: string | undefined;
    let zeroAt: string | undefined;
    for (let i = 0; i < xs.length; i++) {
      const xOk = Number.isFinite(xs[i]);
      const yOk = Number.isFinite(ys[i]);
      if (((!xOk && slopeX) || (!yOk && slopeY)) && slopeEndAt(g, sweepAxis.values[i])) continue;
      total++;
      if (xOk && yOk) continue;
      dropped++;
      if (missingSide === undefined) {
        missingSide = yOk ? xExpr : yExpr;
        // A zero column is named only where the side is infinite, a division by it; a side that
        // is not a number (a square root of a negative) is not explained by a zero it reads.
        const v = yOk ? xs[i] : ys[i];
        zeroAt = Number.isNaN(v)
          ? undefined
          : (yOk ? readX : readY).find((n) => columnOf(g, n)?.[i] === 0);
      }
    }
    const curve: BiasCurve = sweepName === 'vgs' ? orientBias(g, xExpr, xs, ys) : orient(xs, ys);
    return { ...curve, total, dropped, missingSide, zeroAt };
  };

  let famValues: Float64Array;
  const curves: CountedCurve[] = [];
  if (famName === null) {
    const at: Record<string, number> = {};
    fixOthers(at, sweepName); // every non-sweep axis fixed (no family held out)
    curves.push(curveAt(at));
    famValues = new Float64Array(0);
  } else {
    const famAxis = grid.axes.find((a) => a.name === famName);
    if (!famAxis) throw new Error(`familyCurvesXY: table has no "${famName}" family axis`);
    const stored = famAxis.values;
    famValues =
      extra === undefined || stored.includes(extra) || offHull(stored, extra)
        ? stored
        : Float64Array.from([...stored, extra]).sort();
    for (const fv of famValues) {
      const at: Record<string, number> = { [famName]: fv };
      fixOthers(at, famName);
      curves.push(curveAt(at));
    }
  }

  // A curve whose X spans ~nothing (relative) is not drawn, and it does not stop the others.
  const varies = (c: BiasCurve): boolean =>
    c.xmax - c.xmin > DEGEN_TOL * (Math.abs(c.xmax) + Math.abs(c.xmin) + Number.EPSILON);
  const varying = curves.filter(varies);
  // Degeneracy: X varies on no curve, or is non-monotonic on one.
  const reason = !varying.length
    ? constantXText(xExpr, sweepName)
    : varying.some((c) => !c.mono)
      ? `X (${xExpr}) is not monotonic along the ${sweepName} sweep`
      : '';
  const degenerate = reason !== '';
  const drawn = varying.length ? varying : curves;
  const undrawn = Array.from(famValues).flatMap((famValue, k): UndrawnValue[] =>
    degenerate || varies(curves[k])
      ? []
      : [{ famValue, missing: curves[k].nx.length ? null : (curves[k].missingSide ?? yExpr) }],
  );

  // Common ascending lattice spanning the union of every drawn curve's native X range.
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of drawn) {
    if (c.xmin < lo) lo = c.xmin;
    if (c.xmax > hi) hi = c.xmax;
  }
  const M = lattice > 0 ? lattice : points;
  const span = hi - lo;
  const x = evenlySpaced(lo, hi, M, logX);

  // Non-fatal hint: X varies, but so little that the curves squash into a sliver (e.g.
  // gm/ID against an L sweep — gm/ID barely depends on length at a fixed bias).
  const relSpan = span / (Math.abs(hi) + Math.abs(lo) + Number.EPSILON);
  const folded = curves.map((c) => varies(c) && (c.folds?.some(isFold) ?? false));
  // The points of a curve that is not drawn are not counted, because `undrawn` names the whole curve.
  const sum = (of: (c: CountedCurve) => number): number => drawn.reduce((n, c) => n + of(c), 0);
  const first = drawn.find((c) => c.dropped);
  const warning = [
    !degenerate && relSpan < NEAR_TOL
      ? `X (${xExpr}) varies only ${percentOf(relSpan * 100)} along the ${sweepName} sweep — nearly constant, so curves pile up. Sweep an axis X varies with (e.g. vgs).`
      : '',
    first
      ? notDrawnText(
          sum((c) => c.dropped),
          sum((c) => c.total),
          first.missingSide ?? yExpr,
          first.zeroAt,
        )
      : '',
    folded.includes(true)
      ? foldedText(
          famName ?? '',
          [...famValues].filter((_, k) => folded[k]),
        )
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const lines = curves.map((c) => {
    const line = new Float64Array(M).fill(NaN);
    if (degenerate || varies(c)) for (let j = 0; j < M; j++) line[j] = interp1(c.nx, c.ny, x[j]);
    return line;
  });

  return {
    xExpr,
    xLabel: xExpr,
    sweepName,
    x,
    famName: famName ?? '',
    famValues,
    lines,
    degenerate,
    reason,
    undrawn,
    warning,
  };
}

/** One drawn line's provenance: which input table it came from and its family value. */
export interface OverlayLine {
  readonly tableIndex: number; // index into the `tables` passed to overlayCurvesXY
  readonly famValue: number; // the curve's family value; NaN when that table has no family
}

/**
 * Several devices' family-of-curves, cross-plotted on ONE shared X lattice so they can
 * overlay on a single chart (NMOS vs PMOS, or one device across process corners). Each
 * input table is resolved independently with `familyCurvesXY`, then every curve is
 * resampled onto the union lattice; `meta[k]` tags `lines[k]` with its source table and
 * family value so the UI can colour by family value and dash by device.
 */
export interface OverlayCurvesXY {
  readonly xExpr: string;
  readonly xLabel: string;
  readonly sweepName: string;
  readonly x: Float64Array; // union lattice, monotonic-ascending, spanning every table's range
  readonly famName: string; // '' when no surviving table fans a family
  readonly famValues: Float64Array; // sorted-unique UNION of all tables' family values (shared colour scale)
  readonly undrawn: readonly UndrawnValue[]; // the family values that have a curve on no table
  readonly lines: Float64Array[]; // table-major; each resampled onto x, NaN outside its native range
  readonly meta: OverlayLine[]; // parallel to lines
  readonly warning: string; // first surviving table's near-constant hint, mirrored pins, tables read off their pins; else ''
  readonly notes: (string | null)[]; // per-INPUT-table reason (throw / degenerate), else null
}

/**
 * Adapt a pinned-bias record to a table's own axis sign convention: a value outside
 * an axis's range whose NEGATION lies inside is mirrored (an NMOS bench bias of
 * vds = +0.9 reads as −0.9 on a signed-PMOS table). Values inside the range — and
 * values out of range in BOTH signs — pass through unchanged. Every consumer that
 * evaluates a table alongside foreign-polarity siblings (curve building, cursor
 * readouts) must use the SAME adaptation, or the hover numbers come from a
 * different bias than the drawn curve.
 */
export function mirrorPinned(
  table: DeviceTable,
  fixed: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = { ...fixed };
  for (const [k, v] of Object.entries(fixed)) {
    const ax = table.grid.axes.find((a) => a.name === k);
    if (!ax) continue;
    const lo = ax.values[0];
    const hi = ax.values[ax.values.length - 1];
    if ((v < lo || v > hi) && -v >= lo && -v <= hi) out[k] = -v;
  }
  return out;
}

/**
 * The point a chart reads `table` at, written out for a forward lookup: each pin that names one of
 * the table's axes, and every axis left unpinned at its first node — exactly where the drawn curves
 * read it (familyCurvesXY, invertX). A pin naming an axis this table lacks (it comes from another
 * device on the overlay) is dropped. What this reads away from the pins is said by
 * pinnedElsewhere, in the overlay's warning; a lookup at this point reports the same clamps again.
 */
export function pinnedPoint(
  table: DeviceTable,
  fixed: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of table.grid.axes) out[a.name] = fixed[a.name] ?? a.values[0];
  return out;
}

/**
 * Where `table` is read somewhere other than the bias `fixed` pins: a pinned value outside the
 * axis's swept range is read at the edge (the slice clamps), and a swept axis `fixed` does not name
 * — the device the pins come from lacks it — is read at its first node. One sentence per axis, for
 * the overlay's warning; empty when the table is read exactly where it is pinned. The sweep and the
 * family are drawn, not pinned. A single-node axis is what the table is, so it is not a default —
 * only a pin away from its node is reported. A pin past the edge by float rounding only is the
 * edge (offHull), not a reading elsewhere.
 */
export function pinnedElsewhere(
  table: DeviceTable,
  fixed: Record<string, number>,
  sweepName: string,
  famName: string | null,
): string[] {
  const out: string[] = [];
  for (const a of table.grid.axes) {
    // A value as every reader writes one: engineering notation with the axis's unit.
    const unit = BASE_QUANTITIES.find((q) => q.key === a.name)?.unit;
    // Six figures, so a pin just past an end reads apart from the end it is read at.
    const num = (v: number): string => formatQuantity(v, unit, 6);
    if (a.name === sweepName || a.name === famName) continue;
    const lo = a.values[0];
    const hi = a.values[a.values.length - 1];
    const v = fixed[a.name];
    if (v === undefined) {
      if (a.values.length > 1)
        out.push(`${a.name} is not pinned on this chart, read at its first node ${num(lo)}`);
    } else if (offHull(a.values, v))
      out.push(
        `${a.name} = ${num(v)} is outside its swept range ${num(lo)} … ${num(hi)}, read at ${num(v < lo ? lo : hi)}`,
      );
  }
  return out;
}

/**
 * Overlay `tables` on one X lattice. A single table is the fast path: it returns
 * `familyCurvesXY`'s own `x`/`lines` unchanged (no second resample) so the lone-device
 * result is identical to plotting it directly. With several tables, each is resolved
 * independently and a failing or degenerate one is isolated to `notes[t]` (its curves are
 * dropped) instead of breaking the whole panel; the survivors share a union lattice.
 *
 * A table lacking the requested `family` axis contributes a single curve (famValue NaN)
 * rather than erroring, so a device without that axis still overlays. Family values are
 * unioned across tables, so an identical L in two devices maps to the same colour.
 *
 * A table read away from the pinned bias — a pin outside its range that mirroring cannot place,
 * or an axis the pins do not name, read at its first node — is said in `warning`, table by table
 * (see pinnedElsewhere); the hover readout reads the same point, so the one warning covers both.
 *
 * `extra` is one more family value to draw on every table whose axis reaches it, and `logX` spaces
 * the lattice for a logarithmic X axis (both as in familyCurvesXY).
 */
export function overlayCurvesXY(
  tables: readonly DeviceTable[],
  xExpr: string,
  yExpr: string,
  sweepName = 'vgs',
  family: string | null = 'l',
  fixed: Record<string, number> = {},
  lattice = 0,
  extra?: number,
  logX = false,
): OverlayCurvesXY {
  /** Every table's reading away from its pins, each named by its table. A name two tables share
   *  (one device at two conditions) carries the condition. */
  const elsewhere: string[] = [];
  const readElsewhere = (tbl: DeviceTable, at: Record<string, number>, fam: string | null) => {
    const shared = tables.filter((t) => t.id.device === tbl.id.device).length > 1;
    const name = shared
      ? `${tbl.id.device} ${Object.values(conditionOf(tbl.id)).join('@')}`
      : tbl.id.device;
    for (const n of pinnedElsewhere(tbl, at, sweepName, fam)) elsewhere.push(`${name}: ${n}`);
  };
  const elsewhereNote = (): string =>
    elsewhere.length ? `not read at the pinned bias — ${elsewhere.join('; ')}` : '';

  // Fast path: one table ⇒ familyCurvesXY verbatim (its x/lines by reference, no re-resample).
  if (tables.length === 1) {
    let fc: FamilyCurvesXY;
    try {
      fc = familyCurvesXY(tables[0], xExpr, yExpr, sweepName, family, fixed, lattice, extra, logX);
    } catch (e) {
      // A missing column is said as such, with the quantity that needs it.
      const needs = expressionNeeds(tables[0], yExpr) ?? expressionNeeds(tables[0], xExpr);
      if (needs) throw new Error(needs, { cause: e });
      throw e;
    }
    readElsewhere(tables[0], fixed, family);
    if (fc.degenerate) {
      return empty(xExpr, fc.xLabel, sweepName, fc.famName, [fc.reason], elsewhereNote());
    }
    const { lines, meta } = drawnLines(fc, 0);
    return {
      xExpr,
      xLabel: fc.xLabel,
      sweepName,
      x: fc.x,
      famName: fc.famName,
      famValues: fc.famValues,
      undrawn: fc.undrawn,
      lines,
      meta,
      warning: [fc.warning, elsewhereNote()].filter(Boolean).join(' · '),
      notes: [null],
    };
  }

  // Cross-polarity overlays: a pinned bias expressed on the active device's axes
  // (vds = 0.9) lies outside a signed-PMOS table's axis range ([-1.8, 0]) and would
  // clamp to 0 — device off, gm/ID = 0/0, whole table dropped as degenerate. The
  // only physical reading of "compare these devices at this bias" is equal |bias|,
  // so an out-of-range pin whose NEGATION lies inside the table's axis is mirrored
  // for that table (mirrorPinned). Anything else passes through and is read at the
  // table's edge, and every mirror and every edge read is surfaced in `warning` —
  // adapted, never silent.
  const mirrored: string[] = [];
  const fixedFor = (tbl: DeviceTable): Record<string, number> => {
    const out = mirrorPinned(tbl, fixed);
    for (const k of Object.keys(fixed))
      if (out[k] !== fixed[k]) mirrored.push(`${tbl.id.device}: ${k} = ${out[k]}`);
    return out;
  };

  // Resolve each table independently; isolate per-table failures into notes[t].
  const notes: (string | null)[] = [];
  const survivors: { idx: number; fc: FamilyCurvesXY }[] = [];
  for (let t = 0; t < tables.length; t++) {
    const tbl = tables[t];
    // A table without the requested family axis draws as a single curve, not an error.
    const famForTable =
      family !== null && tbl.grid.axes.some((a) => a.name === family) ? family : null;
    const at = fixedFor(tbl);
    readElsewhere(tbl, at, famForTable);
    try {
      const fc = familyCurvesXY(
        tbl,
        xExpr,
        yExpr,
        sweepName,
        famForTable,
        at,
        lattice,
        extra,
        logX,
      );
      if (fc.degenerate) notes.push(fc.reason);
      else {
        notes.push(null);
        survivors.push({ idx: t, fc });
      }
    } catch (e) {
      // A missing column is said as such, with the quantity that needs it; any other failure as
      // the engine gave it.
      notes.push(
        expressionNeeds(tbl, yExpr) ?? expressionNeeds(tbl, xExpr) ?? (e as Error).message,
      );
    }
  }

  const xLabel = survivors[0]?.fc.xLabel ?? xExpr;
  const famName = survivors.find((s) => s.fc.famName !== '')?.fc.famName ?? '';
  const warning = [
    survivors[0]?.fc.warning ?? '',
    mirrored.length ? `signed axes — bias mirrored for ${mirrored.join(', ')}` : '',
    elsewhereNote(),
  ]
    .filter(Boolean)
    .join(' · ');
  if (survivors.length === 0) return empty(xExpr, xLabel, sweepName, famName, notes, warning);

  // Union lattice spanning every survivor's range; M = the densest survivor (never downsample).
  let lo = Infinity;
  let hi = -Infinity;
  let M = 0;
  for (const { fc } of survivors) {
    if (fc.x.length === 0) continue;
    if (fc.x[0] < lo) lo = fc.x[0];
    if (fc.x[fc.x.length - 1] > hi) hi = fc.x[fc.x.length - 1];
    if (fc.x.length > M) M = fc.x.length;
  }
  if (lattice > 0) M = lattice;
  if (M === 0) return empty(xExpr, xLabel, sweepName, famName, notes, warning);

  const x = evenlySpaced(lo, hi, M, logX);

  // double-resample (familyCurvesXY's own lattice → union x) — second-order error on
  // piecewise-linear curves, fine for an overlay; resample from native orient() if exactness ever matters.
  const lines: Float64Array[] = [];
  const meta: OverlayLine[] = [];
  const famSet = new Set<number>();
  for (const { idx, fc } of survivors) {
    const own = drawnLines(fc, idx);
    for (const native of own.lines) {
      const o = orient(fc.x, native); // drop the NaN gaps, ascending — same prep interp1 expects
      const line = new Float64Array(M);
      for (let j = 0; j < M; j++) line[j] = interp1(o.nx, o.ny, x[j]);
      lines.push(line);
    }
    meta.push(...own.meta);
    for (const v of fc.famValues) famSet.add(v);
  }
  const undrawn = survivors
    .flatMap(({ fc }) => fc.undrawn)
    .filter(
      (u, i, all) =>
        !meta.some((m) => m.famValue === u.famValue) &&
        all.findIndex((o) => o.famValue === u.famValue) === i,
    );
  const famValues = Float64Array.from([...famSet].sort((a, b) => a - b));
  return { xExpr, xLabel, sweepName, x, famName, famValues, undrawn, lines, meta, warning, notes };
}

/** The curves of one table that are drawn, each with its table and its family value. */
function drawnLines(
  fc: FamilyCurvesXY,
  tableIndex: number,
): Pick<OverlayCurvesXY, 'lines' | 'meta'> {
  if (fc.famName === '') return { lines: fc.lines, meta: [{ tableIndex, famValue: NaN }] };
  if (!fc.undrawn.length)
    return {
      lines: fc.lines,
      meta: Array.from(fc.famValues, (famValue) => ({ tableIndex, famValue })),
    };
  const none = new Set(fc.undrawn.map((u) => u.famValue));
  const at = Array.from(fc.famValues, (_, k) => k).filter((k) => !none.has(fc.famValues[k]));
  return {
    lines: at.map((k) => fc.lines[k]),
    meta: at.map((k) => ({ tableIndex, famValue: fc.famValues[k] })),
  };
}

// An overlay with nothing drawable: empty curves, but the per-table notes and the warning still
// surface.
function empty(
  xExpr: string,
  xLabel: string,
  sweepName: string,
  famName: string,
  notes: (string | null)[],
  warning = '',
): OverlayCurvesXY {
  return {
    xExpr,
    xLabel,
    sweepName,
    x: new Float64Array(0),
    famName,
    famValues: new Float64Array(0),
    undrawn: [],
    lines: [],
    meta: [],
    warning,
    notes,
  };
}

/**
 * Count the DISTINCT family-axis values across `tables` — the size of the union an overlay
 * would fan into. Reads axis values only (no curve building), so a caller can decide cheaply
 * whether an overlay's family is too dense to draw before paying for overlayCurvesXY.
 */
export function familyUnionCount(tables: readonly AnyTable[], family: string): number {
  if (!family) return 0;
  const set = new Set<number>();
  for (const t of tables) {
    const ax = t.grid.axes.find((a) => a.name === family);
    if (ax) for (const v of ax.values) set.add(v);
  }
  return set.size;
}

/**
 * Inverse of an X expression along the sweep: the sweep coordinate (e.g. vgs) at which
 * `xExpr` equals `xValue`, on the curve fixed by `fixed` (family value + pinned bias).
 * Recovers the bias behind a gm/ID-axis cursor so the full operating point can be looked
 * up. Non-sweep axes absent from `fixed` pin at their first node (as familyCurvesXY does).
 * Returns null if the sweep axis is missing or `xValue` is outside the curve's range.
 */
export function invertX(
  table: DeviceTable,
  xExpr: string,
  xValue: number,
  sweepName = 'vgs',
  fixed: Record<string, number> = {},
): number | null {
  const grid = table.grid;
  const sweepAxis = grid.axes.find((a) => a.name === sweepName);
  if (!sweepAxis) return null;
  const at: Record<string, number> = {};
  for (const a of grid.axes) {
    if (a.name !== sweepName) at[a.name] = fixed[a.name] ?? a.values[0];
  }
  const slice = fineGrid(sliceGrid(grid, at));
  const sweepVals = slice.axes.find((a) => a.name === sweepName)?.values ?? sweepAxis.values;
  const xs = evalColumn(slice, compileExpr(xExpr), metaScalars(table.meta));
  // Ascending by X; ny = matching sweep coordinate.
  const o = sweepName === 'vgs' ? orientBias(slice, xExpr, xs, sweepVals) : orient(xs, sweepVals);
  const v = interp1(o.nx, o.ny, xValue);
  return Number.isFinite(v) ? v : null;
}

/**
 * The canonical quantities a familyCurves chart over `xName` can plot as Y: every
 * name a per-curve slice can resolve. The slice collapses the family axis and
 * every other non-X axis, so the resolvable namespace is the X axis + the present
 * non-axis columns — axis quantities other than X (l, vds, …) are NOT plottable
 * here. Constants (pi, k, gamma, …) are deliberately NOT counted as plottable: a
 * derived's free names already exclude constants, so a constant only ever leaks in
 * as a flat base "quantity" (e.g. a `gamma` constant masquerading as device data) — and a
 * derived quantity whose only computable form is a stand-in reading no column (γ on a table
 * without `sth`) is left out for the same reason. Returns the present base keys and the
 * standard derived keys computable from them by some form (see derivedForm; a fallback form
 * is reported by derivedFallbacks), for building a Y (or X) picker honestly per table. `scalarNames` are
 * metadata scalars (e.g. width `w`, see metaScalars) that enable derived quantities
 * referencing them (id/w) WITHOUT being offered as flat base lines — a scalar is
 * not device data.
 */
export function plottableQuantities(
  grid: GridHeader,
  xName = 'vgs',
  scalarNames: string[] = [],
): { base: string[]; derived: string[] } {
  const axisNames = new Set(grid.axes.map((a) => a.name));
  const columns = new Set<string>([xName, ...quantitiesOf(grid).filter((k) => !axisNames.has(k))]);
  const resolvable = new Set<string>([...columns, ...scalarNames]);
  const base = BASE_QUANTITIES.filter((q) => columns.has(q.key)).map((q) => q.key);
  const derived = [...DERIVED_FORMS.keys()].filter(
    (key) => (derivedForm(key, (n) => resolvable.has(n))?.compiled.names.length ?? 0) > 0,
  );
  return { base, derived };
}
