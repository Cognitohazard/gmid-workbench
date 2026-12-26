// Forward + inverse operating-point lookup. Reads a device table's stored
// columns at a point in axis-space (see read/), then evaluates derived quantities from
// those base scalars (dogfooding the expression engine). The inverse path
// recovers vgs from a target value of any stored or derived quantity (gm/ID, fT,
// intrinsic gain, …) along a fixed-L slice. Pure, deterministic, zero DOM imports.

import {
  type AnyTable,
  type Axis,
  type DeviceTable,
  type Grid,
  type GridHeader,
  LookupError,
  LookupRangeError,
} from '../types';
import { BASE_KEYS, engineNameReason, passthroughKeys, passthroughName } from '../namespace';
import {
  orient,
  orientFrom,
  interp1,
  lengthOf,
  offHull,
  strides,
  valueAt,
  type Fold,
  type Oriented,
} from '../grid';
import {
  columnOf,
  dropBesideGaps,
  fineGrid,
  givesQuantity,
  interpolate,
  quantitiesOf,
  sliceGrid,
} from '../read';
import { formatQuantity, andList } from '../units';
import {
  DERIVED_FORMS,
  cannotBindText,
  derive,
  derivedForm,
  metaScalars,
  evalColumn,
  pointScope,
} from '../derive';

// The Map is authoritative (shared with derive); a module-level key array keeps the per-lookup
// default-keys walk allocation-free.
const DERIVED_KEYS = [...DERIVED_FORMS.keys()];

/** The base quantities that a read of this grid gives (axes included). */
const baseKeysPresent = (grid: GridHeader): string[] =>
  quantitiesOf(grid).filter((key) => BASE_KEYS.has(key));

/**
 * The first free name of a derived definition that `has` cannot resolve, a derived name counting
 * when some form of it does — what the inverse path names as the missing column when a table
 * cannot compute a quantity by any form. Constants never appear among the free names.
 */
function missingInput(
  names: readonly string[],
  has: (name: string) => boolean,
): string | undefined {
  return names.find((n) => !has(n) && derivedForm(n, has) === undefined);
}

/**
 * Whether a forward lookup reports derived quantity `key` unasked, on a point holding what `has`
 * holds: some form of it is computable there and reads something — a stand-in that reads nothing
 * (γ on a table without `sth`) is not a reading of the table. The one rule behind lookup's default
 * keys and the sizer's re-derivation at the sized width.
 */
export const reportsDerived = (key: string, has: (name: string) => boolean): boolean =>
  (derivedForm(key, has)?.compiled.names.length ?? 0) > 0;

/**
 * The keys a forward lookup reports without evaluating anything: every present base column, each
 * axis coordinate the grid does not store as a column, and every pass-through column under the name
 * it is read by (passthroughName) — its default keys less the derived quantities. For a caller that
 * re-derives at another width (the sizer), which would discard every derived value lookup computed.
 */
export function storedKeys(table: AnyTable): string[] {
  const base = baseKeysPresent(table.grid);
  const meta = metaScalars(table.meta);
  const axes = table.grid.axes
    .map((a) => a.name)
    .filter((n) => !base.includes(n) && !Object.prototype.hasOwnProperty.call(meta, n));
  return [...base, ...axes, ...passthroughKeys(table.grid).map(passthroughName)];
}

/**
 * What a forward lookup read and where. `values` holds the quantities, by name; `at` holds the
 * coordinate each axis of the table was read at; `clamped` names the axes whose requested
 * coordinate lay outside the table's swept range and were read at its nearest edge instead, and
 * `warnings` says the same for each in a sentence (the requested value, the range, the value read
 * and the distance between them). Empty `clamped` means the table was read exactly where it was
 * asked: every value is an interpolation of characterized data, none an edge stand-in.
 */
export interface LookupResult {
  values: Record<string, number>;
  at: Record<string, number>;
  clamped: string[];
  warnings: string[];
}

