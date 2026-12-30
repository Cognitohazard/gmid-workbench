// The quantities of a transistor at given voltages and length. Reads a device table's stored columns at the point (see
// read/), then evaluates the derived quantities from them. points.ts goes the other way, from two quantities to the gate
// voltage. Pure, deterministic, zero DOM imports.

import { type AnyTable, type DeviceTable, type Grid, type GridHeader, LookupError } from '../types';
import { BASE_KEYS, engineNameReason, passthroughKeys, passthroughName } from '../namespace';
import { offHull } from '../grid';
import { interpolate, quantitiesOf } from '../read';
import { formatQuantity } from '../units';
import { DERIVED_FORMS, derivedForm, metaScalars, pointScope } from '../derive';
import { heldByLength, type Inversion } from './facts';

export {
  NO_FACTS,
  endsInWeakInversion,
  factsOf,
  hasCurrentFacts,
  headerOf,
  strongFirst,
  tableIn,
  valuesHash,
  type Inversion,
} from './facts';
export {
  NO_LENGTH_SWEEP,
  gateVoltages,
  givesWidth,
  gmIdRange,
  isFold,
  operatingPointAxis,
  pastTurnNote,
  reachOf,
  turnBetween,
  type Between,
  type Stated,
} from './points';

// The Map is authoritative (shared with derive); a module-level key array keeps the per-lookup
// default-keys walk allocation-free.
const DERIVED_KEYS = [...DERIVED_FORMS.keys()];

/** The base quantities that a read of this grid gives (axes included). */
const baseKeysPresent = (grid: GridHeader): string[] =>
  quantitiesOf(grid).filter((key) => BASE_KEYS.has(key));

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
