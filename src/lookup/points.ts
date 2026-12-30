// Every transistor of one length that has two given values, such as a gm of 1 mS and an output resistance of 50 kΩ.
// The drain and body voltages are fixed in the table. At each gate voltage, the value that grows with the width gives
// the width. The other value then depends on the gate voltage alone, and each point at which its curve passes the
// value is one transistor. Pure; zero DOM.

import {
  type Axis,
  type DeviceTable,
  type Grid,
  LookupError,
  LookupRangeError,
  type OutsideTable,
} from '../types';
import { BASE_KEYS, BASE_QUANTITIES, DERIVED_QUANTITIES } from '../namespace';
import {
  DERIVED_FORMS,
  cannotBindText,
  derivedForm,
  evalColumn,
  isPositive,
  metaScalars,
  widthPower,
} from '../derive';
import { orientFrom, type Fold } from '../grid';
import { columnOf, dropBesideGaps, fineGrid, givesQuantity, interpolate, sliceGrid } from '../read';
import { formatQuantity } from '../units';
import { strongFirst } from './facts';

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

/** A quantity of a transistor and the value that it has to have. */
export type Stated = readonly [quantity: string, value: number];

/**
 * A table's slice at one length, and the curves that sizing reads off it. They depend on the table, the length and the
 * quantities alone, so each is built once for the many transistors that a sheet sizes at one length.
 */
