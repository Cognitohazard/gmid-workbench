// Evaluate a design sheet and the tree it composes. One evaluation seeds the params, evaluates
// the blocks, sizes the device (sizeDevice), then evaluates the equations in document order and
// each check into a signed-margin result. Solved params are found around that by one-unknown
// searches inside their stated ranges (search, settle, solveNode), and a declared operating range
// re-evaluates the sized design at each end. Reuses the expression engine (compileExpr), the
// bind-any-2 sizing and the constant scope verbatim, and solves no circuit: a declared netlist is
// checked against the finished result (nodes.ts) and never feeds back into it. Pure,
// deterministic, never throws. Zero DOM.

import { LookupRangeError, SizingQuantityError } from '../types';
import type { AxisGap, DeviceTable, OutsideTable, QAWarning, Scope, Value } from '../types';
import {
  bindLinesByPolarity,
  polarityBindingNote,
  processOf,
  type ChannelLookup,
} from './polarity';
import { CONSTANTS } from '../constants';
import { compileExpr, fallbackMessage, metaScalars, noiseSource, tableFallbacks } from '../derive';
import {
  AXIS_DEFAULT_BIAS,
  BASE_QUANTITIES,
  DERIVED_QUANTITIES,
  affixedColumn,
  engineNameReason,
  passthroughKeys,
  passthroughName,
} from '../namespace';
import { additiveCoefficient, createEngine, scalarScope, syntaxAt } from '../expr';
import { BINDABLE, bindProblem, sizeDevice, type SizeQuery, type SizeResult } from '../device';
import { fixTable } from '../series';
import { offHull } from '../grid';
import { diodeGrid } from '../read';
import {
  CHECK_OPS,
  BIAS_AXES,
  MAX_BLOCK_DEPTH,
  outsideIn,
  OWN_DEVICE,
  PATH_SEP,
  imposedIn,
  childPath,
  solvedValuesIn,
  causeInParent,
  engineSolved,
  finds,
  holds,
  isHardCheck,
  joinProvide,
  constraintIssue,
  constrained,
  deviceName,
  selectorText,
  signText,
  type SelectorSource,
  statesDrain,
  engineChecks,
  prefixBlockPath,
  prefixBlockWarning,
  REGION_CHECK_ID,
  regionRequirement,
  lastSolveFailure,
  isConstantName,
  namesOf,
  DEVICE_NAMES,
  ranged,
  failedParams,
  type Unsearched,
  solveFailedIn,
  unfoundIn,
  declarationWhy,
  solvedRelation,
  PROVIDE_SEP,
  unitOfSides,
  stands,
  splitProvide,
  unfinishedBecause,
  withFound,
  withParams,
  rangePoints,
  SIMPLIFICATION_NAMES,
  firstSimplification,
  type SimplificationCost,
  type StartRefusal,
  type SimplificationName,
  type SimplificationRead,
  type SimplifiedReport,
  type SolveFailure,
  type SolveRange,
} from './types';
import {
  assumedLevelRefusal,
  idealBiasWarnings,
  cornerCheckDoc,
  type SizedHardware,
} from './coverage';
import {
  sameStructure,
  searchOrderOfLines,
  structureOf,
  structureOfLines,
  structureOrigin,
  type StructureReport,
} from './structure';
import {
  STRUCTURE,
  readingSolved,
  structureGate,
  type StructureGate,
  type StructureFinding,
} from './gate';
import { relationDirection, type ProofDirection, type ProofLevel, type ProofReason } from './proof';
import { shownWay, type Shown } from './direction';
import {
  dcInputs,
  duplicateNames,
  openRanges,
  netlistRefused,
  notReadByItsRelation,
  notReadMessage,
  paramsOfTree,
  devicesReadBy,
  spelled,
  type OpenRanges,
} from './validate';
import { DEFAULT_SETTINGS, settingsFrom, type Settings } from './settings';
import {
  hasDesign,
  noSolutionCause,
  type Cause,
  type SizedVerdict,
  type Item,
  type Verdict,
  type ItemRef,
  type NotReadData,
  type UnresolvedDevice,
  type RelationField,
  type SearchData,
  type SearchEnd,
  type UnevaluableAt,
  type UnevaluablePoint,
  type WithheldOn,
  withSet,
} from './states';
import {
  causeMessage,
  gapsMessage,
  noTableMessage,
  outsideMessage,
  refusedIn,
  stepsOf,
  structureMessage,
} from './describe';
import { quantityText, rangeText, sideText } from './quantity';
import { failOn, solveFailureOf } from './derived';
import {
  blockLists,
  advisoryValues,
  designVerdict,
  endVerdict,
  itemsOf,
  notCalculated,
  resolveWithheld,
  standingFindings,
  withReasons,
  searchItems,
  structureCause,
  under,
  withFindings,
  withStatements,
} from './items';
import { noNumberIn, type NoNumber } from './nonumber';
import {
  balancedBy,
  belowOf,
  blockWires,
  formatOf,
  isLine,
  linesOf,
  membersOf,
  namesProvided,
  ownLine,
  placeOf,
  writtenOf,
  type LinedSheet,
  type Member,
  type Place,
  type TransistorLine,
} from './lines';
import {
  flattened,
  formatProblems,
  linearValue,
  readsParentSelector,
  solvedWiring,
  STANDALONE,
  statedTwice,
  unwalkedReport,
  selectorSources,
  withNodes,
  withoutWalk,
  type SolvedWire,
  type SolvedWiring,
  type WiringMode,
} from './nodes';
import type {
  SizingReport,
  CheckOp,
  CheckResult,
  CheckStatus,
  SheetBlockReport,
  SheetDoc,
  RangePoint,
  CornerKey,
  RangeEndReport,
  PointOutcome,
  PointState,
  SheetResult,
  SheetVar,
} from './types';

/** How a caller names a device binding in a sentence: the binding as a sheet stores it, in, and
 *  the name the caller shows a reader for it, out. A binding is whatever the caller writes into a
 *  sheet (an app may store an identity key no reader should meet); without a namer, a sentence
 *  quotes the binding as stored. */
export type BindingNamer = (binding: string) => string;

/** Resolve a device id to its lookup table (for a block that names its own device).
 *  Absent ⇒ children inherit the parent's table. The resolver may also say how to name a binding
 *  in a sentence (`nameOf`), for the one sentence the engine writes about a binding it could not
 *  resolve; a plain function is a resolver without one. */
export type DeviceResolver = ((id: string) => DeviceTable | undefined) & {
  readonly nameOf?: BindingNamer;
  /** Why a binding gives no table (see UnresolvedDevice); without it, the device is taken as not
   *  loaded. */
  readonly whyNot?: (binding: string) => UnresolvedDevice;
  /** Where the caller gives the sheet no table of its own device, why (see UnresolvedDevice): the
   *  sizing then names that device and the fix, rather than that there is no device. */
  readonly ownDevice?: { readonly name: string; readonly problem: UnresolvedDevice };
  /** The binding of each loaded device of a channel type, of the process the run is about: what a
   *  block that declares its type and names no device is bound by (bindLinesByPolarity). */
  readonly byPolarity?: (polarity: 'n' | 'p', process: string) => readonly string[];
};

/** A resolver as bindLinesByPolarity reads it: a binding's type is its table's. */
export const channelLookup = (
  resolve: DeviceResolver | undefined,
  table: DeviceTable | undefined,
): ChannelLookup => ({
  ...(resolve?.byPolarity && table
    ? {
        byPolarity: (p: 'n' | 'p') => resolve.byPolarity!(p, processOf(table)),
        process: processOf(table),
      }
    : {}),
  ...(resolve?.nameOf ? { nameOf: resolve.nameOf } : {}),
  polarityOf: (b) => resolve?.(b)?.meta.polarity?.device,
});

/** A check passing by a smaller relative margin than this reads as a near-miss (amber): the
 *  default of Settings.nearMiss, 5% of the bound. */
export const AMBER_BAND = DEFAULT_SETTINGS.nearMiss;

/** Floor for the relative-margin denominator so a zero bound cannot divide by zero. */
const TINY = 1e-300;

export { MARGIN_PCT_CAP } from './quantity';

/** Swallow diagnostics for a probe that is re-evaluated many times — the caller reports
 *  once, with its own message, instead of once per probe. */
const NO_WARN = (): void => {};

/**
 * Margins within this relative distance of zero snap to exactly 0. Two mechanisms park a
 * check ON its own boundary by construction: a spec set by its own givens (given
 * gm = 2π·GBW·CL, then check GBW >= GBW_target) lands within floating-point rounding, and
 * a range end lands CM_in within the constraint's landing tolerance of the very range end
 * the check compares it against (at most Settings.solveTolRel x the stated range's span, stretched
 * by the relation's slope — microvolts on a volt-scale node, ~1e-6 relative). Without the snap
 * either verdict is a coin flip. 1e-5 covers the constraint case with margin while staying two
 * orders below the ~0.05% the sizer resolves between table points — a check "failing" by
 * less than the data can distinguish is not failing, it is sitting on the boundary,
 * and the snap reads it as the deterministic near-miss (amber) that it is.
 */
export const MARGIN_SNAP_REL = 1e-5;

/** How far a diode-connected device's drain voltage may sit from its gate voltage, relative to
 *  the gate voltage, before the difference is the table's hull rather than interpolation. */
const HULL_SNAP = 1e-6;

/** How far a stated bias may sit from the one value a table was taken at and still be that
 *  value: float rounding at volt scale, the allowance a swept axis's ends are read with. */
const HULL_SNAP_V = 1e-9;

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The scope one sheet's expressions read. `named` holds the names the sheet declares that are also
 *  a constant's: such a name is the sheet's, so where it has no number, what reads it has none
 *  either, and never reads the constant in its place. */
interface SheetScope extends Scope {
  readonly named?: readonly string[];
}

const sheetScope = (doc: LinedSheet, values: Record<string, number>): SheetScope => {
  const named = [...doc.params, ...doc.equations].map((x) => x.name).filter(isConstantName);
  return Object.assign(scalarScope(values), named.length ? { named } : {});
};

/** An expression that is nothing but a decimal number — exactly the spellings `String` emits
 *  for a finite value, plus a leading sign. Deliberately narrower than `Number`, which also
 *  accepts hex, binary and `Infinity` literals the expression grammar need not share. */
const NUMERIC_LITERAL = /^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/**
 * Compile + evaluate one expression to a scalar against `scope`, or undefined when it
 * cannot resolve (parse error, an undeclared free name, an eval error, or — defensively
 * — an array result, which a scalar-only sheet scope never actually produces). Pushes a
 * warning for each failure. A finite-but-`Infinity`/`NaN` numeric result IS returned so
 * the caller can classify it (an equation drops it; a check side surfaces as `na`).
 */
function evalScalar(
  src: string,
  values: Record<string, number>,
  scope: Scope,
  warn: (w: QAWarning) => void,
  where: string,
): number | undefined {
  // A bare number is its own value: it compiles to itself and has no free names, so the whole
  // path below is a no-op for it. Worth short-circuiting because the fixed-hardware transformation
  // MINTS such sources (see coverage.ts numExpr), one per solved geometry per sample, and each
  // one is a permanent entry in the compile memo that can never be hit again. Anything the
  // pattern does not cover — a non-decimal spelling, a value that overflows to infinity — falls
  // through to the parser, which stays the authority on what the grammar accepts.
  if (NUMERIC_LITERAL.test(src)) {
    const lit = Number(src);
    if (Number.isFinite(lit)) return lit;
  }
  let compiled;
  try {
    compiled = compileExpr(src);
  } catch (e) {
    warn({
      rule: 'sheet-parse',
      severity: 'error',
      message: `${where}: ${msg(e)}`,
      location: where,
    });
    return undefined;
  }
  const { named } = scope as SheetScope;
  for (const n of named ? namesOf(src) : compiled.names) {
    if (
      !Object.prototype.hasOwnProperty.call(values, n) &&
      (!isConstantName(n) || named?.includes(n))
    ) {
      warn({
        rule: 'sheet-undeclared',
        severity: 'warning',
        message: `${where}: "${n}" is not defined`,
        location: where,
        symbol: n,
      });
      return undefined;
    }
  }
  let v: Value;
  try {
    v = compiled.eval(scope);
  } catch (e) {
    warn({
      rule: 'sheet-eval',
      severity: 'warning',
      message: `${where}: ${msg(e)}`,
      location: where,
    });
    return undefined;
  }
  if (v instanceof Float64Array) {
    // defensive — the sheet scope is scalar-only, so this never fires, but
    // the engine's Value type allows arrays, so we refuse one rather than mis-read it.
    warn({
      rule: 'sheet-array',
      severity: 'warning',
      message: `${where}: expression is array-valued, expected a scalar`,
      location: where,
    });
    return undefined;
  }
  return v;
}

/** evalScalar for a value that has to be a finite number: undefined for one that did not resolve,
 *  and for one that resolved to infinity or NaN, which the caller then refuses in its own words. */
function evalFinite(
  src: string,
  values: Record<string, number>,
  scope: Scope,
  warn: (w: QAWarning) => void,
  where: string,
): number | undefined {
  const v = evalScalar(src, values, scope, warn, where);
  return v !== undefined && Number.isFinite(v) ? v : undefined;
}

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
function diodeFolded(t: DeviceTable): { table: DeviceTable; clamped: boolean } {
  let fold = DIODE_FOLD.get(t);
  if (!fold) {
    const f = diodeGrid(t.grid);
    DIODE_FOLD.set(t, (fold = { table: { ...t, grid: f.grid }, clamped: f.clamped }));
  }
  return fold;
}

/**
 * One thing a device's givens use that its table does not sweep: the reason in words, and the
 * sweep a table would need to answer it.
 *
 * A table that sweeps an axis can be read anywhere along it. One that does not was taken at a
 * single point, and a device is sized on it only if that is the point its givens state:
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

/**
 * Collapse the table's bias axes (vds/vsb) to the operating point before sizing: a value
 * DECLARED in the givens wins; a live axis the givens do not declare takes the namespace
 * default when the table characterizes that point, and is reported as ASSUMED so the
 * coordinate is never silently invented; with neither, the axis stays live and sizing fails
 * with guidance. The drain voltage has no default and is never left out: givens that state
 * neither a `vds` nor a diode connection fail the sizing on any table (see statesDrain).
 * A value declared on an axis the table does not sweep is held against the one
 * point the table was taken at, and sized there or refused (see AxisGap); `lacking` arrives
 * holding what the caller already found missing, so one device is refused in one message. An
 * undeclared axis's default is held against that point too, and has to be declared where the
 * table was taken somewhere else.
 * Returns the sliced table, the applied coordinates, and which of them were assumed rather than
 * authored — all three reach the SizingReport.
 */
function applyStatedBias(
  line: TransistorLine,
  table: DeviceTable,
  values: Record<string, number>,
  scope: Scope,
  warn: (w: QAWarning) => void,
  lacking: AxisGap[],
  bySimplification = false,
):
  | {
      table: DeviceTable;
      bias: Record<string, number>;
      /** Each declared axis value as the givens state it, before any clamp to the table. */
      stated: Record<string, number>;
      assumed: string[];
      /** Declared bias values beyond what the table holds: the device is not sized on them. */
      outside: OutsideTable[];
      /** A diode connection folded the vds axis; `clamped` when the vgs sweep leaves the
       *  characterized vds range somewhere, so part of the diagonal reads the table's edge, and
       *  `range` that vds range. */
      diode?: { clamped: boolean; range: [number, number] };
    }
  | ({ error: string; from?: unknown } & Pick<
      SizingReport,
      'given' | 'needs' | 'unswept' | 'gaps'
    >) {
  let t = table;
  const bias: Record<string, number> = {};
  const stated: Record<string, number> = {};
  /** The axes the givens must state, with what the table holds on each. */
  const needs: AxisGap[] = [];
  const assumed: string[] = [];
  const outside: OutsideTable[] = [];
  let diode: { clamped: boolean; range: [number, number] } | undefined;
  // The slices are taken once every axis has been read (atBias), in the order they are found
  // here; slicing one bias axis leaves the others as they were, so each is read off `t` the same.
  const steps: [string, number][] = [];
  const slice = (axis: string, live: { values: ArrayLike<number> }, v: number): number => {
    const lo = live.values[0];
    const hi = live.values[live.values.length - 1];
    const applied = v < lo ? lo : v > hi ? hi : v;
    steps.push([axis, applied]);
    bias[axis] = applied;
    return applied;
  };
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
      // point lies there is known only once it is sized, and is said there (see runSizing).
      diode = {
        clamped: fold.clamped,
        range: [live.values[0], live.values[live.values.length - 1]],
      };
      t = fold.table;
    } else lacking.push({ axis: 'vds', diode: true, ...heldOn(t, 'vds') });
  }

  // Every sized device states its drain voltage, whatever its table holds: a table that sweeps
  // vds cannot be collapsed without one, and a table taken at one drain voltage, or with no vds
  // column, would size the device from whatever point it happens to hold. So the omission is the
  // author's to fix on all three, and `vds` is asked for like any other axis left to declare.
  const drain = !statesDrain({ vds: line.states.vds?.expr, diode: line.diode });

  for (const axis of BIAS_AXES) {
    // The connection already fixed it — or nothing states it, which is said below.
    if (axis === 'vds' && (line.diode === true || drain)) continue;
    const live = t.grid.axes.find((a) => a.name === axis && a.values.length > 1);
    const declared = line.states[axis]?.expr;
    if (declared !== undefined) {
      const v = evalFinite(declared, values, scope, warn, `given ${axis}`);
      if (v === undefined)
        return {
          error: `given ${axis} did not resolve to a finite number`,
          given: axis,
          from: declared,
        };
      stated[axis] = v;
      if (!live) {
        // Nothing to slice: the table was taken at one point on this axis. Where the given
        // states that point there is nothing to do and nothing to say; anywhere else the device
        // is refused, because the table as it stands would answer for a different bias.
        const refused = unsweptGiven(t, axis, v);
        if (refused) lacking.push(refused);
        continue;
      }
      // sliceGrid clamps to the hull, so a value past it would be read at the table's edge: the
      // device is not sized there at all (runSizing refuses it on `outside`). Beyond float
      // rounding only: an expression landing a few ULP outside the axis reads the end node it
      // was aiming at, which is no read beyond the table.
      slice(axis, live, v);
      if (offHull(live.values, v))
        outside.push({
          device: OWN_DEVICE,
          quantity: axis,
          asked: v,
          held: [live.values[0], live.values[live.values.length - 1]],
        });
    } else if (live) {
      // Undeclared, but the table has this axis live. An axis the namespace gives a safe default
      // (vsb = 0, body-grounded) takes it — but ONLY when the table characterizes that point: if
      // the default is outside the swept range, it is not honest (slice would silently clamp to the
      // nearest slice), so fail closed like vds and make the author pin a real value.
      const def = AXIS_DEFAULT_BIAS.get(axis);
      const lo = live.values[0];
      const hi = live.values[live.values.length - 1];
      if (def !== undefined && lo <= def && def <= hi) {
        slice(axis, live, def);
        // Assumed, not authored — reported rather than warned; see SizingReport.assumed.
        assumed.push(axis);
      } else needs.push({ axis, held: [lo, hi] });
    } else {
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
      const own = t.grid.axes.find((a) => a.name === axis);
      const def = AXIS_DEFAULT_BIAS.get(axis);
      if (def === undefined) continue;
      if (own && !takenAt(axis, own.values[0], def)) {
        needs.push({ axis, ...heldOn(t, axis) });
      } else {
        bias[axis] = own ? own.values[0] : def;
        assumed.push(axis);
      }
    }
  }
  return (
    biasRefusal(lacking, drain ? [{ axis: 'vds' }, ...needs] : needs, bySimplification) ?? {
      table: atBias(t, steps),
      bias,
      stated,
      assumed,
      outside,
      ...(diode ? { diode } : {}),
    }
  );
}

/**
 * Why a device's operating point cannot be placed on its table, once every axis has been read:
 * what the table lacks (`lacking`), and what the givens must state (`needs`): the drain voltage they
 * leave out (see statesDrain), and any other axis left to declare. Undefined when nothing stands
 * in the way.
 */
function biasRefusal(
  lacking: readonly AxisGap[],
  needs: readonly AxisGap[],
  bySimplification: boolean,
): { error: string; needs?: string[]; unswept?: string[]; gaps: AxisGap[] } | undefined {
  // What the table lacks comes first: no declaration the author could add would make it answer.
  // An axis that still needs declaring rides along as data, so the fix for it stays on offer.
  const gaps = [...(lacking.length ? lacking : needs)];
  if (!gaps.length) return undefined;
  return {
    error: gapsMessage(gaps, lacking.length > 0, bySimplification),
    gaps,
    ...(lacking.length ? { unswept: lacking.map((g) => g.axis) } : {}),
    ...(needs.length ? { needs: needs.map((g) => g.axis) } : {}),
  };
}

/** Where a sized device sits relative to its saturation edge: the drain-source voltage its givens
 *  state (signed, in the table's axis convention) and the sizing's own vdsat. Either is absent
 *  when the sizing has none to give — no vdsat column, a device that did not size. */
interface RegionPoint {
  vds?: number;
  vdsat?: number;
}

/**
 * Put a sizing's operating point in scope: gm/gm_id/id/W/vgs/vstar/cgg/vnth_m/… and every
 * pass-through column the table carries (`passthrough`, as the sizing reports them), which is how
 * a sheet reads a quantity the format has no name for. Returns the names the pass-through columns
 * were put in scope under.
 *
 * A pass-through column never replaces a name the sheet already means something by, and is never
 * replaced by one: an expression constant or a scalar the sizing writes (the sizing already reports
 * such a column under its affixed name, see passthroughName), a param, a child's provide, or an
 * equation (`equations`, which are written after the sizing). Otherwise a column called `k` would
 * replace Boltzmann's constant in every equation after the sizing, on this table and no other.
 * Such a column is read under its affixed name, `table__<column>`, and a warning names it, so the
 * sheet's meaning of the name stands and the column stays readable. Only where the affixed name is
 * taken as well is the column left out of scope, with a warning saying so. Namespace quantities are
 * always put in scope: they are how the sheet reads its device.
 */
