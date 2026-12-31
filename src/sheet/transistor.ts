// One transistor calculated from its table: what its line states, as numbers, in, and its operating
// point and its size out. The bias axes of the table are collapsed to the stated voltages, then the
// device is sized from the two quantities that the line binds (sizeDevice). A transistor that cannot
// be sized gives nothing, and its report says why. Pure; zero DOM.

import { LookupRangeError, SizingQuantityError } from '../types';
import type { AnyTable, AxisGap, DeviceTable, OutsideTable, QAWarning } from '../types';
import {
  DERIVED_FORMS,
  fallbackMessage,
  noiseSource,
  readerNotes,
  throughAnEnd,
  widthInvariant,
} from '../derive';
import {
  AXIS_DEFAULT_BIAS,
  affixedColumn,
  columnRead,
  engineNameReason,
  OTHER_END,
  passthroughKeys,
  passthroughName,
  FINGERS,
  fingersIn,
} from '../namespace';
import { sizeDevice, type SizeQuery, type SizeResult } from '../device';
import { fixTable } from '../series';
import { offHull } from '../grid';
import {
  beyondHeld,
  givesWidth,
  reportsDerived,
  storedKeys,
  turnBetween,
  type Between,
} from '../lookup';
import { diodeGrid } from '../read';
import { gapsMessage, noTableMessage, outsideMessage } from './describe';
import { fingerWidthOf } from '../finger';
import { axesOf, signsOf } from './forms';
import {
  againstDrawing,
  fingerOn,
  isSwitch,
  lineSizedFrom,
  type OffSwitch,
  type TransistorLine,
} from './lines';
import { isOffAt, mostLeakage, onResistance } from './off';
import { msg } from './scalar';
import { transistorRef } from './states';
import {
  BIAS_AXES,
  joinProvide,
  sizedFrom,
  sheetScalars,
  type CurrentPath,
  type OtherTransistors,
  type SizingReport,
} from './types';

/** How far a diode-connected device's drain voltage may sit from its gate voltage, relative to
 *  the gate voltage, before the difference is the table's hull rather than interpolation. */
const HULL_SNAP = 1e-6;

/** How far a stated bias may sit from the one value a table was taken at and still be that
 *  value: float rounding at volt scale, the allowance a swept axis's ends are read with. */
const HULL_SNAP_V = 1e-9;

/**
 * The table a device is sized on, as slices kept for the next sizing that reads the same ones: along
 * the diode diagonal (diodeFolded) for a device that is diode-connected, then at the bias point
 * (atBias). A slice computes a column when it is asked for, from points kept with the stored table
 * (see read/), so a solver probe at a new drain voltage computes only what it reads.
 *
 * Each cache is held weakly by the table it was cut from, so it goes with that table. The bias cache
 * is also bounded, least recently used first out, because a solver probe asks for a new drain
 * voltage each time. Its hits are mostly devices sized one after another at the same point (the two
 * sides of a pair), so a short memory keeps nearly all of them.
 */
const AT_BIAS = new WeakMap<DeviceTable, Map<string, DeviceTable>>();
const AT_BIAS_CAP = 16;

/** `make()`, remembered under `key` among the at most `cap` entries `caches` keeps for `owner`;
 *  the least recently used is dropped first. */
function remembered<K, T>(
  caches: WeakMap<DeviceTable, Map<K, T>>,
  owner: DeviceTable,
  key: K,
  cap: number,
  make: () => T,
): T {
  let m = caches.get(owner);
  if (!m) caches.set(owner, (m = new Map()));
  const hit = m.get(key);
  if (hit !== undefined) {
    // Re-insert so insertion order tracks recency and the cap evicts the coldest entry.
    m.delete(key);
    m.set(key, hit);
    return hit;
  }
  if (m.size >= cap) m.delete(m.keys().next().value as K);
  const out = make();
  m.set(key, out);
  return out;
}

/** The table sliced at each `[axis, value]`. */
const atBias = (t: DeviceTable, steps: readonly (readonly [string, number])[]): DeviceTable =>
  steps.length === 0
    ? t
    : remembered(AT_BIAS, t, steps.map(([a, v]) => `${a}=${v}`).join('|'), AT_BIAS_CAP, () =>
        fixTable(t, Object.fromEntries(steps)),
      );

/** The table along the diode diagonal. Carries the fold's own clamp report along with the table,
 *  so a caller cannot hold one without the other. */
const DIODE_FOLD = new WeakMap<DeviceTable, { table: DeviceTable; clamped: boolean }>();
export function diodeFolded(t: DeviceTable): { table: DeviceTable; clamped: boolean } {
  let fold = DIODE_FOLD.get(t);
  if (!fold) {
    const f = diodeGrid(t.grid);
    DIODE_FOLD.set(t, (fold = { table: { ...t, grid: f.grid }, clamped: f.clamped }));
  }
  return fold;
}

/**
 * One thing a device's line uses that its table does not sweep: the reason in words, and the
 * sweep a table would need to answer it.
 *
 * A table that sweeps an axis can be read anywhere along it. One that does not was taken at a
 * single point, and a device is sized on it only if that is the point its line states:
 *
 *  - an axis with ONE value says where the table was taken;
 *  - no axis at all says nothing — except body bias, where a table with no `vsb` column is taken
 *    as characterized with the source tied to the body (the namespace default, vsb = 0).
 *
 * Anything else is REFUSED rather than read from the table as it stands: the numbers would belong
 * to a different operating point than the one written down, and a warning beside them does not
 * make them right.
 */
/** What a table that does not sweep `axis` holds on it: the one value it was taken at, or, with no
 *  column, the default the importer reads it at, where the axis has one. */
function heldOn(table: DeviceTable, axis: string): Pick<AxisGap, 'held' | 'noColumn'> {
  const own = table.grid.axes.find((a) => a.name === axis);
  if (own) return { held: [own.values[0], own.values[0]] };
  const def = AXIS_DEFAULT_BIAS.get(axis);
  return { noColumn: true, ...(def === undefined ? {} : { held: [def, def] as const }) };
}

/**
 * Whether `v` is the one point `at` a table was taken at on an axis it does not sweep — equal
 * beyond float rounding only. A voltage rounds at volt scale wherever the table sits: a supply
 * expression such as `3.3 - 1.1*3` lands 4e-16 below zero and is still a source at the body, on
 * a table taken at vsb = 0 as on any other. A length has no such floor (a micron is 1e-6), so it
 * is held to its own magnitude (see offHull).
 */