interface LengthSlice {
  /** The length read: the one asked for, or the nearest end of the table's lengths. */
  readonly L: number;
  readonly grid: Grid;
  readonly curves: Map<string, Float64Array>;
  /** The turns of its gm/ID, once they are read (foldsOf). */
  folds?: readonly Fold[];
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

/** The curve `make` gives over the gate voltages of a slice, less the points beside one without a value. Over the drain
 *  and body voltages too, it is not one curve, and keeps each point. */
function curveOf(slice: LengthSlice, name: string, make: () => Float64Array): Float64Array {
  let curve = slice.curves.get(name);
  if (!curve) {
    const isOne = slice.grid.axes.every((a) => a.name === 'vgs' || a.values.length === 1);
    curve = isOne ? dropBesideGaps(slice.grid, make()) : make();
    slice.curves.set(name, curve);
  }
  return curve;
}

/** The values of a quantity over the gate voltages of a slice, at the width of the table. */
const quantityCurve = (table: DeviceTable, slice: LengthSlice, key: string): Float64Array =>
  curveOf(slice, key, () => sliceColumn(table, slice.grid, key));

/** The places of the lowest and of the highest point of a curve among those with a value; -1 where it has none. */
function endsOf(curve: Float64Array): readonly [number, number] {
  let [lo, hi] = [-1, -1];
  for (let i = 0; i < curve.length; i++) {
    if (!Number.isFinite(curve[i])) continue;
    if (lo < 0 || curve[i] < curve[lo]) lo = i;
    if (hi < 0 || curve[i] > curve[hi]) hi = i;
  }
  return [lo, hi];
}

/** The lowest and the highest gm/ID that the table has at length `L`. The highest one is the ceiling in weak
 *  inversion. */
export function gmIdRange(table: DeviceTable, L: number): readonly [number, number] {
  const curve = quantityCurve(table, lengthSlice(table, L), 'gm_id');
  const [lo, hi] = endsOf(curve);
  return [curve[lo], curve[hi]];
}

/** How near a curve comes to a value, relative to it, where it has the value. The numbers of a table are rounded, so a
 *  level stretch of a curve passes a value many times within this distance, and it has the value once there. The curve
 *  also runs straight between its points where the quantity does not, so it turns up to this far before the peak. A curve
 *  that stays this near over all gate voltages sets none. */
const LEVEL = 1e-4;

/** A place between two points of a slice, `part` of the way from one to the other. */
interface Place {
  readonly from: number;
  readonly to: number;
  readonly part: number;
}

const valueAt = (curve: Float64Array, { from, to, part }: Place): number =>
  part ? curve[from] + (curve[to] - curve[from]) * part : curve[from];

/** Each place at which `curve`, straight between its points, has the value `x`: where it passes `x`, and where it turns
 *  so near to `x` that it counts as there (LEVEL). A stretch along which it stays that near is one place. The curve does
 *  not go on across a point where it is infinite. For a curve that is one quantity over another, `under` can give the
 *  other one. The two then run straight between the points in place of the curve. */
function placesOf(curve: Float64Array, x: number, under = (_: number): number => 1): Place[] {
  const out: Place[] = [];
  let before = -1; // the point before, among those with a value
  let best: { readonly at: Place; readonly miss: number } | undefined; // of the stretch so far
  const take = (at: Place, miss: number): void => {
    if (!best || miss < best.miss) best = { at, miss };
  };
  for (let i = 0; i < curve.length; i++) {
    const y = curve[i];
    if (Math.abs(y) === Infinity) before = -1;
    if (!Number.isFinite(y)) continue;
    if (before >= 0 && (curve[before] - x) * (y - x) < 0) {
      const [left, right] = [(x - curve[before]) * under(before), (y - x) * under(i)];
      take({ from: before, to: i, part: left / (left + right) }, 0);
    }
    const miss = Math.abs(y - x);
    if (miss <= LEVEL * Math.abs(x)) take({ from: i, to: i, part: 0 }, miss);
    else if (best) {
      out.push(best.at);
      best = undefined;
    }
    before = i;
  }
  return best ? [...out, best.at] : out;
}

/** The value of a quantity at one gate voltage of a slice, from the columns that are read there. */
const valueRead = (table: DeviceTable, { grid }: LengthSlice, key: string, vgs: number): number =>
  sliceColumn(table, sliceGrid(grid, { vgs }), key)[0];

/** The same place, read between its two points. A quotient such as gm/C_gd is infinite where C_gd passes zero, so it is
 *  far from straight beside that. */
function placeRead(at: Place, x: number, read: (at: Place) => number): Place {
  if (!at.part) return at;
  const missAt = (part: number): number => read({ ...at, part }) - x;
  let [low, high] = [0, 1].map((part) => ({ part, miss: missAt(part) }));
  const isAbove = high.miss > 0;
  for (let i = 0; i < 60 && high.part - low.part > 1e-12; i++) {
    // Every third read halves the rest, because a line to a very large value closes in slowly.
    const by = i % 3 === 2 ? 0.5 : low.miss / (low.miss - high.miss);
    const part = low.part + (high.part - low.part) * (by > 0 && by < 1 ? by : 0.5);
    const miss = missAt(part);
    if (!miss) return { ...at, part };
    if (miss > 0 === isAbove) high = { part, miss };
    else low = { part, miss };
  }
  return { ...at, part: Math.abs(low.miss) < Math.abs(high.miss) ? low.part : high.part };
}

const GROWING = [...BASE_QUANTITIES, ...DERIVED_QUANTITIES]
  .map(({ key }) => key)
  .filter(widthPower);

/** The quantities that grow with the width, the ones that it is read from first. One that can change its sign comes
 *  later, and the slopes of gm come last, because a curve that is divided by one is infinite where that one is zero. */
const GIVES_WIDTH = [
  'W',
  ...GROWING.filter(isPositive),
  ...GROWING.filter((q) => !isPositive(q)).reverse(),
];

/** Which of the stated quantities gives the width: the order in which they are stated changes nothing. Undefined where
 *  none of them grows with it. */
export const givesWidth = (stated: readonly string[]): string | undefined =>
  GIVES_WIDTH.find((q) => stated.includes(q));

/** Two stated quantities as one curve over the gate voltage. The first one, `a`, gives the width at each gate voltage.
 *  Dividing the second one by a power of the first one takes the width out of it, so what is left is a curve of `b` at
 *  the width of the table. Times `scale`, it is `b` where the transistor has its `a`. */
function ratioCurve(table: DeviceTable, slice: LengthSlice, stated: readonly Stated[]) {
  const byWidth = givesWidth(stated.map(([q]) => q));
  const [a, valueA] = stated.find(([q]) => q === byWidth)!;
  const [b, valueB] = stated.find(([q]) => q !== byWidth)!;
  const grows = widthPower(a)!;
  const power = widthPower(b)! / grows;
  const first = a === 'W' ? undefined : quantityCurve(table, slice, a);
  const scale = Math.abs(first ? valueA : valueA / table.meta.W!) ** power;
  const every =
    first && power
      ? curveOf(slice, `${b} for ${a}`, () =>
          sliceColumn(table, slice.grid, b).map((y, i) => y / Math.abs(first[i]) ** power),
        )
      : quantityCurve(table, slice, b);
  // No width gives a transistor its `a` where the table has it with the other sign.
  const curve =
    !first || isPositive(a) ? every : every.map((y, i) => (first[i] * valueA > 0 ? y : Infinity));
  return { a, b, valueA, valueB, grows, power, first, scale, curve };
}

/**
 * The gate voltage of every transistor of length `L` that has the two stated values, the one with the smallest current
 * times width first. One of the two has to grow with the width. It gives the width of each, unless `width` names
 * another quantity that does: with a fixed current the smallest width comes first, and with a fixed width the smallest
 * current.
 *
 * Fails closed: where the table has no such transistor, with the ends of what it reaches, and where it cannot calculate
 * one of the quantities.
 */
export function gateVoltages(
  table: DeviceTable,
  L: number,
  stated: readonly Stated[],
  width = givesWidth(stated.map(([q]) => q))!,
): number[] {
  operatingPointAxis(table.grid, 'inverse lookup', `find ${stated.map(([q]) => q).join(' and ')}`);
  const slice = lengthSlice(table, L);
  const { a, b, valueA, valueB, power, first, scale, curve } = ratioCurve(table, slice, stated);
  const x = valueB / scale;
  const ends = endsOf(curve);
  const [lo, hi] = ends.map((i) => curve[i]);
  if (ends[0] < 0 && !isPositive(a))
    throw new LookupError(
      `inverse lookup: ${a} is ${valueA > 0 ? 'negative' : 'positive'} at every gate voltage, so no width gives ${valueA}`,
    );
  if (ends[0] < 0)
    throw new LookupError(
      `inverse lookup: no invertible ${b} data on the L=${L} slice (e.g. every sample has id==0)`,
    );
  if (hi - lo <= LEVEL * Math.abs(hi))
    throw new LookupError(
      first && power
        ? `inverse lookup: ${a} and ${b} say the same, so they set no gate voltage`
        : `inverse lookup: ${b} is ${lo} at every gate voltage, so it sets none`,
    );
  const vgs = columnOf(slice.grid, 'vgs')!;
  // A gm/ID is read as the cursor of a chart reads it, straight between two points of the table. Every other pair is
  // read from its own quantities, so that a transistor at this gate voltage has both values.
  const isGmId = b === 'gm_id' || (a === 'id' && b === 'gm');
  const isRatio = first && power && !isGmId;
  const passed = placesOf(curve, x, isRatio ? (i) => Math.abs(first[i]) ** power : undefined);
  const isBent = !power && !isGmId && !columnOf(slice.grid, b);
  const found = isBent
    ? passed.map((at) => placeRead(at, x, (v) => valueRead(table, slice, b, valueAt(vgs, v))))
    : passed;
  if (!found.length) {
    const gmId = quantityCurve(table, slice, 'gm_id');
    throw new LookupRangeError(b, valueB, {
      held: [lo * scale, hi * scale],
      L,
      gmId: [gmId[ends[0]], gmId[ends[1]]],
      ...(power ? { beside: a } : {}),
    });
  }
  if (found.length > 1) {
    const id = quantityCurve(table, slice, 'id');
    const fixed = width === 'W' ? undefined : quantityCurve(table, slice, width);
    // The current and the width both grow with the copies of the table's transistor that give one value of `width`.
    const copies = (at: Place): number =>
      fixed ? Math.abs(valueAt(fixed, at)) ** (-1 / widthPower(width)!) : 1;
    const size = new Map(found.map((at) => [at, valueAt(id, at) * copies(at) ** 2]));
    found.sort((p, q) => size.get(p)! - size.get(q)!);
  }
  return found.map((at) => valueAt(vgs, at));
}

/** What a table reaches of one of two stated quantities at length `L`, beside the other one, over all its voltages. */
export function reachOf(
  table: DeviceTable,
  L: number,
  stated: readonly Stated[],
): Omit<OutsideTable, 'device'> {
  const slice = { L, grid: sliceGrid(table.grid, { l: L }), curves: new Map() };
  const { a, b, valueB, power, scale, curve } = ratioCurve(table, slice, stated);
  const gmId = quantityCurve(table, slice, 'gm_id');
  const [lo, hi] = endsOf(curve);
  return {
    ...{ quantity: b, asked: valueB, held: [curve[lo] * scale, curve[hi] * scale] },
    ...{ L, gmId: [gmId[lo], gmId[hi]], ...(power ? { beside: a } : {}) },
  };
}

/** How far a stated quantity goes past its value between two transistors that both have it. */
export interface Between {
  readonly quantity: string;
  /** The highest value between them, or the lowest one, with the gm/ID there. */
  readonly value: number;
  readonly gmId: number;
  readonly isHigher: boolean;
}

/** What lies between two gate voltages that give the two stated values (gateVoltages): the turn of the quantity that is
 *  not the one that gives the width. Undefined where it passes its value on the way. */
export function turnBetween(
  table: DeviceTable,
  L: number,
  stated: readonly Stated[],
  gates: readonly [number, number],
): Between | undefined {
  const slice = lengthSlice(table, L);
  const { b, valueB, scale, curve } = ratioCurve(table, slice, stated);
  const vgs = columnOf(slice.grid, 'vgs')!;
  const [lo, hi] = [Math.min(...gates), Math.max(...gates)];
  const inside = curve.map((y, i) => (vgs[i] > lo && vgs[i] < hi ? y * scale : NaN));
  const [least, most] = endsOf(inside);
  if (least < 0 || inside.includes(Infinity)) return undefined;
  const isHigher = inside[most] - valueB > valueB - inside[least];
  const [at, other] = isHigher ? [most, least] : [least, most];
  // A level stretch counts as the value itself, and so does what the rounding of the table moves.
  const past = (inside[other] - valueB) * (isHigher ? -1 : 1);
  if (past > LEVEL * Math.abs(valueB)) return undefined;
  return {
    quantity: b,
    value: inside[at],
    gmId: quantityCurve(table, slice, 'gm_id')[at],
    isHigher,
  };
}

const sig3 = (v: number, unit: string): string => formatQuantity(v, unit, 3);

/** The least fall of gm/ID behind a turn, relative to where it turns, that a reader is told of. A smaller one is a level
 *  stretch in weak inversion. */
const FOLD_LEAST = 0.005;

/** Whether a turn of a gm/ID or V* curve is worth telling (FOLD_LEAST). */
export const isFold = ({ turn, dip }: Fold): boolean =>
  Math.abs(turn.x - dip) > FOLD_LEAST * Math.abs(turn.x);

/** The turns of gm/ID on its way from strong to weak inversion, less those that a level stretch makes. */
const foldsOf = (table: DeviceTable, slice: LengthSlice): readonly Fold[] =>
  (slice.folds ??= orientFrom(
    quantityCurve(table, slice, 'gm_id'),
    columnOf(slice.grid, 'vgs')!,
    strongFirst(slice.grid) ? 'first' : 'last',
    1,
  ).folds.filter(isFold));

/**
 * What a reader is told of a transistor that is set by its gm/ID and stands past a turn. On its way from strong to weak
 * inversion at length `L`, the gm/ID of its table rises to a peak, falls and rises past the peak. Only a far smaller
 * current reaches the gm/ID there, so the transistor is far wider than one at the peak. Undefined where the table has no
 * such peak below `gmId`.
 */
export function pastTurnNote(
  table: DeviceTable,
  L: number,
  vgs: number,
  gmId: number,
): string | undefined {
  const slice = lengthSlice(table, L);
  const past = foldsOf(table, slice)
    .filter(({ turn }) => gmId > turn.x)
    .pop();
  if (!past) return undefined;
  const id = (v: number): number => interpolate(slice.grid, { vgs: v }, ['id']).id;
  const peak = sig3(past.turn.x, '1/V');
  // The peak is rounded, so the fix gives no gm/ID: one read off this text could be past it.
  return (
    `This device is ${Number((id(past.turn.y) / id(vgs)).toPrecision(2))} times as wide as one with ` +
    `the same current at gm/ID = ${peak}. ` +
    `At L = ${sig3(slice.L, 'm')}, gm/ID in this table rises to ${peak}, falls to ${sig3(past.dip, '1/V')} and ` +
    `rises again. Lower gm/ID below that peak for a narrower device.`
  );
}