function mergeSized(
  values: Record<string, number>,
  quantities: Record<string, number>,
  passthrough: readonly string[],
  table: DeviceTable,
  equations: ReadonlySet<string>,
  warn: (w: QAWarning) => void,
): string[] {
  if (!passthrough.length) {
    Object.assign(values, quantities);
    return [];
  }
  // The names are judged before anything is written: a quantity's key is unique, so none written
  // here could take one of them.
  const used = (n: string): boolean =>
    Object.prototype.hasOwnProperty.call(values, n) || equations.has(n);
  const columnOf = new Map(passthroughKeys(table.grid).map((c) => [passthroughName(c), c]));
  /** Each pass-through name the sizing reports, and the name it is put in scope under (undefined:
   *  left out). */
  const target = new Map<string, string | undefined>();
  const note = (column: string, message: string): void =>
    warn({
      rule: 'sheet-passthrough',
      severity: 'warning',
      message,
      location: 'givens',
      symbol: column,
    });
  for (const name of passthrough) {
    const column = columnOf.get(name) ?? name;
    const why =
      name === column
        ? used(name)
          ? `the sheet already defines "${column}"`
          : undefined
        : engineNameReason(column);
    const to = name === column && why !== undefined ? affixedColumn(column) : name;
    if (why === undefined) target.set(name, name);
    else if (!used(to)) {
      target.set(name, to);
      note(
        column,
        `the table's "${column}" column is read as "${to}": ${why}, which keeps its meaning`,
      );
    } else {
      target.set(name, undefined);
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
  for (const [key, v] of Object.entries(quantities)) {
    if (!target.has(key)) values[key] = v;
    else {
      const to = target.get(key);
      if (to !== undefined) values[to] = v;
    }
  }
  return [...target.values()].filter((n): n is string => n !== undefined);
}

/** Where a line is sized. */
interface SizingPlace {
  table: DeviceTable | undefined;
  /** The scope of the sheet that holds the line, which its statements read, and its record. */
  scope: Scope;
  values: Readonly<Record<string, number>>;
  /** The record that takes the operating point: `values` for the sheet's own transistor. */
  into: Record<string, number>;
  /** The names that `into` has no number for, each with its cause. */
  withheld: Withheld;
  /** The names of the equations that are written to `into` after the sizing. */
  equations: ReadonlySet<string>;
  warn: (w: QAWarning) => void;
}

/** One transistor as sized: its report, and the point its region check reads. */
interface Sized {
  report: SizingReport;
  point: RegionPoint;
}

/**
 * Size one transistor from its line: the one path for the sheet's own and for each named one. On the
 * simplified circuit it is read as the declaration covering it says. A transistor that did not size
 * because a statement read a withheld name publishes nothing, and what reads its quantities follows
 * from the same block. One read beyond its table is its own failure, and what reads it follows from
 * the transistor.
 */
function sizeLine(
  line: TransistorLine,
  at: SizingPlace,
  { covered, perturb, resolveDevice }: Pick<NodeRef, 'covered' | 'perturb' | 'resolveDevice'>,
): Sized {
  const { into, withheld } = at;
  const { cause, ...sized } = runSizing(
    simplifiedLine(line, covered),
    at,
    perturb?.device === OWN_DEVICE ? { key: perturb.key, factor: perturb.factor } : undefined,
    covered?.vds === 'own-gate' && line.diode !== true,
    at.table ? undefined : resolveDevice?.ownDevice,
  );
  // The sizing writes its quantities under their own names. A param of that name with no value
  // keeps none.
  for (const n of withheld.keys()) delete into[n];
  const from = sized.report.outside?.length ? OWN_DEVICE : cause;
  if (!sized.report.ok && from !== undefined)
    for (const n of DEVICE_NAMES) if (!(n in into)) withheld.set(n, from);
  return sized;
}

/** Resolve the statements, call sizeDevice, and merge its operating point into `into` (through
 *  mergeSized, so a pass-through column never shadows a name the sheet uses, `equations` among
 *  them). Returns the report and the point the region check reads, taken from the statements and the
 *  sizing rather than from `into`, where a param or equation of the same name could stand in for
 *  them — empty where the device did not size. `cause` is the block that a statement with no number
 *  follows from. */
function runSizing(
  line: TransistorLine,
  { table, scope, values, into, withheld, equations, warn }: SizingPlace,
  perturb?: SizeQuery['perturb'],
  /** The device is read on its diode diagonal because a declared simplification says so, not
   *  because it is diode-connected (see simplifiedLine). */
  bySimplification = false,
  /** Why there is no table, where the caller said (DeviceResolver.ownDevice). */
  unresolved?: SizingReport['unresolved'],
): Sized & { cause?: string } {
  const { states } = line;
  // Every sizing failure surfaces an error warning AND an ok:false report, so the feasibility
  // aggregate fails closed no matter which path failed (no silent unsized "feasible" design). A
  // given that did not resolve because it read a name a block withheld follows from that block,
  // and says so (`from`, the given's source).
  const fail = (
    error: string,
    why: Pick<
      SizingReport,
      'needs' | 'outside' | 'unswept' | 'gaps' | 'notPositive' | 'unresolved' | 'given'
    > = {},
    from?: unknown,
  ): Sized & { cause?: string } => {
    const cause = from === undefined ? undefined : causeIn(withheld, from, values);
    warn({
      rule: 'sheet-givens',
      severity: 'error',
      message: error,
      location: 'givens',
      ...(cause !== undefined ? { cause } : {}),
    });
    const report: SizingReport = {
      ok: false,
      W: NaN,
      L: NaN,
      vgs: NaN,
      id: NaN,
      error,
      ...(why.needs?.length ? { needs: why.needs } : {}),
      ...(why.outside?.length ? { outside: why.outside } : {}),
      ...(why.unswept?.length ? { unswept: why.unswept } : {}),
      ...(why.gaps?.length ? { gaps: why.gaps } : {}),
      ...(why.notPositive ? { notPositive: why.notPositive } : {}),
      ...(why.unresolved ? { unresolved: why.unresolved } : {}),
      ...(why.given ? { given: why.given } : {}),
    };
    return { report, point: {}, ...(cause !== undefined ? { cause } : {}) };
  };
  // A device the givens read beyond its table is not sized: one error naming each read, generated
  // from its record, and the records themselves on the report (SizingReport.outside).
  const beyond = (outside: readonly OutsideTable[]): Sized =>
    fail(outside.map(outsideMessage).join(' '), {
      outside: outside.map((r) => ({ ...r, device: OWN_DEVICE })),
    });

  if (!table)
    return unresolved
      ? fail(noTableMessage(undefined, unresolved), { unresolved })
      : fail('no device to size against');

  const supplied = BINDABLE.filter((k) => states[k] !== undefined);
  const problem = bindProblem(supplied);
  if (problem) return fail(`givens ${problem}`);

  const length = states.L?.expr as string;
  const L = evalFinite(length, values, scope, warn, 'given L');
  if (L === undefined)
    return fail('given L did not resolve to a finite number', { given: 'L' }, length);

  // A table taken at ONE length says which: a device is sized on it at that length and refused
  // at any other, like a bias on an axis the table does not sweep (see AxisGap). A table with no
  // length axis at all records no length anywhere, so there is nothing to hold the given against;
  // the lookup refuses that table in its own words below.
  const lacking: AxisGap[] = [];
  const lAxis = table.grid.axes.find((a) => a.name === 'l');
  if (lAxis?.values.length === 1) {
    const refused = unsweptGiven(table, 'l', L);
    if (refused) lacking.push(refused);
  }

  const sliced = applyStatedBias(line, table, values, scope, warn, lacking, bySimplification);
  if ('error' in sliced) {
    const refused = fail(sliced.error, sliced, sliced.from);
    if (bySimplification && sliced.unswept?.includes('vds')) refused.report.bySimplification = true;
    return refused;
  }

  // A length beyond the ones the table holds, or a stated bias beyond its sweep, is a read beyond
  // the table: refused before anything is sized on the table's edge.
  const outside: OutsideTable[] = [];
  if (lAxis && lAxis.values.length > 1 && offHull(lAxis.values, L))
    outside.push({
      device: OWN_DEVICE,
      quantity: 'l',
      asked: L,
      held: [lAxis.values[0], lAxis.values[lAxis.values.length - 1]],
    });
  outside.push(...sliced.outside);
  if (outside.length) return beyond(outside);

  const q: SizeQuery = {
    table: sliced.table,
    L,
    ...(perturb ? { perturb } : {}),
  };
  for (const k of supplied) {
    const stated = states[k]?.expr as string;
    const v = evalFinite(stated, values, scope, warn, `given ${k}`);
    if (v === undefined)
      return fail(`given ${k} did not resolve to a finite number`, { given: k }, stated);
    q[k] = v;
  }

  let res: SizeResult;
  try {
    res = sizeDevice(q);
  } catch (e) {
    // A target the inverse lookup cannot reach on this slice — a gm/ID past the ceiling, a
    // current or transconductance the density sweep does not hold at this width — is a read
    // beyond the table like any other: the record of what was asked and what the slice reaches.
    if (e instanceof LookupRangeError)
      return beyond([
        { device: OWN_DEVICE, quantity: e.key, asked: e.target, held: [e.min, e.max] },
      ]);
    let m = msg(e);
    // The lookup's "extra non-degenerate axis" error is accurate but not actionable in
    // sheet vocabulary — point the author at the fix.
    if (m.includes('non-degenerate axis'))
      m += ' — declare the operating point in the givens to collapse the axis';
    return fail(
      `sizing failed: ${m}`,
      e instanceof SizingQuantityError
        ? { notPositive: { quantity: e.quantity, value: e.value } }
        : {},
    );
  }
  // A gate voltage the givens bind past the table's vgs sweep is read at its edge by the sizer,
  // which says so (SizeResult.outside); the sheet does not keep such a sizing.
  if (res.outside.length) return beyond(res.outside);
  // A diode connection is read on the vds = vgs diagonal. Where the gate voltage this device
  // landed on lies past the characterized vds range, the fold read the table's edge instead: the
  // folded table's own `vds` column says which drain voltage the point was taken at. Judged for
  // this device's point alone — a table whose vgs sweep merely starts below its first vds value
  // says nothing about a diode that settles well inside the range.
  const vdsRead = res.quantities.vds;
  if (
    sliced.diode?.clamped &&
    Number.isFinite(vdsRead) &&
    Math.abs(vdsRead - res.vgs) > HULL_SNAP * Math.max(1, Math.abs(res.vgs))
  )
    return beyond([
      { device: OWN_DEVICE, quantity: 'vds', asked: res.vgs, held: sliced.diode.range },
    ]);

  const read = mergeSized(into, res.quantities, res.passthrough, table, equations, warn);
  // Not in the quantities bag; named in SIZING_SCALARS, which tells validation they are written.
  into.ceiling = res.ceiling;
  into.feasible = res.feasible ? 1 : 0;
  // Surface the sizer's own engineering notes as advisory sheet warnings — same pattern children
  // use at evalBlocks. The notes about fallback forms are a fact about the table, like `noise`, so
  // they are carried beside it on the report instead, once per device rather than once per
  // warning list.
  // So are the readout figures it could not compute, which a sheet reads only where it names them.
  const fellBack = new Set([...res.fallbacks.map(fallbackMessage), ...res.unavailable]);
  for (const m of res.warnings) {
    if (fellBack.has(m)) continue;
    warn({ rule: 'sheet-givens', severity: 'warning', message: m, location: 'givens' });
  }
  const report: SizingReport = {
    ok: true,
    W: res.W,
    L,
    W0: res.quantities.w0,
    vgs: res.vgs,
    id: res.id,
    noise: noiseSource(table.grid),
  };
  if (res.fallbacks.length) report.fallbacks = res.fallbacks;
  if (res.perturbed) report.perturbed = res.perturbed;
  if (read.length) report.passthrough = read;
  if (Object.keys(sliced.bias).length) report.bias = sliced.bias;
  // The drain voltage the region check compares: the one the givens STATE, which the table holds
  // (a stated drain voltage it does not hold was refused above). On a diode diagonal the folded
  // table's own column is the drain voltage.
  const point: RegionPoint = {
    vds: sliced.stated.vds ?? (sliced.diode ? res.quantities.vds : undefined),
    vdsat: res.quantities.vdsat,
  };
  if (sliced.assumed.length) report.assumed = sliced.assumed;
  return { report, point };
}

/** Evaluate one check's two sides and classify into a signed-margin CheckResult; `nearMiss` is
 *  the margin below which a pass reads amber (Settings.nearMiss). */
function evalCheck(
  check: SheetDoc['checks'][number],
  values: Record<string, number>,
  scope: Scope,
  warn: (w: QAWarning) => void,
  nearMiss: number,
): CheckResult {
  const text = `${check.lhs} ${check.op} ${check.rhs}`;
  const lhs = evalScalar(check.lhs, values, scope, warn, `check "${check.id}" lhs`);
  const rhs = evalScalar(check.rhs, values, scope, warn, `check "${check.id}" rhs`);
  const said = { id: check.id, kind: check.kind, op: check.op, text };
  // A comparison the engine does not know has no meaning to judge the two sides by.
  if (!CHECK_OPS.has(check.op))
    return {
      ...classify(said, undefined, undefined, nearMiss),
      lhsValue: lhs ?? NaN,
      rhsValue: rhs ?? NaN,
    };
  return classify(said, lhs, rhs, nearMiss, check.tolPct);
}

/** A check's two sides, already evaluated, as a signed-margin CheckResult — the one reading of a
 *  comparison that authored checks and the engine's own region check share. A pass by a relative
 *  margin under `nearMiss` reads amber. */
function classify(
  check: Pick<CheckResult, 'id' | 'kind' | 'op' | 'text' | 'byDefault' | 'region'>,
  lhs: number | undefined,
  rhs: number | undefined,
  nearMiss: number,
  tolPct?: number,
): CheckResult {
  const lhsValue = lhs ?? NaN;
  const rhsValue = rhs ?? NaN;
  const base = { ...check, lhsValue, rhsValue };

  if (lhs === undefined || rhs === undefined || !Number.isFinite(lhs) || !Number.isFinite(rhs)) {
    return {
      ...base,
      margin: NaN,
      marginPct: NaN,
      rawMargin: NaN,
      status: 'na',
      detail: 'a side did not resolve to a finite number',
    };
  }

  let margin: number;
  if (check.op === '>=') margin = lhs - rhs;
  else if (check.op === '<=') margin = rhs - lhs;
  else {
    // '==' : the SIGNED distance INSIDE the tolerance band (≥ 0 ⟺ within tolerance ⟺ pass), so
    // the zero line is the real pass/fail boundary on the chart and in the margin column, exactly
    // like '>='/'<='. tolPct is relative to |rhs|, so it is inert when rhs is 0 (exact match only).
    margin = ((tolPct ?? 0) / 100) * Math.abs(rhs) - Math.abs(lhs - rhs);
  }
  // The operands are finite (guarded above) but the margin itself may not be — a
  // non-finite tolPct poisons the '==' arithmetic, and NaN compares false against 0,
  // which would read as a silent pass. A margin that did not compute is `na`, never pass.
  if (!Number.isFinite(margin)) {
    return {
      ...base,
      margin: NaN,
      marginPct: NaN,
      rawMargin: NaN,
      status: 'na',
      detail: 'margin did not compute to a finite number (check tolPct)',
    };
  }
  // Kept before the snap: the verdict wants the snapped value, a DERIVATIVE wants the honest
  // one (see CheckResult.rawMargin).
  const rawMargin = margin;
  // see MARGIN_SNAP_REL — a spec set by its own givens must not coin-flip on FP noise
  const snapped =
    margin !== 0 && Math.abs(margin) <= MARGIN_SNAP_REL * Math.max(Math.abs(lhs), Math.abs(rhs));
  if (snapped) margin = 0;
  const marginPct = margin / Math.max(Math.abs(rhs), TINY);

  let status: CheckStatus;
  if (margin < 0) status = 'fail';
  else if (snapped)
    // A SNAPPED zero always reads amber, whatever the operator: the check is sitting on
    // its boundary by construction, and for '==' the alternative would be worse than a
    // coin flip — a margin just OUTSIDE the tolerance band silently reading full pass.
    status = 'amber';
  else if (check.op === '==')
    status = 'pass'; // '==' is pass/fail only — no near-miss (amber) band
  else status = marginPct < nearMiss ? 'amber' : 'pass';
  return { ...base, margin, marginPct, rawMargin, status };
}

/**
 * The check of a device's region requirement (see regionRequirement): `abs(vds) >= vdsat` in
 * saturation, `abs(vds) <= vdsat` in triode, with the stated drain voltage and the sizing's vdsat.
 * A physical check like any authored one, so it gates feasibility, sweeps and compliance the same
 * way. Everything that leaves it without two numbers — no vdsat column, a device that did not
 * size, a region the validator refuses — reads `na`, which a hard check fails closed on.
 *
 * The magnitude is compared only where the stated voltage points the way the table's own vds axis
 * does. One of the other sign is a device with its drain and source the other way round: the
 * table characterizes no such point (the sizing reads it at the axis's edge, with a warning), and
 * its magnitude clearing vdsat says nothing about saturation, so the check fails, in either
 * region, with the reason.
 */
function regionCheck(
  line: TransistorLine,
  { report: sizing, point }: Partial<Sized>,
  nearMiss: number,
): CheckResult {
  const required = regionRequirement(line);
  const region = required?.region;
  const op: CheckOp = region === 'triode' ? '<=' : '>=';
  const check = {
    id: REGION_CHECK_ID,
    kind: 'physical' as const,
    op,
    text: `abs(vds) ${op} vdsat`,
    ...(required?.byDefault ? { byDefault: true as const } : {}),
    ...(region === 'saturation' || region === 'triode' ? { region } : {}),
  };
  // `vds` is the drain-source voltage where the check has one, so that the result shows which of
  // its two sides is missing.
  const na = (detail: string, vds?: number): CheckResult => ({
    ...classify(check, vds, undefined, nearMiss),
    detail,
  });
  if (region !== 'saturation' && region !== 'triode')
    return na(`region "${String(region)}" is neither saturation nor triode`);
  if (line.diode === true)
    return na('a diode connection ties vds to vgs, so it declares no region');
  if (!sizing?.ok) return na('the device was not sized');
  if (point?.vds === undefined || !Number.isFinite(point.vds))
    return na('the drain-source voltage the givens state is not known');
  if (point.vdsat === undefined || !Number.isFinite(point.vdsat))
    return na('the table has no vdsat column', Math.abs(point.vds));
  // A stated drain voltage the table does not hold — beyond its sweep, or pointing against its vds
  // axis (a reversed device, drain and source the other way round) — never gets here: the device
  // is not sized on it (SizingReport.outside).
  return classify(check, Math.abs(point.vds), point.vdsat, nearMiss);
}

/**
 * What one node of a tree could not compute because a composed block's outputs were withheld — the
 * block did not settle, or was not evaluated — by name, each with the path of the block it traces
 * back to (QAWarning.cause). A child's provided names (`bias__W`) enter it where the child's
 * outputs are withheld, and an equation that read one enters it in turn, so a check two steps
 * downstream still names the block. An expression that fails because it reads one of these is a
 * consequence of that block, not a finding of its own.
 */
type Withheld = Map<string, string>;

/** The block a failure to evaluate `src` against `values` traces back to: where every name it reads
 *  that is not defined there was withheld, the block the first of them was withheld for. A name
 *  missing for any other reason — a misspelling — is a finding of its own, and so is `src`'s
 *  failure. */
function causeIn(
  withheld: ReadonlyMap<string, string>,
  src: unknown,
  values: Readonly<Record<string, number>>,
): string | undefined {
  if (!withheld.size) return undefined;
  let cause: string | undefined;
  for (const n of namesOf(src)) {
    if (Object.prototype.hasOwnProperty.call(values, n)) continue;
    // A sheet name withheld is read before a constant of the same name, as the evaluator reads it.
    const from = withheld.get(n);
    if (from === undefined) {
      if (isConstantName(n)) continue;
      return undefined;
    }
    cause ??= from;
  }
  return cause;
}

/** A result that stands for a block that was not evaluated: nothing sized, nothing checked. */
const NOT_EVALUATED: SheetResult = { values: {}, checks: [], feasible: false, warnings: [] };

/**
 * The params of a block, or the entries of a transistor line, with their values overridden by
 * expressions evaluated in the PARENT scope as built so far: parent params, constants, and the
 * provides of EARLIER siblings (children evaluate in document order — the ratified idiom for a
 * later block carrying a value an earlier block derived, e.g. giving a spec exactly on the input
 * device and feeding the derived current to the branch blocks). Children run before the parent's
 * own sizing, so they never see the parent's sized device (that reverse coupling stays deferred),
 * and a forward sibling reference fails closed as undeclared.
 *
 * Fail-closed: a declared override is the parent EXPLICITLY supplying a value, so one that
 * cannot resolve to a finite number must NOT silently fall back to the child's embedded
 * default — that would size a different design than the author wired and could still read
 * feasible. A failed override raises an error (blocking feasibility) and returns ok:false,
 * and the caller then does not evaluate the child at all: sized on its own default it would report
 * a design nobody wired, and its findings would read as findings about this one.
 *
 * An override that failed because it read a name a sibling withheld (see Withheld) follows from
 * that sibling, and says so (`cause`). Where every failed override does, so does the child: its
 * outputs are withheld with the same cause. One that failed on its own makes this block the cause.
 */
function applyBlockParams(
  block: Member,
  params: readonly SheetVar[],
  parentValues: Record<string, number>,
  parentScope: Scope,
  warn: (w: QAWarning) => void,
  withheld: ReadonlyMap<string, string>,
  parent: LinedSheet,
): { params: readonly SheetVar[]; ok: boolean; cause?: string } & OverrideRead {
  const read: OverrideRead = { unresolved: [], unknownKeys: [], undeclared: [], sources: [] };
  if (!block.params) return { params, ok: true, ...read };
  /** The child's params whose value from the parent gave no number. */
  const unresolved = read.unresolved;
  const childParams = new Map(params.map((p) => [p.name, p]));
  const overrides: Record<string, number> = {};
  let ok = true;
  /** The block every failed override traces back to so far; null once one failed on its own. */
  let cause: string | null | undefined;
  for (const [k, expr] of Object.entries(block.params)) {
    // An override key that names no child param is the same failure as an unresolvable
    // one: the parent explicitly supplied a value (typo and all) that will NOT reach the
    // child, so the child would size a different design than the author wired — and its
    // embedded default could still read feasible. Fail closed, by name.
    const child = childParams.get(k);
    if (child === undefined) {
      ok = false;
      cause = null;
      read.unknownKeys.push(k);
      warn({
        rule: 'sheet-block-param',
        severity: 'error',
        message: `block "${block.name}": override "${k}" does not match any child param (refusing to size the child on its embedded defaults)`,
        location: block.name,
      });
      continue;
    }
    // Overriding a param the CHILD solves does nothing: the child searches it in its own range
    // whatever is wired in, so the number the parent wired is not the one the child uses. Say so:
    // silently dropping an explicit wiring is the same class of surprise the unmatched-key error
    // above exists to prevent, and this one is easy to write by accident.
    if (engineSolved(child)) {
      warn({
        rule: 'sheet-block-param',
        severity: 'warning',
        message:
          constrained(child) && child.designConstraint.held
            ? `block "${block.name}": override "${k}" sets a param the child holds — a node under a gate, or a current its balance fixes — and this is a corner check, so the child re-solves it and the override is ignored`
            : `block "${block.name}": override "${k}" sets a param the child SOLVES — the engine searches it in its own range, so the override is ignored entirely`,
        location: block.name,
      });
    }
    const v = evalFinite(expr, parentValues, parentScope, warn, `block "${block.name}" param ${k}`);
    if (v === undefined) {
      ok = false;
      unresolved.push(k);
      readOverride(read, expr, parentValues, withheld, parent);
      read.operation ??= noNumberIn(expr, parentValues);
      const from = causeIn(withheld, expr, parentValues);
      cause = from === undefined || cause === null ? null : (cause ?? from);
      warn({
        rule: 'sheet-block-param',
        severity: 'error',
        message: `block "${block.name}": override "${k}" did not resolve to a finite number — the block is not evaluated, rather than sized on its own default`,
        location: block.name,
        ...(from !== undefined ? { cause: from } : {}),
      });
      continue;
    }
    overrides[k] = v;
  }
  return {
    params: params.map((p) =>
      Object.prototype.hasOwnProperty.call(overrides, p.name)
        ? { ...p, value: overrides[p.name] }
        : p,
    ),
    ok,
    ...(cause ? { cause } : {}),
    ...read,
  };
}

/** A sheet or a transistor line with the values its parent sets (applyBlockParams): the same one
 *  where it sets none. */
function withPassed(
  at: LinedSheet | TransistorLine,
  params: readonly SheetVar[],
): LinedSheet | TransistorLine {
  if (isLine(at)) return params === at.entries ? at : { ...at, entries: params };
  if (params === at.params) return at;
  const sheet: LinedSheet = { ...at, params: [...params] };
  // Only typed values differ: the structural analysis of the block is read once for all of them.
  sameStructure(sheet, at);
  return sheet;
}

/** The block's own sheet item, where what its parent sets for it gives no number (OverrideRead). */
function overrideItem(name: string, r: OverrideRead): Item {
  const sheet = { kind: 'sheet', path: [], name: '' } as const;
  const inputs = r.unresolved.length ? { inputs: r.unresolved } : {};
  if (r.unknownKeys.length)
    return {
      ...sheet,
      status: 'failed',
      cause: {
        kind: 'not-read',
        data: {
          why: 'field',
          where: name,
          message: `block "${name}": override "${r.unknownKeys[0]}" does not match any child param`,
          entry: 'block',
          field: { name: 'params', key: r.unknownKeys[0], problem: 'unknown-name' },
        },
      },
    };
  if (r.undeclared.length)
    return {
      ...sheet,
      status: 'failed',
      cause: {
        kind: 'cannot-evaluate',
        data: { why: 'not-defined', name: r.undeclared[0], reason: '', ...inputs },
      },
    };
  if (r.sources.length)
    return {
      ...sheet,
      status: 'withheld',
      on: r.sources.map((o) => ({ ...o, frame: 'parent', ...inputs }) as WithheldOn),
    };
  return {
    ...sheet,
    status: 'failed',
    cause: {
      kind: 'cannot-evaluate',
      data: {
        why: 'not-finite',
        name,
        reason: '',
        ...inputs,
        ...(r.operation ? { operation: r.operation } : {}),
      },
    },
  };
}

/** What the expressions a parent sets for a block read, where they give no number, by the
 *  withholding rule: the child's params they are for; the keys that name no child param; the names
 *  they read that no entry of the parent declares; the items of the parent they read that have no
 *  value (a block, a search, a value); and, where each name they read has one, the operation that
 *  gives none in the first of them. */
interface OverrideRead {
  unresolved: string[];
  unknownKeys: string[];
  undeclared: string[];
  sources: ItemRef[];
  operation?: NoNumber;
}

/** Adds to `read` the names `expr` reads that have no value, as the withholding rule sorts them. */
function readOverride(
  read: OverrideRead,
  expr: string,
  values: Readonly<Record<string, number>>,
  withheld: ReadonlyMap<string, string>,
  parent: LinedSheet,
): void {
  const add = (r: ItemRef): void => {
    if (
      !read.sources.some(
        (x) => x.kind === r.kind && x.name === r.name && x.path.join('.') === r.path.join('.'),
      )
    )
      read.sources.push(r);
  };
  for (const n of namesOf(expr)) {
    if (Object.prototype.hasOwnProperty.call(values, n) && Number.isFinite(values[n])) continue;
    const from = withheld.get(n);
    // A constant's name the sheet neither defines nor withholds is the constant.
    if (
      from === undefined &&
      isConstantName(n) &&
      !Object.prototype.hasOwnProperty.call(values, n) &&
      !parent.params.some((q) => q.name === n) &&
      !parent.equations.some((e) => e.name === n)
    )
      continue;
    const blockOf = (path: string): ItemRef | undefined =>
      membersOf(parent).some((b) => b.name === path.split(PATH_SEP)[0])
        ? { kind: 'sheet', path: path.split(PATH_SEP), name: '' }
        : undefined;
    if (from !== undefined) {
      add(blockOf(from) ?? { kind: 'search', path: [], name: from });
      continue;
    }
    const p = parent.params.find((q) => q.name === n);
    if (p) {
      add({ kind: engineSolved(p) || p.hold ? 'search' : 'value', path: [], name: n });
      continue;
    }
    if (parent.equations.some((e) => e.name === n)) {
      add({ kind: 'value', path: [], name: n });
      continue;
    }
    const [b, key] = n.split(PROVIDE_SEP);
    const block = key !== undefined ? blockOf(b) : undefined;
    if (block) {
      add(block);
      continue;
    }
    if (!read.undeclared.includes(n)) read.undeclared.push(n);
  }
}

/** The block a child's withheld output `key` traces back to, in its parent's terms: the block inside
 *  the child that the child's own record names for it (SheetResult.withheld), or the child itself. */
function childCause(name: string, res: SheetResult, key: string): string {
  const inner = res.withheld?.[key];
  // Withheld by the child's own search or its own structure gate: the block itself is the cause.
  return inner === undefined || inner === STRUCTURE || unfoundIn(res).has(inner)
    ? name
    : causeInParent(name, inner);
}

/** A child's warning as its parent lists it (prefixBlockWarning). One that follows from the child's
 *  own failed search — its cause is a param of the child that search did not find (see
 *  SheetResult.withheld) — follows, in the parent's terms, from the block itself. */
function childWarning(name: string, res: SheetResult, w: QAWarning): QAWarning {
  if (w.cause === undefined || (w.cause !== STRUCTURE && !unfoundIn(res).has(w.cause)))
    return prefixBlockWarning(name, w);
  return { ...prefixBlockWarning(name, { ...w, cause: undefined }), cause: name };
}

/** What `block` provides to `parent`: the keys its sheet declares, or, where its sheet is not
 *  known or not read (a reference no library answers, a format this app does not read), every
 *  `block__key` name the parent reads. */
function providesOf(parent: LinedSheet, block: Member): string[] {
  const at = belowOf(block);
  if (at && (isLine(at) || (formatOf(at) !== 'unknown' && Array.isArray(at.provides))))
    return [...placeOf(at).provides];
  const prefix = joinProvide(block.name, '');
  const found = new Set<string>();
  const visit = (v: unknown): void => {
    if (typeof v === 'string') {
      for (const n of namesOf(v)) if (n.startsWith(prefix)) found.add(n.slice(prefix.length));
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) if (k !== 'doc') visit(x);
  };
  visit(writtenOf(parent));
  return [...found];
}

/** The selectors of a node, read once for each document, table and resolver (selectorSources). */
const SELECTOR_SOURCES = new WeakMap<
  LinedSheet,
  WeakMap<object, WeakMap<object, SelectorSource[]>>
>();

function selectorSourcesOf(node: NodeRef): SelectorSource[] {
  const { doc, table, resolveDevice } = node;
  // A document the evaluation already set from its tables keeps the sources read from the one the
  // sheet wrote, so the note still says what the sheet typed.
  const written = WRITTEN_SOURCES.get(doc);
  if (written) return written;
  let byTable = SELECTOR_SOURCES.get(doc);
  if (!byTable) SELECTOR_SOURCES.set(doc, (byTable = new WeakMap()));
  let byResolver = byTable.get(table ?? NO_KEY);
  if (!byResolver) byTable.set(table ?? NO_KEY, (byResolver = new WeakMap()));
  let out = byResolver.get(resolveDevice ?? NO_KEY);
  if (!out)
    byResolver.set(
      resolveDevice ?? NO_KEY,
      (out = selectorSources(doc, table, resolveDevice, node.depth)),
    );
  return out;
}

/** The sources each document `withTableSelectors` wrote was read from, by that document. */
const WRITTEN_SOURCES = new WeakMap<LinedSheet, SelectorSource[]>();
const TABLE_SELECTED = new WeakMap<LinedSheet, WeakMap<object, WeakMap<object, LinedSheet>>>();

/**
 * `doc` with each axis-sign selector that a table sets (selectorSources) at the table's sign, in
 * its own params and in the sheet of every block below it, each read against the table its devices
 * are sized on. Everything the evaluation reads of the document before it evaluates (the wiring's
 * search ranges, the structural analysis) then reads the value the evaluation uses. The same
 * document where no selector changes; read once per document, table and resolver.
 */
function withTableSelectors(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolve: DeviceResolver | undefined,
  depth = 0,
): LinedSheet {
  let byTable = TABLE_SELECTED.get(doc);
  if (!byTable) TABLE_SELECTED.set(doc, (byTable = new WeakMap()));
  let byResolver = byTable.get(table ?? NO_KEY);
  if (!byResolver) byTable.set(table ?? NO_KEY, (byResolver = new WeakMap()));
  const known = byResolver.get(resolve ?? NO_KEY);
  if (known) return known;
  const sources = selectorSources(doc, table, resolve, depth);
  const set = new Map(
    sources.flatMap((x) =>
      x.from === 'table' && x.value !== x.declared ? [[x.name, x.value]] : [],
    ),
  );
  const blocks =
    depth < MAX_BLOCK_DEPTH
      ? doc.blocks.map((b) => {
          if (!b.doc || (b.device !== undefined && !resolve?.(b.device))) return b;
          const own = b.device !== undefined ? resolve?.(b.device) : table;
          const child = withTableSelectors(b.doc, own, resolve, depth + 1);
          return child === b.doc ? b : { ...b, doc: child };
        })
      : doc.blocks;
  const changed = set.size > 0 || blocks.some((b, i) => b !== doc.blocks[i]);
  const out: LinedSheet = changed
    ? {
        ...doc,
        params: doc.params.map((p) => (set.has(p.name) ? { ...p, value: set.get(p.name)! } : p)),
        blocks,
      }
    : doc;
  if (changed) WRITTEN_SOURCES.set(out, sources);
  byResolver.set(resolve ?? NO_KEY, out);
  return out;
}

/** What the result says of each selector whose value a table gives or whose tables disagree: a
 *  note naming the selector, the table and the sign, and an error for a conflict, on the netlist
 *  check's terms so the selector's item carries it. */
function selectorWarnings(selectors: readonly SelectorSource[]): QAWarning[] {
  return selectors.flatMap((s): QAWarning[] => {
    if (s.from === 'table')
      return [
        { rule: 'sheet-selector', severity: 'info', message: selectorText(s), location: s.name },
      ];
    // The typed value stands because a table its devices read records no direction: said, so a
    // device the typed sign puts past its table points back to it.
    if (s.from === 'declared' && s.devices.some((d) => d.sign === undefined))
      return [
        { rule: 'sheet-selector', severity: 'warning', message: selectorText(s), location: s.name },
      ];
    if (s.from === 'conflict')
      return [
        {
          rule: 'sheet-nodes',
          severity: 'error',
          message:
            `param "${s.name}" is an axis-sign selector, and the devices that read it are sized on ` +
            `tables whose vgs axes run opposite ways: ${s.devices
              .filter((d) => d.sign !== undefined)
              .map(
                (d) =>
                  `${deviceName(d.device)} on table ${d.table} (${signText(d.sign as number)})`,
              )
              .join(', ')} — size them on tables of one convention, or give each its own selector`,
          location: 'nodes',
          about: {
            kind: 'netlist',
            problem: 'selector',
            devices: s.devices.map((d) => d.device),
            param: s.name,
            tables: s.devices.flatMap((d) =>
              d.sign === undefined ? [] : [{ device: d.device, table: d.table, sign: d.sign }],
            ),
          },
        },
      ];
    return [];
  });
}

/** `rec[key]` where `rec` holds `key` itself, never what a plain object inherits: a param named
 *  `constructor` or `toString` is no member of a record of values. */
const ownOf = (
  rec: Readonly<Record<string, number>> | undefined,
  key: string,
): number | undefined => (rec && Object.hasOwn(rec, key) ? rec[key] : undefined);

/** Whether a run imposes `name` (EvaluateOptions.imposed). */
const isImposed = (imposed: Readonly<Record<string, number>> | undefined, name: string): boolean =>
  imposed !== undefined && Object.hasOwn(imposed, name);

/**
 * Evaluate each block and each named transistor in the file's order, merge its `provide`d scalars
 * into the parent `values` as flat `name__key` names, roll up its warnings (prefixed + attributed),
 * and return a per-child report. Runs BEFORE the parent's sizing/equations so the parent can
 * reference a child's outputs anywhere — including its own givens (e.g. a cascode carrying the
 * child's current). Fail-closed: a child that errors or is infeasible drags the parent down via the
 * rolled-up error warning + the children-feasibility fold in evaluateSheet.
 *
 * `warn` raises this node's own findings; `rollUp` passes a child's on, already attributed to its
 * block. Every output a child does not publish because it failed enters `withheld`, with the block
 * it traces back to, so what this node then cannot compute from it says where it comes from.
 */
function evalBlocks(
  {
    doc: parent,
    table,
    resolveDevice,
    depth,
    budget,
    settings,
    found,
    imposed,
    perturb,
    circuit,
    covered,
    path: here,
    declared,
    cornerCheckTree,
  }: NodeRef,
  values: Record<string, number>,
  scope: Scope,
  warn: (w: QAWarning) => void,
  rollUp: (w: QAWarning) => void,
  withheld: Withheld,
): SheetBlockReport[] {
  const reports: SheetBlockReport[] = [];
  // Structural self-defense for direct evaluateSheet callers (runSheet validates, but
  // this entrypoint is public): a duplicate or empty block name would silently overwrite
  // the earlier sibling's provides — skip it, fail closed.
  const seenNames = new Set<string>();
  for (const block of membersOf(parent)) {
    const at = belowOf(block);
    const { title, params, provides: keys } = at ? placeOf(at) : NO_SHEET;
    /** The sheet a block refers to, where no sheet answers. */
    const ref = isLine(block) ? undefined : block.ref;
    // A block that is not evaluated, and why: a reference no sheet answers, a name used twice, a
    // format this app does not read, composition nested too deep, or a device table that does not
    // resolve. Its report holds one item, its own sheet item, failed as not read; a reference
    // carries the sheet it names, so the block's own list and its parent's give one sentence.
    // `own`: the block is this name's only one and its sheet is known, so what it would provide is
    // withheld on it, as a block's withheld outputs are: what reads them follows from this block,
    // rather than failing on a name that is not defined. A duplicate name provides nothing of its
    // own (its first sibling does), and an unnamed block declares nothing.
    const notEvaluated = (message: string, device?: NotReadData['device'], own = false): void => {
      warn({ rule: 'sheet-block', severity: 'error', message, location: block.name });
      if (own)
        for (const key of providesOf(parent, block))
          withheld.set(joinProvide(block.name, key), block.name);
      reports.push({
        name: block.name,
        title: at ? title : (ref ?? ''),
        feasible: false,
        provides: {},
        checks: [],
        items: [
          {
            kind: 'sheet',
            path: [],
            name: '',
            status: 'failed',
            cause: {
              kind: 'not-read',
              data:
                ref !== undefined && !at
                  ? {
                      why: 'reference',
                      where: block.name,
                      message,
                      field: { name: 'ref', value: ref, problem: 'no-sheet' },
                    }
                  : {
                      why: 'field',
                      where: block.name,
                      message,
                      entry: 'block',
                      ...(device ? { device } : {}),
                    },
            },
          },
        ],
      });
    };
    if (!block.name.trim()) {
      notEvaluated('a block has an empty name');
      continue;
    }
    // A ref that reached evaluation unmaterialized (the caller skipped resolveSheetRefs,
    // or resolution failed and already named why) must never size on nothing.
    if (!at) {
      notEvaluated(
        ref !== undefined
          ? `block "${block.name}": unresolved reference "${ref}" — resolve against a sheet library before evaluation`
          : `block "${block.name}" has neither an embedded doc nor a ref`,
        undefined,
        !seenNames.has(block.name),
      );
      seenNames.add(block.name);
      continue;
    }
    if (seenNames.has(block.name)) {
      notEvaluated(
        `duplicate block name "${block.name}" — the block was skipped, not silently merged`,
      );
      continue;
    }
    seenNames.add(block.name);
    // A child document in a format this app does not read is kept as stored, never evaluated.
    if (!isLine(at) && formatOf(at) === 'unknown') {
      notEvaluated(
        `block "${block.name}": ${formatProblems(writtenOf(at))[0].message}`,
        undefined,
        true,
      );
      continue;
    }
    if (depth >= MAX_BLOCK_DEPTH) {
      notEvaluated(
        `block "${block.name}": composition nested deeper than ${MAX_BLOCK_DEPTH}`,
        undefined,
        true,
      );
      continue;
    }
    // A child names its own device id (else it inherits the parent table). A named device that the
    // resolver cannot supply fails closed with a clear, attributed message — rather than the generic
    // "no device to size against" the sizing would otherwise raise.
    // A block that declares a channel type no single loaded device of the process has (see
    // bindLinesByPolarity): not sized on the other type's table, but withheld, with the fix.
    if (block.device === undefined && block.channel) {
      const { polarity, candidates, process } = block.channel;
      // "of this process" only where the tables declare one: else the bench is the whole scope.
      const name = `${polarity}-channel device${process ? ' of this process' : ''}`;
      const problem = candidates.length ? 'unchosen' : 'no-type';
      const device = {
        binding: '',
        name,
        problem,
        ...(candidates.length ? { candidates } : {}),
      } as const;
      notEvaluated(noTableMessage(block.name, device), device, true);
      continue;
    }
    let childTable = table;
    if (block.device !== undefined) {
      childTable = resolveDevice?.(block.device);
      if (childTable === undefined) {
        const named = resolveDevice?.nameOf?.(block.device) ?? block.device;
        const problem = resolveDevice?.whyNot?.(block.device) ?? 'not-loaded';
        const device = { binding: block.device, name: named, problem };
        notEvaluated(noTableMessage(block.name, device), device, true);
        continue;
      }
    }

    const {
      params: passed,
      ok: paramsOk,
      cause,
      unresolved,
      unknownKeys,
      undeclared,
      sources,
      operation,
    } = applyBlockParams(block, params, values, scope, warn, withheld, parent);
    const child = withPassed(at, passed);
    /** Withhold `key` of this block's outputs, as following from `from`. */
    const withhold = (key: string, from: string): void =>
      void withheld.set(joinProvide(block.name, key), from);
    // A child's wiring is read once the whole tree has settled (see finishWiring), in the mode its
    // parent asks for: a block that names the wires its child's device sits on, or whose device
    // reads a selector the parent declares, asks for that device's operating point; a child that
    // states wiring joins the parent's walk and reports its imposed levels and element values — no
    // child walks itself (see flattened, withNodes).
    const mode: WiringMode = {
      wired: blockWires(parent, block) !== undefined || readsParentSelector(parent, block),
      flattened: flattened(at),
    };
    // An override that did not resolve leaves the child with no inputs of the parent's to size on.
    // It is not evaluated: sized on its own defaults, it would report a design nobody wired —
    // checks passing on it, a device sized at a current no circuit carries — and its findings
    // would read as findings about this sheet. Its outputs are withheld, from the block whose
    // withheld outputs the override read where that is why it failed, and from this one otherwise.
    if (!paramsOk) {
      const report: SheetBlockReport = {
        name: block.name,
        title,
        feasible: false,
        provides: {},
        checks: [],
        // Not evaluated, by the withholding rule over what its parent sets for it: a key that
        // names no param of the child is an entry not well formed; a name no entry declares is not
        // defined; items of the parent that have no value withhold it; else the value its parent
        // sets gives no number.
        items: [
          overrideItem(block.name, { unresolved, unknownKeys, undeclared, sources, operation }),
        ],
      };
      for (const key of keys) withhold(key, cause ?? block.name);
      PENDING_WIRING.set(report, { at: child, res: NOT_EVALUATED, table: childTable, mode });
      reports.push(report);
      continue;
    }
    // evaluateNode, not evaluateSheet: a composed child never evaluates its own range ends —
    // the parent owns range claims (validation says so at the block).
    // On the simplified circuit the child is covered by its block entry's declaration, else by
    // the one covering this sheet; its own document's, read below, is nearer still.
    const path = [...(here ?? []), block.name];
    const res = evaluateChild(
      at,
      child,
      { values, scope },
      childTable,
      resolveDevice,
      depth + 1,
      budget,
      settings,
      found?.blocks.get(block.name),
      {
        ...imposedFor(block.name, imposed, perturb),
        ...(cornerCheckTree ? { cornerCheckTree } : {}),
      },
      circuit ? childCircuit(declared, circuit, path, covered, block, parent) : {},
    );

    // Roll up child warnings, attributed to the block (so a child error fails the
    // parent's closed feasibility, and the message points at the offending block).
    for (const w of res.warnings) rollUp(childWarning(block.name, res, w));

    // Expose the child's declared `provides` as flat parent scalars — but ONLY when the child's
    // own solve landed. After a solve that found nothing or did not settle, its numbers are
    // whatever its last probe left behind: withhold them so dependent parent math goes `na` — and
    // a parent search does not steer by them, which would land it on roots that exist only in a
    // failed child's leftovers.
    const provides: Record<string, number> = {};
    const published = !solveFailedIn(res);
    if (published) {
      for (const key of keys) {
        const v = res.values[key];
        if (v !== undefined && Number.isFinite(v)) {
          provides[key] = v;
          values[joinProvide(block.name, key)] = v;
        }
      }
    }
    // A child that failed — its solve, or anything else that stops it standing — leaves the outputs
    // it did not publish withheld, as following from it, or from the block inside it its own
    // failure follows from.
    if (!published || !stands(res))
      for (const key of keys)
        if (!(key in provides)) withhold(key, childCause(block.name, res, key));
    // An output the child's structure gate withheld, where the child's design stands: it follows
    // from the block too.
    for (const key of keys)
      if (!(key in provides) && res.withheld?.[key] === STRUCTURE) withhold(key, block.name);
    const report: SheetBlockReport = {
      name: block.name,
      title,
      feasible: res.feasible,
      ...(res.sizing ? { sizing: res.sizing } : {}),
      provides,
      checks: res.checks,
      ...(res.blocks ? { blocks: res.blocks } : {}),
      ...(res.holdValues ? { holdValues: res.holdValues } : {}),
      ...(res.solve ? { solve: res.solve } : {}),
      ...solvedOf(params, res),
      ...(res.imposed ? { imposed: res.imposed } : {}),
      ...(res.items ? { items: res.items } : {}),
    };
    PENDING_WIRING.set(report, { at: child, res, table: childTable, mode });
    reports.push(report);
  }
  return reports;
}

/** What a block with no sheet gives. */
const NO_SHEET: Pick<Place, 'title' | 'params' | 'provides'> = {
  title: '',
  params: [],
  provides: [],
};

/**
 * Every block of `doc`'s tree that names no device and is sized on a table declaring the other
 * channel type than its own sheet states (see inheritedPolarityMismatch), as warnings attributed to
 * the block by its path. A fact of the document and the tables it is bound to — not of one
 * evaluation — so a whole run raises it once, beside its validation (runSheet, and each condition
 * run), and the evaluations inside it (range ends, solver probes) do not repeat it. Each block
 * sizes on the table evaluation gives it: the one its `device` names through `resolveDevice`, else
 * its parent's; a block whose device does not resolve, or whose document is missing or in a format
 * this engine does not read, is refused by the evaluation and has nothing to compare.
 */
export function inheritedPolarityWarnings(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice?: DeviceResolver,
): QAWarning[] {
  // Read on the lines the engine evaluates: a block bound or withheld by its declared type is
  // not sized on its parent's table (bindLinesByPolarity).
  const own = table?.meta.polarity?.device;
  const bound = bindLinesByPolarity(doc, own, channelLookup(resolveDevice, table)).doc;
  return polarityMismatches(bound, table, resolveDevice, 0);
}

function polarityMismatches(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  depth: number,
): QAWarning[] {
  const out: QAWarning[] = [];
  if (depth >= MAX_BLOCK_DEPTH) return out;
  const seen = new Set<string>();
  for (const block of membersOf(doc)) {
    const child = belowOf(block);
    if (!child || (!isLine(child) && formatOf(child) === 'unknown') || seen.has(block.name))
      continue;
    seen.add(block.name);
    let childTable = table;
    if (block.device !== undefined) {
      childTable = resolveDevice?.(block.device);
      if (childTable === undefined) continue;
    } else if (!block.channel) {
      const mismatch = inheritedPolarityMismatch(block.name, placeOf(child).line, table);
      if (mismatch) out.push(mismatch);
    }
    if (isLine(child)) continue;
    for (const w of polarityMismatches(child, childTable, resolveDevice, depth + 1))
      out.push(prefixBlockWarning(block.name, w));
  }
  return out;
}

/**
 * One warning for each block bound to a device of a process other than the one the sheet's own
 * device declares. One chip is made in one process, so a design that reads two describes no chip.
 * The design is still evaluated, because the tables are valid, and the warning names the block and
 * its fix. A table that declares no process (`# pdk:`) is compared with nothing.
 */
export function mixedProcessWarnings(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice?: DeviceResolver,
): QAWarning[] {
  const own = table ? processOf(table) : '';
  const out: QAWarning[] = [];
  if (!own || !resolveDevice) return out;
  const walk = (d: LinedSheet, prefix: string, depth: number): void => {
    if (depth >= MAX_BLOCK_DEPTH) return;
    for (const block of membersOf(d)) {
      const child = belowOf(block);
      if (!child) continue;
      const path = prefix + block.name;
      const t = block.device === undefined ? undefined : resolveDevice(block.device);
      const other = t ? processOf(t) : '';
      if (t && other && other.toLowerCase() !== own.toLowerCase())
        out.push({
          rule: 'sheet-mixed-process',
          severity: 'warning',
          message:
            `block "${path}" reads ${t.id.device} of process ${other}, and the sheet's device ` +
            `is of process ${own}, so the design mixes two processes; bind the block to a ` +
            `device of ${own}`,
          location: path,
        });
      if (!isLine(child)) walk(child, path + PATH_SEP, depth + 1);
    }
  };
  walk(doc, '', 0);
  return out;
}

/**
 * A child that names no device is sized on its parent's table. Where that table declares a channel
 * type and the child's document states the other one — or states none and is read as n (see
 * SheetDoc.polarity) — the child is sized on the wrong kind of device: said, with the remedy. A
 * table that declares no polarity, or a child that sizes no device, has nothing to compare.
 */
function inheritedPolarityMismatch(
  name: string,
  line: TransistorLine | undefined,
  table: DeviceTable | undefined,
): QAWarning | undefined {
  const tablePolarity = table?.meta.polarity?.device;
  if (!line || tablePolarity === undefined) return undefined;
  const declared = line.polarity;
  const read = declared ?? 'n';
  if (read === tablePolarity) return undefined;
  const a = (p: 'n' | 'p'): string => (p === 'n' ? `an n-channel` : `a p-channel`);
  return {
    rule: 'sheet-polarity',
    severity: 'warning',
    message:
      `block "${name}" names no device, so it is sized on its parent's table, which declares ` +
      `${a(tablePolarity)} device; ` +
      (declared
        ? `its sheet declares polarity ${declared} — bind the block to ${a(declared)} device`
        : `its sheet declares no polarity and is read as n — declare the polarity it means, or ` +
          `bind the block to an n-channel device`),
    location: name,
  };
}

/** The share of a node's imposed values and perturbation that falls to its block `name`, its names
 *  unqualified (see EvaluateOptions.imposed, .perturb). */
function imposedFor(
  name: string,
  imposed: NodeRef['imposed'],
  perturb: NodeRef['perturb'],
): Pick<NodeRef, 'imposed' | 'perturb'> {
  const prefix = `${name}${PATH_SEP}`;
  const own: Record<string, number> = {};
  for (const [k, v] of Object.entries(imposed ?? {}))
    if (k.startsWith(prefix)) own[k.slice(prefix.length)] = v;
  const device =
    perturb?.device === name
      ? OWN_DEVICE
      : perturb?.device.startsWith(prefix)
        ? perturb.device.slice(prefix.length)
        : undefined;
  return {
    ...(Object.keys(own).length ? { imposed: own } : {}),
    ...(perturb && device !== undefined ? { perturb: { ...perturb, device } } : {}),
  };
}

/** The one warning a run that held solved params at given values carries (see
 *  EvaluateOptions.imposed): which they are, and that their relations were not checked. None where
 *  nothing was held. */
function imposedWarnings(res: SheetResult): QAWarning[] {
  const held = imposedIn(res);
  if (!held.length) return [];
  const names =
    held.length > 1 ? `${held.slice(0, -1).join(', ')} and ${held[held.length - 1]}` : held[0];
  const were = held.length > 1 ? 'were' : 'was';
  return [
    {
      rule: 'sheet-imposed',
      severity: 'warning',
      message:
        `${names} ${were} imposed at given values instead of solved. The relations that solve ` +
        `${held.length > 1 ? 'them' : 'it'} were not checked, so the verdict of this run does not ` +
        `show that the design holds.`,
      location: 'params',
    },
  ];
}

/** The values a sheet's own solved params came out at in `res`, as a block report carries them;
 *  nothing where it solves none. */
function solvedOf(params: readonly SheetVar[], res: SheetResult): Pick<SheetBlockReport, 'solved'> {
  const out = solvedValuesIn({ params }, { values: res.values });
  return Object.keys(out).length ? { solved: out } : {};
}

/** A number for each object that keys a child's evaluation (a document, a table), so the key can
 *  be a string. Weak, so it holds nothing alive. */
const OBJECT_IDS = new WeakMap<object, number>();
let lastObjectId = 0;
function objectId(o: object): number {
  let id = OBJECT_IDS.get(o);
  if (id === undefined) OBJECT_IDS.set(o, (id = ++lastObjectId));
  return id;
}

/**
 * A composed child evaluated as its tree's evaluation goes: once for each distinct input, and read
 * back from the tree's budget after that (SolveBudget.children). A parent search re-evaluates
 * every block on every probe, and most blocks read nothing the probe moved — a bias leg, a mirror
 * reference — so they would be evaluated again exactly as before.
 *
 * What a child evaluates to is decided by its sheet or its line as authored (`src`), the values its
 * block overrides (`at`, which differs from `src` only in those values), its table, how deep it
 * sits, and how its children find their devices, which is the same for the whole tree. Evaluation
 * is deterministic, so a remembered result is the result — with one exception, the budget: a
 * search that finds the budget spent stops. So a result is remembered only from an evaluation
 * that left budget over, and read back only while the budget could still pay for that evaluation
 * in full (`cost`, counting what its own children read back as if evaluated). Otherwise the child
 * is evaluated again, and stops where it would have stopped. A result read back charges nothing:
 * the budget bounds the work a tree does, and reading a result back is none.
 *
 * Params whose value is not a number are not keyed; such a child is evaluated every time.
 */
function evaluateChild(
  src: LinedSheet | TransistorLine,
  at: LinedSheet | TransistorLine,
  parent: Pick<SizingPlace, 'values' | 'scope'>,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  depth: number,
  budget: SolveBudget,
  settings: Settings,
  found?: FoundNode,
  hold: Pick<NodeRef, 'imposed' | 'perturb' | 'cornerCheckTree'> = {},
  simplified: Pick<NodeRef, 'circuit' | 'covered' | 'path' | 'declared'> = {},
): SheetResult {
  const values = (isLine(at) ? at.entries : at.params).map((p) => p.value);
  const opts = { budget, settings, found, ...hold, ...simplified };
  const evaluate = (): SheetResult =>
    isLine(at)
      ? evaluateLine(at, parent, table, { resolveDevice, ...opts })
      : evaluateNode(at, table, resolveDevice, depth, opts);
  if (!values.every((v) => typeof v === 'number')) return evaluate();
  // String(v) tells every two numbers apart but the two zeros, which are kept apart here. The
  // ranges read for this child's params that state none depend on where in the tree it sits, so
  // a child that has any is keyed by them too.
  const key =
    `${objectId(src)}|${table ? objectId(table) : 0}|${depth}|` +
    values.map((v) => (Object.is(v, -0) ? '-0' : String(v))).join(',') +
    (found?.key ? `|${found.key}` : '') +
    (hold.imposed || hold.perturb
      ? `|${JSON.stringify([hold.imposed ?? {}, hold.perturb ?? {}])}`
      : '') +
    // The simplified circuit of a child is another evaluation than its full circuit, and so is
    // each declaration that may cover it.
    (simplified.circuit ? `|simplified:${JSON.stringify(simplified.covered ?? null)}` : '');
  // A child read back from memory read its own declaration when it was evaluated.
  const known = budget.children.get(key);
  if (known && budget.left > known.cost) {
    budget.counted += known.cost;
    return known.res;
  }
  const counted = budget.counted;
  const res = evaluate();
  if (budget.left > 0) budget.children.set(key, { res, cost: budget.counted - counted });
  return res;
}

/**
 * A named transistor evaluated where it stands: its statements read the scope of the sheet that
 * holds it (`parent`). The result reads as a block's does. It holds the transistor's quantities and
 * the line's entries under their own names, and its one check is the region (engineChecks).
 */
function evaluateLine(
  line: TransistorLine,
  parent: Pick<SizingPlace, 'values' | 'scope'>,
  table: DeviceTable | undefined,
  node: Pick<NodeRef, 'budget' | 'settings' | 'resolveDevice' | 'perturb' | 'covered'>,
): SheetResult {
  node.budget.left--;
  node.budget.counted++;
  const warnings: QAWarning[] = [];
  const withheld: Withheld = new Map();
  const values: Record<string, number> = table ? { ...metaScalars(table.meta) } : {};
  for (const p of line.entries) values[p.name] = p.value;
  const sized = sizeLine(
    line,
    {
      ...parent,
      table,
      into: values,
      withheld,
      equations: NO_NAMES,
      warn: (w) => void warnings.push(w),
    },
    node,
  );
  const checks = engineChecks(line).length
    ? [regionCheck(line, sized, node.settings.nearMiss)]
    : [];
  return withItems(writtenOf(line), {
    values,
    sizing: sized.report,
    checks,
    feasible: holdsUp(sized.report, values, checks, warnings),
    warnings,
    ...(withheld.size ? { withheld: Object.fromEntries(withheld) } : {}),
  });
}
const NO_NAMES: ReadonlySet<string> = new Set();

/** Whether what a sheet or a line evaluated by itself stands: its transistor sized, where it has
 *  one, with the sizer's own verdict (gm/ID at most the data's ceiling); every hard check (physical
 *  = physical floor, spec = application spec) holds, by any margin; and nothing errored. Advisory
 *  checks are excluded. */
function holdsUp(
  sizing: SizingReport | undefined,
  values: Readonly<Record<string, number>>,
  checks: readonly CheckResult[],
  warnings: readonly QAWarning[],
): boolean {
  return (
    // Today the sizer throws past the ceiling, so the flag is belt-and-suspenders, but it must
    // never be silently ignored.
    (!sizing || (sizing.ok && values.feasible !== 0)) &&
    checks.every((c) => !isHardCheck(c.kind) || c.status === 'pass' || c.status === 'amber') &&
    !warnings.some((w) => w.severity === 'error')
  );
}

/** A child's wiring, to be read once its tree has settled: what withNodes needs of it. Keyed by
 *  the child's report, so only the reports of the evaluation a tree keeps are ever read. A child
 *  result read back from the tree's memory (see evaluateChild) is shared by the reports of every
 *  probe that read it; each report still names its own entry, so the walk reads the one the
 *  settled tree kept. */
interface PendingWiring {
  at: LinedSheet | TransistorLine;
  res: SheetResult;
  table: DeviceTable | undefined;
  mode: WiringMode;
}
const PENDING_WIRING = new WeakMap<SheetBlockReport, PendingWiring>();

/** Every quantity a device's table gives at its point, base and derived, in the namespace's order. */
const POINT_KEYS: readonly string[] = [
  ...new Set([...BASE_QUANTITIES.map((q) => q.key), ...DERIVED_QUANTITIES.map((q) => q.key)]),
];

/**
 * A sized device's full operating point, read from the values of the evaluation that sized it:
 * every namespace quantity, base and derived, and every pass-through column the sizing read (see
 * SizingReport.passthrough), that has a finite value. The quantities are the ones the sizing put in
 * scope (mergeSized), so the point is exactly what the sheet's equations read.
 */
export function operatingPointOf(
  values: Readonly<Record<string, number>>,
  sizing: Pick<SizingReport, 'passthrough'>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of [...POINT_KEYS, ...(sizing.passthrough ?? [])]) {
    const v = values[k];
    if (v !== undefined && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

/**
 * The wiring of every child in a settled tree, read once: the child's device point and held
 * levels where its parent's walk reads them, and the selector check of a child that states no
 * wiring — innermost first, so each check counts what its own children found. Every solver probe
 * of the tree before this one is thrown away unread. Where the tree's point is not `sized`, nothing
 * is walked or checked, and each child that would have run its own check reports not-evaluated
 * (see unwalkedReport). A child's findings are attributed to its block path and follow the tree's
 * own warnings; an error among them fails the child, every block above it, and the tree closed.
 */
function finishWiring(
  res: SheetResult,
  sized: boolean,
  settings: Settings,
  keepPoint = false,
): SheetResult {
  if (!res.blocks?.length) return res;
  const extra: QAWarning[] = [];
  const visit = (
    reports: readonly SheetBlockReport[],
    path: readonly string[],
  ): { blocks: SheetBlockReport[]; failed: boolean } => {
    let failed = false;
    const blocks = reports.map((report) => {
      const below = report.blocks ? visit(report.blocks, [...path, report.name]) : undefined;
      let out: SheetBlockReport = below ? { ...report, blocks: below.blocks } : report;
      let bad = below?.failed ?? false;
      /** The findings this block's own wiring check raised. */
      let found: readonly QAWarning[] = [];
      const pending = PENDING_WIRING.get(report);
      // A child whose own solve failed holds its last probe's numbers, which the parent already
      // withholds from its outputs: its point is withheld the same way.
      if (keepPoint && pending && out.sizing?.ok && !solveFailedIn(pending.res))
        out = { ...out, point: operatingPointOf(pending.res.values, out.sizing) };
      // The report the check would have written, saying it did not run: none where the parent's
      // walk covers the child, or where the child is read only for its device point.
      if (pending && !sized) out = withoutWalk(pending.at, out, pending.mode);
      else if (pending) {
        const walked = withNodes(
          pending.at,
          { ...pending.res, ...(out.blocks ? { blocks: out.blocks } : {}), warnings: [] },
          pending.table,
          pending.mode,
          settings,
        );
        const at = [...path, report.name];
        for (const w of walked.warnings) extra.push(prefixBlockPath(at, w));
        if (walked.warnings.some((w) => w.severity === 'error')) bad = true;
        found = walked.warnings;
        out = {
          ...out,
          ...(walked.terminals ? { terminals: walked.terminals } : {}),
          ...(walked.nodes ? { nodes: walked.nodes } : {}),
          ...(walked.wiringValues ? { wiringValues: walked.wiringValues } : {}),
        };
      }
      // The block's items: its own, with what its wiring check found, and each block below it as
      // that block now reads.
      if (out.items && (below || found.length))
        out = {
          ...out,
          items: resolveWithheld(
            withFindings(
              [
                ...out.items.filter((i) => i.path.length === 0),
                ...(out.blocks ?? []).flatMap((b) => under(b.name, b.items ?? [])),
              ],
              found,
              pending && writtenOf(pending.at),
              'evaluation',
            ),
          ),
        };
      if (bad) {
        out = { ...out, feasible: false };
        failed = true;
      }
      return out;
    });
    return { blocks, failed };
  };
  const { blocks, failed } = visit(res.blocks, []);
  return {
    ...res,
    blocks,
    warnings: [...res.warnings, ...extra],
    ...(failed ? { feasible: false } : {}),
  };
}

/** One node of a sheet tree as it is evaluated: its document, its table, how its children find
 *  theirs, how deep it sits, the tree's shared evaluation budget, and the settings the whole tree
 *  is evaluated under. */
interface NodeRef {
  doc: LinedSheet;
  table: DeviceTable | undefined;
  resolveDevice: DeviceResolver | undefined;
  depth: number;
  budget: SolveBudget;
  settings: Settings;
  /** The ranges read at the top of the tree for this node's params that state none, and its
   *  blocks' (see rangesOfTree). */
  found?: FoundNode;
  /** This node's share of EvaluateOptions.imposed and .perturb, its own names unqualified. */
  imposed?: Readonly<Record<string, number>>;
  /** The node's solved params that are not searched, and why (Unsearched): what follows from one
   *  says so in those words, never that a search did not find it. */
  unsearched?: ReadonlyMap<string, Unsearched>;
  perturb?: Readonly<{ device: string; key: string; factor: number }>;
  /** The circuit this node is evaluated on: absent, the full circuit, as the sheet states it;
   *  `simplified`, the same circuit read under the simplifications declared on it and above it
   *  (see SimplifiedReport). The two are never mixed in one tree. */
  circuit?: 'simplified';
  /** On the simplified circuit, the declaration that covers this node's own device: its own, else
   *  its block entry's, else the one covering its parent. */
  covered?: SimplificationRead;
  /** On the simplified circuit, this node's path from the top, which a declaration on it or on
   *  one of its block entries is reported at. */
  path?: readonly string[];
  /** On the simplified circuit, each declaration as it was read, by where it is declared: shared
   *  by the whole tree, so the report gives the drain voltage a typed declaration was read at with
   *  the values its sheet was given. */
  declared?: Map<string, SimplificationRead>;
  /** The order this node's own solved params are searched in, one set at a time, in place of the
   *  full circuit's (searchOrder of the document): the structural analysis's under the declared
   *  simplification, on the simplified circuit (see simplifiedReport). A node's children never
   *  inherit it. */
  order?: readonly (readonly string[])[];
  /** Where this node's own solved params start, by name, in place of the middle of each range:
   *  the simplified circuit's values, where it found every one (see simplifiedStart). Only what the
   *  other members of a group are held at while one is searched; each search still brackets its
   *  own range and takes no starting value. A node's children never inherit it. */
  start?: Readonly<Record<string, number>>;
  /** What the structure gate withholds from every evaluation of this node (see structureGateOf):
   *  equations not evaluated, and whether the device is not sized. Its params are withheld as
   *  not found. A node's children never inherit it: each reads its own. */
  gated?: {
    readonly problems: readonly StructureFinding[];
    /** Whether a problem reaches a param the node solves: the sheet then has no design. */
    readonly design: boolean;
    readonly equations: ReadonlySet<string>;
    readonly device: boolean;
  };
  /** The node is of a sized design (a range end, another condition), at the top or in a block: its
   *  document is the held one, which validation never read (see structureGateOf). */
  cornerCheckTree?: true;
}

/**
 * The structure gate of one node (gate.ts), or none where its statements determine one design. Read
 * from the structural analysis the search order reads; a name that analysis cannot place is looked
 * for again among the columns of the table the node's device is sized on, since a pass-through
 * column is a quantity of that device.
 */
function structureGateOf(node: NodeRef, refused: readonly string[]): StructureGate | undefined {
  const { doc, table } = node;
  let report = structureOf(doc);
  // An output of a block whose sheet is not known declares nothing the analysis can see: the
  // block's own item says why it is not evaluated, and what reads it waits on that block.
  const docless = doc.blocks.filter((b) => !b.doc).map((b) => joinProvide(b.name, ''));
  if (docless.length)
    report = {
      ...report,
      unresolved: report.unresolved.filter((q) => !docless.some((pre) => q.startsWith(pre))),
    };
  const wiring = wiringFindings(node);
  const duplicates = duplicateNames(doc);
  // The common case, every library sheet: nothing to find.
  if (
    !duplicates.length &&
    !report.unresolved.length &&
    !report.cycles.length &&
    !report.over.length &&
    !report.under.some((u) => u.startsWith('p:'))
  )
    return wiring.length
      ? { problems: wiring, params: new Set(), equations: new Set(), device: false }
      : undefined;
  const ownUnplaced = report.unresolved.some((q) => !q.includes(PATH_SEP));
  if (ownUnplaced && table && ownLine(doc)) report = withColumns(doc, table);
  const gate = structureGate(report, {
    // A param a run imposes is no unknown of that run: it takes its value as a typed one does.
    imposed: Object.keys(node.imposed ?? {}),
    refused,
    duplicates,
  });
  const problems = [...gate.problems, ...wiring];
  return problems.length ? { ...gate, problems } : undefined;
}

/**
 * The loops of the wiring that state a wire twice (statedTwice), as findings of the structure gate:
 * read at the top of the full circuit, where the wiring check runs, with the devices' tables as the
 * evaluation resolves them. A loop reads only unknowns that read no solved param. Read once per
 * document and table.
 */
function wiringFindings(node: NodeRef): StructureFinding[] {
  const { doc } = node;
  // A sized design's lines are rewritten by the hold (its width fixed, its gate voltage read from
  // the table), which can turn a loop the author wrote as an identity into one of two statements:
  // the count reads the design as written, at the design point.
  if (node.depth !== 0 || node.circuit || node.cornerCheckTree) return [];
  // Keyed by everything the count reads besides the document: the top table, and the resolver that
  // gives each block's table, whose axes set the signs of its device's relations.
  const byTable = cachedMap(WIRING_FINDINGS, structureOrigin(doc));
  const byResolver = cachedMap(byTable, node.table ?? NO_KEY);
  const key = node.resolveDevice ?? NO_KEY;
  let found = byResolver.get(key);
  if (!found) {
    // A netlist validation refuses is reported in its own words; it is not counted again here.
    const solved = netlistRefused(writtenOf(doc)) ? undefined : readingSolved(structureOf(doc));
    found = solved
      ? statedTwice(doc, tablesBelow(node), (id) => !solved.has(id)).map((s) => ({
          why: 'wiring' as const,
          names: s.wires,
          relations: s.relations,
        }))
      : [];
    byResolver.set(key, found);
  }
  return found;
}
const WIRING_FINDINGS = new WeakMap<object, WeakMap<object, WeakMap<object, StructureFinding[]>>>();
const NO_KEY = {};
/** The map `outer` holds under `key`, made empty where it holds none. */
function cachedMap<V>(outer: WeakMap<object, WeakMap<object, V>>, key: object): WeakMap<object, V> {
  let inner = outer.get(key);
  if (!inner) outer.set(key, (inner = new WeakMap()));
  return inner;
}

/** The names a solved param's own relation reads, other than the param. */
function relationReads(p: SheetVar): string[] {
  const sides = [p.designConstraint?.lhs, p.designConstraint?.rhs, p.solveFor, p.hold];
  return [...new Set(sides.flatMap((e) => namesOf(e)))].filter((n) => n !== p.name);
}

/** Whether a block of the node is not evaluated at all, read from the document alone as evalBlocks
 *  reads it (no sheet, a format this app does not read, nesting too deep, a device that does not
 *  resolve), so the common run spends no evaluation looking for what such a block withholds. */
function someBlockUnread(node: NodeRef): boolean {
  return membersOf(node.doc).some((b) => {
    const at = belowOf(b);
    return (
      !at ||
      (!isLine(at) && formatOf(at) === 'unknown') ||
      node.depth >= MAX_BLOCK_DEPTH ||
      (b.device !== undefined && node.resolveDevice?.(b.device) === undefined)
    );
  });
}

/** The blocks of a result that were not evaluated at all (their own item failed as not read):
 *  what they withhold does not depend on any value the parent tries. */
const unreadBlocks = (res: SheetResult): Set<string> =>
  new Set(
    (res.blocks ?? [])
      .filter((b) =>
        b.items?.some(
          (i) => i.kind === 'sheet' && i.status === 'failed' && i.cause.kind === 'not-read',
        ),
      )
      .map((b) => b.name),
  );

/**
 * The solved params of `doc` whose relations read what a block withholds in `probe` (an evaluation
 * at the stored values), each with the block it waits on: directly, through this sheet's device or
 * an equation the probe withholds on that block, or through another solved param that waits on
 * one. A param already not found, or imposed, is left as it is.
 */
function waitingOnBlocks(
  doc: LinedSheet,
  probe: SheetResult,
  unfound: ReadonlyMap<string, string>,
  imposed: Readonly<Record<string, number>> | undefined,
): Map<string, string> {
  const unread = unreadBlocks(probe);
  const byBlock = (n: string): string | undefined => {
    const c = probe.withheld?.[n];
    return c !== undefined && unread.has(c) && !(n in probe.values) ? c : undefined;
  };
  const out = new Map<string, string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const p of doc.params) {
      if (!engineSolved(p) || out.has(p.name) || unfound.has(p.name) || isImposed(imposed, p.name))
        continue;
      for (const n of relationReads(p)) {
        const block = out.get(n) ?? byBlock(n);
        if (block === undefined) continue;
        out.set(p.name, block);
        grew = true;
        break;
      }
    }
  }
  return out;
}

/**
 * The node's solved params whose relations validation refuses as ones that do not read them
 * (notReadByItsRelation): refused by the solve in validation's words, before any search, and left
 * out of the structure gate's count. Validation reads the sheet as written: a sized design's
 * document it never reads, so there none is refused this way and the gate reports each itself. The
 * walk validation makes runs only for a relation the analysis already finds not reaching its own
 * param, since the analysis reads each quantity and validation the device whole.
 */
function refusedParams(node: NodeRef): string[] {
  if (node.cornerCheckTree) return [];
  const { doc } = node;
  const report = structureOf(doc);
  const candidates = new Set(
    report.relations
      .filter(
        (x) =>
          x.determines === null &&
          x.level === '' &&
          !(report.depends[x.id] ?? []).includes(`p:${x.about}`),
      )
      .map((x) => x.about),
  );
  if (!candidates.size) return [];
  return doc.params
    .filter(
      (p) => candidates.has(p.name) && engineSolved(p) && notReadByItsRelation(writtenOf(doc), p),
    )
    .map((p) => p.name);
}

/** The structural analysis of a sized document whose names include columns of `table`: each
 *  pass-through column under the name the sizing puts it in scope by (mergeSized), its own or,
 *  where the engine or the sheet's scope already holds that name, `table__<column>`. Read once per
 *  document and table. */
function withColumns(doc: LinedSheet, table: DeviceTable): StructureReport {
  const origin = structureOrigin(doc);
  let byTable = WITH_COLUMNS.get(origin);
  if (!byTable) WITH_COLUMNS.set(origin, (byTable = new WeakMap()));
  let report = byTable.get(table);
  if (!report) {
    // The names the sheet's scope already holds where the sizing merges its columns: its params,
    // its equations, its blocks' outputs and the table's metadata scalars (`T`, `UT`, `w`).
    const own = new Set([
      ...doc.params.map((p) => p.name),
      ...doc.equations.map((e) => e.name),
      ...membersOf(doc).flatMap(namesProvided),
      ...Object.keys(metaScalars(table.meta)),
    ]);
    const columns = new Set(
      passthroughKeys(table.grid).map((c) => {
        const name = passthroughName(c);
        return name === c && own.has(c) ? affixedColumn(c) : name;
      }),
    );
    report = structureOfLines(doc, { columns: (path) => (path === '' ? columns : undefined) });
    byTable.set(table, report);
  }
  return report;
}
const WITH_COLUMNS = new WeakMap<LinedSheet, WeakMap<DeviceTable, StructureReport>>();

/** The simplifications a document declares on itself, by name: the ones its findings must not ask
 *  to declare again. */
function declaredOn(doc: LinedSheet): SimplificationName[] {
  const list: unknown = doc.simplifications;
  if (!Array.isArray(list)) return [];
  return SIMPLIFICATION_NAMES.filter((n) =>
    list.some((s) => (typeof s === 'string' ? s : isPlainObject(s) ? s.name : undefined) === n),
  );
}

/** The simplifications the engine evaluates under which the structural analysis finds each of
 *  `names` alone: the ones that would separate a group of solved params that read each other.
 *  None applied; named only. */
function separatedBy(doc: LinedSheet, names: readonly string[]): SimplificationName[] {
  // Whatever the sheet declares: the full circuit's result reads the same with a declaration as
  // without one.
  if (names.length < 2) return [];
  return SIMPLIFICATION_NAMES.filter((s) =>
    names.every((n) =>
      searchOrderOfLines(doc, [s]).some((set) => set.length === 1 && set[0] === n),
    ),
  );
}

/** How a block is evaluated on the simplified circuit: covered by its entry's declaration, else by
 *  the one covering its parent; its own document's, read where it is evaluated, is nearer still. */
function childCircuit(
  declared: NodeRef['declared'],
  circuit: 'simplified',
  path: readonly string[],
  covered: SimplificationRead | undefined,
  block: Member,
  parent: LinedSheet,
): Pick<NodeRef, 'circuit' | 'covered' | 'path' | 'declared'> {
  const own = noted(
    declared,
    declarationIn(block.simplifications, parent, path),
    `entry:${path.join(PATH_SEP)}`,
  );
  const by = own ?? covered;
  return { circuit, path, ...(by ? { covered: by } : {}), ...(declared ? { declared } : {}) };
}

/** Note a declaration read on the simplified circuit (NodeRef.declared); none where nothing is
 *  declared there. */
function noted(
  declared: NodeRef['declared'],
  read: SimplificationRead | undefined,
  where: string,
): SimplificationRead | undefined {
  if (read && declared) declared.set(where, read);
  return read;
}

/** The first simplification a list declares that the engine evaluates, read where it is declared:
 *  a typed drain voltage reads `doc`'s typed params and the constants. A name the engine does not
 *  evaluate covers nothing (validation refuses it). */
function declarationIn(
  list: unknown,
  doc: LinedSheet,
  at: readonly string[],
): SimplificationRead | undefined {
  const s = firstSimplification(list);
  if (!s) return undefined;
  if (s.form === 'bare') return { name: s.name, vds: 'own-gate', at };
  const values: Record<string, number> = {};
  for (const p of doc.params) if (Number.isFinite(p.value)) values[p.name] = p.value;
  const vds =
    typeof s.vds === 'string'
      ? evalFinite(s.vds, values, scalarScope(values), NO_WARN, 'simplification vds')
      : undefined;
  return { name: s.name, vds: vds ?? NaN, at };
}

/** A transistor's line as the simplified circuit reads it under `s`: a device that is not
 *  diode-connected is read at a drain voltage equal to its own gate voltage (the diode diagonal),
 *  or at the typed one. A diode-connected device, and any device no declaration covers, is read as
 *  stated. */
function simplifiedLine(line: TransistorLine, s: SimplificationRead | undefined): TransistorLine {
  if (!s || line.diode === true) return line;
  const typed = String(s.vds);
  return s.vds === 'own-gate'
    ? { ...line, diode: true, states: { ...line.states, vds: undefined } }
    : { ...line, states: { ...line.states, vds: { expr: typed, written: typed } } };
}

/** Whether a document's tree declares a simplification the engine evaluates, on a sheet or on a
 *  block entry. */
function declaresSimplification(doc: LinedSheet): boolean {
  const named = (list: unknown): boolean => firstSimplification(list) !== undefined;
  return (
    named(doc.simplifications) ||
    membersOf(doc).some(
      (b) =>
        named(b.simplifications) ||
        (!isLine(b) && b.doc !== undefined && declaresSimplification(b.doc)),
    )
  );
}

/** Whether a document's tree solves anything: a param of it or of a block below it that the engine
 *  solves. */
const solvesSomething = (doc: LinedSheet): boolean =>
  doc.params.some(engineSolved) ||
  doc.blocks.some((b) => b.doc !== undefined && solvesSomething(b.doc));

/** A range read for a param that states none: the physical one its wiring gives a node, or the
 *  table's for a length — or why none could be read. */
type FoundRange =
  | (Pick<SolveRange, 'range' | 'note' | 'wires' | 'wiring'> & { from: 'wiring' | 'table' })
  | { why: string; wires?: string[] };

/** The ranges read for one sheet of a tree (see rangesOfTree): its own params', by name, each
 *  block's below it, and a key that says them all, for the memo of child results. */
interface FoundNode {
  ranges: ReadonlyMap<string, FoundRange>;
  blocks: ReadonlyMap<string, FoundNode>;
  key: string;
}

/** What in a sheet's own math reads the table's temperature scalars, `T` and `UT` (see
 *  metaScalars) — an equation, a check, a block override, an imposed level, an element value, a solved
 *  relation — each as a message names it. None where the sheet shadows both with a name of its
 *  own. */
function temperatureReaders(doc: LinedSheet): string[] {
  let out = TEMPERATURE_READERS.get(doc);
  if (!out) TEMPERATURE_READERS.set(doc, (out = readTemperatureReaders(doc)));
  return out;
}

/** temperatureReaders, by document: a search evaluates one document at every probe. */
const TEMPERATURE_READERS = new WeakMap<LinedSheet, string[]>();

function readTemperatureReaders(doc: LinedSheet): string[] {
  const own = new Set([...doc.params.map((p) => p.name), ...doc.equations.map((e) => e.name)]);
  const thermal = ['T', 'UT'].filter((n) => !own.has(n));
  const reads = (expr: unknown): boolean => {
    if (typeof expr !== 'string') return false;
    try {
      return ALL_NAMES.compile(expr).names.some((n) => thermal.includes(n));
    } catch {
      return false;
    }
  };
  const out: string[] = [];
  for (const e of doc.equations) if (reads(e.expr)) out.push(`equation "${e.name}"`);
  for (const c of doc.checks) if (reads(c.lhs) || reads(c.rhs)) out.push(`check "${c.id}"`);
  for (const b of membersOf(doc))
    for (const [k, v] of Object.entries(b.params ?? {}))
      if (reads(v)) out.push(`block "${b.name}" override ${k}`);
  for (const [w, v] of Object.entries(isPlainObject(doc.levels) ? doc.levels : {}))
    if (reads(v)) out.push(`levels "${w}"`);
  for (const e of Array.isArray(doc.elements) ? doc.elements : [])
    if (reads(e?.value)) out.push(`component "${e.name}"`);
  for (const p of doc.params) {
    const rel = solvedRelation(p);
    if (rel && (reads(rel.lhs) || reads(rel.rhs))) out.push(`the relation solving "${p.name}"`);
  }
  return out;
}

/** An engine with no constant map, whose free names include the ones the shared engine reads as
 *  constants — `T` among them, which the table's metadata overrides (metaScalars). */
const ALL_NAMES = createEngine({});

/** A value that is a plain object (not null, not an array). */
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * One evaluation pass. `solved` overrides the seeded values of the params the engine solves (the
 * point a search is probing); everything else behaves as if the doc had those values. Every call
 * is one evaluation charged to the tree's budget, children's included.
 *
 * `unfound` names the params a failed solve of this node did not find, each with its cause (see
 * withUnfound): they are not seeded, and enter `withheld` from the start, so whatever reads them —
 * directly or through other values — is withheld in turn, exactly as a composed block's withheld
 * outputs are.
 */
function evaluateOnce(
  node: NodeRef,
  solved?: Readonly<Record<string, number>>,
  unfound?: ReadonlyMap<string, string>,
): SheetResult {
  const { doc, table, budget } = node;
  budget.left--;
  budget.counted++;
  const warnings: QAWarning[] = [];
  const withheld: Withheld = new Map(unfound);
  // A name with no number because another item failed makes the warning about it a consequence: it
  // carries that item as its cause. Only this node's own names are read so — a child's warnings
  // arrive already attributed (rollUp), in the child's own namespace.
  const warn = (w: QAWarning): void => {
    const cause =
      w.cause === undefined && w.rule === 'sheet-undeclared' && w.symbol !== undefined
        ? withheld.get(w.symbol)
        : undefined;
    // A param of this sheet is defined, whether or not a search found it: one withheld has no value
    // because its search did not land, which the search says, and is never "not defined".
    if (cause !== undefined && doc.params.some((p) => p.name === w.symbol)) return;
    // A name the structure gate withheld: the gate's own finding says why it has no value.
    if (cause === STRUCTURE) return;
    warnings.push(cause === undefined ? w : { ...w, cause });
  };
  const rollUp = (w: QAWarning): void => void warnings.push(w);
  const values: Record<string, number> = {};

  // 0. Device-metadata scalars — the same scope derive/tableScope uses: T/UT (so
  //    temperature-aware author math and the γ-model noise evaluate at the table's
  //    characterization temperature) and the characterization width `w`. A name the sheet
  //    declares is the sheet's: where it has no number, the table's is not read in its place.
  const declares = (n: string): boolean =>
    doc.params.some((p) => p.name === n) || doc.equations.some((e) => e.name === n);
  if (table)
    for (const [n, v] of Object.entries(metaScalars(table.meta))) if (!declares(n)) values[n] = v;

  // 1. Seed top-level scalar params (a parent supplies a child's via its block's params). A solved
  //    param takes the value the search is probing in place of its stored one.
  for (const p of doc.params) {
    if (unfound?.has(p.name)) continue;
    const v = ownOf(solved, p.name) ?? ownOf(node.imposed, p.name) ?? p.value;
    if (Number.isFinite(v)) values[p.name] = v;
    // A choice given to the search with nothing found for it (withFound): what reads it is withheld
    // on its own item, which says so.
    else if (finds(p)) {
      withheld.set(p.name, p.name);
      warn({
        rule: 'sheet-find',
        severity: 'error',
        message: `no value was found for "${p.name}", so what reads it is not calculated`,
        location: p.name,
      });
    }
  }
  // 1b. A declared axis-sign selector is a fact about a table, not a decision: it takes the axis
  //     direction of the tables its devices read, as T, UT and w are read from the table, and the
  //     result says so (selectorWarnings). Where none records a direction the typed value stands.
  const selectors = selectorSourcesOf(node);
  for (const s of selectors) {
    if (s.from === 'table') values[s.name] = s.value;
    // Tables that disagree leave it no value: what reads it is withheld on its own item, never
    // evaluated at the typed value the engine just said is wrong for one of them.
    if (s.from === 'conflict') {
      delete values[s.name];
      withheld.set(s.name, s.name);
    }
  }
  for (const w of selectorWarnings(selectors)) warn(w);
  const scope = sheetScope(doc, values); // closes over the mutated `values`

  // 2. Compose children FIRST, so the parent can reference their provided scalars
  //    (name__key) in its own givens/equations/checks.
  const blocks = membersOf(doc).length
    ? evalBlocks(node, values, scope, warn, rollUp, withheld)
    : undefined;

  // 3. Size the sheet's own transistor, where it states one. One the structure gate withholds is
  //    not sized, and what reads it follows from the gate.
  const own = ownLine(doc);
  if (own && node.gated?.device)
    for (const n of DEVICE_NAMES) if (!(n in values)) withheld.set(n, STRUCTURE);
  const equations = new Set(doc.equations.map((e) => e.name));
  const sized =
    own && !node.gated?.device
      ? sizeLine(own, { table, scope, values, into: values, withheld, equations, warn }, node)
      : undefined;
  const sizing = sized?.report;
  for (const n of withheld.keys()) delete values[n];

  // 3b. A structural problem confined to equations leaves the design standing: it is said here, and
  //     each equation it is about fails with it (itemsOf). One that reaches the design is the
  //     solve's failure instead.
  //     A value that a block does not provide has a finding of its own, by its name, because the
  //     sheet's validation finds the same (standingFindings).
  if (node.gated && !node.gated.device && !node.gated.design) {
    const raise = (
      problems: readonly StructureFinding[],
      symbol?: string,
      severity: 'warning' | 'error' = 'warning',
    ): void => {
      if (problems.length)
        warn({
          rule: 'sheet-structure',
          severity,
          message: structureMessage(problems),
          location: problems[0].relations[0] ?? '',
          ...(symbol !== undefined ? { symbol } : {}),
        });
    };
    const provided = (f: StructureFinding): string | undefined =>
      f.why === 'unresolved' && f.names.length === 1 && splitProvide(f.names[0])
        ? f.names[0]
        : undefined;
    // A name declared twice is refused by the sheet's validation, in the same words.
    const twice = (f: StructureFinding): boolean => f.why === 'duplicate';
    for (const f of node.gated.problems) if (twice(f)) raise([f], undefined, 'error');
    raise(node.gated.problems.filter((f) => provided(f) === undefined && !twice(f)));
    for (const f of node.gated.problems) if (provided(f) !== undefined) raise([f], provided(f));
  }

  // 4. Author equations, in document order. An equation that cannot RESOLVE (missing quantity,
  //    parse error) is skipped with a plain warning — graceful degradation for optional
  //    data. An equation that resolves but computes NON-FINITE from finite inputs (sqrt of a
  //    negative headroom, a division by zero) means the design math itself broke at this
  //    point, so it is an error: feasibility must fail closed even when no check happens to
  //    reference the equation. An equation that only advisory requirements read decides nothing, as
  //    they do (Status.advisory), so there it is a warning.
  let advisory: ReadonlySet<string> | undefined;
  for (const equation of doc.equations) {
    // An equation the structure gate withholds is not evaluated.
    if (node.gated?.equations.has(equation.name)) {
      withheld.set(equation.name, STRUCTURE);
      delete values[equation.name];
      continue;
    }
    const r = evalScalar(equation.expr, values, scope, warn, `equation "${equation.name}"`);
    // An equation takes the place of a device quantity of its name, also where it has no number.
    delete values[equation.name];
    if (r === undefined) {
      // Undefined because it read a withheld name: whatever reads it next follows from the same
      // block.
      const cause = causeIn(withheld, equation.expr, values);
      if (cause !== undefined) withheld.set(equation.name, cause);
      continue;
    }
    if (!Number.isFinite(r)) {
      advisory ??= advisoryValues(writtenOf(doc));
      warn({
        rule: 'sheet-nonfinite',
        severity: advisory.has(equation.name) ? 'warning' : 'error',
        message: `equation "${equation.name}" evaluated to a non-finite number from resolved inputs`,
        location: equation.name,
      });
      continue;
    }
    values[equation.name] = r;
  }

  // 5. Checks → signed margins, then the checks the engine adds (engineChecks): the region this
  //    device must operate in.
  const { nearMiss } = node.settings;
  const checks = doc.checks.map((check) => evalCheck(check, values, scope, warn, nearMiss));
  if (own && engineChecks(own).length) checks.push(regionCheck(own, sized ?? {}, nearMiss));

  // 5b. A temperature the table did not state, read by this sheet's own math. A device sized on
  //     the table carries the note on its sizing (SizingReport.fallbacks); a sheet that sizes
  //     none here would read the 27 °C default silently, so it says so itself.
  if (table && !sizing?.ok && table.meta.filled?.includes('temp')) {
    const readers = temperatureReaders(doc);
    const note = readers.length ? tableFallbacks(table).find((n) => n.quantity === 'T') : undefined;
    if (note)
      warn({
        rule: 'sheet-table-temperature',
        severity: 'warning',
        message:
          `${readers.join(', ')} ${readers.length > 1 ? 'read' : 'reads'} the table's ` +
          `temperature (T or U_T), and no device here is sized on that table to say so: ` +
          fallbackMessage(note),
        location: 'T',
      });
  }

  // 6. Overall feasibility, fail-closed: the sheet's own transistor sized, what the sheet evaluated
  //    stands (holdsUp), and EVERY child is feasible.
  const feasible =
    (!own || sized !== undefined) &&
    holdsUp(sizing, values, checks, warnings) &&
    (blocks?.every((c) => c.feasible) ?? true);

  const out: SheetResult = {
    values,
    sizing,
    checks,
    feasible,
    warnings,
    ...(blocks ? { blocks } : {}),
    ...(withheld.size ? { withheld: Object.fromEntries(withheld) } : {}),
    ...(selectors.length ? { selectors } : {}),
    ...(node.unsearched?.size ? { unsearched: Object.fromEntries(node.unsearched) } : {}),
    ...(node.gated ? { structure: node.gated.problems } : {}),
  };
  return out;
}

/** How close a solved param must be to its root, as a fraction of its value or of its stated
 *  range (see tolAt): the default of Settings.solveTolRel, which says why. */
export const SOLVE_TOL_REL = DEFAULT_SETTINGS.solveTolRel;

/** The least a held expression may move across its range, as a fraction of what its own param's
 *  term moves. For a node under a gate the rest of the expression is a gate-source voltage, which
 *  moves the same way as the node, and for a current balance (`I_bias - p__id`) it is the other
 *  branch's current, which moves against the param's own: either way the true ratio is at least
 *  one, and a cancelled or unresponsive relation leaves rounding error, some ten orders below
 *  this. */
const HOLD_SLOPE_MIN = 1e-6;

/** How many sweeps a set of solved params that depend on each other gets: the default of
 *  Settings.solveSweeps, which says why. */
export const SOLVE_SWEEPS = DEFAULT_SETTINGS.solveSweeps;

/** Probes one search may spend, approximately — a backstop far above what a search needs on a
 *  finite range (the interpolation steps fall back to halving whenever they stop gaining, so
 *  twenty-odd halvings bound it in practice); the shared budget is the real ceiling. It is checked
 *  once per step, so a step that stops to go round a stretch that does not evaluate, or to narrow
 *  a closed bracket, can carry one search a few tens of probes past it. */
const SEARCH_MAX_PROBES = 200;

/** The evaluations one composed tree may spend: the default of Settings.solveEvaluations, which
 *  says why. */
export const SOLVE_EVALUATIONS = DEFAULT_SETTINGS.solveEvaluations;

/** The evaluations left to one composed evaluation, shared by every node of the tree, and the
 *  children it has evaluated so far (see evaluateChild). */
interface SolveBudget {
  left: number;
  /** Evaluations made so far, counting a child result read back as the evaluations it took. */
  counted: number;
  /** Each child evaluated so far, by its inputs: the result, and the most a fresh evaluation of it
   *  could spend. */
  readonly children: Map<string, { res: SheetResult; cost: number }>;
}

/** The evaluation, marked infeasible, with the failure as its solve outcome and its message as one
 *  more error warning. */
function solveFailed(res: SheetResult, failure: SolveFailure, doc?: LinedSheet): SheetResult {
  return failedWith(res, failure, doc && solveCause(doc, res, failure));
}

/** One failure of a node's solve, with the evaluation it stopped on (see withUnfound). */
interface Failed {
  /** The param whose own statement failed, where the failure is about that one param's statement:
   *  its item carries it (searchItems). */
  param?: string;
  /** The params a failure of their own statements is about, where it is about several (a missing
   *  range): each one's item carries it (searchItems). */
  params?: readonly string[];
  failure: SolveFailure;
  /** The cause today's failure record was derived from. */
  cause: Cause;
  probe: SheetResult;
}

/**
 * A failed solve, with what it did not find withheld. Each of `failed` is a failure the solve
 * raised, with the evaluation it stopped on; its values for the params in `unfound` are trial
 * values, not answers, and so is everything computed from them. The node is evaluated once more
 * with those params not seeded (evaluateOnce), so each of them, and everything that reads one
 * directly or through other values — an equation, a device whose givens read it, a block whose
 * override reads it, a check — is withheld with its cause (SheetResult.withheld), and a check that
 * reads one is `na`. What reads none of them is evaluated from the same inputs as in every probe,
 * and reads the same. The params found keep the values they landed on (`at`), unless one landed
 * by reading a param not found, which is then not found either.
 *
 * That evaluation runs on an allowance of its own, with a copy of the tree's record of the
 * children it has evaluated: a child whose inputs do not change is read back from it, the solve's
 * own budget, often spent by now, does not starve a child the failure does not touch, and nothing
 * the tree's own evaluations spend or read back changes with it. So it is made at every depth: a
 * block's report withholds what its own failed search did not find, as the top's result does.
 *
 * Each failure is raised as an error, in the order the solve met them. The solve outcome is the
 * last of them.
 */
function withUnfound(
  node: NodeRef,
  failed: readonly Failed[],
  unfound: ReadonlyMap<string, string>,
  at?: Readonly<Record<string, number>>,
): SheetResult {
  const raise = (res: SheetResult, notFound: ReadonlyMap<string, string>): SheetResult => {
    let out = res;
    for (const f of failed)
      out = failedWith(out, f.failure, solveCause(node.doc, f.probe, f.failure));
    const outcome = failed[failed.length - 1].failure;
    return { ...out, solve: outcome, items: searchItems(failed, notFound) };
  };
  if (!unfound.size) return raise(failed[failed.length - 1].probe, unfound);
  const budget: SolveBudget = {
    left: node.settings.solveEvaluations,
    counted: 0,
    children: new Map(node.budget.children),
  };
  // A solved param kept is one that landed, but where its relation reads a param not found, it
  // landed on that param's trial value, and is not found either. Each pass withholds at least one
  // more param or ends, so this ends.
  const all = new Map(unfound);
  const causes = new Set(unfound.values());
  let evaluated: SheetResult;
  for (;;) {
    evaluated = evaluateOnce({ ...node, budget }, at, all);
    const more = readersOfUnfound(node.doc, evaluated, all, causes);
    if (!more.size) break;
    for (const [n, c] of more) all.set(n, c);
  }
  const res = raise(evaluated, all);
  // The findings that follow from the params not found come after the failures they follow from,
  // so the solve's own message stays the first error a reader meets, as on the probe.
  const follows = (w: QAWarning): boolean => w.cause !== undefined && causes.has(w.cause);
  return {
    ...res,
    warnings: [...res.warnings.filter((w) => !follows(w)), ...res.warnings.filter(follows)],
  };
}

/**
 * The solved params of `doc` not yet in `unfound` whose relation, in `res` — evaluated with
 * `unfound` withheld — reads a name withheld for one of `causes`, each with that cause. Such a param
 * cannot be searched: its relation reads a value nobody found.
 */
function readersOfUnfound(
  doc: LinedSheet,
  res: SheetResult,
  unfound: ReadonlyMap<string, string>,
  causes: ReadonlySet<string>,
  among?: ReadonlySet<string>,
): Map<string, string> {
  const out = new Map<string, string>();
  const withheld = new Map(Object.entries(res.withheld ?? {}));
  for (const p of doc.params) {
    if (unfound.has(p.name) || !engineSolved(p) || (among && !among.has(p.name))) continue;
    const rel = solvedRelation(p);
    const c =
      rel && (causeIn(withheld, rel.lhs, res.values) ?? causeIn(withheld, rel.rhs, res.values));
    if (c !== undefined && causes.has(c)) out.set(p.name, c);
  }
  return out;
}

/** An evaluation whose solve failed. Its finding names the first param the failure is about, unless
 *  no search ran because the statements could not be solved as written, and carries the block the
 *  failure traces back to, where it has one, as its cause. */
function failedWith(res: SheetResult, failure: SolveFailure, cause?: string): SheetResult {
  return {
    ...res,
    feasible: false,
    solve: failure,
    warnings: [
      ...res.warnings,
      {
        rule: 'sheet-solve',
        severity: 'error',
        message: failure.message,
        ...(failure.kind === 'not-settled' && failure.why === 'malformed'
          ? {}
          : { location: failedParams(failure)[0] }),
        ...(cause !== undefined ? { cause } : {}),
      },
    ],
  };
}

/** The block a failed solve of `doc` traces back to, where it has one: the relation of a param it
 *  names reads, in the evaluation it failed on, a name a composed block withheld (see Withheld).
 *  Such a search had nothing to steer by; the block that withheld it is the finding. */
function solveCause(doc: LinedSheet, res: SheetResult, f: SolveFailure): string | undefined {
  if (!res.withheld) return undefined;
  const withheld = new Map(Object.entries(res.withheld));
  for (const name of failedParams(f)) {
    const p = doc.params.find((q) => q.name === name);
    const rel = p && solvedRelation(p);
    const c =
      rel && (causeIn(withheld, rel.lhs, res.values) ?? causeIn(withheld, rel.rhs, res.values));
    // What the structure gate withheld is this failure's own: the gate's failure is the root.
    if (c !== undefined && c !== STRUCTURE) return c;
  }
  return undefined;
}

/**
 * Evaluate a sheet document — the single public entry. A doc that declares an operating
 * range dispatches to the range wrapper; everything else, and every step the engine takes
 * below the top of a tree (composed children, solver probes, the range-end runs themselves),
 * goes through evaluateNode — which structurally has no range branch, so "range ends evaluate
 * only at the top" holds with no runtime guard to maintain. `opts.cornerCheck` marks a sized design asked
 * about at another condition, and `opts.settings` gives the tolerances and caps the whole
 * evaluation runs under (see EvaluateOptions).
 */
export function evaluateSheet(
  authored: SheetDoc,
  table?: DeviceTable,
  resolveDevice?: DeviceResolver,
  opts: EvaluateOptions = {},
): SheetResult {
  // A document in a format this app does not read is not evaluated: rebuilding its meaning from
  // keys this engine does not know would report on a design nobody wrote.
  if (formatOf(authored) === 'unknown') {
    const warnings = formatProblems(authored);
    // The version the document declares, beside the finding the format check raised.
    const items = withFindings(
      [{ kind: 'sheet', path: [], name: '', status: 'ok' }],
      warnings,
      undefined,
      'evaluation',
    ).map((i) =>
      i.status === 'failed' && i.cause.kind === 'not-read' && i.cause.data.why === 'format'
        ? {
            ...i,
            cause: {
              ...i.cause,
              data: {
                ...i.cause.data,
                declared: (authored as { formatVersion?: unknown }).formatVersion,
              },
            },
          }
        : i,
    );
    return {
      values: {},
      checks: [],
      feasible: false,
      warnings,
      items,
      verdict: designVerdict(undefined, items),
    };
  }
  // A choice given to the search is evaluated at the value found for it (withFound).
  return evaluateLines(linesOf(withFound(authored)), table, resolveDevice, opts);
}

/**
 * evaluateSheet for a sheet whose transistors are lines (linesOf), which is what every calculation
 * reads: the one a document gives, or one a corner check rewrote (cornerCheckDoc).
 */
export function evaluateLines(
  sheet: LinedSheet,
  table?: DeviceTable,
  resolveDevice?: DeviceResolver,
  opts: EvaluateOptions = {},
): SheetResult {
  // A block that declares its channel type and would inherit a table of the other type is bound
  // to the one loaded device of its type, or withheld where none or several are, wherever the
  // resolver says which are loaded (bindLinesByPolarity). Every evaluation of a sheet passes
  // here, so the design point, a checked condition, a sweep and a sensitivity read the same binding.
  const polar = bindLinesByPolarity(
    sheet,
    table?.meta.polarity?.device,
    channelLookup(resolveDevice, table),
  );
  const notes = polar.bound.map(polarityBindingNote);
  // An axis-sign selector a table sets reads the table's sign in the sheet itself, so nothing
  // read before the evaluation sees the typed value (withTableSelectors). A block bound above reads
  // the sign of the table it is bound to.
  const doc = withTableSelectors(polar.doc, table, resolveDevice);
  // One list of assumed inputs for the whole question: the caller's, or else the document's own,
  // so the centre and the range ends of one evaluation never read two different lists. The
  // settings are read once here, held to their limits, and every node, solve, range end and
  // wiring walk of the evaluation reads that one value.
  const asked: EvaluateOptions = {
    ...opts,
    assumed: opts.assumed ?? dcInputs(writtenOf(doc)).assumed,
    settings: settingsFrom(opts.settings ?? DEFAULT_SETTINGS),
  };
  // rangePoints reads only well-formed lists: evaluate never throws, and a malformed doc
  // (operatingRange or operatingAxes as a string or object — validation's problem) degrades to a
  // plain evaluation, not a TypeError.
  const res = rangePoints(doc).length
    ? evaluateWithRange(doc, table, resolveDevice, asked)
    : evaluateNode(doc, table, resolveDevice, 0, asked);
  return notes.length ? { ...res, warnings: [...res.warnings, ...notes] } : res;
}

/** How a caller asks evaluateSheet about a document. */
export interface EvaluateOptions {
  /** The document is a sized design (see cornerCheckDoc) asked about at another condition: its point
   *  is classified like a range end's (cornerCheckOutcome). */
  cornerCheck?: boolean;
  /** The assumed DC inputs the design rests on (dcInputs). Where any are listed the point has no
   *  compliance answer, though its wiring is still checked (see pointOutcome), and no range end is
   *  run. Absent, the document's own list is read, so the centre and the range ends agree. */
  assumed?: readonly string[];
  /** The tolerances and caps to evaluate under (see Settings). Absent: DEFAULT_SETTINGS. */
  settings?: Settings;
  /** Keep each sized block's full operating point on its report (SheetBlockReport.point). Asked
   *  for by the run a designer reads, the design where it is sized; left off by sweeps, held
   *  conditions and range ends, which would otherwise hold one point per device per evaluation. */
  operatingPoint?: boolean;
  /** Solved params imposed at given values, so the evaluation is one pass with no search: by name for
   *  the top sheet's own, by block path for a block's (`amp.V_x`, see childPath). An imposed param is
   *  not an unknown; it takes the value as an authored one would. Imposing every solved value of a
   *  result (see solvedValuesIn) holds that design while something else is moved. */
  imposed?: Readonly<Record<string, number>>;
  /** One small-signal property of one device taken `factor` times larger, everything else about
   *  that device held (see SizeQuery.perturb): `device` is OWN_DEVICE for the top sheet's own and a
   *  block path for a block's, as findings name it (see devicesIn). For reading how hard the
   *  sheet's formulas lean on a property; it never describes the hardware. */
  perturb?: Readonly<{ device: string; key: string; factor: number }>;
  /** Ask only this point of the operating range, by its name in rangePoints (a corner's key or a
   *  named end's name): a probe that reads one check living on one point need not run the others.
   *  Absent: every point is asked. */
  rangePoint?: string;
  /** What this same call returned for the document's own operating point, where the caller has it:
   *  the ends of the range are then asked of that result, and the point is not evaluated again. */
  centre?: SheetResult;
}

/** How one node of a tree is evaluated (see evaluateNode): the tree's evaluation budget, and, at
 *  the top, how its point is classified. */
interface NodeOptions extends EvaluateOptions {
  budget?: SolveBudget;
  /** The ranges read at the top of the tree for this node's params that state none; absent at
   *  the top, which reads them (see rangesOfTree). */
  found?: FoundNode;
  /** The circuit the node is evaluated on, and on the simplified one the declaration covering it
   *  from above and its path (see NodeRef). */
  circuit?: NodeRef['circuit'];
  covered?: NodeRef['covered'];
  path?: NodeRef['path'];
  declared?: NodeRef['declared'];
  /** A block of a sized design (see NodeRef.cornerCheckTree); the top of one says `held`. */
  cornerCheckTree?: true;
}

/**
 * Evaluate one node of a sheet tree: solve it (below). A node below the top returns its solved
 * result as it is — its wiring is read when the whole tree has settled. At the top, the run is
 * classified once as a compliance point (pointOutcome), and then, only where its sizing stood,
 * every node's wiring is read on that settled design: the children's (finishWiring), then the
 * top's own walk (withNodes) — so a solver probe's intermediate value is never a wiring
 * disagreement, and a point with no sized design reports not-evaluated rather than findings (see
 * withoutWalk). A call at the top of a tree (no budget passed) starts the tree's evaluation budget.
 * A sized design (`opts.cornerCheck`) also says, once per gate a hold keeps at its design-point value, that the
 * figures rest on that gate not moving (idealBiasWarnings).
 */
function evaluateNode(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  depth: number,
  opts: NodeOptions = {},
): SheetResult {
  const settings = opts.settings ?? DEFAULT_SETTINGS;
  // The items and the verdict name the entries of the file.
  const written = writtenOf(doc);
  const found =
    opts.found ?? (depth === 0 ? rangesOfTree(doc, { table, resolveDevice }) : undefined);
  // On the simplified circuit, this sheet's own declaration is the nearest to its device.
  const path = opts.path ?? [];
  const covered = opts.circuit
    ? (noted(
        opts.declared,
        declarationIn(doc.simplifications, doc, path),
        `sheet:${path.join(PATH_SEP)}`,
      ) ?? opts.covered)
    : undefined;
  const node: NodeRef = {
    doc,
    table,
    resolveDevice,
    depth,
    budget: opts.budget ?? freshBudget(settings),
    settings,
    ...(found ? { found } : {}),
    ...(opts.imposed ? { imposed: opts.imposed } : {}),
    ...(opts.perturb ? { perturb: opts.perturb } : {}),
    ...(opts.circuit ? { circuit: opts.circuit, path } : {}),
    ...(opts.declared ? { declared: opts.declared } : {}),
    ...(covered ? { covered } : {}),
    ...(opts.cornerCheck === true || opts.cornerCheckTree
      ? { cornerCheckTree: true as const }
      : {}),
  };
  // A sheet that declares a simplification is solved on its simplified circuit first, and reported
  // beside the result (simplifiedReport); never where the run holds hardware or solved values.
  // Where the simplified circuit found every solved param, the full circuit starts from there.
  const simple =
    depth === 0 &&
    opts.circuit === undefined &&
    opts.cornerCheck !== true &&
    opts.imposed === undefined &&
    opts.perturb === undefined &&
    declaresSimplification(doc) &&
    solvesSomething(doc)
      ? simplifiedReport(node)
      : undefined;
  const start = simple ? simplifiedStart(doc, simple) : undefined;
  const solving = start ? { ...node, start } : node;
  const solvedRaw = solveNode(solving);
  const simplified = simple ? withFullCircuit(node, simple, solvedRaw, start) : undefined;
  const solvedRun = withSettledInSet(
    withItems(written, withHeld(doc, solvedRaw)),
    SEARCHED_TOGETHER.get(solving),
    NESTED_PAIRS.get(solving),
  );
  // A solved param imposed at a given value is named on the result: its relation was not read.
  const held = doc.params
    .filter((p) => engineSolved(p) && opts.imposed !== undefined && p.name in opts.imposed)
    .map((p) => p.name);
  const solved = held.length
    ? withImposedMarks(written, { ...solvedRun, imposed: held }, held)
    : solvedRun;
  if (depth > 0) return solved;
  // A corner check's result carries its sized-design verdict, written by the function that writes a range
  // end's: a held centre and its ends are separate points, each read from its own list.
  // Each block's own list is the run's list under its path, and its verdict is read from it: a
  // design verdict where the run sizes it, the sized design's where the run holds the hardware.
  const top = (r: SheetResult): SheetResult => {
    const blocks = withSimplificationReads(
      doc,
      blockLists(written, r.items, r.blocks, opts.cornerCheck === true),
      simplified?.declared,
    );
    const listed = {
      ...r,
      warnings: standingFindings(written, r.items ?? [], r.warnings),
      ...(blocks ? { blocks } : {}),
    };
    const withBlocks = simplified
      ? {
          ...listed,
          simplified,
          verdict: designVerdict(written, r.items ?? [], [], simplified.items),
        }
      : listed;
    if (opts.cornerCheck !== true) return withBlocks;
    const sizedVerdict = endVerdict(r.items, written);
    return sizedVerdict ? { ...withBlocks, sizedVerdict } : withBlocks;
  };
  const idealBiases = opts.cornerCheck ? idealBiasWarnings(doc) : [];
  const imposedNote = imposedWarnings(solved);
  const res =
    idealBiases.length || imposedNote.length
      ? { ...solved, warnings: [...solved.warnings, ...idealBiases, ...imposedNote] }
      : solved;
  const point = pointOutcome(res, opts.cornerCheck === true, opts.assumed);
  const keepPoint = opts.operatingPoint === true;
  if (!point.sized) {
    const unwalked = withoutWalk(doc, finishWiring(res, false, settings, keepPoint));
    return top(withItems(written, { ...unwalked, point }, opts.assumed));
  }
  const out = withNodes(
    doc,
    finishWiring(res, true, settings, keepPoint),
    table,
    STANDALONE,
    settings,
  );
  // The point was classified before the wiring was read; a selector the table contradicts then
  // leaves the run infeasible, so a centre that complied does not.
  const raised = out.warnings.slice(res.warnings.length).find((w) => w.severity === 'error');
  return top(
    withItems(
      written,
      {
        ...out,
        point:
          raised && point.state === 'complies'
            ? { ...point, state: 'does-not-comply', error: raised.message }
            : point,
      },
      opts.assumed,
    ),
  );
}

/** The evaluation with its item list and the verdict the list gives (SheetResult.items). */
const withItems = (
  doc: SheetDoc,
  res: SheetResult,
  assumed: readonly string[] = [],
): SheetResult => {
  const items = withFindings(itemsOf(doc, res), res.warnings, doc, 'evaluation');
  // A design that rests on a level the sheet marks as assumed is not determined by its sheet: each
  // assumed value says so, by its path.
  for (const a of assumed) {
    const parts = a.split(PATH_SEP);
    const ref = { kind: 'value' as const, path: parts.slice(0, -1), name: parts[parts.length - 1] };
    const at = items.findIndex(
      (i) =>
        i.kind === 'value' &&
        i.name === ref.name &&
        i.path.join(PATH_SEP) === ref.path.join(PATH_SEP),
    );
    const failed: Item = {
      ...ref,
      status: 'failed',
      cause: {
        kind: 'not-determined',
        data: { why: 'assumed-level', names: [a], message: assumedLevelRefusal(assumed) },
      },
    };
    if (at < 0) items.push(failed);
    else if (items[at].status === 'ok') items[at] = failed;
  }
  const resolved = resolveWithheld(items);
  return {
    ...res,
    checks: withReasons(res.checks, resolved),
    items: resolved,
    verdict: designVerdict(doc, resolved),
  };
};

/** The items of a run with each solved param it imposed at a given value marked so: the value it
 *  was held at, and the relation that was not checked there; and the verdict they give. */
function withImposedMarks(doc: SheetDoc, res: SheetResult, held: readonly string[]): SheetResult {
  if (!res.items) return res;
  const items = res.items.map((i): Item => {
    if (i.kind !== 'search' || i.path.length || !held.includes(i.name) || i.status !== 'ok')
      return i;
    const p = doc.params.find((q) => q.name === i.name) as SheetVar;
    const { lhs, rhs } = solvedRelation(p) as { lhs: string; rhs: string };
    return {
      kind: i.kind,
      path: i.path,
      name: i.name,
      status: 'ok',
      attributes: {
        kind: 'imposed',
        value: res.values[i.name],
        ...(p.unit !== undefined ? { unit: p.unit } : {}),
        relation: { lhs, rhs, field: constrained(p) ? 'designConstraint' : 'solveFor' },
      },
    };
  });
  return { ...res, items, verdict: designVerdict(doc, items) };
}

/**
 * How far from zero a current balance may read where the design is sized, as a fraction of its
 * param's own magnitude. The balance is zero by construction — the device was sized to carry the
 * current the param sets — so what is left is rounding, some ten orders below this; anything
 * larger is a hold that does not balance what it names.
 */
const BALANCE_TOL_REL = 1e-6;

/** The finished run with each of the doc's `hold` expressions evaluated against it (see
 *  SheetResult.holdValues). One that does not evaluate fails the run: a corner check would have
 *  nothing to hold it at. So does a current balance (a hold that reads a device's current, see
 *  balancedBy) that is not zero here: held at whatever it read, it would carry an offset between
 *  the two currents to every condition the design is asked about, and the declaration that the
 *  two are one current would be false at the very point it was made. */
function withHeld(doc: LinedSheet, res: SheetResult): SheetResult {
  const params = doc.params.filter(holds);
  if (params.length === 0) return res;
  const scope = scalarScope(res.values);
  const held: Record<string, number> = {};
  // A hold that reads a value this run withholds because of a param this sheet's own failed solve
  // did not find, or of a block that is not evaluated at all (directly, or through this sheet's
  // device or an equation), has no value to record, and is no false or unreadable declaration
  // either: it waits on what it reads, and that item is the finding.
  const unfound =
    res.solve && res.solve.kind !== 'settled' ? new Set(failedParams(res.solve)) : new Set();
  const unread = unreadBlocks(res);
  const withheld = new Map(Object.entries(res.withheld ?? {}));
  let out = res;
  for (const p of params) {
    const from = causeIn(withheld, p.hold, res.values);
    if (from !== undefined && (unfound.has(from) || unread.has(from))) continue;
    const v = evalFinite(p.hold, res.values, scope, NO_WARN, `hold ${p.name}`);
    const falseHere = (balance?: { reads: number; tolerance: number }): SheetResult => {
      const cause: Cause = {
        kind: 'statement-false',
        data: { path: [], param: p.name, statement: p.hold, ...(balance ? { balance } : {}) },
      };
      const failed = solveFailed(out, solveFailureOf(cause));
      return {
        ...failed,
        items: [
          ...(failed.items ?? []),
          { kind: 'search', path: [], name: p.name, status: 'failed', cause },
        ],
      };
    };
    if (v === undefined) {
      // No number where the design is sized: not a false statement, but one that cannot be read,
      // and what the engine found giving none.
      const cause: Cause = {
        kind: 'cannot-evaluate',
        data: {
          why: 'not-finite',
          name: p.name,
          reason: '',
          hold: { path: [], param: p.name, statement: p.hold },
          ...holdNoNumberBy(doc, out, p.hold),
        },
      };
      const failed = solveFailed(out, solveFailureOf(cause));
      out = {
        ...failed,
        items: [
          ...(failed.items ?? []),
          { kind: 'search', path: [], name: p.name, status: 'failed', cause },
        ],
      };
      continue;
    }
    const tol = BALANCE_TOL_REL * Math.abs(res.values[p.name] ?? p.value);
    if (balancedBy(doc, p).length && !(Math.abs(v) <= tol)) {
      out = falseHere({ reads: v, tolerance: tol });
      continue;
    }
    held[p.name] = v;
  }
  return { ...out, holdValues: held };
}

/** A search whose relation gives no number across its stretch, at one point only, or across its
 *  crossing: it cannot be calculated, with where, and what the engine found giving no number. */
function unevaluableCause(
  member: SearchData,
  at: UnevaluableAt,
  reason: string,
  outside: OutsideTable | undefined,
): Cause {
  // What stopped it, for a reader of the cause alone: the part read beyond its table where there
  // was one, else the first item that failed at the low end (nowhere) or at the last point on
  // the first side of the crossing that gave no number.
  const lead =
    at.where === 'nowhere' ? at.points[0] : at.where === 'crossing' ? at.points[1] : undefined;
  const by = outside ? deviceRef(outside.device) : lead?.failed[0]?.ref;
  return {
    kind: 'cannot-evaluate',
    data: {
      why: 'not-finite',
      name: member.unknown,
      reason,
      unevaluable: { member, at },
      ...(by ? { by } : {}),
      ...(outside ? { outside } : {}),
    },
  };
}

/** Whether an expression reads only values the designer types and constants: it is the same at
 *  every value of a solved param. */
const fixedIn = (doc: LinedSheet, expr: string): boolean =>
  namesOf(expr).every((n) => {
    const p = doc.params.find((q) => q.name === n);
    if (p) return !engineSolved(p) && !p.hold;
    // A constant's name is the constant unless the sheet defines it some other way.
    return isConstantName(n) && !doc.equations.some((e) => e.name === n);
  });

/** What a hold that gives no number reads that has none: the first name it reads with no value,
 *  as the item it is, with the record of a device read beyond its table where that is why. */
function holdNoNumberBy(
  doc: LinedSheet,
  res: SheetResult,
  expr: string,
): { by?: ItemRef; outside?: OutsideTable } {
  for (const n of namesOf(expr)) {
    if (n in res.values || (isConstantName(n) && res.withheld?.[n] === undefined)) continue;
    const [b, key] = n.split(PROVIDE_SEP);
    const report = key !== undefined ? res.blocks?.find((r) => r.name === b) : undefined;
    if (report) {
      const o = report.sizing?.outside?.[0];
      return o
        ? { by: { kind: 'device', path: [b], name: OWN_DEVICE }, outside: o }
        : { by: { kind: 'sheet', path: [b], name: '' } };
    }
    if (ownLine(doc) && DEVICE_NAMES.has(n)) {
      const o = res.sizing?.outside?.[0];
      return { by: { kind: 'device', path: [], name: OWN_DEVICE }, ...(o ? { outside: o } : {}) };
    }
    const p = doc.params.find((q) => q.name === n);
    if (p)
      return { by: { kind: engineSolved(p) || p.hold ? 'search' : 'value', path: [], name: n } };
    if (doc.equations.some((e) => e.name === n))
      return { by: { kind: 'value', path: [], name: n } };
  }
  return {};
}

/** One solved param as a search reads it: its relation (`lhs - rhs` reads zero at the answer), the
 *  range it may be searched in and where that range came from, and how messages name it. */
interface Unknown {
  p: SheetVar;
  lhs: string;
  rhs: string;
  /** A node under a gate, re-solved in a corner check (see SheetVar.hold). */
  fromHold: boolean;
  what: string;
  /** The stretch one search runs over: the author's range, or a stage's (see searchStaged). */
  lo: number;
  hi: number;
  /** The span of the range: the tolerance is never coarser than Settings.solveTolRel of it (see
   *  tolAt). */
  span: number;
  /** The smallest magnitude the param takes in its range, which the tolerance is never finer
   *  than a fraction of: the span where the range reaches zero (see tolAt). */
  least: number;
  /** Where the param may be searched, and where that came from (see searchRanges). */
  range: SolveRange;
}

function unknownOf(p: SheetVar, found?: FoundRange): Unknown {
  const { lhs, rhs } = solvedRelation(p) as { lhs: string; rhs: string };
  const held = constrained(p) && p.designConstraint.held === true;
  const what = `${held ? 'hold' : 'solved'} param "${p.name}"`;
  const author: [number, number] = [p.min as number, p.max as number];
  // A param that states no range is searched in the one read for it (see rangesOfTree); one with
  // none to read never reaches here (constraintIssue refuses it first).
  const range: SolveRange =
    !ranged(p) && found && 'range' in found
      ? { ...found, param: p.name, note: `${what}: ${found.note}` }
      : {
          param: p.name,
          range: author,
          from: 'author',
          author,
          note: `${what} is searched in the author's range`,
        };
  const [lo, hi] = range.range;
  const span = hi - lo;
  const least = lo > 0 || hi < 0 ? Math.min(Math.abs(lo), Math.abs(hi)) : span;
  return { p, lhs, rhs, fromHold: held, what, lo, hi, span, least, range };
}

/**
 * How close a solved param at `x` must be to its root, in the param's own units: `tolRel`
 * (Settings.solveTolRel) of `|x|`, so a root resolves to the same number of digits wherever it
 * sits in a range that stays clear of zero. A current searched from 1 nA to 1 mA resolves a root
 * at 5 nA to about 5 fA.
 *
 * Two limits hold it. It is never coarser than `tolRel` of the span of the range, because that
 * fraction is all a root of the size of the range needs. It is never finer than `tolRel` of the
 * smallest magnitude in the range (Unknown.least). A range that reaches zero has no such
 * magnitude, so its tolerance is `tolRel` of its span wherever the root lies. That range is
 * usually a node voltage, which a microvolt resolves, and the engine treats two biases within a
 * nanovolt as one (HULL_SNAP_V).
 */
function tolAt(u: Unknown, x: number, tolRel: number): number {
  return tolRel * Math.min(u.span, Math.max(Math.abs(x), u.least));
}

/** How far a relation may read from zero through its own rounding alone: a few units in the last
 *  place of its larger side. A param that is a small term beside a much larger one, such as a
 *  5 fA share of a 2 mA sum, can move less than that across its own tolerance. Its slope then
 *  reads zero, and without this allowance a crossing one unit wide would read as a step. */
const ROUNDING_ULPS = 4;
const roundingOf = (lhs: number | undefined, rhs: number | undefined): number =>
  ROUNDING_ULPS * Number.EPSILON * Math.max(Math.abs(lhs ?? 0), Math.abs(rhs ?? 0));

/** The band a relation must read within at `p` for the param there to be within its tolerance
 *  `tol` of the root: the slope times that tolerance, widened by the relation's rounding. */
const bandAt = (p: Probe, slope: number, tol: number): number =>
  slope * tol + roundingOf(p.lhs, p.rhs);

/** A wire's name as a message quotes it. */
const wireName = (w: string): string => `node ${w}`;

/** The sheet at a block path below `doc`, by block name. */
function docAtPath(doc: LinedSheet, path: readonly string[]): LinedSheet | undefined {
  let d: LinedSheet | undefined = doc;
  for (const name of path) d = d?.blocks.find((b) => b.name === name)?.doc;
  return d;
}

/**
 * The range each solved param of a node may be searched in, and where it came from (see
 * SolveRange). Read only for the top of a tree, whose wiring walk reads every wire; a block's own
 * solved params keep their author's range. Sets each record, and returns the unknowns whose
 * author's range lies wholly outside the wiring's, with the message that says so.
 *
 * The wiring's range of a param that is the level of a wire (solvedWiring) runs from the highest
 * of the wires below that wire to the lowest of those above it. Every bound is one the wire cannot
 * cross wherever the design is asked about, so each neighbour is placed only by what holds it
 * there:
 *  1. a level the wiring states through params the node does not solve — gnd, an imposed wire, a wire
 *     one relation from those whose relation reads only such params: its value at this point;
 *  2. a gate held at a hold's value in a corner check (`"vbn": "V_a + casc_n__vgs"`, the
 *     hold's design constraint `held`): that value, which the run holds it at;
 *  3. a wire whose level is another param the node solves: the outer end of where that param can
 *     land — its own range, the wiring's included where it has one (read below);
 *  4. otherwise it cannot be placed: its level is set by a device, and moves with the operating
 *     point — the walk reads it only once the design is solved.
 * A side is bounded by the wires on it that can be placed; a side with none leaves no range to
 * read, and so does a wire placed below another placed above it.
 *
 * Rule 3 reads a range this function is still deriving, so the ranges are read together: every
 * param starts at its author's range, each round derives every wiring range from the current ones
 * and widens each param's to cover its wiring range, and the rounds stop when nothing widens. Each
 * end is one of finitely many numbers (a stated level, an ideal bias's value, an author's end), and
 * the ranges only widen, so the rounds end.
 */
/** A wire-level param's reading of the wiring: its range between the wires around it, or why none
 *  was read. */
type WiringRead =
  { range: [number, number]; below: string; above: string } | { why: string; wires: string[] };

/**
 * The wiring range of each of `names` that is the level of a wire (solvedWiring), read from the
 * wires around it: a neighbour held or fixed by the params' values (rules 1 and 2), or the outer
 * end of a solved neighbour's current reach, starting at `reach` and widened round by round as each
 * neighbour's own range is read (rule 3). Undefined for a name that is no wire's level.
 */
function readWiringRanges(
  wiring: SolvedWiring | undefined,
  names: readonly string[],
  reach0: ReadonlyMap<string, [number, number]>,
  valueOf: (atom: string) => number | undefined,
  idealBias: ReadonlyMap<string, number>,
  unitOf: (name: string) => string | undefined,
  /** Read each param's range once, from the others' ranges as given, with no widening rounds. */
  once = false,
): Map<string, WiringRead | undefined> {
  /** A wire's level here by rules 1 and 2, or undefined. */
  const fixed = (w: string): number | undefined => {
    for (const f of wiring?.forms.get(w) ?? []) {
      const v = linearValue(f, valueOf);
      if (v !== undefined) return v;
    }
    return idealBias.get(w);
  };
  /** One param's wiring range, from the outer ends of the others' current ranges (rule 3). */
  const read = (
    name: string,
    reach: ReadonlyMap<string, [number, number]>,
  ): WiringRead | undefined => {
    const sw = wiring?.wires.get(name);
    if (!sw) return undefined;
    const bound = (side: 'below' | 'above'): { v: number; wire: string } | { why: string } => {
      const ns = sw[side];
      if (!ns.length) return { why: `no device's channel joins it to a node ${side} it` };
      let best: { v: number; wire: string } | undefined;
      for (const n of ns) {
        let v = fixed(n.wire);
        if (v === undefined)
          for (const [q, other] of wiring?.wires ?? [])
            if (q !== name && other.wires.includes(n.wire)) {
              const r = reach.get(q);
              if (r) v = side === 'below' ? r[0] : r[1];
            }
        if (v !== undefined && (!best || (side === 'below' ? v > best.v : v < best.v)))
          best = { v, wire: n.wire };
      }
      if (best) return best;
      const many = ns.length > 1;
      const list = ns.map((n) => `${n.wire} (through ${deviceName(n.device)})`);
      const named = `${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ` : ''}${list[list.length - 1]}`;
      return {
        why:
          `the ${many ? 'nodes' : 'node'} ${side} it, ${named}, ` +
          `${many ? 'are set by devices and move' : 'is set by a device and moves'} with the ` +
          `operating point, so the walk places ${many ? 'them' : 'it'} only once the design is ` +
          `solved`,
      };
    };
    const lo = bound('below');
    const hi = bound('above');
    if ('why' in lo || 'why' in hi)
      return {
        why: [lo, hi].flatMap((b) => ('why' in b ? [b.why] : [])).join('; '),
        wires: sw.wires,
      };
    if (!(lo.v < hi.v))
      return {
        why:
          `${wireName(lo.wire)}, below it, is placed at ${quantityText(lo.v, unitOf(name))}, not ` +
          `below ${wireName(hi.wire)}, above it, at ${quantityText(hi.v, unitOf(name))}`,
        wires: sw.wires,
      };
    return { range: [lo.v, hi.v], below: lo.wire, above: hi.wire };
  };

  if (once) return new Map(names.map((n) => [n, read(n, reach0)]));
  // The rounds (rule 3): each param's reach is its author's range, widened to its wiring range.
  const reach = new Map(reach0);
  let reads = new Map<string, WiringRead | undefined>();
  let widened = true;
  // Each round carries a range end at least one solved neighbour further, so 2n + 2 rounds cover
  // every chain; the cap is a backstop, and a reading it cut short is not used (below).
  for (let round = 0; widened && round <= 2 * names.length + 2; round++) {
    reads = new Map(names.map((n) => [n, read(n, reach)]));
    widened = false;
    for (const n of names) {
      const r = reads.get(n);
      if (!r || !('range' in r)) continue;
      const at = reach.get(n);
      const next: [number, number] = at
        ? [Math.min(at[0], r.range[0]), Math.max(at[1], r.range[1])]
        : r.range;
      if (!at || next[0] !== at[0] || next[1] !== at[1]) {
        reach.set(n, next);
        widened = true;
      }
    }
  }
  // A reading still widening when the rounds stopped could bound a wire by a neighbour's range
  // before it widened: none of it is used.
  if (widened)
    for (const n of names)
      if (reads.get(n))
        reads.set(n, {
          why: 'the ranges of the solved nodes around it did not stop widening, so none is read',
          wires: (wiring?.wires.get(n) as SolvedWire).wires,
        });
  return reads;
}

/** Each wire a `hold` keeps at a value in a corner check, and that value (rule 2). */
function idealBiasesOf(doc: LinedSheet, wiring: SolvedWiring | undefined): Map<string, number> {
  const idealBias = new Map<string, number>();
  for (const [w, h] of wiring?.imposed ?? []) {
    const p = docAtPath(doc, h.path)?.params.find(
      (q) =>
        constrained(q) &&
        q.designConstraint.held === true &&
        spelled(q.designConstraint.lhs) === spelled(h.expr),
    );
    const v = p && constrained(p) ? Number(p.designConstraint.rhs) : NaN;
    if (Number.isFinite(v)) idealBias.set(w, v);
  }
  return idealBias;
}

/** The table each block chain below a node is sized on: the node's, or the one the last block on the
 *  way down that names a device resolves to. */
const tablesBelow =
  (node: Pick<NodeRef, 'table' | 'resolveDevice'>) =>
  (chain: readonly Member[]): DeviceTable | undefined => {
    let t = node.table;
    for (const b of chain) if (b.device !== undefined) t = node.resolveDevice?.(b.device);
    return t;
  };

/**
 * The range of every solved or held param in the tree that states none and may go without one
 * (openRanges), read once at the top of the tree, where the whole netlist is: a param that is a
 * node's voltage is searched in its physical range, between the wires its devices' channels join
 * its wire to (see readWiringRanges), wherever in the tree it is declared; a param that is a
 * device's length, over the lengths the tables it is read on hold. Each sheet of the tree reads its
 * own params' under its block (FoundNode). One whose range cannot be read says why, and its solve is
 * refused with that reason (constraintIssue). Undefined where every solved param states a range, so
 * a sheet that states them all is solved exactly as before.
 */
function rangesOfTree(
  doc: LinedSheet,
  node: Pick<NodeRef, 'table' | 'resolveDevice'>,
): FoundNode | undefined {
  const written = writtenOf(doc);
  const params = paramsOfTree(written);
  const open = openRanges(written, params);
  if (!open) return undefined;
  const solved: string[] = [];
  const reach = new Map<string, [number, number]>();
  const values = new Map<string, number>();
  const units = new Map<string, string | undefined>();
  for (const { p, atom } of params) {
    units.set(atom, p.unit);
    if (engineSolved(p) || holds(p)) {
      solved.push(atom);
      if (ranged(p)) reach.set(atom, [p.min, p.max]);
    } else values.set(atom, p.value);
  }
  const tableAt = tablesBelow(node);
  const wiring = solvedWiring(doc, tableAt, solved);
  const isSolved = new Set(solved);
  const reads = readWiringRanges(
    wiring,
    solved,
    reach,
    (a) => (isSolved.has(a) ? undefined : values.get(a)),
    idealBiasesOf(doc, wiring),
    (a) => units.get(a),
  );
  /** The range read for one param, by its name in the walk. */
  const read = (atom: string, lengths: Member[][] | undefined): FoundRange => {
    const r = reads.get(atom);
    const sw = wiring?.wires.get(atom);
    if (r && 'range' in r && sw)
      return {
        range: r.range,
        from: 'wiring',
        wires: sw.wires,
        wiring: { range: r.range, below: r.below, above: r.above },
        note:
          `it states no range, and is searched in the range ` +
          `${sw.wires.map(wireName).join(' and ')} can take, ${rangeText(...r.range, units.get(atom))} ` +
          `between ${wireName(r.below)} below and ${wireName(r.above)} above`,
      };
    if (r && 'why' in r) return { why: r.why, ...(sw ? { wires: sw.wires } : {}) };
    if (!lengths)
      return { why: "it is not the voltage of any node, and it sets no device's length" };
    const axes = lengths.map((c) => tableAt(c)?.grid.axes.find((a) => a.name === 'l')?.values);
    if (axes.some((v) => !v || v.length < 2))
      return {
        why: 'a table it is read on holds one length or none, so it gives no range of lengths',
      };
    const ends = axes as ArrayLike<number>[];
    const lo = Math.max(...ends.map((v) => v[0]));
    const hi = Math.min(...ends.map((v) => v[v.length - 1]));
    if (!(lo < hi)) return { why: 'the tables it is read on hold no length in common' };
    return {
      range: [lo, hi],
      from: 'table',
      note:
        `it states no range, and is searched over the lengths its table holds, ` +
        `${rangeText(lo, hi, units.get(atom))}: from the shortest, the process's own minimum, to ` +
        `the longest the table reaches`,
    };
  };
  const build = (o: OpenRanges): FoundNode => {
    const ranges = new Map([...o.params].map(([name, q]) => [name, read(q.atom, q.lengths)]));
    const blocks = new Map([...o.blocks].map(([name, c]) => [name, build(c)]));
    const key = [
      ...[...ranges].map(([n, f]) => `${n}=${'range' in f ? f.range.join(',') : 'none'}`),
      ...[...blocks].map(([n, c]) => `${n}{${c.key}}`),
    ].join(';');
    return { ranges, blocks, key };
  };
  return build(open);
}

/**
 * The simplified circuit's values the full circuit's params may be held at (NodeRef.start): each
 * one that lies inside the range the full circuit's wiring allows its wire, read with every other
 * param held at its own simplified value; and, for each that does not, where it lies and which
 * wire bounds it (StartRefusal), kept for the report by the start it came from. The simplified
 * circuit does not read a drain, so its values can order two wires the full circuit cannot.
 */
function startInWiring(
  node: NodeRef,
  unknowns: readonly Unknown[],
  start: Readonly<Record<string, number>>,
): Record<string, number> {
  const known = STARTS_HELD.get(start);
  if (known) return known.held;
  const { doc } = node;
  const names = unknowns.map((u) => u.p.name);
  const solved = new Set(names);
  const wiring = solvedWiring(doc, tablesBelow(node), names);
  const values = new Map(doc.params.map((p) => [p.name, p.value]));
  const byName = new Map(unknowns.map((u) => [u.p.name, u]));
  // Read again until nothing more is refused: a param sent to the middle of its range bounds its
  // neighbours there, not at its simplified value.
  const held: Record<string, number> = {};
  const refused: StartRefusal[] = [];
  for (const u of unknowns) if (start[u.p.name] !== undefined) held[u.p.name] = start[u.p.name];
  for (let round = 0; round <= unknowns.length; round++) {
    const reads = readWiringRanges(
      wiring,
      names,
      new Map(
        unknowns.map((u): [string, [number, number]] => {
          const v = held[u.p.name];
          if (v !== undefined) return [u.p.name, [v, v]];
          if (start[u.p.name] !== undefined) {
            const mid = (u.lo + u.hi) / 2;
            return [u.p.name, [mid, mid]];
          }
          return [u.p.name, u.range.author ?? u.range.range];
        }),
      ),
      (atom) => (solved.has(atom) ? undefined : values.get(atom)),
      idealBiasesOf(doc, wiring),
      (n) => (byName.get(n) as Unknown).p.unit,
      true,
    );
    const now: StartRefusal[] = [];
    for (const u of unknowns) {
      const v = held[u.p.name];
      if (v === undefined) continue;
      const r = reads.get(u.p.name);
      const own = u.range.wiring;
      const bound =
        r && 'range' in r
          ? v < r.range[0]
            ? { side: 'below' as const, wire: r.below, at: r.range[0] }
            : v > r.range[1]
              ? { side: 'above' as const, wire: r.above, at: r.range[1] }
              : undefined
          : own && v < own.range[0]
            ? { side: 'below' as const, wire: own.below, at: own.range[0] }
            : own && v > own.range[1]
              ? { side: 'above' as const, wire: own.above, at: own.range[1] }
              : undefined;
      if (bound)
        now.push({
          name: u.p.name,
          value: v,
          ...(u.p.unit !== undefined ? { unit: u.p.unit } : {}),
          ...bound,
        });
    }
    // A wire out of order with a neighbour that is another param's wire puts both out of order:
    // that param is not held at its value either.
    for (const f of [...now]) {
      const other = [...(wiring?.wires ?? [])].find(
        ([q, w]) => q !== f.name && w.wires.includes(f.wire) && held[q] !== undefined,
      );
      if (!other || now.some((g) => g.name === other[0])) continue;
      const q = byName.get(other[0]) as Unknown;
      now.push({
        name: q.p.name,
        value: held[q.p.name],
        ...(q.p.unit !== undefined ? { unit: q.p.unit } : {}),
        side: f.side === 'below' ? 'above' : 'below',
        wire: wiring?.wires.get(f.name)?.wires[0] ?? f.name,
        at: f.value,
      });
    }
    if (!now.length) break;
    for (const f of now) delete held[f.name];
    refused.push(...now);
  }
  // The full circuit evaluated once where its searches would start: a device it cannot size
  // there sends every member to the middle of its range, so a search fails for a reason of the
  // circuit and not of where it started.
  const unsized = Object.keys(held).length
    ? unsizedIn(
        evaluateOnce({
          doc,
          table: node.table,
          resolveDevice: node.resolveDevice,
          depth: node.depth,
          budget: freshBudget(node.settings),
          settings: node.settings,
          ...(node.found ? { found: node.found } : {}),
          imposed: Object.fromEntries(
            unknowns.map((u) => [u.p.name, held[u.p.name] ?? (u.lo + u.hi) / 2]),
          ),
        }),
      )
    : [];
  const kept = unsized.length ? {} : held;
  STARTS_HELD.set(start, { held: kept, refused, ...(unsized.length ? { unsized } : {}) });
  return kept;
}

/** What startInWiring read of each start, by the start: kept so the report reads the same. */
const STARTS_HELD = new WeakMap<
  Readonly<Record<string, number>>,
  {
    held: Record<string, number>;
    refused: StartRefusal[];
    unsized?: { device: string; outside?: OutsideTable }[];
  }
>();

function searchRanges(node: NodeRef, unknowns: Unknown[]): { u: Unknown; message: string }[] {
  if (node.depth > 0) return [];
  const { doc } = node;
  const solved = new Set(unknowns.map((u) => u.p.name));
  const wiring = solvedWiring(doc, tablesBelow(node), [...solved]);
  const values = new Map(doc.params.map((p) => [p.name, p.value]));
  const valueOf = (atom: string): number | undefined =>
    solved.has(atom) ? undefined : values.get(atom);
  const byName = new Map(unknowns.map((u) => [u.p.name, u]));
  // A param that states no range already has the one read for it (see rangesOfTree): it only
  // bounds its neighbours here, at that range.
  const reads = readWiringRanges(
    wiring,
    unknowns.map((u) => u.p.name),
    new Map(unknowns.map((u) => [u.p.name, u.range.author ?? u.range.range])),
    valueOf,
    idealBiasesOf(doc, wiring),
    (n) => (byName.get(n) as Unknown).p.unit,
  );

  const outside: { u: Unknown; message: string }[] = [];
  for (const u of unknowns) {
    const author = u.range.author;
    if (!author) continue;
    const span = (lo: number, hi: number): string => rangeOf(u, lo, hi);
    const r = reads.get(u.p.name);
    if (!r) {
      const why = wiring ? 'it is not the voltage of any node' : 'the sheet names no wiring';
      u.range = {
        ...u.range,
        why,
        note: `${u.what} is searched in the author's range ${span(author[0], author[1])}: ${why}`,
      };
      continue;
    }
    const sw = wiring?.wires.get(u.p.name) as SolvedWire;
    const on = sw.wires.map(wireName).join(' and ');
    if (!('range' in r)) {
      u.range = {
        ...u.range,
        wires: sw.wires,
        why: r.why,
        note:
          `${u.what} is searched in the author's range ${span(author[0], author[1])}: no range ` +
          `is read from the wiring for ${on} — ${r.why}`,
      };
      continue;
    }
    const [wlo, whi] = r.range;
    const wiringRange: SolveRange['wiring'] = { range: [wlo, whi], below: r.below, above: r.above };
    const between = `between ${wireName(r.below)} below and ${wireName(r.above)} above`;
    if (author[1] < wlo || author[0] > whi) {
      const message =
        `${u.what}: its range ${span(author[0], author[1])} lies outside the range ` +
        `${on} can take, ${span(wlo, whi)} ${between} — the circuit cannot put the node at any ` +
        `voltage that range allows. Move min/max inside the wiring's range`;
      outside.push({ u, message });
      // Not searched: the error says why, and the record carries the same words.
      u.range = { ...u.range, wires: sw.wires, wiring: wiringRange, note: message };
      continue;
    }
    // The author's range is searched first as written, then the wiring's (see searchStaged).
    u.range = {
      param: u.p.name,
      range: [wlo, whi],
      from: 'wiring',
      author,
      wires: sw.wires,
      wiring: wiringRange,
      note:
        `${u.what} is searched in the author's range ${span(author[0], author[1])}, then — where ` +
        `that holds no root the circuit allows — in the range ${on} can take, ` +
        `${span(wlo, whi)} ${between}`,
    };
  }
  return outside;
}

/**
 * Search one unknown in stages (see searchRanges): the author's range as written — so wherever it
 * holds a root the wiring's range holds too, the answer is the one the author's range alone gives,
 * to the last digit — and then, when that stage finds no root, or one outside where the circuit can
 * put the wire, the whole wiring range. A root found there outside the author's range is used: the
 * author's range picks which root is meant where there are several, and bounds nothing (the region
 * and saturation checks say what the design requires). A budget that ran out is the search's answer
 * at once; nothing a second stage does can give it back.
 */
/** What one search read at the two ends of its stretch (SolveContext.searchedEnds). */
interface SearchedEnds {
  u: Unknown;
  lo: Probe;
  hi: Probe;
  endsRead: boolean;
  alone: boolean;
}

/**
 * The declaration covering each level of a node's tree on the simplified circuit, by level path
 * (`''`, `in.`): the node's own, then for a block its entry's, else its parent's, and the block's own
 * document's nearer still — the order evaluation reads them in (see childCircuit, evaluateNode).
 */
function coverageOf(node: NodeRef): Map<string, SimplificationRead | undefined> {
  return coverageOfTree(node.doc, node.path ?? [], node.circuit ? node.covered : undefined);
}

/** coverageOf for a document at `at`, covered from above by `top`. */
function coverageOfTree(
  root: LinedSheet,
  at: readonly string[],
  top: SimplificationRead | undefined,
): Map<string, SimplificationRead | undefined> {
  const out = new Map<string, SimplificationRead | undefined>();
  const visit = (
    doc: LinedSheet,
    path: string,
    at: readonly string[],
    covered: SimplificationRead | undefined,
  ): void => {
    out.set(path, covered);
    for (const block of membersOf(doc)) {
      const child = belowOf(block);
      if (!child) continue;
      const below = `${path}${block.name}${PATH_SEP}`;
      const here = [...at, block.name];
      const by = declarationIn(block.simplifications, doc, here) ?? covered;
      if (isLine(child)) out.set(below, by);
      else visit(child, below, here, declarationIn(child.simplifications, child, here) ?? by);
    }
  };
  visit(root, '', at, top);
  return out;
}

/**
 * The top result's blocks, each with how the simplified circuit reads its device
 * (SheetBlockReport.simplification), on a sheet whose tree declares a simplification: the
 * declaration covering it by the rule evaluation reads them in (coverageOf), and whether it is
 * diode-connected as stated (simplifiedLine leaves such a device as it is).
 */
function withSimplificationReads(
  doc: LinedSheet,
  blocks: SheetBlockReport[] | undefined,
  declared: readonly SimplificationRead[] | undefined,
): SheetBlockReport[] | undefined {
  // Only a run that solved the simplified circuit read the declarations, with the values each
  // sheet was given there; any other run says nothing of it.
  if (!blocks || !declared || !declaresSimplification(doc)) return blocks;
  const coverage = coverageOfTree(doc, [], declarationIn(doc.simplifications, doc, []));
  // The declaration as the simplified circuit read it, with the values each sheet was given there:
  // the last one noted at that place, where a sheet's own is noted after its entry's. One that run
  // never read is left out rather than read from a document's defaults.
  const asRead = (c: SimplificationRead | undefined): SimplificationRead | null | undefined => {
    if (!c) return null;
    const same = declared.filter(
      (d) => d.name === c.name && d.at.join(PATH_SEP) === c.at.join(PATH_SEP),
    );
    return same.length ? same[same.length - 1] : undefined;
  };
  const stamp = (
    members: readonly Member[],
    list: SheetBlockReport[],
    path: string,
  ): SheetBlockReport[] =>
    list.map((r) => {
      const member = members.find((b) => b.name === r.name);
      const child = member && belowOf(member);
      if (!child) return r;
      const { line, members: below } = placeOf(child);
      const here = `${path}${r.name}${PATH_SEP}`;
      const read = asRead(coverage.get(here));
      const blocks = r.blocks ? stamp(below, r.blocks, here) : undefined;
      return {
        ...r,
        ...(blocks ? { blocks } : {}),
        ...(line && read !== undefined
          ? { simplification: { read, diode: line.diode === true } }
          : {}),
      };
    });
  return stamp(membersOf(doc), blocks, '');
}

/** The structure graph a proof walks for a node, on the circuit the node is evaluated on: each
 *  level's device read with the line that circuit gives it. Built once per node and coverage. */
function proofGraph(node: NodeRef): StructureReport {
  const coverage = node.circuit ? coverageOf(node) : undefined;
  const key = coverage ? JSON.stringify([...coverage]) : '';
  let byKey = PROOF_GRAPH.get(node.doc);
  if (!byKey) PROOF_GRAPH.set(node.doc, (byKey = new Map()));
  let graph = byKey.get(key);
  if (!graph) {
    graph = structureOfLines(
      node.doc,
      coverage ? { lineAt: (path, line) => simplifiedLine(line, coverage.get(path)) } : {},
    );
    byKey.set(key, graph);
  }
  return graph;
}
const PROOF_GRAPH = new WeakMap<LinedSheet, Map<string, StructureReport>>();

/** One level of a node's tree as the two ends of a search read it (see ProofLevel). */
function proofLevel(
  node: NodeRef,
  coverage: Map<string, SimplificationRead | undefined> | undefined,
  lo: SheetResult,
  hi: SheetResult,
  path: string,
  others: readonly SheetResult[] = [],
): ProofLevel | undefined {
  const names = path.split(PATH_SEP).filter(Boolean);
  const down = (res: SheetResult) => {
    let r = res;
    let table = node.table;
    let at: LinedSheet | TransistorLine = node.doc;
    for (const n of names) {
      const report = r.blocks?.find((b) => b.name === n);
      const run = report && PENDING_WIRING.get(report);
      if (!run) return undefined;
      ({ res: r, table, at } = run);
    }
    return { r, table, line: placeOf(at).line };
  };
  const a = down(lo);
  const b = down(hi);
  if (!a || !b) return undefined;
  const more = others.map(down);
  if (more.some((m) => !m)) return undefined;
  const cover = coverage?.get(path);
  return {
    values: [a.r.values, b.r.values],
    sizing: [a.r.sizing, b.r.sizing],
    ...(more.length
      ? { more: more.map((m) => ({ values: m!.r.values, sizing: m!.r.sizing })) }
      : {}),
    ...(a.table ? { table: a.table } : {}),
    ...(a.line ? { line: simplifiedLine(a.line, cover) } : {}),
  };
}

/** The direction of `u`'s relation across the stretch its last search read (see walkRelation), and
 *  the params of the node it reads that were found before it. */
const walkedRelation = (
  ctx: SolveContext,
  rec: SearchedEnds,
): ReturnType<typeof relationDirection> => walkBetween(ctx, rec.u, rec.u, rec.lo.res, rec.hi.res);

/** The direction of `of`'s relation as `by` rises from the evaluation `lo` to the evaluation `hi`
 *  (see walkRelation), with `moving` saying how other solved params of the node move meanwhile, and
 *  the params of the node it reads that are held. `more` are other evaluations inside the stretch,
 *  where a value the walk takes for a constant must read the same as at its ends. */
function walkBetween(
  ctx: SolveContext,
  of: Unknown,
  by: Unknown,
  lo: SheetResult,
  hi: SheetResult,
  moving?: ReadonlyMap<string, Shown>,
  more: readonly SheetResult[] = [],
): ReturnType<typeof relationDirection> {
  const graph = proofGraph(ctx);
  const coverage = ctx.circuit ? coverageOf(ctx) : undefined;
  return relationDirection({
    relations: graph.relations,
    unknowns: graph.unknowns,
    relation: `c:${of.p.name}`,
    unknown: `p:${by.p.name}`,
    level: (path) => proofLevel(ctx, coverage, lo, hi, path, more),
    ...(moving ? { moving } : {}),
  });
}

/**
 * Whether a search that found no crossing, both ends read, proves there is no solution: its
 * relation's direction (proof.ts) where the conditions before it hold, or the first that does not.
 * In order: not a hold; the stretch the whole range the wiring allows; the unknown searched alone;
 * the relation shown to move one way, every device it reads inside its table; and every param of
 * the node it reads that was found before it shown to have only one root, by the same test over its
 * own search. The verdict is noSolutionCause's.
 */
function proofOf(
  ctx: SolveContext,
  u: Unknown,
  also: readonly Unknown[],
  stage: SearchData['stage'],
): ProofDirection {
  if (u.fromHold) return { shown: false, reason: { kind: 'hold' } };
  // A block's search runs at every probe of its parent, with whatever its parent is finding typed
  // into it: nothing shows that those inputs have one root, so nothing is proved below the top.
  if (ctx.depth > 0) return { shown: false, reason: { kind: 'block' } };
  if (stage !== 'physical' || u.range.from !== 'wiring')
    return { shown: false, reason: { kind: 'range' } };
  if (also.length)
    return {
      shown: false,
      reason: { kind: 'group', members: [u.p.name, ...also.map((o) => o.p.name)] },
    };
  const rec = ctx.searchedEnds?.get(u.p.name);
  if (!rec) return { shown: false, reason: { kind: 'no-record' } };
  const { direction, earlier } = walkedRelation(ctx, rec);
  if (!direction.shown) return direction;
  const blocked = earlier.find((name) => !oneRoot(ctx, name, new Set([u.p.name])));
  if (blocked !== undefined) return { shown: false, reason: { kind: 'earlier', name: blocked } };
  const across = acrossBrackets(ctx, u, rec, direction, earlier);
  if (!across.shown) return across;
  // A sheet that declares a simplification is also solved on its simplified circuit: a proof made
  // here, on the full circuit, says which circuit it is about.
  return !ctx.circuit && declaresSimplification(ctx.doc)
    ? { ...across, fullCircuit: true }
    : across;
}

/** A proof that fails on a param it reads where another search landed (the `landed` reason). */
const notLanded = (
  name: string,
  why: Extract<ProofReason, { kind: 'landed' }>['why'],
  walk?: ProofReason,
): ProofDirection => ({
  shown: false,
  reason: { kind: 'landed', name, why, ...(walk ? { walk } : {}) },
});

/** The most params read where they landed whose brackets a proof reads the corners of: each one
 *  more doubles the diagonals it may try. */
const LANDED_MAX = 3;

/**
 * The params of the node that a proof reads where a search of each alone landed, each with the
 * bracket its search closed on, or why one cannot be read across its bracket. A param whose root
 * the search hit exactly is left out, because it is the root. A param whose own relation reads
 * other params found before it is refused: their tolerance moves its root by an amount that its
 * bracket does not cover.
 */
function landedBrackets(
  ctx: SolveContext,
  names: readonly string[],
): { name: string; at: Bracket }[] | ProofDirection {
  const out: { name: string; at: Bracket }[] = [];
  for (const name of names) {
    const rec = ctx.searchedEnds?.get(name);
    if (!ctx.brackets?.has(name) || !rec || walkedRelation(ctx, rec).earlier.length)
      return notLanded(name, 'chain');
    const at = ctx.brackets.get(name);
    if (!at) return notLanded(name, 'end');
    if (at[0] !== at[1]) out.push({ name, at });
  }
  return out;
}

/** The node evaluated at `at` for a proof, or why it gives nothing to read: the budget ran out, or
 *  a device is read beyond its table or refused. */
function proofRead(
  ctx: SolveContext,
  at: Record<string, number>,
): SheetResult | 'budget' | 'corner' {
  if (ctx.budget.left <= 0) return 'budget';
  const r = evaluateOnce(ctx, at, ctx.unfound);
  return outsideIn(r).length || refusedIn(r).length ? 'corner' : r;
}

/**
 * The proof of a single search, `direction`, made sound over the brackets of the params it reads
 * where they landed (`earlier`). The search read its relation with each such param where its
 * search landed, which is off its exact root by up to that search's tolerance. The relation's
 * sensitivity to the param multiplies that error, so near an end of the range the sign the search
 * read may not be the sign at the exact root.
 *
 * The box is the searched range by the bracket of each param, and each bracket holds its exact
 * root. The engine reads two opposite corners of the box and walks the relation along that
 * diagonal, with each param rising or falling as the unknown rises. The proof rests on one
 * condition, which is that the relation is monotonic in each param across its bracket. A walk that
 * shows one way along the diagonal shows the relation monotonic over the whole box. Its least and
 * greatest values are then at those two corners. The same sign there as at the ends of the search
 * proves no root at any value the brackets allow. Where no walk shows one way, the result is
 * undetermined. Each choice of the params' directions is one diagonal. The engine tries each until
 * a walk shows one way, at most 2^LANDED_MAX of them, with four evaluations each.
 */
function acrossBrackets(
  ctx: SolveContext,
  u: Unknown,
  rec: SearchedEnds,
  direction: Extract<ProofDirection, { shown: true }>,
  earlier: readonly string[],
): ProofDirection {
  const members = landedBrackets(ctx, earlier);
  if (!Array.isArray(members)) return members;
  if (!members.length) return direction;
  const first = members[0].name;
  if (members.length > LANDED_MAX) return notLanded(first, 'many');
  const sign = Math.sign(rec.lo.g as number);
  let why: ProofReason | undefined;
  for (let k = 0; k < 1 << members.length; k++) {
    const up = members.map((_, i) => ((k >> i) & 1) === 0);
    // A param that rises with the unknown is at the low end of its bracket at the low corner. The
    // two corners off that diagonal put every param at its other end. The walk reads them too, so
    // a value that it takes for a constant must read the same at all four corners.
    const corner = (high: boolean, flip = false): SheetResult | 'budget' | 'corner' => {
      const at: Record<string, number> = { ...ctx.at, [u.p.name]: high ? rec.hi.x : rec.lo.x };
      members.forEach((m, i) => (at[m.name] = m.at[(up[i] === high) !== flip ? 1 : 0]));
      return proofRead(ctx, at);
    };
    const read: SheetResult[] = [];
    for (const [high, flip] of [
      [false, false],
      [true, false],
      [false, true],
      [true, true],
    ]) {
      const r = corner(high, flip);
      if (typeof r === 'string') return notLanded(first, r);
      read.push(r);
    }
    const [a, b] = read;
    const moving = new Map(
      members.map((m, i) => [`p:${m.name}`, shownWay(up[i] ? 'rising' : 'falling', true)]),
    );
    const walk = walkBetween(ctx, u, u, a, b, moving, [...read.slice(2), rec.lo.res, rec.hi.res]);
    if (!walk.direction.shown) {
      why ??= walk.direction.reason;
      continue;
    }
    const ga = relationAt(u, a);
    const gb = relationAt(u, b);
    // A corner where the relation gives no number shows no sign change.
    if (ga === undefined || gb === undefined)
      return notLanded(first, ctx.budget.left <= 0 ? 'budget' : 'corner');
    if (Math.sign(ga) !== sign || Math.sign(gb) !== sign) return notLanded(first, 'tolerance');
    return { ...direction, checks: [...direction.checks, ...walk.direction.checks] };
  }
  return notLanded(first, 'walk', why);
}

/** Whether a param of the node, found before the search that reads it, is shown to have only one
 *  root: its own search covered the whole range its wiring allows, read both ends, was alone, and
 *  its relation moves strictly one way there, every param it reads in turn shown the same. */
function oneRoot(ctx: SolveContext, name: string, seen: Set<string>): boolean {
  if (seen.has(name)) return false;
  const rec = ctx.searchedEnds?.get(name);
  if (!rec || !rec.endsRead || !rec.alone || rec.u.fromHold || rec.u.range.from !== 'wiring')
    return false;
  if (stageOf({ ...rec.u, lo: rec.lo.x, hi: rec.hi.x }) !== 'physical') return false;
  const { direction, earlier } = walkedRelation(ctx, rec);
  if (!direction.shown || !direction.strict) return false;
  const next = new Set([...seen, name]);
  return earlier.every((e) => oneRoot(ctx, e, next));
}

/**
 * Whether the outer search of a pair (see nestedPair), with no crossing and both ends read, proves
 * that the pair has no solution. It holds where the outer relation, with the inner member solved at
 * each value of the outer one, is shown to move one way. The engine shows that from the four corners
 * of the two physical ranges, outer by inner, with the direction walk of proof.ts:
 *  - the outer relation is monotonic in both members, rising along one diagonal of the corners;
 *  - the inner relation is monotonic in both members, rising along the other diagonal;
 *  - the inner relation is strictly monotonic in the inner member at the outer end where the outer
 *    relation is nearest zero, so the inner root found there is the only one.
 * Under these, a point where both relations read zero would make the inner relation flat at that
 * end, which the third condition rules out. Every other condition is proofOf's.
 */
function nestedProofOf(
  ctx: SolveContext,
  u: Unknown,
  inner: Unknown,
  stage: SearchData['stage'],
): ProofDirection {
  const not = (
    step: 'range' | 'outside' | 'corner' | 'budget' | 'across' | 'edge',
    why?: ProofReason,
  ): ProofDirection => ({
    shown: false,
    reason: { kind: 'nested', inner: inner.p.name, step, ...(why ? { why } : {}) },
  });
  if (u.fromHold || inner.fromHold) return { shown: false, reason: { kind: 'hold' } };
  if (ctx.depth > 0) return { shown: false, reason: { kind: 'block' } };
  if (stage !== 'physical' || u.range.from !== 'wiring')
    return { shown: false, reason: { kind: 'range' } };
  const rec = ctx.searchedEnds?.get(u.p.name);
  if (!rec) return { shown: false, reason: { kind: 'no-record' } };
  const w = inner.range.wiring?.range;
  const roots = [rec.lo.inner, rec.hi.inner].map((i) => (i && 'x' in i ? i.x : NaN));
  if (inner.range.from !== 'wiring' || !w) return not('range');
  if (!roots.every((y) => y >= w[0] && y <= w[1])) return not('outside');
  const [olo, ohi] = [rec.lo.x, rec.hi.x];
  const [ilo, ihi] = w;
  // The four corners, each one evaluation with both members typed in; one that does not read the
  // design (a device beyond its table, or refused) leaves the box unread.
  const corner = (xo: number, xi: number): SheetResult | undefined => {
    const r = proofRead(ctx, { ...ctx.at, [u.p.name]: xo, [inner.p.name]: xi });
    return typeof r === 'string' ? undefined : r;
  };
  const c00 = corner(olo, ilo);
  const c01 = c00 && corner(olo, ihi);
  const c10 = c01 && corner(ohi, ilo);
  const c11 = c10 && corner(ohi, ihi);
  if (!c00 || !c01 || !c10 || !c11) return not(ctx.budget.left <= 0 ? 'budget' : 'corner');
  // A walk along a diagonal, where both members move, also reads the other two corners: a value it
  // takes for a constant must read the same at all four.
  const walk = (
    of: Unknown,
    by: Unknown,
    a: SheetResult,
    b: SheetResult,
    innerWay?: 'rising' | 'falling',
  ): ReturnType<typeof relationDirection> =>
    walkBetween(
      ctx,
      of,
      by,
      a,
      b,
      innerWay ? new Map([[`p:${inner.p.name}`, shownWay(innerWay, true)]]) : undefined,
      innerWay ? [c00, c01, c10, c11].filter((c) => c !== a && c !== b) : [],
    );
  const g = rec.lo.g as number;
  const pair = new Set([u.p.name, inner.p.name]);
  /** The proof with the outer relation walked along the diagonal where the inner member moves
   *  `way` as the outer one rises, or why it fails. */
  const along = (way: 'rising' | 'falling'): ProofDirection => {
    const up = way === 'rising';
    const outer = walk(u, u, up ? c00 : c01, up ? c11 : c10, way);
    if (!outer.direction.shown) return outer.direction;
    const across = walk(inner, u, up ? c01 : c00, up ? c10 : c11, up ? 'falling' : 'rising');
    if (!across.direction.shown) return not('across', across.direction.reason);
    // The end where the outer relation is nearest zero: the low end where it moves away from zero
    // as the outer member rises, the high end where it moves toward zero.
    const low = g > 0 === (outer.direction.way === 'rising');
    const edge = walk(inner, inner, low ? c00 : c10, low ? c01 : c11);
    if (!edge.direction.shown) return not('edge', edge.direction.reason);
    if (!edge.direction.strict) return not('edge');
    const earlier = [...outer.earlier, ...across.earlier, ...edge.earlier].filter(
      (n) => !pair.has(n),
    );
    const blocked = earlier.find((n) => !oneRoot(ctx, n, new Set(pair)));
    if (blocked !== undefined) return { shown: false, reason: { kind: 'earlier', name: blocked } };
    // A param outside the pair that a search landed on is read where it landed by every corner;
    // the proof does not read the corners again across its bracket.
    const held = landedBrackets(ctx, earlier);
    if (!Array.isArray(held)) return held;
    if (held.length) return notLanded(held[0].name, 'pair');
    return {
      ...outer.direction,
      checks: [...outer.direction.checks, ...across.direction.checks, ...edge.direction.checks],
      nested: { inner: inner.p.name },
      ...(!ctx.circuit && declaresSimplification(ctx.doc) ? { fullCircuit: true as const } : {}),
    };
  };
  // The diagonal the inner member moved along between the two ends first; its reason is the one
  // reported where neither diagonal gives a proof.
  const first = roots[1] >= roots[0] ? 'rising' : 'falling';
  const tried = along(first);
  const proof = tried.shown ? tried : along(first === 'rising' ? 'falling' : 'rising');
  if (!proof.shown) return tried;
  // The outer search read its relation at each end where the inner search landed, off the inner
  // root by up to that search's tolerance. The condition this check rests on is that the outer
  // relation is monotonic in the inner member across the bracket. The outer diagonal walk shows it
  // monotonic over the whole box, and the bracket must lie inside the box. So at the inner root the
  // relation lies between its values at the two ends of the bracket. It must read the same sign at
  // both, at both ends of the outer range.
  for (const end of [rec.lo, rec.hi]) {
    const at = end.inner && 'bracket' in end.inner ? end.inner.bracket : undefined;
    if (!at) return notLanded(inner.p.name, 'end');
    if (at[0] < ilo || at[1] > ihi) return not('outside');
    for (const y of at[0] === at[1] ? [] : at) {
      const r = proofRead(ctx, { ...ctx.at, [u.p.name]: end.x, [inner.p.name]: y });
      if (typeof r === 'string') return notLanded(inner.p.name, r);
      const gy = relationAt(u, r);
      if (gy === undefined)
        return notLanded(inner.p.name, ctx.budget.left <= 0 ? 'budget' : 'corner');
      if (Math.sign(gy) !== Math.sign(g)) return notLanded(inner.p.name, 'tolerance');
    }
  }
  return proof;
}

function searchStaged(
  ctx: SolveContext,
  u: Unknown,
  also: readonly Unknown[],
  nest?: Unknown,
): Found {
  const over = (lo: number, hi: number): Found => search(ctx, { ...u, lo, hi }, also, nest);
  const first = over(u.lo, u.hi);
  if (u.range.from !== 'wiring' || !u.range.author) return first;
  const [wlo, whi] = u.range.range;
  if (first.ok ? first.x >= wlo && first.x <= whi : outOfBudget(first.failure)) return first;
  return over(wlo, whi);
}

/** A solved node's result with the range each of its solved params may be searched in
 *  (SheetResult.ranges), and a `sheet-range` note for each that is a wire's level, saying where its
 *  range came from — and, for one that landed outside its author's range, where it landed. None for
 *  one `refused`, whose range lies outside the wiring's and whose error says so. Nothing for a
 *  block below the top, whose ranges are its author's (see searchRanges). */
function withRanges(
  res: SheetResult,
  node: NodeRef,
  unknowns: readonly Unknown[],
  refused: readonly Unknown[] = [],
): SheetResult {
  // Below the top a block's ranges are its author's (see searchRanges), except a param that states
  // none, which was searched in the range read for it: that is said, never used silently.
  if (node.depth > 0) {
    const read = unknowns.filter((u) => !u.range.author && !refused.includes(u));
    if (!read.length) return res;
    return {
      ...res,
      warnings: [
        ...res.warnings,
        ...read.map((u): QAWarning => ({
          rule: 'sheet-range',
          severity: 'info',
          message: u.range.note,
          location: u.p.name,
        })),
      ],
    };
  }
  const settled = res.solve?.kind === 'settled';
  const ranges = unknowns.map((u): SolveRange => {
    const x = res.values[u.p.name];
    const author = u.range.author;
    if (!author) return u.range;
    const [a, b] = author;
    if (!settled || u.range.from !== 'wiring' || !Number.isFinite(x) || (x >= a && x <= b))
      return u.range;
    return {
      ...u.range,
      outside: x,
      note:
        `${u.range.note} — it landed at ${valueOf(u, x)}, outside the author's range ` +
        `${rangeOf(u, a, b)}: min/max pick which root is meant where there are several, and do ` +
        `not bound the answer`,
    };
  });
  const notes: QAWarning[] = ranges
    .filter((r, i) => r.wires && !refused.includes(unknowns[i]))
    .map((r) => ({ rule: 'sheet-range', severity: 'info', message: r.note, location: r.param }));
  return {
    ...res,
    ranges,
    ...(notes.length ? { warnings: [...res.warnings, ...notes] } : {}),
  };
}

/** A value, and a range, of an unknown as a message quotes them. */
const valueOf = (u: Unknown, x: number): string => quantityText(x, u.p.unit);
const rangeOf = (u: Unknown, lo: number, hi: number): string => rangeText(lo, hi, u.p.unit);

/** What the search reads at a node: the node, and the current value of every solved param of it,
 *  which each probe evaluates with. */
/** A node as a search sees it: where each solved param stands (`at`), and the params a failed
 *  search of this node has not found, withheld from every probe with their causes (see
 *  withUnfound) — empty until one fails. */
type SolveContext = NodeRef & {
  at: Record<string, number>;
  unfound?: ReadonlyMap<string, string>;
  /** The two ends each search of this node read, by its param's name, kept so that a later
   *  search's proof can ask whether a param it reads has only one root (see proofOf). */
  searchedEnds?: Map<string, SearchedEnds>;
  /** The bracket each param of the node that a search of it alone landed on was found in, by its
   *  name; undefined for one taken at an end of its range by its tolerance (see Bracket). A proof
   *  that reads the param reads its relation across that bracket. A member of a pair or a group has
   *  no entry: its bracket is about its root at the others' landed values. */
  brackets?: Map<string, Bracket | undefined>;
  /** The params still at the simplified circuit's value they started from (NodeRef.start): none
   *  has landed on this circuit yet. */
  seeded?: Set<string>;
};

/** `lhs - rhs` of an unknown's relation at an evaluated probe; undefined when either side does
 *  not resolve to a finite number. Diagnostics go to `warn`, swallowed by default: a relation
 *  that stops resolving is reported once, with the solve's own message, not once per probe. */
function relationAt(
  u: Unknown,
  res: SheetResult,
  warn: (w: QAWarning) => void = NO_WARN,
): number | undefined {
  const scope = scalarScope(res.values);
  const where = `relation ${u.p.name}`;
  const l = evalFinite(u.lhs, res.values, scope, warn, where);
  const r = evalFinite(u.rhs, res.values, scope, warn, where);
  return l === undefined || r === undefined ? undefined : l - r;
}

/** What is wrong with the declarations of `names` that cannot be solved as written: a param that
 *  carries two relations is a decision made twice; anything else (a half-written constraint, a
 *  range that is missing) is a decision missing. */

/** Each side of an unknown's relation at an evaluated probe, where it gives a finite number. */
function relationSides(u: Unknown, res: SheetResult): { lhs?: number; rhs?: number } {
  const scope = scalarScope(res.values);
  const where = `relation ${u.p.name}`;
  return {
    lhs: evalFinite(u.lhs, res.values, scope, NO_WARN, where),
    rhs: evalFinite(u.rhs, res.values, scope, NO_WARN, where),
  };
}

/** A device as an item names it, from the path a finding names it by: `givens` for the sheet's
 *  own, a block's path for a block's. */
const deviceRef = (device: string): ItemRef =>
  device === OWN_DEVICE || device === ''
    ? { kind: 'device', path: [], name: OWN_DEVICE }
    : { kind: 'device', path: device.split(PATH_SEP), name: OWN_DEVICE };

/** Which field of its param an unknown's relation is. */
const fieldOf = (u: Unknown): RelationField =>
  u.fromHold ? 'hold' : u.p.solveFor !== undefined ? 'solveFor' : 'designConstraint';

/** The unit both sides of a relation are in, where its right side is a param with one. */
const sidesUnit = (doc: LinedSheet, lhs: string, rhs: string): string | undefined =>
  unitOfSides(doc, lhs, rhs) ?? providedUnit(lhs) ?? providedUnit(rhs);

/** The unit of a side that is a quantity a block provides (`in__id` → the namespace unit of `id`,
 *  A), where the sheet itself names no unit for it. */
function providedUnit(side: string): string | undefined {
  const n = side.trim();
  const at = n.lastIndexOf(PROVIDE_SEP);
  if (at <= 0) return undefined;
  const key = n.slice(at + PROVIDE_SEP.length);
  const q = [...BASE_QUANTITIES, ...DERIVED_QUANTITIES].find((x) => x.key === key);
  return q && q.unit !== '1' ? q.unit : undefined;
}

/** Which range a search's stretch is (SearchData.stage). */
function stageOf(u: Unknown): SearchData['stage'] {
  if (u.range.from === 'table') return 'table';
  const w = u.range.wiring?.range;
  return u.range.from === 'wiring' && w && u.lo === w[0] && u.hi === w[1] ? 'physical' : 'sheet';
}

/** One unknown as a failed search reports it (SearchData): its relation, its range, the stretch
 *  searched, and where each other member of its set stood (`also`, at `ctx.at`). */
function searchDataOf(ctx: SolveContext, u: Unknown, also: readonly Unknown[]): SearchData {
  const unit = sidesUnit(ctx.doc, u.lhs, u.rhs);
  return {
    path: [],
    unknown: u.p.name,
    fromHold: u.fromHold,
    ...(u.p.unit !== undefined ? { unit: u.p.unit } : {}),
    relation: {
      lhs: u.lhs,
      rhs: u.rhs,
      field: fieldOf(u),
      reads: { lhs: [...namesOf(u.lhs)], rhs: [...namesOf(u.rhs)] },
      ...(unit !== undefined ? { unit } : {}),
      ...(fixedIn(ctx.doc, u.rhs) ? { rhsFixed: true as const } : {}),
    },
    range: u.range,
    searched: [u.lo, u.hi],
    stage: stageOf(u),
    ...(ctx.circuit ? { circuit: ctx.circuit } : {}),
    ...(also.length
      ? {
          given: also.map((o) => ({
            name: o.p.name,
            value: ctx.at[o.p.name],
            ...(o.p.unit !== undefined ? { unit: o.p.unit } : {}),
            ...(ctx.seeded?.has(o.p.name) ? { start: 'simplified' as const } : {}),
          })),
        }
      : {}),
  };
}

/** Why an unknown's relation did not evaluate at a probe, in the words the probe's own evaluation
 *  gives: a device its table cannot answer for first (no range or re-bias changes that), then the
 *  first error the evaluation raised — a device that did not size there, typically. */
function whyNot(u: Unknown, res: SheetResult): string {
  const refused = refusedIn(res);
  if (refused.length) return refused.join(' ');
  const error = res.warnings.find((w) => w.severity === 'error');
  if (error) return error.message;
  // Nothing in the evaluation failed, so the relation itself reads something that is not there.
  const said: string[] = [];
  relationAt(u, res, (w) => void said.push(w.message));
  return said[0] ?? `${sideText(u.lhs)} - (${sideText(u.rhs)}) does not resolve to a finite number`;
}

/** Where a search landed: the value, the relation's slope there, and the bracket around the root
 *  where the search closed one. */
interface Landed {
  x: number;
  slope: number;
  bracket?: Bracket;
}

/** One probe: the node evaluated with the unknown at `x`, and its relation there or why not. */
interface Probe {
  x: number;
  res: SheetResult;
  g?: number;
  /** Each side of the relation, where both give a number (`g` is their difference). */
  lhs?: number;
  rhs?: number;
  why?: string;
  /** For the outer search of a pair (see nestedPair): the inner member where its search at this
   *  probe landed, with the slope it read there, or its search's failure. */
  inner?: Landed | { name: string; failure: Cause };
}

/** How a solve ended. `ok` only for an answer that was reached; every failure carries the last
 *  evaluation and the outcome that names it. */
type Outcome =
  | { ok: true; res: SheetResult; sweeps?: number }
  | { ok: false; res: SheetResult; failure: SolveFailure; cause: Cause };

/** A search's answer: where the unknown landed, the evaluation there, and the relation's slope at
 *  the root — what converts the param's tolerance into the relation's units wherever the relation
 *  is read again (see holdsAt). */
type Found =
  | { ok: true; res: SheetResult; x: number; slope: number; bracket?: Bracket }
  | { ok: false; res: SheetResult; failure: SolveFailure; cause: Cause };

/** The last stretch a search closed on: its two ends read the relation with opposite signs, or are
 *  one point where it reads exactly zero, so the exact root lies inside it wherever the relation is
 *  continuous. A root taken at an end of the range by its tolerance alone has none. */
type Bracket = readonly [number, number];

/** The budget ran out: nothing the other members of a set do can give it back, so a retry would
 *  only fail the same way. */
const outOfBudget = (f: SolveFailure): boolean => f.kind === 'not-settled' && f.why === 'budget';

/**
 * Find one unknown with every other solved param of the node at its current value (`ctx.at`):
 * Brent's method on the stated range — bisection, with secant and inverse-quadratic steps taken
 * only while they stay inside the bracket and keep shrinking it, so the root stays enclosed from
 * the first probe to the last and the answer is a function of the range and the relation alone.
 *
 * Every way it can end is one of the three outcomes a solve reports:
 *  - a root reached: the bracket closed to the param's tolerance at its best point (tolAt), and the
 *    relation at the accepted point reads within its tolerance by the slope just outside the
 *    bracket (a jump fails this: beside a step the relation barely moves, so the slope there
 *    leaves no room for the step's height); or an end of the range reads within its tolerance of
 *    zero by the slope there, and is the root;
 *  - no solution found in the range: the relation does not change sign across what was searched
 *    and neither end is within its tolerance of zero (none, or an even number, of roots:
 *    `no-crossing`), jumps across the target (`step`), does not appear to depend on the param at
 *    all, or (held) does not single the node out (`undetermined`) — the failure carries the
 *    reason and where the range came from;
 *  - not settled: nothing of the range could be evaluated, the sign changes across a stretch
 *    inside the bracket that does not evaluate, the shared budget ran out (here or in a child a
 *    probe evaluated), or the probe backstop was hit.
 * An end where the relation does not evaluate is stepped inward by halving before any of that, and a
 * point inside the bracket that does not evaluate is stepped round the same way, silently. The
 * halving stops at the first point where the relation has changed sign, because the root then lies
 * between that point and the one before it. A search that fails after such a stop, for example at a
 * step or a gap, runs again with each halving taken to the edge of what evaluates, to within the
 * search's tolerance (at most Settings.inwardSteps halvings). Its outcome is then that of the whole
 * range, which its message quotes.
 * `also` are the other members of a set searched together; a message says where they stood, because
 * an answer about this unknown is an answer at those values.
 */
function search(ctx: SolveContext, u: Unknown, also: readonly Unknown[], nest?: Unknown): Found {
  const s = searcher(ctx, u, also, nest);
  const found = searchWith(ctx, s, also, nest);
  if (found.ok || !s.stoppedShort() || outOfBudget(found.failure)) return found;
  return searchWith(ctx, searcher(ctx, u, also, nest, true), also, nest);
}

/** One run of a search (see search), with the halvings inward that `s` takes. */
function searchWith(
  ctx: SolveContext,
  s: Searcher,
  also: readonly Unknown[],
  nest?: Unknown,
): Found {
  const { u, tol } = s;

  const found = ends(s);
  if ('ok' in found) return found;
  const { lo, hi, stretch } = found;
  const gLo = lo.g as number;
  const gHi = hi.g as number;
  // Both ends must read the design for no crossing to be a finding about it: each the range's own
  // end (none stepped past a stretch that was not read), and neither with a device read beyond its
  // table or refused.
  const endsRead =
    stepsOf(stretch).length === 0 &&
    [lo, hi].every((e) => !outsideIn(e.res).length && !refusedIn(e.res).length);
  ctx.searchedEnds?.set(u.p.name, { u, lo, hi, endsRead, alone: also.length === 0 });
  // Stepping in from one end can come all the way back to the other: as far as halving can tell,
  // the relation evaluates at that end alone, which shows nothing about the rest of the range.
  if (lo.x === hi.x)
    return gLo === 0
      ? { ok: true, res: lo.res, x: lo.x, slope: 0, bracket: [lo.x, lo.x] }
      : s.fail(
          unevaluableCause(
            s.data(),
            {
              where: 'one-point',
              // The two ends met, so either gives the point: the one stepped in holds the reason.
              end: stretch.find((e) => e.stepped !== undefined) ?? stretch[0],
              stepped: stepsOf(stretch),
            },
            '',
            undefined,
          ),
          lo,
        );
  const unsingled = degenerate(s, lo, hi, stretch);
  if (unsingled) return unsingled;
  // An end that reads exactly zero, or within its tolerance of zero by the slope there, is the
  // root — the second case is a root that sits on the end and lands a rounding error to the wrong
  // side of it, which the sign test alone would call no solution.
  const atEnd = (end: Probe, other: Probe): Found | null | undefined => {
    const slope = s.slopeAt(end, other.x);
    if (slope === null) return null;
    if (end.g === 0)
      return { ok: true, res: end.res, x: end.x, slope: slope ?? 0, bracket: [end.x, end.x] };
    return slope !== undefined && Math.abs(end.g as number) <= bandAt(end, slope, tol(end.x))
      ? { ok: true, res: end.res, x: end.x, slope }
      : undefined;
  };
  if (gLo === 0 || gHi === 0 || gLo > 0 === gHi > 0) {
    // Both ends are asked, the nearer to zero first: a relation that is steep at one end can be
    // within its tolerance there while reading the smaller value at the other.
    const nearer = Math.abs(gLo) <= Math.abs(gHi) ? lo : hi;
    for (const end of [nearer, nearer === lo ? hi : lo]) {
      const root = atEnd(end, end === lo ? hi : lo);
      if (root === null) return s.exhausted();
      if (root) return root;
    }
    const data = s.data();
    return s.fail(
      noSolutionCause(
        { ...data, ends: stretch, ended: { kind: 'sign' } },
        endsRead,
        endsRead
          ? nest
            ? nestedProofOf(ctx, u, nest, data.stage)
            : proofOf(ctx, u, also, data.stage)
          : undefined,
      ),
      hi,
    );
  }

  // Brent's method. `b` is the best estimate, `c` the contrapoint — the relation has opposite
  // signs at the two, so the root lies between them — and `a` the previous `b`. Each step tries
  // inverse-quadratic interpolation through a, b, c (or a secant through two of them), and takes
  // it only when it lands inside the bracket and shrinks faster than halving would; otherwise it
  // halves. The bracket width is the acceptance test, so a root is only ever accepted enclosed.
  let a = lo;
  let b = hi;
  let c = hi;
  let d = b.x - a.x;
  let e = d;
  /** The stretch last stepped round without either half changing sign on its own (see below). */
  let stuck: [number, number] | undefined;
  /** How often a closed bracket against a range end has been halved to tell a kink from a step. */
  let narrowed = 0;
  for (;;) {
    if ((b.g as number) > 0 === (c.g as number) > 0) {
      c = a;
      d = e = b.x - a.x;
    }
    if (Math.abs(c.g as number) < Math.abs(b.g as number)) {
      a = b;
      b = c;
      c = a;
    }
    const fa = a.g as number;
    const fb = b.g as number;
    const fc = c.g as number;
    const tol1 = 2 * Number.EPSILON * Math.abs(b.x) + 0.5 * tol(b.x);
    const xm = 0.5 * (c.x - b.x);
    if (fb === 0) {
      // An exact root needs no tolerance argument; the slope is still read, for the relation to
      // be judged against wherever it is read again.
      const slope = s.slopeAt(b, c.x);
      if (slope === null) return s.exhausted();
      return {
        ok: true,
        res: b.res,
        x: b.x,
        slope: slope ?? Math.abs((fc - fb) / (c.x - b.x)),
        bracket: [b.x, b.x],
      };
    }
    if (Math.abs(xm) <= tol1) {
      const closed = acceptClosed(s, lo, hi, stretch, b, c, narrowed < NARROW_STEPS);
      if ('ok' in closed) return closed;
      // Narrowed: the bracket is halved once more, and searched again from there.
      narrowed++;
      [a, b, c] = [closed.a, closed.b, closed.c];
      d = e = c.x - b.x;
      continue;
    }
    if (s.probes() >= SEARCH_MAX_PROBES)
      return s.fail({
        kind: 'limit',
        data: { members: [s.data()], limit: 'probes', count: SEARCH_MAX_PROBES, ends: stretch },
      });
    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
      const r0 = fb / fa;
      let p: number;
      let q: number;
      if (a.x === c.x) {
        p = 2 * xm * r0;
        q = 1 - r0;
      } else {
        const qa = fa / fc;
        const r = fb / fc;
        p = r0 * (2 * xm * qa * (qa - r) - (b.x - a.x) * (r - 1));
        q = (qa - 1) * (r - 1) * (r0 - 1);
      }
      if (p > 0) q = -q;
      else p = -p;
      if (2 * p < Math.min(3 * xm * q - Math.abs(tol1 * q), Math.abs(e * q))) {
        e = d;
        d = p / q;
      } else {
        d = xm;
        e = d;
      }
    } else {
      d = xm;
      e = d;
    }
    a = b;
    const next = s.probe(b.x + (Math.abs(d) > tol1 ? d : Math.sign(xm) * tol1));
    if (!next) return s.exhausted();
    if (next.g === undefined) {
      const around = stepAround(s, stretch, next, b, c, stuck);
      if ('ok' in around) return around;
      // Start again on the half, as on the whole range.
      stuck = around.stuck;
      [a, b] = around.half;
      c = b;
      d = e = b.x - a.x;
      continue;
    }
    b = next;
  }
}