/** The unit an axis coordinate is written in, for a message (m for the length, V otherwise). */
const axisUnit = (name: string): string => (name === 'l' ? 'm' : 'V');
const q = (v: number, unit: string): string => formatQuantity(v, unit);

/**
 * Check a requested point against the table's axes and settle the coordinate each axis is read at.
 *
 * Refused, by a LookupError naming the key or axis, the table's axes and the fix: a key that names
 * no axis of the table (axis names are lower-case — `L` is not `l` — and a column or a misspelling
 * is not an axis either), a coordinate that is not a finite number, and a swept axis (one with more
 * than one node) the point leaves out. A lookup never chooses a bias for its caller: reading an
 * omitted vds at the table's first node returned a different device's numbers with no word said.
 * An axis with a single node is what the table is, so it may be left out and is read at that node.
 *
 * A coordinate past an axis's range is read at the nearest edge and reported: its name in
 * `clamped`, a sentence in `warnings`. One past the edge by float rounding only (offHull) is the
 * edge, read without a report.
 */
function settlePoint(
  grid: Grid,
  point: Record<string, number>,
  prefix: string,
): Pick<LookupResult, 'at' | 'clamped' | 'warnings'> {
  // Built only for a message: lookup runs on every solver probe.
  const listed = (): string => grid.axes.map((a) => `"${a.name}"`).join(', ');
  for (const key in point) {
    if (!Object.prototype.hasOwnProperty.call(point, key)) continue;
    if (grid.axes.some((a) => a.name === key)) continue;
    const names = grid.axes.map((a) => a.name);
    const lower = key.toLowerCase();
    const hint = names.includes(lower)
      ? ` Axis names are lower-case: write "${lower}" instead of "${key}".`
      : grid.quantities.has(key)
        ? ` "${key}" is a quantity this table stores, not one it is swept over, so it cannot place a point.`
        : ' Check the spelling, or drop the key if this table is not swept over it.';
    throw new LookupError(
      `${prefix}: the point gives "${key}" = ${point[key]}, but this table has no axis called "${key}"; its axes are ${listed()}.${hint}`,
    );
  }
  const at: Record<string, number> = {};
  const clamped: string[] = [];
  const warnings: string[] = [];
  for (const axis of grid.axes) {
    const vals = axis.values;
    const lo = vals[0];
    const hi = vals[vals.length - 1];
    const unit = axisUnit(axis.name);
    const raw = point[axis.name];
    if (raw === undefined) {
      if (vals.length > 1) {
        throw new LookupError(
          `${prefix}: the point does not give "${axis.name}", which this table sweeps over ${vals.length} values from ${q(lo, unit)} to ${q(hi, unit)}; a lookup does not pick a value for a swept axis, so give every one of ${listed()} (only an axis with a single value may be left out).`,
        );
      }
      at[axis.name] = lo;
      continue;
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      throw new LookupError(
        `${prefix}: the point gives "${axis.name}" = ${String(raw)}, which is not a finite number; give the coordinate in ${unit} (write 0.5e-6, not "0.5u").`,
      );
    }
    const x = raw < lo ? lo : raw > hi ? hi : raw;
    at[axis.name] = x;
    if (offHull(vals, raw)) {
      clamped.push(axis.name);
      warnings.push(
        `${axis.name} = ${q(raw, unit)} is outside this table's ${axis.name} range ${q(lo, unit)} to ${q(hi, unit)}, ${q(Math.abs(raw - x), unit)} past the edge; it was read at ${q(x, unit)}, the nearest characterized value, so every quantity here describes ${axis.name} = ${q(x, unit)}, not the value asked for. Ask within the range, or characterize the device further.`,
      );
    }
  }
  return { at, clamped, warnings };
}