const takenAt = (axis: string, at: number, v: number): boolean =>
  axis === 'l' ? !offHull([at], v) : Math.abs(v - at) <= HULL_SNAP_V * Math.max(1, Math.abs(at));

/**
 * A given that states `v` on an axis its table does NOT sweep: undefined — the device is sized
 * there, silently — when `v` is the point the table was taken at, else what is missing.
 */
function unsweptGiven(table: DeviceTable, axis: string, v: number): AxisGap | undefined {
  const own = table.grid.axes.find((a) => a.name === axis);
  const at = own ? own.values[0] : AXIS_DEFAULT_BIAS.get(axis);
  if (at !== undefined && takenAt(axis, at, v)) return undefined;
  return { axis, asked: v, ...heldOn(table, axis) };
}

/** Why a transistor is not sized: what its report carries beside the message. */
type Refusal = Pick<
  SizingReport,
  | 'needs'
  | 'outside'
  | 'unswept'
  | 'gaps'
  | 'notPositive'
  | 'unresolved'
  | 'given'
  | 'loop'
  | 'exchanged'
> & { readonly error: string };

/** A read beyond the table of the transistor that is read. */
type Beyond = Omit<OutsideTable, 'device'>;

/** A table collapsed to one bias point. */
interface Biased {
  readonly table: DeviceTable;
  /** The coordinate of each bias axis, and which of them the line does not state. */
  readonly bias: Record<string, number>;
  readonly assumed: string[];
  /** The stated bias voltages that lie beyond the table: the device is not sized on them. */
  readonly outside: Beyond[];
  /** A diode connection folded the vds axis: whether the vgs sweep leaves the characterized vds range
   *  somewhere, so that part of the diagonal reads the table's edge, and that vds range. */
  readonly diode?: { readonly clamped: boolean; readonly range: [number, number] };
}

/** The number that a line states for a quantity, or undefined where its statement gives none. */
export type Stated = (quantity: string) => number | undefined;

/**
 * The table of a transistor at its bias point. A voltage that the line states wins. An axis that the
 * line does not state takes the namespace default where the table characterizes that point, and the
 * report says that it was assumed. With neither, the line has to state it. The drain voltage has no
 * default and is never left out: a line that states neither a `vds` nor a diode connection is
 * refused on any table (statesDrain).
 *
 * A voltage stated on an axis that the table does not sweep is held against the one point that the
 * table was taken at, and the device is sized there or refused (AxisGap). `lacking` and `outside` arrive
 * with what the table was already found to lack and not to hold, so that one device is refused in one
 * message.
 *
 * A statement can have no number yet, because it waits on a search. A read beyond the table is then
 * already the answer, because no value that the search finds brings the transistor back onto its table.
 */
function biased(
  line: TransistorLine,
  table: DeviceTable,
  { device, states, stated, bySimplification = false, isUnwired = false }: BiasInput,
  lacking: AxisGap[],
  outside: Beyond[],
): Biased | Refusal {
  let t = table;
  const bias: Record<string, number> = {};
  /** The axes the line must state, with what the table holds on each. */
  const needs: AxisGap[] = [];
  const assumed: string[] = [];
  /** The first axis whose statement gives no number. */
  let unread: string | undefined;
  let diode: Biased['diode'];
  // The slices are taken once every axis has been read (atBias), in the order they are found
  // here; slicing one bias axis leaves the others as they were, so each is read off `t` the same.
  const steps: [string, number][] = [];
  const slice = (axis: string, [lo, hi]: readonly [number, number], v: number): void => {
    const applied = v < lo ? lo : v > hi ? hi : v;
    steps.push([axis, applied]);
    bias[axis] = applied;
  };
  const ends = (values: ArrayLike<number>): [number, number] => [
    values[0],
    values[values.length - 1],
  ];
  // A diode connection is resolved BEFORE the per-axis loop: it collapses vds without being
  // given a coordinate, because the wiring supplies one that moves with vgs. The applied value
  // then varies across the slice, so `bias.vds` would be a single number that is true nowhere —
  // the report says "diode" instead, which is the whole content of the operating point here.
  if (line.diode === true) {
    const live = t.grid.axes.find((a) => a.name === 'vds' && a.values.length > 1);
    if (live) {
      const fold = diodeFolded(t);
      // Where the vgs sweep runs past the characterized vds range the fold reads the table's
      // edge. That is a fact about the table, not about this device: whether the device's own
      // point lies there is known only once it is sized, and is said there (sizeTransistor).
      diode = { clamped: fold.clamped, range: ends(live.values) };
      t = fold.table;
    } else lacking.push({ axis: 'vds', diode: true, ...heldOn(t, 'vds') });
  }

  // Every sized device states its drain voltage, whatever its table holds: a table that sweeps
  // vds cannot be collapsed without one, and a table taken at one drain voltage, or with no vds
  // column, would size the device from whatever point it happens to hold. So the omission is the
  // author's to fix on all three, and `vds` is asked for like any other axis left to declare.
  const isBlank = line.states.vds?.expr.trim() === '';
  const drain = line.diode !== true && (!states.has('vds') || isBlank);

  for (const axis of BIAS_AXES) {
    // The connection already fixed it — or nothing states it, which is said below.
    if (axis === 'vds' && (line.diode === true || drain)) continue;
    const own = t.grid.axes.find((a) => a.name === axis);
    const live = own && own.values.length > 1 ? own : undefined;
    const def = AXIS_DEFAULT_BIAS.get(axis);
    if (states.has(axis)) {
      const v = stated(axis);
      if (v === undefined) {
        unread ??= axis;
        continue;
      }
      if (!live) {
        // Nothing to slice: the table was taken at one point on this axis. Where the given
        // states that point there is nothing to do and nothing to say; anywhere else the device
        // is refused, because the table as it stands would answer for a different bias.
        const refused = unsweptGiven(t, axis, v);
        if (refused) lacking.push(refused);
        continue;
      }
      // sliceGrid clamps to the hull, so a value past it would be read at the table's edge: the
      // device is not sized there at all (`outside`). Beyond float rounding only: an expression
      // landing a few ULP outside the axis reads the end node it was aiming at, which is no read
      // beyond the table.
      slice(axis, ends(live.values), v);
      outside.push(...pastTable(t, axis, v));
    } else if (isUnwired && line.nodes) {
      // The nodes give this voltage, so a default is a guess.
      needs.push({ axis, ...heldOn(t, axis) });
    } else if (live) {
      // Undeclared, but the table has this axis live. An axis the namespace gives a safe default
      // (vsb = 0, body-grounded) takes it — but ONLY when the table characterizes that point: if
      // the default is outside the swept range, it is not honest (slice would silently clamp to the
      // nearest slice), so fail closed like vds and make the author pin a real value.
      const [lo, hi] = ends(live.values);
      if (def !== undefined && lo <= def && def <= hi) {
        slice(axis, [lo, hi], def);
        // Assumed, not authored — reported rather than warned; see SizingReport.assumed.
        assumed.push(axis);
      } else needs.push({ axis, held: [lo, hi] });
    } else if (def !== undefined) {
      // Undeclared, and nothing to slice. The default an undeclared axis takes is a claim about
      // the operating point like any other, so it is held against the one value the table was
      // taken at: a table characterized at vsb = 0.3 on every row does not answer for a source
      // at the body, and reading it as if it did would size the device somewhere nobody wrote
      // down. The author states the value — the same fail-closed path a sweep that leaves the
      // default out takes above. (The drain voltage has no default, and never gets here unstated.)
      //
      // Where the table was taken at the default — one node there, or no column, which the
      // importer reads as characterized there — the device is sized at it, and that is the same
      // assumption a table sweeping the axis makes: reported as assumed, at the point it was read.
      if (own && !takenAt(axis, own.values[0], def)) {
        needs.push({ axis, ...heldOn(t, axis) });
      } else {
        bias[axis] = own ? own.values[0] : def;
        assumed.push(axis);
      }
    }
  }
  if (unread !== undefined)
    return outside.length ? beyondTable(device, outside) : unreadGiven(unread);
  return (
    biasRefusal(lacking, drain ? [{ axis: 'vds' }, ...needs] : needs, device, bySimplification) ?? {
      table: atBias(t, steps),
      bias,
      assumed,
      outside,
      ...(diode ? { diode } : {}),
    }
  );
}