/** How many times a bracket that closed against an end of the range is halved further, to tell
 *  a kink beside the root from a step (see acceptClosed). */
const NARROW_STEPS = 4;

/** One search's probing, shared by its stages (see search): the unknown's name, its relation as a
 *  message prints it, where the other members of its set stood, its tolerance in its own terms,
 *  and the ways a probe is taken and a failure is said. */
interface Searcher {
  u: Unknown;
  /** The document the search is of, as the file writes it. */
  doc: SheetDoc;
  name: string;
  /** The unknown's tolerance at `x`, in its own units (tolAt). */
  tol(x: number): number;
  /** The node evaluated with the unknown at `x`; undefined when the budget ran out. */
  probe(x: number): Probe | undefined;
  /** How many probes the search has taken. */
  probes(): number;
  /** Halve each of `from` between its `bad` point and its `at` point, a halving of each in turn, to
   *  the edge of what evaluates. All of them stop at the first sign change that one of them crosses
   *  (see Inward). Undefined when the budget ran out. */
  inward(...from: readonly Inward[]): Inward[] | undefined;
  /** Whether a halving inward stopped at a sign change, before the edge. */
  stoppedShort(): boolean;
  /** The relation's slope at `p`, read from one more probe a tolerance away toward `toward`.
   *  Undefined when that point does not evaluate; null when the budget ran out. */
  slopeAt(p: Probe, toward: number): number | undefined | null;
  /** This search failed with `cause`, shown by `at` or else the last evaluation. */
  fail(cause: Cause, at?: Probe): Found;
  /** This unknown as a failed search reports it (SearchData). */
  data(): SearchData;
  /** A probe as an end of a searched stretch, stepped in for `step` where it was. */
  endOf(p: Probe, step?: Step): SearchEnd;
  /** The shared budget ran out. */
  exhausted(): Found;
}