/**
 * Forward lookup: read the stored columns at `point` (axis-space), then evaluate any
 * requested derived quantity from the base scalars read there.
 *
 * When `keys` is omitted the result holds every present base column, every pass-through
 * column under the name it is read by (see passthroughName: `table__k` for a column called `k`),
 * and every standard derived quantity computable from those bases
 * by a form that reads them — a stand-in that reads nothing (γ on a table without `sth`) is not a
 * reading of the table, and is answered only when asked for by name. Requested derived keys are
 * evaluated from those scalars (NOT read separately), so vstar = 2/(gm/id) etc. stay
 * self-consistent at the point. Each is computed by the form the table reads it by, which is not
 * always its definition: derivedFallbacks names the quantities that fell back, and why.
 *
 * The point must name axes of the table only, and every swept axis (see settlePoint, which refuses
 * anything else with a LookupError). A coordinate past an axis's range is read at the nearest edge,
 * and the result says so: the axis in `clamped`, a sentence in `warnings`, the coordinate read in
 * `at` (and as the axis value in `values`).
 */
export function lookup(
  table: DeviceTable,
  point: Record<string, number>,
  keys?: string[],
): LookupResult {
  const grid = table.grid;
  const settled = settlePoint(grid, point, 'lookup');
  const at = settled.at;

  // Read every present stored column once, then split the pass-through
  // columns back out: they are reported, but they stay out of the scope the derived layer reads.
  // A derived definition names only base quantities and constants, so the one thing a
  // pass-through could do there is shadow a constant — a column called `k` would silently
  // replace Boltzmann's constant in the γ-model noise. Each is reported under the name it is
  // read by everywhere (passthroughName), so the same column has one name in a lookup, a sizing
  // and a sheet.
  const basePresent = baseKeysPresent(grid);
  const columns = passthroughKeys(grid);
  const baseScalars = interpolate(grid, at, [...basePresent, ...columns]);
  const extraScalars: Record<string, number> = {};
  for (const key of columns) {
    extraScalars[passthroughName(key)] = baseScalars[key];
    delete baseScalars[key];
  }
  const extraPresent = Object.keys(extraScalars);

  // Device-metadata scalars — the same scope derive/tableScope uses: T/UT overrides
  // (so the γ-model noise evaluates at this table's characterization temperature; the
  // scope shadows the engine's 27 °C defaults) and the width `w` (so width-relative
  // deriveds like id_w are computable on tables that carry W as metadata). Assign only
  // if absent: an interpolated stored column of the same name keeps winning, matching
  // tableScope's stored-before-scalars precedence.
  const metaVals = metaScalars(table.meta);
  for (const k of Object.keys(metaVals)) {
    if (!Object.prototype.hasOwnProperty.call(baseScalars, k)) baseScalars[k] = metaVals[k];
  }

  // Always expose the axis coordinates at the point: the coordinate read, which settlePoint
  // clamped to the axis range and reported if it had to.
  const axisKeys: string[] = [];
  for (const axis of grid.axes) {
    if (!Object.prototype.hasOwnProperty.call(baseScalars, axis.name)) {
      baseScalars[axis.name] = at[axis.name];
      axisKeys.push(axis.name);
    }
  }

  const hasBase = (n: string): boolean => Object.prototype.hasOwnProperty.call(baseScalars, n);
  const requested = keys ?? [
    ...basePresent,
    ...axisKeys,
    ...extraPresent,
    ...DERIVED_KEYS.filter((key) => reportsDerived(key, hasBase)),
  ];

  // A point scope rather than a plain scalar one: a definition that reads another derived name
  // (the γ-model keys read `gamma`) must see the table's value of it, not the constant.
  const scope = pointScope(baseScalars);
  const out: Record<string, number> = {};

  for (const key of requested) {
    if (Object.prototype.hasOwnProperty.call(baseScalars, key)) {
      out[key] = baseScalars[key];
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(extraScalars, key)) {
      out[key] = extraScalars[key];
      continue;
    }
    const forms = DERIVED_FORMS.get(key);
    if (!forms) {
      const renamed = grid.quantities.has(key) ? engineNameReason(key) : undefined;
      throw new Error(
        renamed
          ? `lookup: this table's "${key}" column is read as "${passthroughName(key)}" — ${renamed}`
          : `lookup: "${key}" is neither a present column of this table nor a known derived ` +
              `quantity`,
      );
    }
    // By name, so it is the value every expression reading the name gets at this point: the form
    // this table reads it by (or, computable by none, the definition's error naming the column).
    const v = scope.resolve(key) ?? forms[0].compiled.eval(scope);
    if (v instanceof Float64Array) {
      // Derived definitions over scalar bases yield scalars; guard defensively.
      throw new Error(`lookup: derived "${key}" did not reduce to a scalar`);
    }
    out[key] = v;
  }

  return { values: out, ...settled };
}