/** The read beyond the table that a transistor makes where its line states `v` on a swept axis of it,
 *  or none. */
function pastTable(table: DeviceTable, axis: string, v: number | undefined): Beyond[] {
  const values = table.grid.axes.find((a) => a.name === axis)?.values;
  if (v === undefined || !values || values.length < 2 || !offHull(values, v)) return [];
  return [{ quantity: axis, asked: v, held: [values[0], values[values.length - 1]] }];
}

/** The read beyond the table that a transistor makes where no voltage gives its gm/ID or its V* at its
 *  length, or none. */
function pastInversion(
  table: DeviceTable,
  L: number,
  { states, stated }: Pick<TransistorInput, 'states' | 'stated'>,
): Beyond[] {
  const quantity = (['gm_id', 'vstar'] as const).find((k) => states.has(k));
  const asked = quantity && stated(quantity);
  const held = asked === undefined ? undefined : beyondHeld(table, quantity!, L, asked);
  return held ? [{ quantity: quantity!, asked: asked!, held, L }] : [];
}

const unreadGiven = (given: string): Refusal => ({
  error: `given ${given} did not resolve to a finite number`,
  given,
});

/**
 * Why a device's operating point cannot be placed on its table, once every axis has been read:
 * what the table lacks (`lacking`), and what its line must state (`needs`): the drain voltage they
 * leave out (see statesDrain), and any other axis left to declare. Undefined when nothing stands
 * in the way.
 */
function biasRefusal(
  lacking: readonly AxisGap[],
  needs: readonly AxisGap[],
  device: string,
  bySimplification: boolean,
): Refusal | undefined {
  // What the table lacks comes first: no declaration the author could add would make it answer.
  // An axis that still needs declaring rides along as data, so the fix for it stays on offer.
  const gaps = [...(lacking.length ? lacking : needs)];
  if (!gaps.length) return undefined;
  return {
    error: gapsMessage(gaps, lacking.length > 0, bySimplification, transistorRef(device)),
    gaps,
    ...(lacking.length ? { unswept: lacking.map((g) => g.axis) } : {}),
    ...(needs.length ? { needs: needs.map((g) => g.axis) } : {}),
  };
}

/** Where a sized device sits relative to its saturation edge: the drain-source voltage its line
 *  states (signed, in the table's axis convention) and the sizing's own vdsat. Either is absent
 *  when the sizing has none to give — no vdsat column, a device that did not size. */
export interface RegionPoint {
  vds?: number;
  vdsat?: number;
}

/** What sets the voltages of a transistor beside its line. */
type BiasInput = Pick<
  TransistorInput,
  'device' | 'states' | 'stated' | 'bySimplification' | 'isUnwired'
>;

/** What a transistor is calculated from beside its line. */
export interface TransistorInput {
  /** Its path, such as `bias.M3`, by which a refusal names it. */
  readonly device: string;
  readonly table: DeviceTable | undefined;
  /** What gives it its point and its size: what its line states, and what its circuit gives instead. */
  readonly states: Pick<ReadonlySet<string>, 'has' | 'keys'>;
  readonly stated: Stated;
  /** Another number for one small-signal property, everything else about the device held. */
  readonly property?: SizeQuery['property'];
  /** The gate voltage that the transistor is taken near, where several have what its line states. */
  readonly near?: number;
  /** The device is read on its diode diagonal because a declared simplification says so, not
   *  because it is diode-connected. */
  readonly bySimplification?: boolean;
  /** Validation refuses the wiring of the sheet file, so its nodes give the transistor no voltage. */
  readonly isUnwired?: boolean;
  /** The circuit gives the transistor no current (FlatDevice.idle). */
  readonly isIdle?: boolean;
  /** Why there is no table, where the caller said (DeviceResolver.ownDevice). */
  readonly unresolved?: SizingReport['unresolved'];
  /** The name the sheet reads each pass-through column by (TableNames.columns); absent, the one the
   *  table gives it. */
  readonly columns?: TableNames['columns'];
  /** What is stated is about the channel, which has its source at the drain of the drawing (asDrawn). */
  readonly isExchanged?: boolean;
}

/** One transistor as sized: its report, and, where it is sized, what it gives. */
export interface Sized {
  readonly report: SizingReport;
  /** The point its region check reads: from the statements and the sizing rather than from the
   *  sheet's values, where a param or an equation of the same name could stand in for them. */
  readonly point: RegionPoint;
  /** Every quantity at its point and size, each by the name the sheet reads it by. */
  readonly quantities?: Readonly<Record<string, number>>;
  /** What its derived quantities were calculated from (SizeResult.bases). */
  readonly bases?: SizeResult['bases'];
  /** How fast its gds grows with the gate voltage, where it has no current (SizeResult.gdsPerVolt). */
  readonly gdsPerVolt?: SizeResult['gdsPerVolt'];
  /** The gate voltage of each other transistor that has the quantities that set this one (SizeResult.others), with
   *  the numbers of these. */
  readonly others?: Pick<OtherTransistors, 'stated'> & {
    readonly gates: SizeResult['others'];
    /** What lies between two of these gate voltages, or between one of them and the own one. */
    readonly between: (gates: readonly [number, number]) => Between | undefined;
  };
  /** The sizer's own notes about this device, where it is sized. */
  readonly notes?: readonly string[];
}