/** A halving toward the edge of what evaluates: the nearest point to the edge that does (`at`) and
 *  the nearest that does not (`bad`). Where the last halving crossed a sign change, `before` is the
 *  point it left, so `before` and `at` bracket a root. */
interface Inward {
  at: Probe;
  bad: Probe;
  before?: Probe;
}

/** Whether the relation changes sign between two points that evaluate, or is zero at the first. */
const crosses = (p: Probe, q: Probe): boolean =>
  p.g === 0 || (p.g as number) > 0 !== (q.g as number) > 0;

/** Why an end of a search was stepped in from the end of its range: the evaluation's own words,
 *  and the read beyond a table that stopped it, where one did. */
interface Step {
  reason: string;
  outside?: OutsideTable;
  /** The first item that failed at the point, where no read beyond a table explains it. */
  failed?: { ref: ItemRef; cause: Cause };
}

function searcher(
  ctx: SolveContext,
  u: Unknown,
  also: readonly Unknown[],
  nest?: Unknown,
  /** Take each halving inward to the edge, past any sign change. */
  toEdge = false,
): Searcher {
  const name = u.p.name;
  const { solveTolRel, inwardSteps, solveEvaluations } = ctx.settings;
  const tol = (x: number): number => tolAt(u, x, solveTolRel);
  let probes = 0;
  let stopped = false;
  let last: SheetResult | undefined;
  /** A failed search, carrying `at` — the evaluation that shows why — or else the last one. */
  const fail = (cause: Cause, at?: Probe): Found => {
    // Only the budget can stop a search before its first probe; the node is evaluated once even
    // then, so the failure still carries a result to read.
    last ??= evaluateOnce(ctx, ctx.at, ctx.unfound);
    return { ok: false, res: at?.res ?? last, ...failOn(cause) };
  };
  const data = (): SearchData => ({
    ...searchDataOf(ctx, u, also),
    ...(nest ? { nested: { inner: nest.p.name } } : {}),
  });
  const probe = (x: number): Probe | undefined => {
    if (ctx.budget.left <= 0) return undefined;
    probes++;
    if (nest) return nestedProbe(x);
    const res = evaluateOnce(ctx, { ...ctx.at, [name]: x }, ctx.unfound);
    last = res;
    const { lhs, rhs } = relationSides(u, res);
    const g = lhs === undefined || rhs === undefined ? undefined : lhs - rhs;
    // A relation that did not evaluate because the budget ran out inside this probe — a child's
    // solve stopping short — says nothing about this point: the search is out of budget, and says
    // so in the budget's words rather than as anything about the relation.
    if (g === undefined && ctx.budget.left <= 0) return undefined;
    return g === undefined ? { x, res, why: whyNot(u, res) } : { x, res, g, lhs, rhs };
  };
  /** A probe of the outer search of a pair: the inner member searched for with this one at `x`,
   *  and this relation read where it landed. Where the inner search finds nothing, this relation
   *  gives no number at `x`, and the probe carries the inner search's failure as the reason. */
  function nestedProbe(x: number): Probe | undefined {
    const inner = nest as Unknown;
    const found = searchStaged({ ...ctx, at: { ...ctx.at, [name]: x } }, inner, [u]);
    last = found.res;
    if (!found.ok) {
      if (outOfBudget(found.failure) || ctx.budget.left <= 0) return undefined;
      const failure = { name: inner.p.name, failure: found.cause };
      return { x, res: found.res, why: causeMessage(found.cause), inner: failure };
    }
    const { lhs, rhs } = relationSides(u, found.res);
    const g = lhs === undefined || rhs === undefined ? undefined : lhs - rhs;
    const at: Landed = {
      x: found.x,
      slope: found.slope,
      ...(found.bracket ? { bracket: found.bracket } : {}),
    };
    NESTED_INNER.set(found.res, at);
    return g === undefined
      ? { x, res: found.res, why: whyNot(u, found.res), inner: at }
      : { x, res: found.res, g, lhs, rhs, inner: at };
  }
  return {
    u,
    doc: writtenOf(ctx.doc),
    name,
    tol,
    probe,
    probes: () => probes,
    stoppedShort: () => stopped,
    inward(...from) {
      // Each midpoint becomes the new `at` when it evaluates and the new `bad` when it does not,
      // until the two are no further apart than the search's own tolerance there: the edge of
      // what evaluates is then placed as finely as a root would be. `inwardSteps` only caps the
      // count. The halvings take turns because a root can lie toward either end of the range.
      const near = from.map((f) => ({ ...f }));
      const open = (n: Inward): boolean => Math.abs(n.bad.x - n.at.x) > tol(n.at.x);
      for (let k = 0; k < inwardSteps && near.some(open); k++)
        for (const n of near.filter(open)) {
          const m = probe((n.bad.x + n.at.x) / 2);
          if (!m) return undefined;
          if (m.g === undefined) n.bad = m;
          else {
            const before = n.at;
            n.at = m;
            if (!toEdge && crosses(m, before)) {
              n.before = before;
              stopped = true;
              return near;
            }
          }
        }
      return near;
    },
    slopeAt(p, toward) {
      // The local slope a tolerance in the param's terms is converted with.
      const step = Math.sign(toward - p.x) * tol(p.x);
      const q = probe(p.x + step);
      if (!q) return null;
      return q.g === undefined ? undefined : Math.abs((q.g - (p.g as number)) / step);
    },
    fail,
    data,
    endOf: (p, step) => ({
      x: p.x,
      lhs: p.lhs as number,
      rhs: p.rhs as number,
      ...(step
        ? {
            stepped: step.reason,
            ...(step.outside
              ? { steppedOutside: step.outside, steppedBy: deviceRef(step.outside.device) }
              : step.failed
                ? { steppedBy: step.failed.ref, steppedCause: step.failed.cause }
                : {}),
          }
        : {}),
    }),
    exhausted: () =>
      fail({
        kind: 'limit',
        data: { members: [data()], limit: 'evaluations', count: solveEvaluations },
      }),
  };
}