/**
 * Inverse lookup by ANY quantity along the fixed-length-`L` slice: build that
 * quantity's curve over vgs from the slice, bracket `target`, linearly interpolate to
 * recover vgs, then forward-lookup at {l: L, vgs}.
 *
 * `key` may be a stored column (gm, id, …) or a standard derived quantity (gm_id, ft,
 * gm_gds, vstar, …) — the latter always evaluated from its single namespace definition.
 * Note that an expression SCOPE resolves a same-named stored column first, so a table that
 * ships its own `ft` column plots one curve and inverts another; qa/validate flags that
 * collision by name rather than either side silently winning.
 *
 * Fails closed: throws if the table cannot compute `key` at all, if the slice carries
 * no invertible data (e.g. every id==0), if the curve is non-monotonic in vgs (an
 * ambiguous fold), or if `target` lies outside the slice's [min, max] range. A gm/ID or V* that
 * several gate voltages give is read at the one nearest strong inversion instead, and `warnings`
 * says so (see foldNote).
 *
 * A length `L` outside the table's length range is inverted on the slice at the nearest
 * characterized length, and the result says so the way a forward lookup does: `l` in `clamped`,
 * the length read in `at`, a sentence in `warnings`.
 */
export function lookupByQuantity(
  table: DeviceTable,
  key: string,
  target: number,
  L: number,
  keys?: string[],
): LookupResult {
  const found = lookup(table, { l: L, vgs: invertOnSlice(table, L, key, target) }, keys);
  const gmId = key === 'gm_id' ? target : key === 'vstar' ? 2 / target : undefined;
  const note = gmId === undefined ? undefined : foldNote(table, L, found.at.vgs, gmId, true);
  if (note) found.warnings.push(note);
  return found;
}

/** Inverse lookup by gm/ID — the canonical design axis, and the most common call. */
export function lookupByGmId(
  table: DeviceTable,
  gmId: number,
  L: number,
  keys?: string[],
): LookupResult {
  return lookupByQuantity(table, 'gm_id', gmId, L, keys);
}

/**
 * The `key` curve over a slice.
 *
 * A key with a namespace definition is EVALUATED from that definition — it is never read
 * from a same-named stored column, even though unknown import columns do pass through under
 * such names. The forward half of sizing re-derives every name that has a definition (see
 * `lookup`, passthroughKeys and sizeDevice's re-evaluation at the sized width), so inverting a stored
 * `ft` or `gm_id` column would place the operating point on a curve nothing downstream
 * agrees with: the sizer would silently return a device whose reported fT is not the fT it
 * was asked for. Stored columns serve the base keys (gm, id) that have no definition, and a base
 * key that also has one (`gamma`), which is read as stored here as it is everywhere else.
 *
 * Fails closed naming the missing input when this table cannot compute `key` at all, or only by a
 * stand-in that reads no column — "size by fT" on a table with no cgg column is a data limit, not
 * a bad bind, and must say so rather than surface as an out-of-range or non-monotonic complaint.
 */