const refuse = ({ error, ...why }: Refusal): Sized => ({
  report: { ok: false, W: NaN, L: NaN, vgs: NaN, id: NaN, error, ...kept(why) },
  point: {},
});

/** A transistor that waits on itself, with the quantities on the loop: not read, and not sized. */
export const onLoop = (loop: readonly string[]): Sized =>
  refuse({
    error: 'its operating point or its size depends on itself, and nothing solves the loop',
    loop,
  });

/** A transistor whose current flows from the node `from` to the node `to`, against its line: not read, and not
 *  sized. */
export const asExchanged = (exchanged: CurrentPath): Sized =>
  refuse({
    error: `its current flows from node ${exchanged.from} to node ${exchanged.to}, so its drain and source are exchanged`,
    exchanged,
  });

/** A device read beyond its table: one error naming each read, generated from its record, and the
 *  records themselves on the report (SizingReport.outside). */
const beyondTable = (device: string, reads: readonly Beyond[]): Refusal => {
  const outside = reads.map((r) => ({ device, ...r }));
  return { error: outside.map(outsideMessage).join(' '), outside };
};
const beyond = (device: string, reads: readonly Beyond[]): Sized =>
  refuse(beyondTable(device, reads));

/** A transistor read on its table: the table at its bias point, and what the sizer gives there. */
interface OnTable {
  readonly table: DeviceTable;
  readonly at: Biased & { readonly L: number };
  readonly res: SizeResult;
}

/** Whether a V_DS that a table holds is 0 V. Rounding can put it a little past the end of the table there. */
const isWithoutDrop = (table: DeviceTable, vds: number | undefined): boolean =>
  vds !== undefined && vds * (axesOf(table).axis ?? 1) <= 0;

type Quantities = Readonly<Record<string, number>>;
const isStated = (q: Quantities | Refusal): q is Quantities => !('error' in q);

/** Reads one transistor on its table from the quantities `bound` gives, or says why it is not read.
 *  A device that a statement puts beyond its table is not sized, and nothing is read on the table's
 *  edge in its place. */
function readOn(
  line: TransistorLine,
  { table, property, near, unresolved, isIdle, isExchanged, ...bias }: TransistorInput,
  bound: () => Quantities | Refusal,
  widthFrom?: string,
): OnTable | Sized {
  if (!table)
    return refuse(
      unresolved
        ? { error: noTableMessage(undefined, unresolved), unresolved }
        : { error: 'no device to size against' },
    );

  const at = placed(line, table, bias);
  if ('error' in at) {
    const refused = refuse(at);
    if (bias.bySimplification && at.unswept?.includes('vds'))
      refused.report.bySimplification = true;
    return refused;
  }
  // A stated current of the wrong sign says why the voltages are outside the table too.
  const id = line.states.id && !line.bothWays ? bias.stated('id') : undefined;
  if (at.outside.length && !(id !== undefined && id < 0)) return beyond(bias.device, at.outside);

  const q = bound();
  if (!isStated(q)) return refuse(q);
  let res: SizeResult;
  try {
    res = sizeDevice({
      ...{ ...q, table: at.table, L: at.L },
      isAtRest: (!!isIdle || isSwitch(line)) && isWithoutDrop(table, bias.stated('vds')),
      ...(property ? { property } : {}),
      ...(isExchanged ? { isExchanged } : {}),
      ...(near === undefined ? {} : { near }),
      ...(widthFrom === undefined ? {} : { widthFrom }),
    });
  } catch (e) {
    // A target the inverse lookup cannot reach on this slice — a gm/ID past the ceiling, a
    // current or transconductance the density sweep does not hold at this width — is a read
    // beyond the table like any other: the record of what was asked and what the slice reaches.
    if (e instanceof LookupRangeError)
      return beyond(bias.device, [{ quantity: e.key, asked: e.target, ...e.reach }]);
    let m = msg(e);
    // The lookup's "extra non-degenerate axis" error is accurate but not actionable in
    // sheet vocabulary — point the author at the fix.
    if (m.includes('non-degenerate axis'))
      m += ' — declare the operating point on its line to collapse the axis';
    return refuse({
      error: `sizing failed: ${m}`,
      ...(e instanceof SizingQuantityError
        ? {
            notPositive: {
              quantity: e.quantity,
              value: e.value,
              ...(e.isGiven ? { isGiven: true as const } : {}),
              ...(line.states[e.quantity] ? { isStated: true as const } : {}),
            },
          }
        : {}),
    });
  }
  // A diode connection is read on the vds = vgs diagonal. Where the gate voltage this device
  // landed on lies past the characterized vds range, the fold read the table's edge instead: the
  // folded table's own `vds` column says which drain voltage the point was taken at. Judged for
  // this device's point alone — a table whose vgs sweep merely starts below its first vds value
  // says nothing about a diode that settles well inside the range.
  const vdsRead = res.quantities.vds;
  if (
    at.diode?.clamped &&
    Number.isFinite(vdsRead) &&
    Math.abs(vdsRead - res.vgs) > HULL_SNAP * Math.max(1, Math.abs(res.vgs))
  )
    return beyond(bias.device, [{ quantity: 'vds', asked: res.vgs, held: at.diode.range }]);
  return { table, at, res };
}

/** The voltages of a transistor in the signs of its table. */
type Terminals = Readonly<Record<'vgs' | 'vds' | 'vsb', number>>;

/** The voltages with the drain and the source exchanged. The same step takes them back. */
const endsExchanged = (
  { vgs, vds, vsb }: Terminals,
  { m, k }: { readonly m: number; readonly k: number },
): Terminals => ({ vgs: vgs - vds, vds: -vds, vsb: vsb - k * m * vds });

/** What `of` holds, with `by` in place of each voltage and each current in it. */
const replacedIn = <T extends Readonly<Record<string, number>>>(of: T, by: object): T =>
  ({ ...of, ...Object.fromEntries(Object.entries(by).filter(([q]) => Object.hasOwn(of, q))) }) as T;

/** Whether the sign of a quantity tells which way the current flows against the drawing. The other quantities, apart
 *  from the voltages, are those of the channel. */