/** Every item that failed in one evaluation of the node, with its cause: what a point that does
 *  not evaluate was stopped by. A device read beyond its table is one, as `outside-table`. A
 *  requirement that fails and a statement that is false stop nothing from evaluating, so neither
 *  is one. */
function failedAt(doc: SheetDoc, res: SheetResult): { ref: ItemRef; cause: Cause }[] {
  return withFindings(itemsOf(doc, res), res.warnings, doc, 'evaluation').flatMap((i) =>
    i.status === 'failed' && i.cause.kind !== 'fails' && i.cause.kind !== 'statement-false'
      ? [{ ref: { kind: i.kind, path: i.path, name: i.name }, cause: i.cause }]
      : [],
  );
}

/** A point a search tried that gave no number, as UnevaluableAt holds it. */
const unevaluablePoint = (s: Searcher, p: Probe): UnevaluablePoint => ({
  x: p.x,
  reason: p.why ?? '',
  failed: stoppedAt(s, p),
});

/** What stopped a probe that gave no number (failedAt). For the outer search of a pair whose inner
 *  search found nothing at the probe: the inner member's search item, with that search's cause. The
 *  probe's evaluation is the inner search's last trial, so an item that failed there says nothing
 *  about the outer relation. The exception is an inner search whose relation gave no number, which
 *  the items of its evaluation explain. A block with no table fails in every evaluation of the
 *  sheet, so it is one of them only where the relation reads it. */