function sliceColumn(table: DeviceTable, slice: Grid, key: string): Float64Array {
  const forms = DERIVED_FORMS.get(key);
  // A base quantity the namespace also derives (a `gamma` column beside `sth`) is read as stored,
  // the way derive() and the forward lookup read it, so the curve inverted is the one reported.
  const stored = columnOf(slice, key);
  if (stored && (!forms || BASE_KEYS.has(key))) return stored;
  if (!forms) {
    throw new Error(
      `inverse lookup: "${key}" is neither a present base column nor a known derived quantity`,
    );
  }
  const scalars = metaScalars(table.meta);
  const has = (n: string): boolean =>
    givesQuantity(slice, n) || Object.prototype.hasOwnProperty.call(scalars, n);
  const form = derivedForm(key, has);
  // A form that reads no column (γ's stand-in) is not a curve of this table: there is nothing to
  // invert, as the forward lookup and the chart picker leave it out too.
  if (!form || form.compiled.names.length === 0) {
    throw new Error(cannotBindText(key, missingInput(forms[0].compiled.names, has)));
  }
  return evalColumn(slice, form.compiled, scalars);
}

/** Why no device can be sized on a table that does not sweep length, and what to do instead: the
 *  words the sizer and a script both give. */
export const NO_LENGTH_SWEEP =
  'This table has no length sweep, so no device can be sized on it. Load a table with a length sweep.';

/**
 * The shape a table must have before an operating point can be placed on it: an `l` axis
 * to collapse, a `vgs` axis to place the point on, and every other axis degenerate. With
 * a vds or vsb still live the interpolation would silently take that axis's first node
 * instead of saying the operating point was never pinned.
 *
 * Checked on the UNSLICED grid, which is equivalent to checking the slice, because a slice
 * keeps every other axis the table sweeps. A caller can then fail before paying for a slice it
 * cannot use. Returns the vgs axis,
 * which every caller needs next.
 *
 * Both halves of sizing share this: the inverse path here, and the forward read at a
 * bound vgs in `sizeDevice`. They differ in what they do at the hull, not in what shape
 * they require, so stating the rule twice would only let the two drift.
 *
 * `context` completes "cannot <context> with extra non-degenerate axis". The substring
 * `non-degenerate axis` is load-bearing: sheet evaluation keys an author-facing hint on
 * it, so reword the rest freely and leave those two words alone.
 */
export function operatingPointAxis(grid: Grid, prefix: string, context: string): Axis {
  if (!grid.axes.some((a) => a.name === 'l')) {
    throw new Error(NO_LENGTH_SWEEP);
  }
  const vgsAxis = grid.axes.find((a) => a.name === 'vgs');
  if (!vgsAxis || vgsAxis.values.length === 0) {
    throw new Error(`${prefix}: table has no "vgs" axis to place an operating point on`);
  }
  for (const a of grid.axes) {
    if (a.name !== 'l' && a.name !== 'vgs' && a.values.length > 1) {
      throw new Error(`${prefix}: cannot ${context} with extra non-degenerate axis "${a.name}"`);
    }
  }
  return vgsAxis;
}

/**
 * A table's slice at one length, and what sizing reads off it: the curve of each quantity it has
 * inverted there, oriented for inversion. Both are pure functions of
 * the table and the length, so each is built once and read again by every later sizing on the
 * same table at the same length — the sheet engine sizes many devices on one cached table (see
 * sheet/transistor.ts), and the solver sizes the same ones again on every probe.
 */
interface LengthSlice {
  /** The length read: the one asked for, or the nearest end of the table's lengths. */
  readonly L: number;
  readonly grid: Grid;
  readonly curves: Map<string, BiasCurve>;
}

/** Per table, its slices by length. Weak in the table, so a slice lives exactly as long as the
 *  table it was cut from; bounded per table, the least recently used dropped first, because a
 *  sweep of L asks for a new length every sample. */
const LENGTH_SLICES = new WeakMap<DeviceTable, Map<number, LengthSlice>>();
const LENGTH_SLICES_PER_TABLE = 8;

/** The table's slice at length `L` (see LengthSlice). */
function lengthSlice(table: DeviceTable, L: number): LengthSlice {
  let byL = LENGTH_SLICES.get(table);
  if (!byL) LENGTH_SLICES.set(table, (byL = new Map()));
  const hit = byL.get(L);
  if (hit) {
    // Re-inserted, so insertion order tracks recency and the cap drops the coldest.
    byL.delete(L);
    byL.set(L, hit);
    return hit;
  }
  if (byL.size >= LENGTH_SLICES_PER_TABLE) byL.delete(byL.keys().next().value as number);
  const lengths = table.grid.axes.find((a) => a.name === 'l')?.values ?? [L];
  const made: LengthSlice = {
    L: Math.min(Math.max(L, lengths[0]), lengths[lengths.length - 1]),
    grid: fineGrid(sliceGrid(table.grid, { l: L })),
    curves: new Map(),
  };
  byL.set(L, made);
  return made;
}