export const isOfDrawing = (quantity: string): boolean => quantity === 'id' || quantity === 'id_w';

/** What a transistor has at the point where its table is read, from what it has as the sheet draws it. Where its current
 *  flows against the drawing, the voltages are those of the channel, and the current is positive. */
export function ofChannel<T extends Readonly<Record<string, number>>>(
  drawn: T,
  { channel }: Pick<SizingReport, 'channel'>,
): T {
  if (!channel) return drawn;
  const currents = Object.entries(drawn).filter(([q]) => isOfDrawing(q));
  return replacedIn(drawn, {
    ...Object.fromEntries(currents.map(([q, v]) => [q, 0 - v])),
    ...{ vgs: channel.vgs, ...channel.bias },
  });
}

const minus = (x: number | undefined): number | undefined => (x === undefined ? undefined : 0 - x);

/**
 * What `read` gives for a transistor, with its voltages and its current as the sheet draws them.
 *
 * A MOSFET is symmetric. So where the current of a transistor that conducts both ways flows against its drawing, its
 * operating point is the one with the drain and the source exchanged, and the table holds that one. `read` gets what
 * is stated and what places the point (`at`) for this channel, whose current is positive. Its gm, its V_DSAT and its
 * region stay those of the channel. The voltages and the sign of the current are then those of the drawing again.
 *
 * Nothing can be compared with the table until V_DS shows which end is the source.
 */
function asDrawn(
  line: TransistorLine,
  input: TransistorInput,
  at: Placement,
  read: (input: TransistorInput, at: Placement) => Sized,
): Sized {
  const { table, states, stated, near } = input;
  if (!line.bothWays || !table || !states.has('vds')) return read(input, at);
  const directions = axesOf(table);
  const signs = signsOf(line.polarity, directions);
  if (typeof signs === 'string') return read(input, at);
  const [vgs, vds, vsb = 0] = ['vgs', 'vds', 'vsb'].map(stated);
  if (vds === undefined) {
    const isKnown = (q: string): boolean => q !== 'vgs' && q !== 'vsb';
    return read({ ...input, stated: (q) => (isKnown(q) ? stated(q) : undefined) }, at);
  }
  if (vds * (directions.axis ?? 1) >= 0) return read(input, at);

  const own = endsExchanged({ vgs: vgs ?? NaN, vds, vsb }, signs);
  const statedOfChannel: Stated = (q) => {
    if (q === 'vgs' && vgs === undefined) return undefined;
    if (Object.hasOwn(own, q)) return own[q as keyof Terminals];
    return isOfDrawing(q) ? minus(stated(q)) : stated(q);
  };
  const channel: TransistorInput = {
    ...input,
    states: new Set([...states.keys(), 'vsb']),
    ...(near === undefined ? {} : { near: near - vds }),
    stated: statedOfChannel,
    isExchanged: true,
  };
  // A gm/ID that the line doesn't state is a gm over the current of the drawing.
  const placed = Object.entries(at ?? {}).map(([q, v]) => {
    const isOfCurrent = isOfDrawing(q) || (q === 'gm_id' && !states.has(q));
    return [q, isOfCurrent ? 0 - v : v];
  });
  const { report, quantities, others, ...rest } = read(channel, at && Object.fromEntries(placed));
  const { outside } = report;
  const drawn = endsExchanged({ ...own, vgs: report.vgs }, signs);
  const id = 0 - report.id;
  return {
    ...rest,
    ...(others
      ? {
          others: {
            ...others,
            gates: others.gates.map((v) => v + vds),
            between: ([a, b]) => others.between([a - vds, b - vds]),
          },
        }
      : {}),
    report: {
      ...report,
      ...{ vgs: drawn.vgs, id },
      ...(outside ? { outside: outside.map((o) => ({ ...o, isExchanged: true as const })) } : {}),
      channel: { vgs: report.vgs, ...(report.bias ? { bias: report.bias } : {}) },
      ...(report.bias ? { bias: replacedIn(report.bias, drawn) } : {}),
      ...(states.has('vsb') || !report.ok ? {} : { assumed: ['vsb'] }),
    },
    ...(quantities
      ? { quantities: replacedIn(quantities, { ...drawn, id, id_w: minus(quantities.id_w) }) }
      : {}),
  };
}

/** Size one transistor from what its line states: the one path for a sheet's own and for each named
 *  one. */
export const sizeTransistor = (line: TransistorLine, input: TransistorInput): Sized =>
  asDrawn(line, input, undefined, (own) => sizeAsStated(line, own));

/** The refusal of a transistor that conducts both ways where the current that its line states would flow from the
 *  lower to the higher voltage. No width gives that current. */
function flowsUphill(
  line: TransistorLine,
  { states, stated, isExchanged }: TransistorInput,
): Sized | undefined {
  const isKnown = line.bothWays && states.has('id') && stated('vds') !== undefined;
  const id = isKnown ? stated('id') : undefined;
  if (id === undefined || id >= 0) return undefined;
  const against = againstDrawing(line);
  const flows = isExchanged && against ? { from: against.to, to: against.from } : against;
  return refuse({
    error: 'its current would flow from the lower to the higher voltage',
    notPositive: {
      ...{ quantity: 'id', value: id, isGiven: true },
      ...(line.states.id ? { isStated: true } : {}),
      ...(flows ? { flows } : {}),
    },
  });
}