function stoppedAt(s: Searcher, p: Probe): { ref: ItemRef; cause: Cause }[] {
  const inner = innerStopped(p);
  if (inner) return inner;
  const failed = failedAt(s.doc, p.res);
  const noTable = (c: Cause): boolean => c.kind === 'not-read' && c.data.device !== undefined;
  if (!failed.some((f) => noTable(f.cause))) return failed;
  const read = devicesReadBy(s.doc, s.u.p.name);
  return failed.filter(
    (f) => !noTable(f.cause) || read.has(f.ref.path.join(PATH_SEP) || OWN_DEVICE),
  );
}

/** The inner search's failure at a probe of a pair's outer search (see stoppedAt), as the item
 *  that stopped the probe; undefined where it found the inner member, or gave no number. */
const innerStopped = (p: Probe): { ref: ItemRef; cause: Cause }[] | undefined =>
  p.inner && 'failure' in p.inner && p.inner.failure.kind !== 'cannot-evaluate'
    ? [{ ref: { kind: 'search', path: [], name: p.inner.name }, cause: p.inner.failure }]
    : undefined;

/** The two ends a search brackets between: the ends of the stated range, each stepped inward to
 *  the nearest point that evaluates where the relation does not evaluate there, with what each
 *  inward step found. Where a step inward stops at a sign change instead, the two ends are the two
 *  points on either side of it. A failure when nothing of the range evaluates, or the budget runs
 *  out. A stretch stepped past was not read — a device there was read beyond its table, refused,
 *  or its block's own solve found nothing — so a search whose end moved has not read the range
 *  the circuit allows, and finding no crossing in what is left proves nothing about it. */