/**
 * The lowest and the highest gm/ID over the fixed-L slice: the end of the sweep in strong inversion,
 * and the weak-inversion ceiling the device cannot physically exceed. They are the ends of the curve
 * that a gm/ID is inverted on, so they reflect exactly the data, not a model assumption.
 */
export function gmIdRange(table: DeviceTable, L: number): readonly [number, number] {
  const { xmin, xmax } = sliceCurve(table, lengthSlice(table, L), 'gm_id');
  return [xmin, xmax];
}

/** The derived quantities that a transistor can be placed by and whose range follows from gm/ID. */
export type Inversion = 'gm_id' | 'vstar';

/** For each table, the lowest and the highest value of a quantity at each of its lengths, over every
 *  stored voltage. */
const HELD = new WeakMap<DeviceTable, Map<Inversion, readonly (readonly [number, number])[]>>();

function heldByLength(table: DeviceTable, key: Inversion): readonly (readonly [number, number])[] {
  let byKey = HELD.get(table);
  if (!byKey) HELD.set(table, (byKey = new Map()));
  const known = byKey.get(key);
  if (known) return known;
  const { axes } = table.grid;
  const at = axes.findIndex((a) => a.name === 'l');
  const lengths = axes[at]?.values.length ?? 1;
  const step = strides(axes.map((a) => a.values.length))[at] ?? 1;
  const held = Array.from({ length: lengths }, (): [number, number] => [Infinity, -Infinity]);
  derive(table, key).forEach((x, i) => {
    if (!Number.isFinite(x)) return;
    const ends = held[Math.floor(i / step) % lengths];
    if (x < ends[0]) ends[0] = x;
    if (x > ends[1]) ends[1] = x;
  });
  byKey.set(key, held);
  return held;
}

/** The lowest and the highest gm/ID that the table holds, over all its lengths and voltages. */
export function gmIdHeld(table: DeviceTable): readonly [number, number] | undefined {
  const held = heldByLength(table, 'gm_id');
  const lo = Math.min(...held.map(([x]) => x));
  const hi = Math.max(...held.map(([, x]) => x));
  return lo < hi ? [lo, hi] : undefined;
}

/** How far beyond the stored values a value can lie and still be reached, because the smooth curve
 *  between the points can pass them a little. */
const PASSES = 0.02;

/**
 * The lowest and the highest gm/ID or V* that the table holds at length `L` over all its voltages,
 * where `value` lies outside them: no voltage gives it. Undefined where it lies inside. Between two
 * stored lengths, the ends of both count.
 */
export function beyondHeld(
  table: DeviceTable,
  key: Inversion,
  L: number,
  value: number,
): readonly [number, number] | undefined {
  const lengths = table.grid.axes.find((a) => a.name === 'l')?.values ?? [L];
  const near = heldByLength(table, key).filter(
    (_, k) => !(lengths[k - 1] >= L || lengths[k + 1] <= L),
  );
  const lo = Math.min(...near.map(([x]) => x));
  const hi = Math.max(...near.map(([, x]) => x));
  const isBeyond = value < lo * (1 - PASSES) || value > hi * (1 + PASSES);
  return lo <= hi && isBeyond ? [lo, hi] : undefined;
}

/** A curve over vgs oriented for inversion, and its turns where it is read from strong inversion. */
export type BiasCurve = Oriented & { readonly folds?: readonly Fold[] };

/** Whether the first point of a vgs sweep carries more current than the last: the end of the sweep
 *  in strong inversion, on a table of either sign. */