function sizeAsStated(line: TransistorLine, input: TransistorInput): Sized {
  const uphill = flowsUphill(line, input);
  if (uphill) return uphill;
  const { stated, columns, isExchanged = false } = input;
  // A switch that counts as open stays one at any voltage where it is off. The current of one that can conduct either
  // way turns round at 0 V, and a read of its table takes a voltage as small as rounding for 0 V.
  const first = (line.off?.isOpen || line.switchIs === 'unknown') && offCurrent(line, input);
  if (first) return first;
  const q: Record<string, number> = {};
  const read = readOn(line, input, () => {
    for (const k of sizedFrom(input.states.keys())) {
      const v = stated(k);
      if (v === undefined) return unreadGiven(k);
      if (isExchanged && throughAnEnd(k) && !OTHER_END.has(k))
        return {
          error: `${k} does not set a transistor whose current flows against its drawing`,
        };
      q[k] = v;
    }
    // The table has a quantity of one end, such as C_gd, under the name that it has in the channel.
    return Object.fromEntries(Object.entries(q).map(([k, v]) => [columnRead(k, isExchanged), v]));
  });
  if (!('res' in read)) {
    const sized = offCurrent(line, input) ?? read;
    // A switch that is off waits for the voltage that its open end needs.
    return line.off && !sized.report.ok
      ? { ...sized, report: { ...sized.report, off: line.off } }
      : sized;
  }
  const { table, at, res } = read;
  const size = { ...line, table, W: res.W, L: at.L, vsb: stated('vsb') ?? 0 };
  const isOff = isSwitch(line) && isOffAt(size, res.vgs);

  const passed = new Set(res.passthrough);
  const nameOf = (k: string): string | undefined => (passed.has(k) && columns ? columns.get(k) : k);
  const quantities: Record<string, number> = {};
  for (const [k, v] of Object.entries(res.quantities)) {
    const name = nameOf(k);
    if (name !== undefined) quantities[name] = v;
  }
  const passthrough = res.passthrough.map(nameOf).filter((n): n is string => n !== undefined);
  const report: SizingReport = {
    ok: true,
    W: res.W,
    L: at.L,
    Wf: fingerWidthOf(at.table),
    vgs: res.vgs,
    id: res.id,
    ...(Number.isFinite(res.ceiling) ? { gmIds: [res.floor, res.ceiling] as const } : {}),
    noise: noiseSource(table.grid),
    ...(res.fallbacks.length ? { fallbacks: res.fallbacks } : {}),
    ...(res.slopeEnd ? { slopeEnd: { table: table.id.device, ...res.slopeEnd } } : {}),
    ...(res.partFinger ? { partFinger: table.id.device } : {}),
    ...(res.steep ? { isSteep: true as const } : {}),
    ...(passthrough.length ? { passthrough } : {}),
    ...(isOff ? { off: { ohms: onResistance(size, res.vgs) } } : {}),
    ...reportOn(table, at, res.readerNotes.length > 0),
  };
  // The notes about fallback forms are a fact about the table, like `noise`, so they are carried
  // beside it on the report, once per device rather than once per warning list. So are the readout
  // figures it could not compute, which a sheet reads only where it names them. A width that is too
  // small fails the check that the engine adds. A run names every transistor below one finger once.
  const fellBack = new Set([
    ...res.fallbacks.map(fallbackMessage),
    ...res.unavailable,
    ...(res.tooNarrow ? [res.tooNarrow] : []),
    ...(res.partFinger ? [res.partFinger] : []),
    ...res.readerNotes.map((n) => n.note),
  ]);
  return {
    report,
    quantities: {
      ...quantities,
      ...placeRead(line, at, stated),
      ...fingersOf(line, table, res.W),
      ...(Number.isFinite(res.ceiling) ? { ceiling: res.ceiling } : {}),
      feasible: res.feasible ? 1 : 0,
    },
    bases: res.bases,
    gdsPerVolt: res.gdsPerVolt,
    ...(res.others.length
      ? {
          others: {
            stated: q,
            gates: res.others,
            between: (gates) => turnBetween(at.table, at.L, Object.entries(q), gates),
          },
        }
      : {}),
    point: regionPoint(line, input, read),
    notes: res.warnings.filter((m) => !fellBack.has(m)),
  };
}

/** By how much a voltage can be past the end of a table through rounding [V]. */
const AT_END = 1e-9;

/**
 * A switch that is off where its table has no point for it: at a gate voltage below the ones that the table holds, or
 * with a voltage of the other sign across it. Undefined where the table doesn't show that it is off (isOffAt). The end
 * at the lower voltage counts as its source, or the one at the higher voltage in a p-channel transistor, because a
 * current could flow either way. More body bias than the table holds only lowers its current.
 *
 * Until it counts as an open circuit (OffSwitch.isOpen), its current below the table is the one at the end of the
 * table, or the largest one that it can have (TransistorLine.switchIs). So Kirchhoff's current law finds a voltage for
 * each node, and a later calculation leaves this current out. Its on-resistance there and its capacitances have no
 * value.
 *
 * While nothing tells which switches are off, one that conducts can have a voltage of the other sign across it too.
 */
function offCurrent(line: TransistorLine, input: TransistorInput): Sized | undefined {
  const { table, stated } = input;
  const [W, L, vgs, vds = 0, vsb = 0] = ['W', 'L', 'vgs', 'vds', 'vsb'].map(stated);
  if (!table || !isSwitch(line) || line.switchIs === 'on') return undefined;
  if (W === undefined || W <= 0 || L === undefined || vgs === undefined) return undefined;
  const { bodyAxis, axis } = axesOf(table);
  const signs = signsOf(line.polarity, { bodyAxis, axis });
  if (typeof signs === 'string') return undefined;
  const isTurned = vds * (axis ?? 1) < 0;
  const drawn = { vgs, vds, vsb };
  const at = isTurned ? endsExchanged(drawn, signs) : drawn;
  const isUp = { vgs: axis === -1, vsb: bodyAxis === 1 };
  /** A voltage, or the end of the table that it lies beyond. */
  const within = (name: 'vgs' | 'vsb'): number => {
    const { values = [at[name]] } = table.grid.axes.find((a) => a.name === name) ?? {};
    return isUp[name]
      ? Math.min(at[name], values[values.length - 1])
      : Math.max(at[name], values[0]);
  };
  const read = { W, L, vds: at.vds, vgs: within('vgs'), vsb: within('vsb') };
  const states = new Set(Object.keys(read));
  const givenAs = (q: string): number | undefined => read[q as keyof typeof read];
  const near = placed(line, table, { ...input, states, stated: givenAs });
  if ('error' in near || near.outside.length) return undefined;
  const size = { ...line, table, W, L, vsb: read.vsb };
  // With the drain on the source, no gate voltage makes a current flow.
  const isShorted = line.nodes !== undefined && line.nodes.d === line.nodes.s;
  const isOff = isShorted || isOffAt(size, at.vgs);
  if (!isOff && !(isTurned && line.switchIs === 'unknown')) return undefined;
  if (stated('vds') === undefined) return refuse(unreadGiven('vds'));
  const beyond = (['vgs', 'vsb'] as const).find((q) => Math.abs(at[q] - read[q]) > AT_END);
  const leakage = mostLeakage(size, at.vgs, at.vds);
  const amps = line.switchIs === 'leaks' ? leakage : mostLeakage(size, read.vgs, at.vds);
  const isOpen = !!line.off?.isOpen;
  const id = isTurned ? -amps : amps;
  const openCircuit = (quantity: 'vgs' | 'vsb'): OffSwitch => {
    // The leakage moves its nodes, so the table has to hold the voltage with it too.
    const { needs } = line.off ?? {};
    const both = [at[quantity], ...(needs?.quantity === quantity ? [needs.volts] : [])];
    const volts = isUp[quantity] ? Math.max(...both) : Math.min(...both);
    return { isOpen: true, leakage, needs: { quantity, volts, isUp: isUp[quantity] } };
  };
  const off =
    beyond || isOpen
      ? openCircuit(beyond ?? line.off?.needs?.quantity ?? 'vgs')
      : { ohms: onResistance(size, at.vgs) };
  const report = { ok: true, W, L, vgs, id: isOpen ? NaN : id, Wf: fingerWidthOf(table) } as const;
  return {
    report: isOff ? { ...report, off } : report,
    point: {},
    quantities: {
      ...{ W, L, vgs, vds, vsb },
      ...(isOpen ? {} : { id }),
      ...fingersOf(line, table, W),
    },
  };
}