function ends(
  s: Searcher,
): { lo: Probe; hi: Probe; stretch: readonly [SearchEnd, SearchEnd] } | Found {
  const { u } = s;
  let lo = s.probe(u.lo);
  if (!lo) return s.exhausted();
  let hi = s.probe(u.hi);
  if (!hi) return s.exhausted();
  let loStep: Step | undefined;
  let hiStep: Step | undefined;
  /** Why an end was stepped in: the words of the point that failed, and the read beyond a table
   *  there, where there was one. */
  const stepOf = (bad: Probe): Step => {
    const why = bad.why as string;
    const [inner] = innerStopped(bad) ?? [];
    if (inner) return { reason: why, failed: inner };
    const outside = outsideIn(bad.res)[0];
    if (outside) return { reason: why, outside };
    const [failed] = stoppedAt(s, bad);
    return { reason: why, ...(failed ? { failed } : {}) };
  };
  if (lo.g === undefined || hi.g === undefined) {
    let mid: Probe | undefined;
    if (lo.g === undefined && hi.g === undefined) {
      mid = s.probe((u.lo + u.hi) / 2);
      if (!mid) return s.exhausted();
      // Three failed points show nothing about the rest of the range: a stretch that evaluates
      // between them, with a root in it, is not ruled out. So this is not "no solution".
      if (mid.g === undefined) {
        const outside = outsideIn(lo.res)[0];
        return s.fail(
          unevaluableCause(
            s.data(),
            { where: 'nowhere', points: [lo, mid, hi].map((p) => unevaluablePoint(s, p)) },
            lo.why as string,
            outside,
          ),
          lo,
        );
      }
    }
    const at = mid ?? (lo.g === undefined ? hi : lo);
    const near = s.inward(...[lo, hi].filter((e) => e.g === undefined).map((bad) => ({ at, bad })));
    if (!near) return s.exhausted();
    const nearLo = lo.g === undefined ? near[0] : undefined;
    const nearHi = hi.g === undefined ? near[near.length - 1] : undefined;
    if (nearLo) {
      lo = nearLo.at;
      loStep = stepOf(nearLo.bad);
    }
    if (nearHi) {
      hi = nearHi.at;
      hiStep = stepOf(nearHi.bad);
    }
    if (nearLo?.before) hi = nearLo.before;
    if (nearHi?.before) lo = nearHi.before;
  }
  return { lo, hi, stretch: [s.endOf(lo, loStep), s.endOf(hi, hiStep)] };
}

/** A relation that singles out no value of its unknown across `lo`..`hi` (quoted as `range`): a
 *  held expression whose rest cancels its own param's term, or one that reads the same at both
 *  ends and the middle. Undefined when the relation does tell values apart. */
function degenerate(
  s: Searcher,
  lo: Probe,
  hi: Probe,
  stretch: readonly [SearchEnd, SearchEnd],
): Found | undefined {
  const { u, name } = s;
  const gLo = lo.g as number;
  const gHi = hi.g as number;
  if (u.fromHold) {
    // A held expression is its own param's term plus the rest (see SheetVar.hold), so across the
    // range it has to move about as far as that term does. When it does not, the rest cancels the
    // term — on a table that does not respond, or by rounding alone — and no value of the param is
    // singled out. Checked before either end can be taken as a root, because a cancelled relation
    // reads zero-to-rounding everywhere.
    const own = Math.abs(additiveCoefficient(u.lhs, name) ?? 0) * (hi.x - lo.x);
    if (!(Math.abs(gHi - gLo) >= HOLD_SLOPE_MIN * own))
      return s.fail(
        noSolutionCause(
          {
            ...s.data(),
            ends: stretch,
            ended: { kind: 'hold-flat', moves: Math.abs(gHi - gLo), own },
          },
          false,
        ),
        hi,
      );
  } else if (gLo === gHi) {
    // The same number, to the last bit, at both ends — and at the middle too — is what a relation
    // that does not read its param gives (a constraint on a param it never mentions, a param
    // solving for an alias of itself). Taken as found it would land on `min` with no warning. A
    // relation that is merely symmetric reads differently at the middle, and goes on to the tests
    // below; one that varies and happens to agree at the three points is refused all the same,
    // and the message says only what three points can show.
    const mid = s.probe((lo.x + hi.x) / 2);
    if (!mid) return s.exhausted();
    if (mid.g === gLo)
      return s.fail(
        noSolutionCause({ ...s.data(), ends: stretch, ended: { kind: 'flat' } }, false),
        hi,
      );
  }
  return undefined;
}

/**
 * A bracket closed between `b` and `c` inside the searched stretch `lo`..`hi`: the root at `b`, or
 * no solution when the relation steps across the target there, or — where only one side of the
 * bracket could be read and `narrow` allows — the bracket halved once more, to search again from.
 *
 * Across the bracket the slope is whatever made the sign change; just outside it, it is the
 * relation's own. For a continuous relation the two agree. For one that steps across the target,
 * the slope outside knows nothing of the step, so the tolerance it gives cannot hold the step's
 * height and the crossing is refused as a jump — the same tolerance test, read with the slope that
 * tells the two apart. b's side is read first. When that point lies outside the range, does not
 * evaluate, or leaves the step unexplained, c's side is read too and the steeper of the two kept:
 * a kink beside the root leaves one side shallow, a step leaves both flat.
 */
function acceptClosed(
  s: Searcher,
  lo: Probe,
  hi: Probe,
  stretch: readonly [SearchEnd, SearchEnd],
  b: Probe,
  c: Probe,
  narrow: boolean,
): Found | { a: Probe; b: Probe; c: Probe } {
  const tol = s.tol(b.x);
  const fb = b.g as number;
  const fc = c.g as number;
  const across = Math.abs((fc - fb) / (c.x - b.x));
  /** The slope just outside the bracket beside `near` (b or c), from it to its reflection of
   *  `far`. Undefined when that point lies outside the searched range or does not evaluate;
   *  null when the budget ran out. */
  const outside = (near: Probe, far: Probe): number | undefined | null => {
    const x = near.x - (far.x - near.x);
    if (x < lo.x || x > hi.x) return undefined;
    const o = s.probe(x);
    if (!o) return null;
    return o.g === undefined ? undefined : Math.abs(((near.g as number) - o.g) / (near.x - x));
  };
  const sb = outside(b, c);
  if (sb === null) return s.exhausted();
  let slope = sb === undefined ? across : Math.min(across, sb);
  let sc: number | undefined = 0;
  if (sb === undefined || !(Math.abs(fb) <= bandAt(b, slope, tol))) {
    const read = outside(c, b);
    if (read === null) return s.exhausted();
    sc = read;
    slope =
      sb === undefined && sc === undefined ? across : Math.min(across, Math.max(sb ?? 0, sc ?? 0));
  }
  // A side that cannot be read — the bracket closed against an end of the range — leaves only
  // the other, which may be the shallow side of a kink. Halving the bracket a few more times
  // tells the two apart: beside a kink the relation shrinks with the bracket until the root is
  // within tolerance, while a step keeps it at the step's height.
  if (
    !(Math.abs(fb) <= bandAt(b, slope, tol)) &&
    (sb === undefined || sc === undefined) &&
    narrow
  ) {
    const m = s.probe((b.x + c.x) / 2);
    if (!m) return s.exhausted();
    if (m.g !== undefined) return { a: b, b: m, c: m.g === 0 || m.g > 0 === fc > 0 ? b : c };
  }
  if (!(Math.abs(fb) <= bandAt(b, slope, tol)))
    return s.fail(
      noSolutionCause(
        {
          ...s.data(),
          ends: stretch,
          ended: { kind: 'step', at: s.endOf(b), band: bandAt(b, slope, tol) },
        },
        false,
      ),
      b,
    );
  return { ok: true, res: b.res, x: b.x, slope, bracket: [Math.min(b.x, c.x), Math.max(b.x, c.x)] };
}

/**
 * A point `next` inside the bracket `b`..`c` where the relation does not evaluate, stepped round:
 * the half to search again on, with the stretch now stepped round, or a failure when the crossing
 * cannot be followed. `stuck` is the stretch stepped round last.
 *
 * A sign change across the bracket is evidence of a root, so a point inside it that does not
 * evaluate is a hole to step around, never a verdict. Halve from it toward each end of the bracket
 * to the nearest point that evaluates (to within the search's tolerance), or to the first one
 * across a sign change, and go on in a half that still changes sign — b's first. When neither
 * does, the sign changes somewhere between the two points found, and halving may have stepped over
 * a stretch that evaluates (one stretch that does not, then another): search between them once
 * more, narrower than before. Only when a later probe falls back inside a stretch already stepped
 * round, with neither half changing sign again, is the crossing taken to be out of reach — and
 * that is not shown to be no solution.
 */
function stepAround(
  s: Searcher,
  stretch: readonly [SearchEnd, SearchEnd],
  next: Probe,
  b: Probe,
  c: Probe,
  stuck: [number, number] | undefined,
): Found | { half: [Probe, Probe]; stuck: [number, number] | undefined } {
  const near = s.inward({ at: b, bad: next }, { at: c, bad: next });
  if (!near) return s.exhausted();
  const [nearB, nearC] = near;
  const [pb, pc] = [nearB.at, nearC.at];
  const [beforeB, beforeC] = [nearB.before ?? b, nearC.before ?? c];
  if (pb !== b && crosses(pb, beforeB)) return { half: [beforeB, pb], stuck };
  if (pc !== c && crosses(pc, beforeC)) return { half: [pc, beforeC], stuck };
  if (!(stuck && next.x > stuck[0] && next.x < stuck[1]) && (pb !== b || pc !== c))
    // pb keeps b's sign and pc keeps c's, so they still bracket the crossing.
    return { half: [pb, pc], stuck: [Math.min(pb.x, pc.x), Math.max(pb.x, pc.x)] };
  const outside = outsideIn(nearB.bad.res)[0];
  return s.fail(
    unevaluableCause(
      s.data(),
      {
        where: 'crossing',
        ends: stretch,
        between: [Math.min(pb.x, pc.x), Math.max(pb.x, pc.x)],
        reason: nearB.bad.why as string,
        points: [next, nearB.bad, nearC.bad].map((p) => unevaluablePoint(s, p)),
      },
      nearB.bad.why as string,
      outside,
    ),
    next,
  );
}

/** An unknown's tolerance in its relation's units, where the evaluation `res` puts it: its slope
 *  at the root times its own tolerance there (tolAt), widened by the relation's rounding
 *  (roundingOf). A relation read within it puts the param within that tolerance of its root, by
 *  the slope its last search read. */
function tolOf(
  u: Unknown,
  res: SheetResult,
  slope: Record<string, number>,
  tolRel: number,
): number {
  const { lhs, rhs } = relationSides(u, res);
  const x = res.values[u.p.name] ?? u.span;
  return slope[u.p.name] * tolAt(u, x, tolRel) + roundingOf(lhs, rhs);
}

/** Whether an unknown's relation, read from an evaluation, is within its tolerance (tolOf) — the
 *  test a settled set and a verified node both apply. */
function holdsAt(
  u: Unknown,
  res: SheetResult,
  slope: Record<string, number>,
  tolRel: number,
): boolean {
  const g = relationAt(u, res);
  return g !== undefined && Math.abs(g) <= tolOf(u, res, slope, tolRel);
}

/**
 * Settle a set of solved params that depend on each other by repeating one-unknown searches: each
 * sweep searches every member in document order with the others at their current values. Never more
 * than Settings.solveSweeps sweeps: a set still moving after them is reported, naming its members
 * and the largest move of the last sweep, rather than iterated further. `slope` collects each
 * member's slope at its root from its last search, which the node's verification reads.
 *
 * The set has settled when every member's relation, read from the sweep's last evaluation — where
 * every member sits at the value it landed on — is within its tolerance: each member is within
 * its own tolerance of its root (tolAt), by its slope, given where the others ended up. That
 * evaluation then IS a simultaneous answer, and a confirming sweep would only land every search
 * where it already is.
 *
 * A member whose search fails inside a set has failed with the others where they happened to
 * stand, so its failure says nothing about the set: it is reported as the set not settling, never
 * as the member having no solution. On the first sweep, where the others may still sit where they
 * started, such a member is searched again after others have landed before
 * anything is reported.
 */
function settle(
  ctx: SolveContext,
  set: readonly Unknown[],
  slope: Record<string, number>,
): Outcome {
  const { solveSweeps, solveTolRel } = ctx.settings;
  let res: SheetResult | undefined;
  let moves: number[] = [];
  for (let sweep = 0; sweep < solveSweeps; sweep++) {
    moves = set.map(() => 0);
    // On the first sweep a member that finds nothing — no root, or nothing that evaluates — was
    // searched with members it reads still where they started: the middle of their ranges, or the
    // simplified circuit's values (NodeRef.start). It is put back at the
    // end of that sweep's order and searched again once others have landed, and again after that
    // while something new has landed since it was last put back. Each putting back needs a new
    // landing, and a sweep has only so many, so this ends. Only a budget that ran out, which
    // nothing the others do can change, is never put back.
    const order = set.map((_, i) => i);
    /** For each member put back, how many members had landed when it was. */
    const deferredAt = new Map<number, number>();
    let landed = 0;
    for (let k = 0; k < order.length; k++) {
      const i = order[k];
      const u = set[i];
      const found = searchStaged(
        ctx,
        u,
        set.filter((o) => o !== u),
      );
      const prev = deferredAt.get(i);
      if (
        !found.ok &&
        sweep === 0 &&
        !outOfBudget(found.failure) &&
        k < order.length - 1 &&
        (prev === undefined || landed > prev)
      ) {
        deferredAt.set(i, landed);
        order.push(i);
        continue;
      }
      if (!found.ok) {
        const inner = found.cause;
        const members = set.map((o) => searchDataOf(ctx, o, []));
        const by = separatedBy(
          ctx.doc,
          set.map((o) => o.p.name),
        );
        const declared = declaredOn(ctx.doc);
        return {
          ok: false,
          res: found.res,
          // The member that failed keeps its own cause, with the set it was one of; a budget
          // that ran out is the set's own failure.
          ...failOn(
            inner.kind === 'limit' && outOfBudget(found.failure)
              ? { kind: 'limit', data: { ...inner.data, set: members } }
              : (withSet(inner, members, by, declared) ?? {
                  kind: 'did-not-settle',
                  data: {
                    members,
                    simplifications: by,
                    ...(declared.length ? { declared } : {}),
                    why: { kind: 'member', failure: inner },
                  },
                }),
          ),
        };
      }
      moves[i] = Math.abs(found.x - ctx.at[u.p.name]);
      ctx.at[u.p.name] = found.x;
      ctx.seeded?.delete(u.p.name);
      slope[u.p.name] = found.slope;
      res = found.res;
      landed++;
    }
    // `res` is the last member's accepted probe, evaluated with every other member at the value
    // it landed on in this sweep.
    if (set.every((u) => holdsAt(u, res as SheetResult, slope, solveTolRel)))
      return { ok: true, res: res as SheetResult, sweeps: sweep + 1 };
  }
  // The largest move relative to the member's own range, quoted in its own unit.
  const share = (i: number): number => moves[i] / set[i].span;
  let worst = 0;
  for (let i = 1; i < set.length; i++) if (share(i) > share(worst)) worst = i;
  const declared = declaredOn(ctx.doc);
  return {
    ok: false,
    res: res as SheetResult,
    ...failOn({
      kind: 'did-not-settle',
      data: {
        members: set.map((o) => searchDataOf(ctx, o, [])),
        simplifications: separatedBy(
          ctx.doc,
          set.map((o) => o.p.name),
        ),
        ...(declared.length ? { declared } : {}),
        why: {
          kind: 'sweeps',
          sweeps: solveSweeps,
          moved: { name: set[worst].p.name, by: moves[worst] },
          moves: set.map((o, i) => ({ name: o.p.name, by: moves[i] })),
        },
      },
    }),
  };
}

/** Where the inner member of a pair landed, by the evaluation of the outer search's probe that
 *  found it there (see nestedPair). */
const NESTED_INNER = new WeakMap<SheetResult, Landed>();

/**
 * Which member of a pair is searched outside, and which inside at each of its trial values. A
 * designer selects the voltage of one node and calculates what follows from it, so a member that
 * is a node voltage goes outside, then a member in volts. Between two of a kind, the first in the
 * search order goes outside.
 */
function pairRoles(set: readonly Unknown[]): { outer: Unknown; inner: Unknown } {
  const rank = (u: Unknown): number => (u.range.wires?.length ? 0 : u.p.unit === 'V' ? 1 : 2);
  const [outer, inner] = rank(set[1]) < rank(set[0]) ? [set[1], set[0]] : [set[0], set[1]];
  return { outer, inner };
}

/**
 * Find a pair of solved params that read each other by a search inside a search. The outer member
 * (pairRoles) is found by the bracketed search of one unknown (searchStaged). At each of its trial
 * values, the inner member is found by its own bracketed search, and the outer relation is read
 * where the inner one landed. A sign change of the outer relation across its range, with the inner
 * member found at both ends, shows that a root exists. Where the inner search finds nothing at a
 * trial value, the outer relation gives no number there, and the failure names that value and the
 * inner search's cause. It is never read as no solution. The same sign at both ends proves that no
 * solution exists only as nestedProofOf allows.
 *
 * The inner relation can have a root only across part of the outer range, and the first probes can
 * all miss it. So where the first order finds nothing and proves nothing, the pair is searched once
 * more with the roles swapped. Where both orders fail, the first order's failure is reported,
 * unless the second proves that no solution exists. `found` records the roles of a pair that was
 * found.
 */
function nestedPair(
  ctx: SolveContext,
  set: readonly Unknown[],
  slope: Record<string, number>,
  found: Map<string, PairNames>,
): Outcome {
  const roles = pairRoles(set);
  const first = nestedSearch(ctx, roles, slope, found);
  if (first.ok || first.cause.kind === 'no-solution' || outOfBudget(first.failure)) return first;
  const second = nestedSearch(ctx, { outer: roles.inner, inner: roles.outer }, slope, found);
  if (second.ok || second.cause.kind === 'no-solution') return second;
  return { ok: false, res: first.res, ...failOn(swapTried(first.cause)) };
}

/** A failed outer search of a pair, marked as one whose pair was also searched with the roles
 *  swapped, which found nothing either (SearchData.nested). */
function swapTried(c: Cause): Cause {
  const marked = (d: SearchData): SearchData =>
    d.nested ? { ...d, nested: { ...d.nested, swapped: true } } : d;
  switch (c.kind) {
    case 'no-solution':
      return { ...c, data: { ...c.data, ...marked(c.data) } };
    case 'no-crossing':
      return { ...c, data: { ...c.data, ...marked(c.data) } };
    case 'none-in-range':
      return { ...c, data: { ...c.data, ...marked(c.data) } };
    case 'cannot-evaluate': {
      const u = c.data.unevaluable;
      return u ? { ...c, data: { ...c.data, unevaluable: { ...u, member: marked(u.member) } } } : c;
    }
    case 'limit':
      return { ...c, data: { ...c.data, members: c.data.members.map(marked) } };
    default:
      return c;
  }
}

/** One order of nestedPair: the outer member searched, the inner one at each of its probes. */
function nestedSearch(
  ctx: SolveContext,
  { outer, inner }: { outer: Unknown; inner: Unknown },
  slope: Record<string, number>,
  pairs: Map<string, PairNames>,
): Outcome {
  const found = searchStaged(ctx, outer, [], inner);
  if (!found.ok) return found;
  const landed = NESTED_INNER.get(found.res);
  if (!landed) throw new Error(`nested search: no inner root recorded for "${outer.p.name}"`);
  ctx.at[outer.p.name] = found.x;
  ctx.at[inner.p.name] = landed.x;
  ctx.seeded?.delete(outer.p.name);
  ctx.seeded?.delete(inner.p.name);
  slope[outer.p.name] = found.slope;
  slope[inner.p.name] = landed.slope;
  const names = { outer: outer.p.name, inner: inner.p.name };
  pairs.set(outer.p.name, names);
  pairs.set(inner.p.name, names);
  return { ok: true, res: found.res };
}

/**
 * Resolve one node's solved params — every param carrying a `designConstraint` (a `hold` becomes
 * one in a corner check) or a `solveFor`. Each has a relation that must read zero and a
 * range the author states — and, at the top of a tree, where it is a wire's level, the range the
 * wiring puts its wire in (searchRanges) — and each is found by one-unknown searches: the author's
 * range first, then the rest of the wiring's (searchStaged, search). An author's range wholly
 * outside the wiring's is refused before anything is searched. The result carries each param's
 * range and where it came from (withRanges).
 *
 * The node's solved params are grouped by the structural analysis (searchOrder) into sets that
 * read each other, in the order their relations read each other: a device is read one quantity at
 * a time, so a relation that reads a device's gate voltage does not thereby read its current. A
 * set of one is one search, with every earlier set held at the values it landed on; a set of two
 * is a search inside a search (nestedPair); a larger set is settled by a fixed number of sweeps
 * (settle).
 * A child's solved params are no unknowns of this node: the child solves them inside every probe
 * of this one, which is exact.
 *
 * The values a search starts from never come from the document: before anything is searched,
 * every solved param is placed at the middle of its stated range. So no stored value reaches any
 * evaluation of the solve, and the answer is the same whatever the panel was showing — the
 * stored value is a display default and nothing more.
 *
 * Outcome 1 — settled — is reported only after VERIFICATION: every solved param's relation, read
 * from the evaluation that is returned, within its tolerance — each param within its own
 * tolerance of its root (tolAt), by the slope its search read. That evaluation is
 * the last accepted probe of the last set, which was evaluated with every solved param at its final
 * value, so no extra evaluation is needed to read it; a relation a missed dependency left behind
 * would show here.
 */