export function strongFirst(grid: Grid): boolean {
  const id = grid.quantities.get('id')!;
  const at = (i: number): number => Math.abs(valueAt(id, i));
  return at(0) > at(lengthOf(id) - 1);
}

/** The quantities read from strong inversion, and whether each rises (1) or falls (-1) from there
 *  toward weak inversion. `gm/id` is gm_id as a chart's X can be written. */
const FROM_STRONG_INVERSION: ReadonlyMap<string, 1 | -1> = new Map([
  ['gm_id', 1],
  ['gm/id', 1],
  ['vstar', -1],
]);

/**
 * The curve of `key` over the vgs points of `grid`, oriented for inversion: `xs` are its values
 * there, and `ys` what is read back at each. gm/ID and V* are read from the end that carries the
 * most current. Where the model lets gm/ID fall again toward weak inversion, one gm/ID has several
 * gate voltages, and the one nearest strong inversion is read: it carries the most current, so it
 * gives the smallest device. Any other quantity is read as orient reads it.
 */
export function orientBias(grid: Grid, key: string, xs: Float64Array, ys: Float64Array): BiasCurve {
  const way = FROM_STRONG_INVERSION.get(key.replace(/\s/g, ''));
  return way ? orientFrom(xs, ys, strongFirst(grid) ? 'first' : 'last', way) : orient(xs, ys);
}

/** The least fall of gm/ID, relative to where it turns, that counts as a fold. A smaller one is a
 *  level stretch, or the rounding of the table's numbers. */
const FOLD_LEAST = 0.005;

/** Whether a turn of a gm/ID or V* curve is a fold worth telling (see FOLD_LEAST). */
export const isFold = ({ turn, dip }: Fold): boolean =>
  Math.abs(turn.x - dip) > FOLD_LEAST * Math.abs(turn.x);

const sig3 = (v: number, unit: string): string => formatQuantity(v, unit, 3);

/**
 * What a reader is told of a device at `vgs` and `gmId` where the table's gm/ID, on its way from
 * strong to weak inversion at length `L`, turns back and then rises past the turn. Undefined where
 * it does not, or where the device is clear of it. Two devices are told of:
 *
 *  - one at a gm/ID that several gate voltages give, with each of them;
 *  - one placed by its gm/ID (`placed`) past the turn. Only a far smaller current reaches that
 *    gm/ID, so the device is far wider than one at the turn.
 *
 * A gm/ID that falls toward the end of the sweep and does not rise past the turn is not told of:
 * leakage makes a good table do that.
 */
export function foldNote(
  table: DeviceTable,
  L: number,
  vgs: number,
  gmId: number,
  placed: boolean,
): string | undefined {
  const slice = lengthSlice(table, L);
  const folds = sliceCurve(table, slice, 'gm_id').folds?.filter(isFold) ?? [];
  const at = `At L = ${sig3(slice.L, 'm')}`;
  if (folds.some(({ turn, dip }) => gmId > dip && gmId <= turn.x)) {
    const found = crossings(slice.grid, vgsColumn(table, slice.grid, 'gm_id'), gmId);
    // The device's own point is given as it was read, which can differ in the last digit.
    const own = found.reduce((a, v) => (Math.abs(v - vgs) < Math.abs(a - vgs) ? v : a));
    const list = andList(found.map((v) => sig3(v === own ? vgs : v, 'V')));
    return (
      `${at}, this table gives gm/ID = ${sig3(gmId, '1/V')} at ${found.length} gate voltages. ` +
      `They are ${list}. ` +
      `This device is at ${sig3(vgs, 'V')}${placed ? ', the nearest to strong inversion' : ''}.`
    );
  }
  const past = placed ? folds.filter(({ turn }) => gmId > turn.x).pop() : undefined;
  if (!past) return undefined;
  const id = (v: number): number => interpolate(slice.grid, { vgs: v }, ['id']).id;
  const { turn, dip } = past;
  const peak = sig3(turn.x, '1/V');
  // The peak is rounded, so the fix gives no gm/ID: one read off this text could be past it.
  return (
    `This device is ${Number((id(turn.y) / id(vgs)).toPrecision(2))} times as wide as one with ` +
    `the same current at gm/ID = ${peak}. ` +
    `${at}, gm/ID in this table rises to ${peak}, falls to ${sig3(dip, '1/V')} and rises again. ` +
    `Lower gm/ID below that peak for a narrower device.`
  );
}