/** What the region check compares. Its drain voltage is the one that the line states, which the table
 *  holds. On a diode diagonal, the folded table's own column is the drain voltage. */
const regionPoint = (
  line: TransistorLine,
  { states, stated }: TransistorInput,
  { at, res: { quantities } }: OnTable,
): RegionPoint => ({
  vds: line.diode !== true && states.has('vds') ? stated('vds') : at.diode && quantities.vds,
  vdsat: quantities.vdsat,
});

/** The length and the drain and body voltages that a transistor is read at, as quantities of it. The
 *  sizing gives none of them back, because they are what it starts from. Only a sheet file has a name
 *  for them, such as `M1.vds`. */
function placeRead(
  line: TransistorLine,
  { L, bias }: { readonly L: number; readonly bias: Biased['bias'] },
  stated: Stated,
): Record<string, number> {
  // A transistor connected as a diode has its drain voltage from the folded table.
  const vds = line.diode === true ? undefined : stated('vds');
  const vsb = stated('vsb') ?? bias.vsb;
  return { L, ...(vds === undefined ? {} : { vds }), ...(vsb === undefined ? {} : { vsb }) };
}

/** The number of fingers of a transistor as a quantity of it, where a sheet reads it. */
const fingersOf = (line: TransistorLine, table: DeviceTable, W: number): Record<string, number> => {
  const Wf = fingerOn(line, table);
  return Wf === undefined ? {} : { [FINGERS]: fingersIn(W, Wf) };
};

/** What the report of a sized transistor says about its table, which owes notes to its readers where
 *  `noted` is set, and about its bias point. */
function reportOn(
  table: DeviceTable,
  { bias, assumed }: Biased,
  noted: boolean,
): Partial<SizingReport> {
  const { device } = table.id;
  const { minWidth } = table.meta;
  return {
    ...(noted
      ? { readerNotes: { table: device, notes: readerNotes(table, `table ${device}`) } }
      : {}),
    minWidth: { table: device, ...(minWidth !== undefined ? { smallest: minWidth } : {}) },
    ...(Object.keys(bias).length ? { bias } : {}),
    ...(assumed.length ? { assumed } : {}),
  };
}

/** A refusal without the lists that hold nothing. */
const kept = (why: Omit<Refusal, 'error'>): Omit<Refusal, 'error'> =>
  Object.fromEntries(
    Object.entries(why).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length)),
  );

/** The table of a transistor at its bias point, with its length, or why it has none. */
function placed(
  line: TransistorLine,
  table: DeviceTable,
  input: BiasInput,
): (Biased & { readonly L: number }) | Refusal {
  const L = input.stated('L');
  if (L === undefined) return unreadGiven('L');
  // A table taken at ONE length says which: a device is sized on it at that length and refused
  // at any other, like a bias on an axis the table does not sweep (see AxisGap). A table with no
  // length axis at all records no length anywhere, so there is nothing to hold the given against;
  // the lookup refuses that table in its own words.
  const lacking: AxisGap[] = [];
  const lAxis = table.grid.axes.find((a) => a.name === 'l');
  if (lAxis?.values.length === 1) {
    const refused = unsweptGiven(table, 'l', L);
    if (refused) lacking.push(refused);
  }
  // A length or a gate voltage beyond the ones the table holds is a read beyond the table, like a
  // stated bias beyond its sweep: refused before anything is sized on the table's edge.
  const pastLength = pastTable(table, 'l', L);
  const outside = [
    ...pastLength,
    ...pastTable(table, 'vgs', input.states.has('vgs') ? input.stated('vgs') : undefined),
    // At a length that the table doesn't hold, it has no range of gm/ID either.
    ...(!pastLength.length ? pastInversion(table, L, input) : []),
  ];
  const at = biased(line, table, input, lacking, outside);
  return 'error' in at ? at : { ...at, L };
}

/** What places the operating point of a transistor: a quantity that does not scale with its width, such as gm/ID or
 *  V_GS, its current or its gm for each metre of width, or two quantities that together do. */
export type Placement = { readonly [quantity: string]: number } | undefined;

/** The quantity that places the operating point of a transistor, and where two quantities place it by
 *  their ratio, those two: the one of its two quantities that does not scale with the width, or the
 *  ratio of the two that do. The circuit can give the current density of a transistor that its current
 *  and its width place. Where no simple ratio takes the width out of the two, such as for a current and an output
 *  resistance, `pair` has both. */
export function placedBy(
  input: Pick<TransistorInput, 'states'>,
  isGiven: (quantity: string) => boolean = (k) => input.states.has(k),
): PlacedBy | undefined {
  const bound = sizedFrom(input.states.keys());
  const free = bound.find(widthInvariant);
  if (free !== undefined) return { quantity: free };
  if (isGiven('id_w')) return { quantity: 'id_w' };
  const [scaled, other] = bound.filter((k) => k !== 'W' && isGiven(k));
  if (scaled === undefined) return undefined;
  if (other !== undefined)
    return scaled === 'id' && other === 'gm'
      ? { quantity: 'gm_id', ratio: ['gm', 'id'] }
      : { quantity: other, pair: [scaled, other] };
  return PER_LENGTH.has(scaled)
    ? { quantity: `${scaled}_w`, ratio: [scaled, 'W'] }
    : { quantity: scaled, pair: ['W', scaled] };
}
interface PlacedBy {
  readonly quantity: string;
  readonly ratio?: readonly [string, string];
  readonly pair?: readonly [string, string];
}
/** The quantities whose value for each metre of width the proofs read off a table. */
const PER_LENGTH: ReadonlySet<string> = new Set(['id', 'gm']);