function solveNode(given: NodeRef): SheetResult {
  const { doc } = given;
  // The structure gate: what a structural problem touches, and what reads it, is withheld from
  // every evaluation of the node; the problems are the first failure the solve reports.
  const refused = refusedParams(given);
  const gate = structureGateOf(given, refused);
  // Filled below with the params the solve does not search, and why: one whose declaration cannot
  // be solved as written, and one refused because its relation does not read it (which leaves out
  // one imposed, or one a declaration problem already names).
  const unsearched = new Map<string, Unsearched>();
  const base: NodeRef = { ...given, unsearched };
  const node: NodeRef = gate
    ? {
        ...base,
        gated: {
          problems: gate.problems,
          design: gate.params.size > 0,
          equations: new Set(gate.equations),
          device: gate.device,
        },
      }
    : base;
  // One home for the structural checks (validateSheet raises the same words as errors); checked
  // BEFORE filtering by the engineSolved() shape guard, because the guard rejects a half-written
  // constraint — which would otherwise sail past as "nothing to solve" and freeze the param.
  const foundOf = (p: SheetVar): FoundRange | undefined => node.found?.ranges.get(p.name);
  // An imposed param takes its value and is not searched: no declaration of it is read, so none can
  // be a problem (a missing range touches nothing).
  const notImposed = doc.params.filter((p) => !isImposed(node.imposed, p.name));
  const problem = constraintIssue(notImposed, (p) => {
    const f = foundOf(p);
    return f && 'range' in f ? { ok: true } : f ? { ok: false, why: f.why } : { ok: false };
  });
  // A param whose declaration cannot be solved as written is not found, and is its own cause:
  // the first such problem is the failure the solve reports, in validation's words, and a problem
  // with the params left is looked for in turn, so that none of them is searched either. Every
  // other solved param is searched where its relation reads none of them.
  const failed: Failed[] = [];
  const unfound = new Map<string, string>();
  let unknownProbe: SheetResult | undefined;
  const firstProbe = (): SheetResult => (unknownProbe ??= evaluateOnce(node));
  // A problem that reaches the design itself (a searched param, the device) leaves the sheet with
  // no design: the sheet's item fails with it. One confined to equations leaves the design standing;
  // each equation it is about fails with it instead (itemsOf), and the run goes on.
  if (gate && (gate.params.size || gate.device)) {
    for (const n of gate.params) unfound.set(n, STRUCTURE);
    failed.push({
      probe: evaluateOnce(node, undefined, unfound),
      ...failOn(
        structureCause(
          gate.problems,
          [...new Set(doc.params.map((p) => p.name))].filter((n) => gate.params.has(n)),
        ),
      ),
    });
  }
  for (let rest = notImposed, issue = problem; issue;) {
    for (const n of issue.params) {
      unfound.set(n, n);
      unsearched.set(n, issue.range ? 'no-range' : 'declaration');
    }
    // A param with no range fails on its own item, as validation's finding about it does: each one
    // says it has nowhere to be searched. Any other declaration problem is the sheet's.
    if (!failed.length && issue.range)
      failed.push({
        params: issue.params,
        probe: firstProbe(),
        ...failOn({
          kind: 'not-determined',
          data: { why: 'range-missing', names: issue.params, message: issue.message },
        }),
      });
    else if (!failed.length)
      failed.push({
        probe: firstProbe(),
        ...failOn(
          withStatements(
            {
              kind: 'not-determined',
              data: {
                why: declarationWhy(doc, issue.params),
                names: issue.params,
                message: issue.message,
              },
            },
            writtenOf(doc),
          ),
        ),
      });
    const named = new Set(issue.params);
    rest = rest.filter((p) => !named.has(p.name));
    issue = constraintIssue(rest, (p) => {
      const f = foundOf(p);
      return f && 'range' in f ? { ok: true } : f ? { ok: false, why: f.why } : { ok: false };
    });
  }
  // A param whose relation does not read it is not searched either: a search would read the same
  // value everywhere and single nothing out. Each is refused on its own item in validation's own
  // words, so a reader of both meets each refusal once, on the item validation's finding is about.
  for (const n of refused) {
    const p = doc.params.find((q) => q.name === n);
    if (!p || unfound.has(n) || isImposed(node.imposed, n)) continue;
    unfound.set(n, n);
    unsearched.set(n, 'not-read');
    failed.push({
      param: n,
      probe: firstProbe(),
      ...failOn({
        kind: 'not-determined',
        data: { why: 'decision-missing', names: [n], message: notReadMessage(p) },
      }),
    });
  }
  // A solved param whose relation reads what a block that is not evaluated at all withholds
  // (directly, or through this sheet's device or an equation) is not searched: no value of it
  // gives that block a value. It waits on the block, as every other reader does, and the block's
  // own item says why. A block whose own solve fails at one trial value is not such a block.
  if (someBlockUnread(node))
    for (const [n, block] of waitingOnBlocks(doc, firstProbe(), unfound, node.imposed))
      unfound.set(n, block);
  const unknowns = doc.params
    .filter((p) => engineSolved(p) && !unfound.has(p.name) && !isImposed(node.imposed, p.name))
    .map((p) => unknownOf(p, foundOf(p)));
  if (unknowns.length === 0 && !failed.length)
    return unfound.size ? evaluateOnce(node, undefined, unfound) : evaluateOnce(node);
  // The range each may be searched in: its author's, and the wiring's where that can be read.
  const outside = searchRanges(node, unknowns);
  const ranged = (res: SheetResult): SheetResult =>
    withRanges(
      res,
      node,
      unknowns,
      outside.map((o) => o.u),
    );
  // A param whose author's range lies wholly outside the wiring's is refused, and not found.
  if (outside.length) {
    const refused = outside.map((o) => o.u.p.name);
    for (const n of refused) unfound.set(n, n);
    failed.push({
      probe: firstProbe(),
      ...failOn({
        kind: 'not-determined',
        data: {
          why: 'range-outside',
          names: refused,
          message: outside.map((o) => o.message).join('; '),
          ranges: outside.flatMap((o) =>
            o.u.range.author && o.u.range.wiring
              ? [
                  {
                    name: o.u.p.name,
                    ...(o.u.p.unit !== undefined ? { unit: o.u.p.unit } : {}),
                    search: o.u.range.author,
                    wires: o.u.range.wiring.range,
                  },
                ]
              : [],
          ),
        },
      }),
    });
  }

  const at: Record<string, number> = {};
  // A param held at the simplified circuit's value while the others of its group are searched only
  // where the full circuit's wiring allows that value; anywhere else at the middle of its range.
  const start = node.start ? startInWiring(node, unknowns, node.start) : undefined;
  for (const u of unknowns) at[u.p.name] = start?.[u.p.name] ?? (u.lo + u.hi) / 2;
  const seeded = new Set(
    unknowns.filter((u) => start?.[u.p.name] !== undefined).map((u) => u.p.name),
  );
  const ctx: SolveContext = {
    ...node,
    at,
    unfound,
    searchedEnds: new Map(),
    brackets: new Map(),
    ...(seeded.size ? { seeded } : {}),
  };
  const byName = new Map(unknowns.map((u) => [u.p.name, u]));
  const order = node.order ?? searchOrderOfLines(doc);
  const plan = [
    ...order,
    // Anything the order leaves out is searched after it, alone.
    ...unknowns.filter((u) => !order.some((s) => s.includes(u.p.name))).map((u) => [u.p.name]),
  ]
    .map((names) => names.filter((n) => byName.has(n) || unfound.has(n)))
    .filter((names) => names.length);
  SEARCHED_TOGETHER.set(given, new Set(plan.filter((names) => names.length > 2).flat()));
  const pairs = new Map<string, PairNames>();
  NESTED_PAIRS.set(given, pairs);
  const slope: Record<string, number> = {};
  let sweeps = 0;
  let last: SheetResult | undefined;
  for (const names of plan) {
    // Once something is not found, a set is searched only where its relations read none of it —
    // what reads a value nobody found has nothing to steer by — and otherwise is not found either,
    // as following from what it reads. A set that holds a param not found is not found whole: its
    // members read each other.
    if (unfound.size) {
      const own = names.find((n) => unfound.has(n));
      if (own !== undefined) {
        for (const n of names) if (!unfound.has(n)) unfound.set(n, unfound.get(own) as string);
        continue;
      }
      const check = evaluateOnce(ctx, at, unfound);
      const reads = readersOfUnfound(
        doc,
        check,
        unfound,
        new Set(unfound.values()),
        new Set(names),
      );
      if (reads.size) {
        const cause = reads.values().next().value as string;
        for (const n of names) unfound.set(n, reads.get(n) ?? cause);
        continue;
      }
    }
    const set = names.map((n) => byName.get(n) as Unknown);
    let outcome: Outcome;
    if (set.length === 1) {
      const found = searchStaged(ctx, set[0], []);
      if (found.ok) {
        at[set[0].p.name] = found.x;
        ctx.brackets?.set(set[0].p.name, found.bracket);
        seeded.delete(set[0].p.name);
        slope[set[0].p.name] = found.slope;
      }
      outcome = found;
    } else if (set.length === 2) {
      outcome = nestedPair(ctx, set, slope, pairs);
    } else {
      outcome = settle(ctx, set, slope);
      if (outcome.ok) sweeps = Math.max(sweeps, outcome.sweeps ?? 0);
    }
    // A set that failed is not found, each of its params its own cause; the search goes on with
    // the sets after it, as above.
    if (!outcome.ok) {
      for (const n of failedParams(outcome.failure)) unfound.set(n, n);
      for (const n of names) if (!unfound.has(n)) unfound.set(n, failedParams(outcome.failure)[0]);
      failed.push({ probe: outcome.res, failure: outcome.failure, cause: outcome.cause });
      continue;
    }
    last = outcome.res;
  }
  const { solveTolRel } = node.settings;
  /** The failure of the params of `off`, read off their tolerance at `res`. */
  const verification = (off: readonly Unknown[], res: SheetResult): Failed => ({
    ...failOn({
      kind: 'did-not-settle',
      data: {
        members: off.map((u) => searchDataOf(ctx, u, [])),
        simplifications: [],
        why: {
          kind: 'verification',
          tolRel: solveTolRel,
          off: off.map((u) => {
            const { lhs, rhs } = relationSides(u, res);
            const x = res.values[u.p.name];
            return {
              name: u.p.name,
              ...(lhs !== undefined ? { lhs } : {}),
              ...(rhs !== undefined ? { rhs } : {}),
              tolerance: tolOf(u, res, slope, solveTolRel),
              ...(x !== undefined && u.least <= Math.abs(x) && Math.abs(x) < u.span
                ? { ofValue: true as const }
                : {}),
            };
          }),
        },
      },
    }),
    probe: res,
  });
  if (failed.length && unknowns.some((u) => !unfound.has(u.p.name))) {
    // Every param that landed is read again too, with what was not found withheld: one whose
    // relation reads a value a later search moved is off its tolerance, and is not found. One
    // that reads a param not found cannot be read, and withUnfound withholds it.
    const check = evaluateOnce({ ...ctx, budget: freshBudget(node.settings) }, at, unfound);
    const off = unknowns.filter((u) => {
      if (unfound.has(u.p.name)) return false;
      const g = relationAt(u, check);
      return g !== undefined && Math.abs(g) > tolOf(u, check, slope, solveTolRel);
    });
    if (off.length) {
      failed.push(verification(off, check));
      for (const u of off) unfound.set(u.p.name, u.p.name);
    }
  }
  if (failed.length) return ranged(withUnfound(node, failed, unfound, at));

  // Where params wait on a block that is not evaluated (waitingOnBlocks), what reads them was
  // deferred above, not searched: the final read withholds them all, and verifies only the rest.
  const final = unfound.size ? evaluateOnce(ctx, at, unfound) : (last as SheetResult);
  const off = unknowns.filter(
    (u) => !unfound.has(u.p.name) && !holdsAt(u, final, slope, solveTolRel),
  );
  if (off.length) {
    // Only the params read off their tolerance are not found: every other one verified where it
    // landed, unless it landed by reading one of them (withUnfound).
    const off_ = new Map(off.map((u) => [u.p.name, u.p.name]));
    return ranged(withUnfound(node, [verification(off, final)], off_, at));
  }
  const settled: SheetResult = ranged({ ...final, solve: { kind: 'settled' } });
  SOLVE_SLOPES.set(settled, slope);
  if (sweeps) SETTLED_IN.set(settled, sweeps);
  return settled;
}

/** The slope each solved param's search read at its root, by the settled result of the solve that
 *  read it: what a relation's tolerance is taken from (tolOf). */
const SOLVE_SLOPES = new WeakMap<SheetResult, Readonly<Record<string, number>>>();

/** The node's own solved params its solve settled in a set of more than two, by the node it
 *  solved. */
const SEARCHED_TOGETHER = new WeakMap<NodeRef, ReadonlySet<string>>();

/** The node's own solved params its solve found as a pair by a search inside a search, each with
 *  the pair's outer and inner member, by the node it solved. */
const NESTED_PAIRS = new WeakMap<NodeRef, ReadonlyMap<string, PairNames>>();

/** A pair's outer and inner member, by name. */
interface PairNames {
  readonly outer: string;
  readonly inner: string;
}

/** Each search item of the node's own that was found in a set of several, marked with how: settled
 *  in a set by repetition, or found in a pair by a search inside a search. */
function withSettledInSet(
  res: SheetResult,
  together: ReadonlySet<string> | undefined,
  nested: ReadonlyMap<string, PairNames> | undefined,
): SheetResult {
  if ((!together?.size && !nested?.size) || !res.items) return res;
  return {
    ...res,
    items: res.items.map((i) => {
      if (
        i.kind !== 'search' ||
        i.path.length !== 0 ||
        i.status !== 'ok' ||
        i.attributes?.kind !== 'search'
      )
        return i;
      const pair = nested?.get(i.name);
      if (pair) return { ...i, attributes: { ...i.attributes, nested: pair } };
      return together?.has(i.name)
        ? { ...i, attributes: { ...i.attributes, settledInSet: true } }
        : i;
    }),
  };
}

/** The most repetitions a group of a node's own solved params took to settle, by the settled
 *  result of the solve; none where the node has no group. */
const SETTLED_IN = new WeakMap<SheetResult, number>();

/** A tree's evaluation budget, whole (Settings.solveEvaluations). */
const freshBudget = (settings: Settings): SolveBudget => ({
  left: settings.solveEvaluations,
  counted: 0,
  children: new Map(),
});

/**
 * The sheet solved on its simplified circuit (see SimplifiedReport), before the full circuit is:
 * each device a declaration covers is read as it says (simplifiedLine), and the sheet's own
 * solved params are searched one at a time in the structural analysis's order. `node` is the top
 * of the tree as the full circuit will be solved. It runs on a budget of its own, so the full
 * circuit's budget is untouched. The full circuit reads one thing back: where every solved param
 * was found here, its own searches start from these values (simplifiedStart). What this costs on
 * the full circuit is read once that is solved (withFullCircuit).
 */
interface Simplified {
  report: SimplifiedReport;
  /** The solve of the simplified circuit, where it was searched. */
  raw?: SheetResult;
  /** Each of the sheet's own solved params where the simplified circuit found it: the root its
   *  search landed on, before the report rounds one within its search's tolerance of zero. The
   *  full circuit starts from these and is held at them; the report shows `report.values`. */
  values: Record<string, number>;
}

function simplifiedReport(node: NodeRef): Simplified {
  const { doc, settings } = node;
  const top: NodeRef = {
    doc,
    table: node.table,
    resolveDevice: node.resolveDevice,
    depth: 0,
    budget: freshBudget(settings),
    settings,
    ...(node.found ? { found: node.found } : {}),
    circuit: 'simplified',
    path: [],
    declared: new Map(),
  };
  const covered = noted(top.declared, declarationIn(doc.simplifications, doc, []), 'sheet:');
  // The sheet's own solved params in the order the structural analysis gives under the
  // simplification covering the sheet. A group they leave together is not searched here. A param
  // whose relation does not read it is refused by the full circuit's solve, once; here it is held
  // at its value and left out, as no search of it would single anything out.
  const refused = refusedParams(top);
  const held = Object.fromEntries(
    doc.params.flatMap((p) =>
      refused.includes(p.name) && Number.isFinite(p.value) ? [[p.name, p.value]] : [],
    ),
  );
  const sets = searchOrderOfLines(doc, covered ? [covered.name] : [])
    .map((s) => s.filter((n) => !refused.includes(n)))
    .filter((s) => s.length);
  const order = sets.flat();
  const together = sets.filter((s) => s.length > 1);
  if (together.length) {
    // Collect what the tree declares, without solving: one evaluation reads every declaration.
    evaluateOnce(covered ? { ...top, covered } : top);
    const by = separatedBy(doc, together.flat());
    return {
      report: {
        declared: [...(top.declared as Map<string, SimplificationRead>).values()],
        outcome: 'not-separated',
        items: [],
        values: {},
        order,
        together,
        ...(by.length ? { separatedBy: by } : {}),
      },
      values: {},
    };
  }
  const raw = solveNode({
    ...(covered ? { ...top, covered } : top),
    order: sets,
    ...(Object.keys(held).length ? { imposed: held } : {}),
  });
  const res = withItems(writtenOf(doc), withHeld(doc, raw));
  const items = (res.items ?? []).filter(
    (i) =>
      (i.kind === 'search' && !(i.path.length === 0 && refused.includes(i.name))) ||
      i.kind === 'device',
  );
  const values = Object.fromEntries(
    Object.entries(solvedValuesIn(doc, res)).filter(([n]) => !refused.includes(n)),
  );
  // A simplification often makes a relation odd about zero (an ideal mirror's current error), and
  // the root finder stops within its tolerance of that root, not on it. Where zero lies inside the
  // range the search covered, a root within the search's own tolerance at zero (tolAt) is shown
  // as zero. Where zero lies outside that range, it is no value the param can take, and the root
  // is shown as found. Only the value shown is rounded: the full circuit starts from, and is held
  // at, the root itself.
  const shownOf = (n: string, v: number): number => {
    const i = items.find((i) => i.kind === 'search' && !i.path.length && i.name === n);
    const a = i?.status === 'ok' ? i.attributes : undefined;
    const p = doc.params.find((q) => q.name === n);
    if (a?.kind !== 'search' || !p) return v;
    const [lo, hi] = a.range.range;
    const tol = tolAt(unknownOf(p, node.found?.ranges.get(n)), 0, settings.solveTolRel);
    return lo < 0 && 0 < hi && Math.abs(v) < tol ? 0 : v;
  };
  const shown = Object.fromEntries(Object.entries(values).map(([n, v]) => [n, shownOf(n, v)]));
  const found = !solveFailedIn(res) && items.every((i) => i.status === 'ok');
  // Read again from the last evaluation, a relation of the sheet's own that no longer holds was
  // moved by a search after its own: the order missed a dependency.
  const changed = items.flatMap((i) =>
    i.kind === 'search' &&
    !i.path.length &&
    i.status === 'failed' &&
    i.cause.kind === 'did-not-settle' &&
    i.cause.data.why.kind === 'verification'
      ? [
          {
            name: i.name,
            after: order.includes(i.name) ? order.slice(order.indexOf(i.name) + 1) : [],
          },
        ]
      : [],
  );
  const report: SimplifiedReport = {
    declared: [...(top.declared as Map<string, SimplificationRead>).values()],
    outcome: found ? 'found' : changed.length ? 'order-failed' : 'not-found',
    items,
    values: found ? shown : {},
    order,
    ...(changed.length ? { changed } : {}),
  };
  const units = found ? unitsOfSolved(doc, '', values) : {};
  if (Object.keys(units).length) report.units = units;
  return { report, raw, values: found ? values : {} };
}

/** Where the full circuit's own solved params start: the simplified circuit's values, where it
 *  found every one; else nothing, and each starts at the middle of its range as it would with
 *  nothing declared. A block's params are solved inside the block and start where they always do. */
function simplifiedStart(
  doc: LinedSheet,
  { report, values }: Simplified,
): Record<string, number> | undefined {
  if (report.outcome !== 'found') return undefined;
  const out: Record<string, number> = {};
  for (const p of doc.params)
    if (engineSolved(p) && Number.isFinite(values[p.name])) out[p.name] = values[p.name];
  return Object.keys(out).length ? out : undefined;
}

/**
 * The simplified circuit's report once the full circuit is solved (`full`, from `start`): where
 * each of the sheet's own solved params started and how many repetitions its groups took, and,
 * where the simplified circuit found every solved param, what the simplification costs: the full
 * circuit evaluated once with each of them held there, each relation of the top sheet read to the
 * tolerance the full solve holds it to (the slope its own search read, else the simplified one's).
 */
function withFullCircuit(
  node: NodeRef,
  { report, raw, values }: Simplified,
  full: SheetResult,
  start: Readonly<Record<string, number>> | undefined,
): SimplifiedReport {
  const { doc, settings } = node;
  const own = doc.params.filter((p) => engineSolved(p)).map((p) => p.name);
  const repetitions = SETTLED_IN.get(full);
  const read = start ? STARTS_HELD.get(start) : undefined;
  const held = read?.held ?? {};
  const withStart: SimplifiedReport = {
    ...report,
    start: {
      from: own.filter((n) => n in held),
      middle: own.filter((n) => !(n in held)),
      settled: !solveFailedIn(full),
      ...(repetitions !== undefined ? { repetitions } : {}),
      ...(read?.refused.length ? { refused: read.refused } : {}),
      ...(read?.unsized ? { unsized: read.unsized } : {}),
      // A pair is a search inside a search, which starts from neither member's value: only a
      // member of a larger set is held while another is searched.
      grouped: searchOrderOfLines(doc)
        .filter((set) => set.length > 2)
        .flat()
        .filter((n) => own.includes(n)),
    },
  };
  if (report.outcome !== 'found' || !raw) return withStart;
  const at = evaluateOnce({ ...node, budget: freshBudget(settings), imposed: values });
  // A device the held evaluation cannot size leaves every relation that reads it without a cost.
  const unread = unsizedIn(at);
  const slope = SOLVE_SLOPES.get(full) ?? SOLVE_SLOPES.get(raw) ?? {};
  const cost: SimplificationCost[] = [];
  for (const p of doc.params) {
    if (!engineSolved(p) || !(p.name in values) || !(p.name in slope)) continue;
    const u = unknownOf(p, node.found?.ranges.get(p.name));
    const { lhs, rhs } = relationSides(u, at);
    if (lhs === undefined || rhs === undefined) continue;
    const unit = sidesUnit(doc, u.lhs, u.rhs);
    cost.push({
      name: p.name,
      field: fieldOf(u),
      relation: { lhs: u.lhs, rhs: u.rhs },
      lhs,
      rhs,
      ...(unit !== undefined ? { unit } : {}),
      tolerance: tolOf(u, at, slope, settings.solveTolRel),
    });
  }
  return {
    ...withStart,
    ...(cost.length ? { cost } : {}),
    ...(unread.length ? { unread } : {}),
  };
}

/** Each device of an evaluation that did not size, by its path, with its read beyond its table
 *  where that is why. */
function unsizedIn(
  res: Pick<SheetResult, 'sizing' | 'blocks'>,
  at = '',
): { device: string; outside?: OutsideTable }[] {
  const out: { device: string; outside?: OutsideTable }[] = [];
  const s = res.sizing;
  if (s && !s.ok) {
    const o = s.outside?.[0];
    out.push({ device: at, ...(o ? { outside: { ...o, device: at || OWN_DEVICE } } : {}) });
  }
  for (const b of res.blocks ?? []) out.push(...unsizedIn(b, childPath(at, b.name)));
  return out;
}

/** The unit of each solved param of a tree named in `values`, by the same path. */
function unitsOfSolved(
  doc: LinedSheet,
  at: string,
  values: Readonly<Record<string, number>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of doc.params) {
    const key = childPath(at, p.name);
    if (key in values && p.unit !== undefined) out[key] = p.unit;
  }
  for (const b of doc.blocks)
    if (b.doc) Object.assign(out, unitsOfSolved(b.doc, childPath(at, b.name), values));
  return out;
}

/**
 * Evaluate a doc that declares an operating range: the base run, then one more complete
 * evaluation per range end with that end's params overridden. Every run — base and each end —
 * takes the default budget of a fresh top-level call: each is a complete evaluation with its own
 * solves to close, and sharing one pool sized for a single solve would starve the later runs into
 * phantom failures. Cost is therefore at most (1 + range-end count) full evaluations, the price
 * of a swept sample never disagreeing with the same numbers evaluated alone. A base run that did
 * not stand costs one, for the reason below.
 *
 * Two questions, answered apart. `feasible` is the base run's own verdict and nothing here
 * touches it. `complies` is whether that design, HELD FIXED (see coverage.ts), still works at
 * every range end — conditional on there being a design at all. Where the base run sizes the
 * design, it has one when every device, search and sheet item is ok (hasDesign); where it does
 * not, every end comes back `not-run` rather than carrying a verdict about hardware the engine
 * never landed on — a failed solve withholds what it did not find (withUnfound), and "the devices
 * that do not read it sized" is nowhere near enough to have produced an instance. A value that
 * gives no number and a check that fails do not gate: a centre that misses its spec is still a
 * design, and whether it holds across its claimed range is still a real question.
 *
 * A corner check (`opts.cornerCheck`) is given hardware that is already held, so each end evaluates that
 * document as it is: no second hold, and no gate, as a held centre that is not complete says
 * nothing about the hardware the ends run on. A search imposed at a given value (`opts.imposed`) is
 * held at every end too, and marked so on each end's list.
 */
function evaluateWithRange(
  doc: LinedSheet,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  opts: EvaluateOptions,
): SheetResult {
  const base = opts.centre ?? evaluateNode(doc, table, resolveDevice, 0, opts);
  const rangeEnds = rangePoints(doc).filter(
    (e) => opts.rangePoint === undefined || e.name === opts.rangePoint,
  );
  if (opts.cornerCheck !== true && !hasDesign(base.items ?? [])) {
    // No `set`: no end is asked about hardware the base run did not land on.
    const items = notCalculated(base.items ?? []);
    return { ...base, rangeEnds: rangeEnds.map((e) => unrunEnd(e, 'not-run', { items })) };
  }
  // A design resting on an assumed voltage has no answer at a range end: holding a typed guess
  // fixed while the range moves around it measures the guess. Asked, and declined with the
  // reason — never run, so no outcome exists that could be mistaken for a finding.
  const assumed = opts.assumed ?? [];
  if (assumed.length) {
    const error = assumedLevelRefusal(assumed);
    const nodes = unwalkedReport(doc);
    const items = notCalculated(base.items ?? []);
    const reports = rangeEnds.map((e) =>
      unrunEnd(e, 'no-answer', { error, ...(nodes ? { nodes } : {}), items }),
    );
    return { ...base, rangeEnds: reports, complies: false };
  }
  const held: SizedHardware =
    opts.cornerCheck === true
      ? { doc, assumedSource: [], unrecorded: [] }
      : cornerCheckDoc(doc, base);
  const settings = opts.settings ?? DEFAULT_SETTINGS;
  const reports = rangeEnds.map((e) =>
    runRangeEnd(e, held, base, table, resolveDevice, settings, opts.imposed),
  );
  return {
    ...base,
    rangeEnds: reports,
    complies: reports.every((r) => r.state === 'complies'),
    verdict: designVerdict(writtenOf(doc), base.items ?? [], reports, base.simplified?.items),
  };
}

/** A range end's verdict from its list (endVerdict), where the engine calculated the end. */
export const withVerdict = (
  items: readonly Item[] | undefined,
  doc: SheetDoc,
): { verdict?: Verdict<SizedVerdict> } => {
  const verdict = endVerdict(items, doc);
  return verdict ? { verdict } : {};
};

/** A corner's key on its report: each axis end, with the value it took where it gave one. */
const cornerOf = (point: RangePoint, set: Record<string, number>): CornerKey =>
  point.corner!.map((c) =>
    Number.isFinite(set[c.param]) ? { ...c, value: set[c.param] } : { ...c },
  );

/** A range end's report with nothing evaluated in it: no outcomes, no landing, no warnings, and
 *  whatever `extra` says (an error, the point asked about, the wiring report) over that. */
const unrunEnd = (
  point: RangePoint,
  state: PointState,
  extra: Partial<RangeEndReport> = {},
): RangeEndReport => ({
  name: point.name,
  ...(point.corner ? { corner: cornerOf(point, extra.set ?? {}) } : {}),
  state,
  set: {},
  checks: [],
  solved: {},
  warnings: [],
  ...extra,
});

/**
 * What one evaluation of a SIZED design in a corner check amounts to, as an answer to "does it still work here":
 * the classification every compliance point shares, whether "here" is a range end or another
 * process condition.
 *
 * - it completed, every device read on its table: `complies` when every hard check holds, else
 *   `does-not-comply` (the failures are in the run's checks);
 * - a device was read beyond its table (outsideIn) — a bias, a length, a gate voltage, or a current
 *   its fixed width would need a gate voltage past the swept range for: `no-answer`, with the
 *   records' own words as `error`;
 * - it did not complete for any other reason — a solve that did not land, a search that found no
 *   crossing included, which is not shown to be no solution: `no-answer`, with `error` — the
 *   solver's message verbatim where there is one.
 *
 * An `error` means the run's check outcomes are not findings about this point.
 */
export function cornerCheckOutcome(res: SheetResult): {
  state: Exclude<PointState, 'not-run'>;
  error?: string;
} {
  // The SOLVER's own message when one exists — a child's solve failure rolls up mid-evaluation
  // and later diagnostics (a non-finite parent equation) land after it, so "last error" alone
  // reports the consequence instead of the cause. The last error of any kind is the fallback.
  // (Reverse loop: the target lib predates findLast, and a filter would copy the array to read
  // one element.)
  const solveErr = lastSolveFailure(res);
  let lastError: string | undefined;
  for (let i = res.warnings.length - 1; i >= 0 && lastError === undefined; i--)
    if (res.warnings[i].severity === 'error') lastError = res.warnings[i].message;
  const err = solveErr ?? lastError;

  // First: did every device have a table that could answer for it? One that was refused leaves
  // the rest of the run evaluating a design with a device missing, so whatever stopped it next —
  // a solve that could not land, another device running out of table — is a consequence, and
  // which of them happens to be reported last depends on the order the blocks are written in.
  const refused = refusedIn(res);
  if (refused.length) return { state: 'no-answer', error: refused.join(' ') };

  // Then: was every device read on its table? A device asked for a point its table does not
  // hold is not sized (SizingReport.outside), so whatever the run did next rests on a device that
  // is not there. That includes a device held at a fixed width whose current, or transconductance,
  // would need a gate voltage past either end of the swept range here: it is not shown that the
  // hardware fails there, only that the table does not say — whether the table's gate range covers
  // all the wiring permits, and whether the current rises with gate voltage along the slice, are
  // not checked — so it is no answer, like any other read beyond the data.
  const outside = outsideIn(res);
  if (outside.length) return { state: 'no-answer', error: outside.map(outsideMessage).join(' ') };
  // Any other solve that found no solution in its range, or did not settle, is no answer. Its
  // message may quote the device failure that bounded the search (the relation not evaluating
  // past some point), and that quote is the reason for the range searched, not this point's
  // verdict.
  if (solveErr !== undefined) return { state: 'no-answer', error: solveErr };
  if (err !== undefined) return { state: 'no-answer', error: err };
  return { state: res.feasible ? 'complies' : 'does-not-comply' };
}

/**
 * One run as a point of the compliance question (see PointOutcome), classified once: the wiring
 * walk's gate reads `sized`, and a range end and a process condition read the answer. A held
 * design (`held`) is read as cornerCheckOutcome reads it: sized where it raised no error and read no
 * device beyond its table. A design sized here is sized where it stands (see stands) and read every
 * device on its table, and answers for itself: it complies where it is feasible. One that read a
 * device beyond its table (outsideIn) has no answer, and is never feasible, compliant or failing.
 * One that did not stand — a solve that did not land, a search that found no crossing included —
 * has no answer either. A design resting on an assumed level (`assumed`) is still sized, and gives
 * no answer.
 */
export function pointOutcome(
  res: SheetResult,
  held: boolean,
  assumed: readonly string[] = [],
): PointOutcome {
  let sized: boolean;
  let answer: Omit<PointOutcome, 'sized'>;
  if (held) {
    answer = cornerCheckOutcome(res);
    sized = answer.error === undefined;
  } else {
    // A device read beyond its table is not sized, and the point has no answer whatever else the
    // run did: never complies, never infeasible, never a failure the design is shown to have.
    const outside = outsideIn(res);
    sized = stands(res) && !outside.length;
    answer = outside.length
      ? { state: 'no-answer', error: outside.map(outsideMessage).join(' ') }
      : sized
        ? { state: res.feasible ? 'complies' : 'does-not-comply' }
        : { state: 'no-answer', error: unfinishedBecause(res)[0] };
  }
  if (assumed.length) answer = { state: 'no-answer', error: assumedLevelRefusal(assumed) };
  // A wire the wiring states twice leaves the design sized, and walked, but stands by none of it.
  const twice = (res.structure ?? []).filter((f) => f.why === 'wiring');
  if (twice.length && answer.state !== 'no-answer')
    answer = { state: 'no-answer', error: structureMessage(twice) };
  return { sized, ...answer };
}

/** Why a range end's `set` expression gives no number against the design run, by the withholding
 *  rule: a syntax error, with where the parser stops; a name that no entry declares; else a number
 *  that is not finite. */
function rangeEndCause(
  end: string,
  param: string,
  expr: unknown,
  values: Readonly<Record<string, number>>,
): Cause {
  const expression = typeof expr === 'string' ? expr : String(expr);
  const rangeEnd = { name: end, param, expression };
  const reason = 'did not evaluate to a finite number against the base result';
  const syntax = syntaxAt(expression);
  if (syntax)
    return {
      kind: 'cannot-evaluate',
      data: {
        why: 'syntax',
        name: expression,
        reason,
        syntax: { expression, ...syntax },
        rangeEnd,
      },
    };
  const undeclared = namesOf(expression).find(
    (n) =>
      !Object.prototype.hasOwnProperty.call(values, n) &&
      !Object.prototype.hasOwnProperty.call(CONSTANTS, n),
  );
  return {
    kind: 'cannot-evaluate',
    data:
      undeclared !== undefined
        ? { why: 'not-defined', name: undeclared, reason, rangeEnd }
        : { why: 'not-finite', name: expression, reason, rangeEnd },
  };
}

/** One range end: resolve its `set` expressions against the base result, re-evaluate the
 *  FIXED-HARDWARE form of the doc with those values (through evaluateNode, so the run cannot
 *  recurse into range ends), and classify the outcome (see RangeEndReport.state):
 *
 *  - every hard check holds: `complies`. One fails: `does-not-comply`, the failures in `checks`.
 *  - a device was read beyond its table — a bias, a length, a gate voltage, or a current its held
 *    width would need a gate voltage past the swept range for: `no-answer`, the records in
 *    `outside` and their words in `error`.
 *  - the run could not be completed — a `set` that does not resolve, a solve that does not land
 *    (a search that found no crossing included): `no-answer`, the underlying message VERBATIM in `error`, so a shared-budget
 *    starvation stays distinguishable from "nothing in the range reaches it". */
function runRangeEnd(
  rangeEnd: RangePoint,
  held: SizedHardware,
  base: SheetResult,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  settings: Settings,
  imposed: EvaluateOptions['imposed'],
): RangeEndReport {
  // Copied per report rather than shared: the transformation allocates one list for the whole
  // document, and a consumer that sorted or de-duplicated one report's copy in place would be
  // rewriting every sibling's at the same time.
  const assumed = held.assumedSource.length
    ? { assumedSource: [...held.assumedSource] }
    : undefined;
  const over: Record<string, number> = {};
  /** Asked, and nothing was evaluated that could answer. */
  const unwalked = unwalkedReport(held.doc);
  // The error has no item of its own, so it is the failed sheet item of the end's own list.
  const unanswered = (error: string, cause: Cause): RangeEndReport =>
    unrunEnd(rangeEnd, 'no-answer', {
      set: over,
      error,
      ...(unwalked ? { nodes: unwalked } : {}),
      ...assumed,
      items: [{ kind: 'sheet', path: [], name: '', status: 'failed', cause }],
    });
  // A named end reads every expression against the base result. A corner reads it against the base
  // result with each axis param at its value at this corner, set in the order the axes read each
  // other: an axis param not yet set is no value at all, never its design value.
  const values: Record<string, number> = { ...base.values };
  if (rangeEnd.corner) for (const c of rangeEnd.corner) delete values[c.param];
  const scope = scalarScope(values);
  const evalAt = (expr: string): number | undefined =>
    evalFinite(expr, values, scope, NO_WARN, `range end ${rangeEnd.name}`);
  const axes = new Map((held.doc.operatingAxes ?? []).map((a) => [a.param, a]));
  // `?? {}`: a half-written range end (no set) is validation's error to name; evaluate never
  // throws.
  for (const [param, expr] of Object.entries(rangeEnd.set ?? {})) {
    const v = evalAt(expr);
    if (v === undefined)
      return unanswered(
        `range end "${rangeEnd.name}": set ${param} = "${expr}" did not evaluate to a finite ` +
          `number against the base result`,
        rangeEndCause(rangeEnd.name, param, expr, values),
      );
    // At a corner the axis's two ends are read together: an axis whose low end lies above its high
    // end here claims no range at this corner, and the corner is not asked.
    const axis = rangeEnd.corner ? axes.get(param) : undefined;
    if (axis) {
      const atLo = rangeEnd.corner!.some((c) => c.param === param && c.end === 'lo');
      const other = atLo ? axis.hi : axis.lo;
      const w = evalAt(other);
      if (w === undefined)
        return unanswered(
          `range end "${rangeEnd.name}": the ${param} axis's ${atLo ? 'high' : 'low'} end "${other}" ` +
            `did not evaluate to a finite number against the base result`,
          rangeEndCause(rangeEnd.name, param, other, values),
        );
      const [lo, hi] = atLo ? [v, w] : [w, v];
      if (lo > hi) {
        const message = `the ${param} axis runs from ${quantityText(lo)} down to ${quantityText(hi)} at this corner: its low end lies above its high end`;
        return unanswered(`range end "${rangeEnd.name}": ${message}`, {
          kind: 'not-determined',
          data: { why: 'operating-range', names: [rangeEnd.name], message },
        });
      }
    }
    over[param] = v;
    // Only axes chain: a later axis reads an earlier one's value at this corner. Every entry of a
    // named end reads the design point, so one entry never sees another's.
    if (axis) values[param] = v;
  }
  // A hold with no recorded value has nothing to be held at. Unreachable while the base run
  // stands (a hold that does not evaluate fails it), so this is the closed door behind that.
  if (held.unrecorded.length)
    return unanswered(
      `range end "${rangeEnd.name}": no design-point value was recorded for the hold expression of ` +
        held.unrecorded.join(', '),
      {
        kind: 'not-determined',
        data: {
          why: 'operating-range',
          names: [rangeEnd.name],
          unrecorded: [...held.unrecorded],
          message: `no design-point value was recorded for the hold expression of ${held.unrecorded.join(', ')}`,
        },
      },
    );
  const res = evaluateNode(withParams(held.doc, over), table, resolveDevice, 0, {
    cornerCheck: true,
    settings,
    ...(imposed ? { imposed } : {}),
  });
  const { state, error: err } = res.point as PointOutcome;
  const outside = outsideIn(res);
  // The solved map is "where the range end LANDED" — a run with an `error` (a solve that never
  // landed, data read somewhere else) leaves values that must not be reported as a landing.
  const solved: Record<string, number> = {};
  if (err === undefined)
    for (const p of held.doc.params)
      if (engineSolved(p) && Number.isFinite(res.values[p.name]))
        solved[p.name] = res.values[p.name];
  // The run's warnings ride the report VERBATIM (never merged into the parent's), so the base
  // result's warning contract stays untouched.
  return {
    name: rangeEnd.name,
    ...(rangeEnd.corner ? { corner: cornerOf(rangeEnd, over) } : {}),
    state,
    set: over,
    checks: res.checks,
    ...(res.blocks ? { blocks: res.blocks } : {}),
    solved,
    ...(res.ranges ? { ranges: res.ranges } : {}),
    warnings: res.warnings,
    ...(res.items ? { items: res.items } : {}),
    ...withVerdict(res.items, writtenOf(held.doc)),
    ...(err !== undefined ? { error: err } : {}),
    ...(outside.length ? { outside } : {}),
    ...(res.nodes ? { nodes: res.nodes } : {}),
    ...assumed,
  };
}