/** Each vgs at which `column`, straight between the vgs points of `grid`, passes `x`, from the end
 *  that carries the most current. */
function crossings(grid: Grid, column: Float64Array, x: number): number[] {
  const vgs = columnOf(grid, 'vgs')!;
  const out: number[] = [];
  let b = -1; // the point before, among those with a value
  for (let i = 0; i < column.length; i++) {
    if (!Number.isFinite(column[i])) continue;
    if (column[i] === x) out.push(vgs[i]);
    else if (b >= 0 && (column[b] - x) * (column[i] - x) < 0)
      out.push(vgs[b] + ((vgs[i] - vgs[b]) * (x - column[b])) / (column[i] - column[b]));
    b = i;
  }
  return strongFirst(grid) ? out : out.reverse();
}

/** The values of `key` at the vgs points of a slice, less those beside a point with none. */
const vgsColumn = (table: DeviceTable, slice: Grid, key: string): Float64Array =>
  dropBesideGaps(slice, sliceColumn(table, slice, key));

/** The curve of `key` over a slice, oriented for inversion. It depends on the table, the length and
 *  the key alone, so it is built once for each. A key the table cannot compute throws here every
 *  time, and is never stored. */
function sliceCurve(table: DeviceTable, slice: LengthSlice, key: string): BiasCurve {
  let o = slice.curves.get(key);
  if (!o) {
    const column = vgsColumn(table, slice.grid, key);
    o = orientBias(slice.grid, key, column, columnOf(slice.grid, 'vgs')!);
    slice.curves.set(key, o);
  }
  return o;
}

/**
 * Shared inversion kernel: build the `key` curve over vgs on the L-slice and invert it
 * to a vgs coordinate. Fails closed on any uninvertible slice (uncomputable quantity,
 * missing columns, extra live axes, non-monotonic data, out-of-range target) rather
 * than fabricating an operating point.
 */
function invertOnSlice(table: DeviceTable, L: number, key: string, target: number): number {
  const grid = table.grid;
  operatingPointAxis(grid, 'inverse lookup', `bracket ${key}`);

  // Collapse the l axis at L, leaving a slice grid whose remaining axes include vgs.
  const slice = lengthSlice(table, L);

  // Every other axis is degenerate (the guard above), so the column IS the curve over the
  // vgs points — one value for each, in order.
  //
  // Invert curve → vgs with the SAME monotone bracket-and-interpolate kernel the
  // cursor (series.invertX) uses, so endpoint/ULP handling is identical. orientBias
  // drops any non-finite node (an id==0 sample yields ±∞) so it cannot widen the
  // range or match a bracket; interp1 carries the shared ULP-overshoot clamp.
  const o = sliceCurve(table, slice, key);
  // The sizer is a guardrail: fail closed on any uninvertible slice rather than let
  // orient's fail-soft NaN bounds / arbitrary-branch sort fabricate an operating point.
  if (o.nx.length === 0) {
    throw new LookupError(
      `inverse lookup: no invertible ${key} data on the L=${L} slice (e.g. every sample has id==0)`,
    );
  }
  if (!o.mono) {
    throw new LookupError(
      `inverse lookup: ${key} is not monotonic in vgs on the L=${L} slice; cannot invert ${key} ${target} unambiguously`,
    );
  }
  if (target < o.xmin || target > o.xmax) {
    throw new LookupRangeError(key, target, o.xmin, o.xmax, L);
  }
  const vgsAt = interp1(o.nx, o.ny, target);
  if (!Number.isFinite(vgsAt)) {
    throw new LookupError(
      `inverse lookup: could not invert ${key} ${target} to a finite vgs on the L=${L} slice`,
    );
  }
  return vgsAt;
}