/** What places the operating point of a transistor, apart from its width (placedBy). */
export function placement(input: Pick<TransistorInput, 'states' | 'stated'>): Placement {
  const { stated } = input;
  const by = placedBy(input, (k) => stated(k) !== undefined);
  if (!by) return undefined;
  const { quantity, ratio, pair } = by;
  if (pair) {
    const both = pair.flatMap((q): [string, number][] => {
      const value = stated(q);
      return value === undefined ? [] : [[q, value]];
    });
    return both.length === 2 ? Object.fromEntries(both) : undefined;
  }
  const [v, over] = ratio ? ratio.map(stated) : [stated(quantity), 1];
  return v === undefined || over === undefined ? undefined : { [quantity]: v / over };
}

/**
 * The operating point of a transistor alone: every quantity that does not depend on its width. It
 * needs the length, the bias and what places the point (`at`), and neither a width nor a current.
 * Where the point cannot be read on the table, the report says why.
 */
export const operatingPoint = (
  line: TransistorLine,
  at: NonNullable<Placement>,
  input: TransistorInput,
): Sized => asDrawn(line, input, at, (own, placed) => pointAsStated(line, placed!, own));

function pointAsStated(
  line: TransistorLine,
  at: NonNullable<Placement>,
  input: TransistorInput,
): Sized {
  const uphill = flowsUphill(line, input);
  if (uphill) return uphill;
  const [[quantity, value], second] = Object.entries(at);
  // Any width gives the same point: the width that the table was taken at reads its columns as they
  // stand.
  const W = input.table?.meta.W ?? 1e-6;
  const read = readOn(
    line,
    input,
    () => {
      if (second) return at;
      return quantity.endsWith('_w')
        ? { W, [quantity.slice(0, -'_w'.length)]: value * W }
        : { W, [quantity]: value };
    },
    // Where several gate voltages give the point, it is the one at which the transistor is sized later.
    givesWidth(sizedFrom(input.states.keys()).map((q) => columnRead(q, !!input.isExchanged))),
  );
  if (!('res' in read)) return offCurrent(line, input) ?? read;
  const { quantities, ceiling, feasible } = read.res;
  return {
    report: { ok: true, W: NaN, L: read.at.L, vgs: read.res.vgs, id: NaN },
    point: regionPoint(line, input, read),
    quantities: {
      ...Object.fromEntries(Object.entries(quantities).filter(([k]) => widthInvariant(k))),
      ...placeRead(line, read.at, input.stated),
      ceiling,
      feasible: feasible ? 1 : 0,
    },
  };
}

/** What a sheet reads a transistor's table by. */
export interface TableNames {
  /** Whether the sizing gives a quantity of the name. A quantity that the table has no column for
   *  is not given. */
  readonly gives: ReadonlySet<string>;
  /** The name the sheet reads each pass-through column by, by the name the table gives it; undefined
   *  for one that it cannot read. */
  readonly columns: ReadonlyMap<string, string | undefined>;
  /** What the sheet is told of a column it reads by another name, or not at all. */
  readonly notes: readonly QAWarning[];
}

const GIVEN = new WeakMap<AnyTable, ReadonlySet<string>>();

/** The names that the sizing of a device gives on a table, pass-through columns aside. */
function namesGiven(table: AnyTable): ReadonlySet<string> {
  let given = GIVEN.get(table);
  if (!given) {
    const passed = new Set(passthroughKeys(table.grid).map(passthroughName));
    const read = new Set([
      ...storedKeys(table).filter((k) => !passed.has(k) && !BIAS_AXES.includes(k)),
      ...Object.keys(sheetScalars(table.meta)),
    ]);
    const held = (n: string): boolean => read.has(n) || n === 'EF';
    given = new Set([
      ...read,
      ...[...DERIVED_FORMS.keys()].filter((k) => reportsDerived(k, held)),
      ...['ef', 'id_w', 'gm', 'gm_id', 'id', 'W', 'w0', 'ceiling', 'feasible'],
    ]);
    GIVEN.set(table, given);
  }
  return given;
}

/** Every name that a table gives a transistor of a sheet file, so also the columns that only this table
 *  has. */
export const namesOnTable = (table: AnyTable): string[] => [
  ...namesGiven(table),
  ...passthroughKeys(table.grid).map(passthroughName),
];

/**
 * The names a sheet reads the quantities of one of its transistors by. `used` holds the names that
 * the sheet gives a meaning of its own.
 *
 * A pass-through column never replaces a name the sheet already means something by, and is never
 * replaced by one: an expression constant or a scalar the sizing writes (the sizing already reports
 * such a column under its affixed name, see passthroughName), a param, a child's provide, or an
 * equation. Otherwise a column called `k` would replace Boltzmann's constant in every equation, on
 * this table and no other. Such a column is read under its affixed name, `table__<column>`, and a
 * warning names it, so the sheet's meaning of the name stands and the column stays readable. Only
 * where the affixed name is taken as well is the column left out, with a warning saying so.
 */
export function tableNames(
  line: TransistorLine,
  table: DeviceTable,
  used: ReadonlySet<string>,
): TableNames {
  const folded =
    line.diode === true && table.grid.axes.some((a) => a.name === 'vds' && a.values.length > 1);
  const selector = lineSizedFrom(line);
  const gives = new Set([
    ...namesGiven(table),
    ...selector,
    ...(folded ? ['vds'] : []),
    ...['L', 'vds', 'vsb'],
    ...Object.keys(fingersOf(line, table, NaN)),
  ]);
  const columns = new Map<string, string | undefined>();
  const notes: QAWarning[] = [];
  const note = (column: string, message: string): void =>
    void notes.push({
      rule: 'sheet-passthrough',
      severity: 'warning',
      message,
      symbol: column,
    });
  for (const column of passthroughKeys(table.grid)) {
    const name = passthroughName(column);
    const why =
      name === column
        ? used.has(name)
          ? `the sheet already defines "${column}"`
          : undefined
        : engineNameReason(column);
    const to = name === column && why !== undefined ? affixedColumn(column) : name;
    if (why === undefined) columns.set(name, name);
    else if (!used.has(to)) {
      columns.set(name, to);
      const read = joinProvide(line.name, to);
      note(
        column,
        `the table's "${column}" column is read as "${read}": ${why}, which keeps its meaning`,
      );
    } else {
      columns.set(name, undefined);
      const both =
        name === column
          ? `the sheet already defines both "${column}" and "${to}"`
          : `${why}, and the sheet already defines "${to}"`;
      note(
        column,
        `the table's "${column}" column is not read: ${both} — rename the column in the export ` +
          `to read it`,
      );
    }
  }
  return { gives, columns, notes };
}
