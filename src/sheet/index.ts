// Public surface of the leaf design-sheet module. `runSheet` is the single entrypoint:
// it validates then evaluates, attaching the validation warnings — mirroring the
// importMostab discipline so a caller cannot skip validation.

import type { DeviceTable, OutsideTable, QAWarning } from '../types';
import {
  withFound,
  MIN_WIDTH_CHECK_ID,
  PATH_SEP,
  RANGE_END_SEP,
  SOURCE_CHECK_ID,
  engineChecks,
  indexTreeResults,
  isHardCheck,
  marginOf,
  nameIn,
  outsideIn,
  noSweepOf,
  sweepable,
  treeCheckResults,
  withEnds,
  withoutRange,
  rangePoints,
  AXES_LOCATION,
  withParams,
} from './types';
export { sweepable } from './types';
import { MARGIN_PCT_CAP } from './quantity';
import type {
  CheckKind,
  CheckResult,
  NamedMargin,
  RangeEndReport,
  SheetResult,
  SheetSweep,
  SheetSweepCheck,
  SweepCurve,
  SweepEnds,
  SweepWindow,
} from './types';
import { comparedWithTable, errorsOfDesign } from './borderline';
import { holdDesign, type HeldDesign } from './held';
import { validateSheet } from './validate';
import {
  isLine,
  belowOf,
  coveredBy,
  leastHeadroomsOf,
  placeOf,
  type HeadroomRequirement,
  type LinedSheet,
  type TransistorLine,
} from './lines';
import {
  evaluateSheet,
  loadedFingers,
  tableWarnings,
  withLengthNotes,
  withVerdict,
  type DeviceResolver,
} from './eval';
import {
  aboutTheSheet,
  endsLeftOut,
  blockLists,
  runVerdict,
  noValueOn,
  givesValue,
  isNotCalculated,
  notCalculated,
  withFindings,
  withValidation,
} from './items';
import {
  isComplete,
  stopOf,
  trialVerdict,
  type DesignVerdict,
  type Item,
  type SampleStop,
  hasDesign,
} from './states';
import { endMeasured, ownChecks, readableIn, type RunChecks } from './readable';
import { namedResults } from './sensitivity';
import type { Settings } from './settings';

export * from './types';
export * from './settings';
export * from './labels';
export * from './headroom';
// Named rather than `export *`: these modules, and structure.ts below, also export what only the engine
// calls. A public function takes a sheet as its document or as its lines (LinedSheet), and a script needs
// nothing more of the lines.
export { leastHeadroomsOf, type LinedSheet } from './lines';
export { namesOnTable } from './transistor';
export type { Blocker } from './gate';
export {
  AMBER_BAND,
  SOLVE_SWEEPS,
  SOLVE_TOL_REL,
  channelLookup,
  evaluateSheet,
  withVerdict,
  type EvaluateOptions,
} from './eval';
export { MARGIN_PCT_CAP, typedTexts } from './quantity';
export { MARGIN_SNAP_REL } from '../constants';
export { operatingPointOf } from './report';
export type { BindingNamer, DeviceResolver } from './circuit';
export { namedBindings, type NamedBinding } from './devices';
export {
  bindDeclaredPolarity,
  polarityBindingNote,
  processOf,
  type ChannelLookup,
  type ChannelType,
  type OpenPolarity,
  type PolarityBinding,
} from './polarity';
export { validateSheet } from './validate';
export { inWordsOfCause, noValueText, tellsFinding } from './items';
export { docExpressions, expressionSites, type ExpressionSite, type SiteUnit } from './sites';
export { unitsNotCheckedText } from './units';
export type { ReadBetween, TableError, TableErrorGap } from './tableshift';
export { widthsNotCheckedText, widthsOf, type DeviceWidth } from './widths';
// The netlist's public surface: the format contract, the structural diode, the refusal, and the
// constants the wiring check reports against. The check itself runs inside every
// evaluation (see SheetResult.nodes).
export { NO_ANSWER_NOTE } from './wiring';
export { KCL_TOL_REL, composedWiringProblems, unwiredDevices, wiringRefusal } from './nodes';
export * from './states';
export * from './verdict';
export * from './describe';
export * from './pointstext';
export * from './hinttext';
export {
  SAME_LENGTH,
  lengthsIn,
  sameLength,
  sharedLengths,
  storedAround,
  type LengthBetween,
  type StoredAround,
} from './lengths';
export type { HeldNodes, LooseNode, MovedNode } from './loose';
export type { TypedMove, WeakValue } from './weak';
export { CURRENT_ERROR, type Move, type NodeMoves } from '../smallsignal/moves';
export * from './sensitivity';
export { gateArea, supplyCurrent } from './goal';
export * from './properties';
export * from './spice';
export { SIMULATORS, spiceNumber, type Simulator } from './simulators';
export * from './axisreads';
export * as sheetFile from './file';

/** What a public evaluation takes besides its document and its devices. */
export interface RunOptions {
  /** The tolerances and caps to evaluate under (see Settings). Absent: DEFAULT_SETTINGS. */
  readonly settings?: Settings;
  /** Keep each sized block's full operating point on its report, and how each value was calculated (see
   *  `operatingPoint` and `calculated` in EvaluateOptions). */
  readonly operatingPoint?: boolean;
  /** The run is a trial among many, so a requirement that fails is not compared with the error of the table
   *  (borderline.ts). Its verdict then says that it can still change (Compared.notCompared). */
  readonly trial?: boolean;
}

/** What a one-parameter sweep takes besides a run's options. */
export interface SweepOptions extends RunOptions {
  /** Also find where the knob passes, each edge located between samples (SheetSweep.windows): a
   *  few more evaluations per edge, so asked for by a caller that shows the answer, and left off
   *  by one that scans many knobs. */
  readonly windows?: boolean;
  /** Whether each sample is also asked at every point of the operating range (rangePoints), its
   *  window then reading them all. Not checked by default: each sample is the design point alone
   *  (SheetSweep.range). */
  readonly range?: SheetSweep['range'];
  /** The two ends that the sweep moves the value between. Left out, they are the `min` and the `max` of
   *  the value in the sheet. A sheet file has none for a value that is typed. */
  readonly ends?: SweepEnds;
}

/** A named result at one evaluated sample, or null where the sample does not determine it (see
 *  SweepCurve): a value the evaluation withheld, or one that is not finite. */
export function sampleValue(res: SheetResult | undefined, name: string): number | null {
  if (!res || !givesValue(res, name)) return null;
  const v = res.values[name];
  return Number.isFinite(v) ? v : null;
}

/** Validate + evaluate a sheet, merging validation warnings ahead of eval warnings. A
 *  validation error (e.g. a non-finite param, which eval silently skips, or a block's
 *  structural error) also fails the item it is about, so a structurally broken
 *  sheet never reads compliant. `validateSheet` and `evaluateSheet` both recurse into
 *  composed children, so the whole tree is covered. */
export function runSheet(
  doc: LinedSheet,
  table?: DeviceTable,
  resolveDevice?: DeviceResolver,
  opts: RunOptions = {},
): SheetResult {
  // A block bound by its declared channel type is bound by evaluateSheet (bindDeclaredPolarity),
  // which every evaluation passes through, and noted on its result.
  const sheet = withFound(doc);
  const pre = validateSheet(sheet);
  const res = evaluateSheet(sheet, table, resolveDevice, {
    settings: opts.settings,
    ...(opts.operatingPoint ? { operatingPoint: true, calculated: true } : {}),
    ...(opts.trial ? { trial: true } : {}),
  });
  // What the tables of the transistors give is said once for the run, and not by every evaluation
  // inside it.
  const bound = tableWarnings(sheet, table, resolveDevice);
  const result = withCheck(sheet, res, pre, bound);
  if (opts.trial) return result;
  const hold = (): HeldDesign =>
    holdDesign(sheet, result, table, resolveDevice ?? (() => undefined), opts.settings);
  const compared = comparedWithTable(sheet, result, false, errorsOfDesign(hold));
  return withLengthNotes(sheet, compared, table, resolveDevice);
}

/** An evaluation of a sheet with what the check of the sheet found, `pre`, on its items, and with the verdict
 *  that this leaves. `bound` has the findings about the devices of the run. */
export function withCheck(
  sheet: LinedSheet,
  res: SheetResult,
  pre: readonly QAWarning[],
  bound: readonly QAWarning[],
  held = false,
): SheetResult {
  const { items, ...verdicts } = judged(sheet, res, pre, held);
  // Each block's own list is the run's list, validation's findings included, under its path.
  const blocks = blockLists(sheet, items, res.blocks, { held, simplified: res.simplified?.items });
  return {
    ...withValidation([...pre, ...bound], res, sheet, items),
    ...verdicts,
    ...(blocks ? { blocks } : {}),
    items,
  };
}

/** One evaluation with validation's findings on its items, and the verdict of each point that they
 *  leave: what a script reads from runSheet, and what a sample of a sweep reads. */
type Judged = Pick<SheetResult, 'verdict' | 'designPoint' | 'rangeEnds'> & { items: Item[] };

function judged(
  sheet: LinedSheet,
  res: SheetResult,
  pre: readonly QAWarning[],
  held = false,
): Judged {
  // Each finding is on the entry it names. One about the operating range is about every corner of it, so it
  // is on the sheet item of each end's own list, which an end that was not run has too. The sheet's verdict
  // reads those lists (runVerdict), so it is not compliant while an end of the range is not well formed.
  const onEnds = (w: QAWarning): boolean =>
    w.rule === 'sheet-range' && w.location === AXES_LOCATION;
  const items = withFindings(
    res.items ?? [],
    pre.filter((w) => !onEnds(w)),
    sheet,
    'validation',
  );
  // A range end's run evaluates the entries of the sheet, so its list takes validation's findings
  // about them the way the design point's list does. A finding about the sheet as a whole is read in
  // the design point's list; the end is then not calculated, as it is where the design point gives
  // no design, so an end never reads compliant on a sheet with a validation error.
  const [own, errors] = [true, false].map((ends) =>
    pre.filter((w) => w.severity === 'error' && onEnds(w) === ends),
  );
  const entries = errors.filter((w) => !aboutTheSheet(sheet, w));
  const wholeSheet = errors.length > entries.length;
  const rangeEnds = res.rangeEnds?.map((e) => {
    const notRun = !e.items?.length || isNotCalculated(e.items) || wholeSheet || own.length > 0;
    if (!notRun && !own.length && !entries.length) return e;
    const list = withFindings(
      notRun
        ? notCalculated(items)
        : (e.items ?? [{ kind: 'sheet', path: [], name: '', status: 'ok' }]),
      notRun ? own : [...own, ...entries],
      sheet,
      'validation',
    );
    const blocks = blockLists(sheet, list, e.blocks, { held: true });
    // An end refused on its own entry is not run: it carries nothing its run evaluated, no set
    // values, no checks, no landing and no verdict.
    if (own.length)
      return {
        name: e.name,
        corner: e.corner,
        set: {},
        checks: [],
        solved: {},
        warnings: [],
        items: list,
        ...(blocks ? { blocks } : {}),
      };
    const { verdict: _verdict, ...rest } = e;
    return { ...rest, items: list, ...(blocks ? { blocks } : {}), ...withVerdict(list) };
  });
  return {
    items,
    ...(rangeEnds ? { rangeEnds } : {}),
    ...runVerdict(items, { ends: rangeEnds, simplified: res.simplified?.items, held }),
  };
}

/** Default sample count for a parameter sweep across its [min,max] bound. */
export const SWEEP_POINTS = 41;

/**
 * Every check the sweep should trace, walking the WHOLE composition: all of the top
 * sheet's checks, plus every HARD (physical/spec) check of each descendant block,
 * its id prefixed with the block path (`cs.headroom`, `amp.s1.pm-spec`). A child's advisory
 * checks are noise at the top and are left out. Without the descendants, the verdict of a composed
 * sheet can change along the sweep with NO on-chart cause — the binding check lives
 * below the top sheet.
 */
function collectTreeChecks(
  at: LinedSheet | TransistorLine,
  prefix: string,
  into: SheetSweepCheck[],
): void {
  const covers = (h: HeadroomRequirement): boolean => !isLine(at) && coveredBy(at, h).length > 0;
  const stated = isLine(at) ? [] : [...at.checks, ...leastHeadroomsOf(at).filter(covers)];
  for (const r of stated) {
    if (prefix === '' || isHardCheck(r.kind))
      into.push({ id: prefix + r.id, kind: r.kind, marginPct: [] });
  }
  const { line, members } = placeOf(at);
  // The checks the engine adds are checks of this doc like the authored ones, so they ride the sweep
  // beside them.
  for (const c of engineChecks(line)) into.push({ id: prefix + c.id, kind: c.kind, marginPct: [] });
  // A docless (unresolved-ref) block has no visible checks; its own item is failed at every
  // sample, so no sample there passes.
  for (const u of members) {
    const below = belowOf(u);
    if (below) collectTreeChecks(below, `${prefix}${u.name}.`, into);
  }
}

/** Whether a check, by its tree key, has no result where nothing gives it a limit: the smallest width without
 *  one in the table, and a current source that nothing limits (sourceNodes). */
function isAbsentWithoutLimit(id: string): boolean {
  const own = id.split(PATH_SEP).at(-1) as string;
  return own === MIN_WIDTH_CHECK_ID || own.startsWith(SOURCE_CHECK_ID);
}

/**
 * Whether a check outcome carries HEADROOM information — the one definition of "measurable"
 * shared by the limiting check, the range-end aggregate, and any search that scores
 * a design point by its worst margin. A check is measurable when it gates the design (hard),
 * produced a finite relative margin at all, and is not parked exactly on its own boundary: two
 * mechanisms put it there by construction — a spec set by its own givens, and a range
 * end landing on the very value its check compares against — and the near-zero snap makes
 * both read exactly 0. A tautology admitted as the minimum is the answer forever, hiding every
 * check that can actually move.
 *
 * Takes the two fields it decides on rather than a whole `CheckResult`, so a caller holding a
 * SWEEP row — which carries exactly a kind and a margin per sample — reads the same predicate
 * as a caller holding a full result, instead of restating it. The narrowing loses nothing: an
 * `na` outcome has a NaN margin, and `margin` is zero exactly when `marginPct` is (the relative
 * denominator is floored at TINY and the operands are finite by the time a margin exists).
 */
export function measurable(kind: CheckKind, marginPct: number): boolean {
  return isHardCheck(kind) && Number.isFinite(marginPct) && marginPct !== 0;
}

/** A relative margin clamped to the range that carries information. Past MARGIN_PCT_CAP the
 *  ratio came from the TINY-floored denominator rather than from the design, so every consumer
 *  that compares margins — the range-end aggregate, a search objective — clamps the same way. The
 *  clamp is monotone, so clamping the minimum is the same as taking the minimum of the clamped. */
export const clampMargin = (m: number): number =>
  Math.max(-MARGIN_PCT_CAP, Math.min(MARGIN_PCT_CAP, m));

/** `measurable` over a whole check outcome — the shape the tree walks hand `worstBy`. */
const isMeasurable = (rr: CheckResult): boolean => measurable(rr.kind, rr.marginPct);

/** The smallest relative margin among the outcomes `keep` admits, with the tree key that names
 *  it — the one selector behind every "which check is it" answer, so they can never disagree
 *  about how the minimum is taken. */
function worstBy(
  checks: Iterable<[string, CheckResult]>,
  keep: (rr: CheckResult, id: string) => boolean,
): NamedMargin | undefined {
  let worst: NamedMargin | undefined;
  for (const [id, rr] of checks) {
    if (!keep(rr, id)) continue;
    if (!worst || rr.marginPct < worst.marginPct) worst = { id, ...marginOf(rr) };
  }
  return worst;
}

/**
 * One number for "how much room does the sized design have at this range end": the WORST
 * measurable hard-check margin anywhere in the range-end run's tree, clamped to the informative
 * range (see `clampMargin`). An end that does not comply with nothing left to measure reads
 * -MARGIN_PCT_CAP, which the chart clips at the bottom; a compliant one with nothing to measure, 0.
 *
 * Only where the end's verdict says what the design is there (endMeasured):
 * an end that was not calculated, is undetermined, or whose run stopped short reads null — a gap
 * in the curve, the same shape a check that could not be computed takes. Where an end fails and a number
 * is missing there, its miss is at least as large as the margin says, because the check without a number can
 * miss by more.
 */
function rangeEndMargin(e: RangeEndReport): number | null {
  if (!endMeasured(e)) return null;
  // The two conditions every reader of a requirement's margin applies: the verdict says what the
  // design is, and the requirement itself holds or fails (marginReadable).
  const readable = readableIn(e.items);
  const found = worstBy(treeCheckResults(e), (rr, id) => isMeasurable(rr) && readable(id));
  const worst = found === undefined ? null : clampMargin(found.marginPct);
  // An end that DOES NOT COMPLY must never chart non-negative: hard `na` fails the run closed
  // while contributing no margin, so without this floor a passing sibling check could paint a
  // failing range end at +margin.
  if (e.verdict?.verdict !== 'compliant' && (worst === null || worst >= 0)) return -MARGIN_PCT_CAP;
  return worst ?? 0;
}

/** A failing hard check — what "binds". */
const isFailing = (rr: CheckResult): boolean => isHardCheck(rr.kind) && rr.status === 'fail';

/**
 * The BINDING CHECK of one run: the failing HARD check with the worst relative margin
 * anywhere in the composition, its id carrying the block path (`amp.s1.pm-spec`) so a child's check
 * is attributable. `undefined` when no hard check fails — including when the engine found no design
 * for a reason that is not a failing check (a sizing error, a child's structural error), which is
 * why callers must treat "no binding check" as "no check to name", never as "compliant".
 *
 * One definition, so two callers naming the cause of a verdict can never disagree about which check
 * binds. A range end's report is a run too: pass the report to ask what binds there. `counts` leaves out a
 * check by its id.
 */
export function bindingCheck(
  res: RunChecks,
  counts: (id: string) => boolean = () => true,
): NamedMargin | undefined {
  return worstBy(ownChecks(res), (rr, id) => isFailing(rr) && counts(id));
}

/**
 * The TIGHTEST REQUIREMENT of one run: the requirement (a `spec` check, the Requirements group of
 * the checks table) with the smallest finite relative margin anywhere in the composition, by the
 * same walk and tree-keyed ids as limitingCheck. A physical limit or an advisory check is never
 * it: this is what a design that holds says of the specification it meets. A block's requirement
 * is named by its path (`amp.gain-spec`), so a reader that speaks only of the sheet's own
 * requirements can tell when a block's is tighter. `undefined` when no requirement has a margin.
 */
export function tightestRequirement(res: RunChecks): NamedMargin | undefined {
  return worstBy(ownChecks(res), (rr) => rr.kind === 'spec' && isMeasurable(rr));
}

/**
 * The LIMITING check of one run: the hard check with the smallest finite relative margin
 * anywhere in the composition, whatever its status — the same walk and the same tree-keyed ids as
 * bindingCheck, over a wider net. The two answer different questions and are kept apart on
 * purpose. "Which check broke the design" only exists when something failed, so bindingCheck
 * stays failing-only and a caller reading it can never mistake a comfortable pass for a cause.
 * "Which check is closest to breaking" is the question a COMPLIANT design poses — the one to point
 * a sensitivity readout at — and it has an answer whether or not anything is failing. `undefined`
 * when no hard check produced a finite margin at all (an all-`na` tree).
 *
 * The admissible set is `measurable` above — which skips the boundary tautologies, the reason
 * that predicate exists. bindingCheck never had to care: a snapped zero is never `fail`.
 */
export function limitingCheck(res: RunChecks): NamedMargin | undefined {
  return worstBy(ownChecks(res), isMeasurable);
}

/** One sample of a sweep, as the caller that evaluated it reads it: the evaluation (absent where
 *  nothing was evaluated), its verdict and whether it is complete. */
export interface SweepSample {
  readonly res?: SheetResult;
  /** The sample's verdict (SheetSweep.verdicts); null where the engine calculated nothing. A pass
   *  window is where it is compliant and the sample is complete. */
  readonly verdict: DesignVerdict | null;
  /** Why the sample has no design to measure, where it has none (see SampleStop). */
  readonly stop?: SampleStop | null;
  /** Whether every number of the sample is there (isComplete). */
  readonly complete: boolean;
}

/** Evaluates a sheet at one value of what is swept. */
type TakeSample = (doc: LinedSheet, findings: readonly QAWarning[], hasOne: boolean) => SweepSample;

/** Into how many parts of the range the samples of a sweep are put, to look for other solutions at the ends of each
 *  part first (sweepOf). */
const SWEEP_PARTS = 10;

/** Whether a sheet has one solution at a sample: each value was found, and no search has another one. */
const hasOneSolution = ({ res }: SweepSample): boolean =>
  !!res &&
  hasDesign(res.items ?? []) &&
  !res.warnings.some(({ rule }) => rule === 'sheet-other-value');

/**
 * The one way a sheet is traced across one parameter's slider range: at each of some evenly spaced
 * samples, or at each of the given values inside the range, override that parameter, hand the document to `sample` to evaluate, and collect every
 * check's relative margin plus the sample's verdict. What "evaluate" means is the caller's —
 * the design sized at each sample (sweepSheet), or sized at one condition and held at another
 * (sweepAtCondition in corners) — and everything else, the check list, the range-end curves and
 * validation, is the same for both. Structural validation runs once (its result is constant across
 * the sweep), and `sample` receives its findings, so a sheet that does not validate gives each
 * sample the verdict that `runSheet` gives it. Returns an empty sweep with the reason (SheetSweep.none)
 * where `param` cannot be swept. `withEnds` gives it other ends. `sample` receives the resolved sheet
 * with the sample's value written in, its transistors as lines.
 *
 * To look for the other solutions of a sheet takes about a quarter of the time of a sample. So the samples at the
 * ends of each part of the range come first (SWEEP_PARTS). If the sheet has one solution at both ends of a part, it
 * is taken to have one between them too, and `sample` receives that as `hasOne`. A second solution that only a value
 * between two ends has is then not found.
 */
export function sweepOf(
  doc: LinedSheet,
  param: string,
  samples: number | readonly number[],
  sample: TakeSample,
  probe: TakeSample | undefined,
  range: SheetSweep['range'],
): SheetSweep {
  const v = doc.params.find((p) => p.name === param);
  if (!sweepable(v)) {
    return {
      param,
      unit: v?.unit ?? '',
      range,
      none: noSweepOf(v),
      x: [],
      checks: [],
      complete: [],
      verdicts: [],
      outside: [],
      stops: [],
      failing: [],
      values: [],
    };
  }

  const { min, max } = v;
  let x: readonly number[];
  if (typeof samples === 'number') {
    const n = Math.max(2, Math.min(401, Math.floor(samples)));
    x = Array.from({ length: n }, (_, i) => min + ((max - min) * i) / (n - 1));
  } else x = samples.filter((value) => value >= min && value <= max);
  const sheet = withFound(doc);
  // Validate the doc AS SWEPT: the swept param's stored default is overridden at every
  // sample, so validating it (e.g. a NaN default with a finite [min,max]) would leave
  // every sample undetermined for a value no sample ever uses. Any finite stand-in works
  // structurally; min is one.
  const findings = validateSheet(withParams(sheet, { [param]: v.min }));
  const passes = (s: SweepSample): boolean => s.verdict === 'compliant' && s.complete;
  const checks: SheetSweepCheck[] = [];
  // Read as the evaluation reads it: a device its wires connect as a diode has no region check.
  collectTreeChecks(sheet, '', checks);
  // Each range end rides the sweep as ONE aggregate curve: the sized design's worst hard-check
  // margin there, per sample — where along this knob the design stops complying at that end. Held
  // in a parallel array (res.rangeEnds mirrors rangePoints by index), so the sample loop needs no
  // id matching.
  const rangeEndChecks: SheetSweepCheck[] = rangePoints(sheet).map((e) => ({
    id: e.name + RANGE_END_SEP,
    kind: 'spec',
    marginPct: [],
    rangeEnd: e.name,
  }));
  const passed: boolean[] = [];
  const verdicts: (DesignVerdict | null)[] = [];
  const complete: boolean[] = [];
  const beyond: OutsideTable[][] = [];
  const stops: (SampleStop | null)[] = [];
  const curves = new Map<string, SweepCurve>(
    namedResults(sheet).map(({ name, unit }) => [name, { name, unit: unit ?? '', y: [], on: [] }]),
  );
  /** The hard checks failing in one run's own outcomes, by the ids the sweep's curves carry: each one
   *  whose margin may be read (marginReadable). */
  const failingIn = (
    byPath: ReadonlyMap<string, CheckResult>,
    items: readonly Item[] | undefined,
  ): string[] => {
    const readable = readableIn(items);
    return checks.flatMap((c) => {
      const rr = byPath.get(c.id);
      return rr && isFailing(rr) && readable(c.id) ? [c.id] : [];
    });
  };
  /** The hard checks failing in one sample: at the design point by their own ids, and then each one
   *  that fails at a range end only, named `end@check` at the first such end. */
  const failingAt = (res: SheetResult): string[] => {
    const own = failingIn(ownChecks(res), res.items);
    const seen = new Set(own);
    for (const e of res.rangeEnds ?? [])
      for (const id of endMeasured(e) ? failingIn(treeCheckResults(e), e.items) : [])
        if (!seen.has(id)) {
          seen.add(id);
          own.push(`${e.name}${RANGE_END_SEP}${id}`);
        }
    return own;
  };
  /** The checks that some sample has a result for. */
  const withResult = new Set<string>();
  /** Each sample's failing hard checks. */
  const failedAt: string[][] = [];
  /** Each sample's items, which say why a curve has a gap there. */
  const itemsAt: (readonly Item[])[] = [];

  const take = (t: number, hasOne: boolean, by = sample): SweepSample =>
    by(withParams(sheet, { [param]: t }), findings, hasOne);
  // Given values can be loaded finger widths, and these are apart from each other.
  const step =
    typeof samples === 'number' ? Math.max(1, Math.floor((x.length - 1) / SWEEP_PARTS)) : 1;
  const last = x.length - 1;
  const isEnd = (i: number): boolean => i % step === 0 || i === last;
  const ends = x.map((t, i) => (isEnd(i) ? take(t, false) : undefined));
  /** Whether the sheet has one solution at both ends of the part that holds the sample `i`, or what follows it. */
  const isOneFrom = (i: number): boolean => {
    const from = i - (i % step);
    return [from, Math.min(from + step, last)].every((end) => hasOneSolution(ends[end]!));
  };

  for (const [i, t] of x.entries()) {
    const s = ends[i] ?? take(t, isOneFrom(i));
    const { res } = s;
    passed.push(passes(s));
    verdicts.push(s.verdict && trialVerdict(s.verdict));
    complete.push(s.complete);
    beyond.push(res ? outsideIn(res) : []);
    stops.push(s.stop ?? null);

    itemsAt.push(res?.items ?? []);
    for (const c of curves.values()) c.y.push(sampleValue(res, c.name));
    const byPath = new Map<string, CheckResult>();
    if (res) indexTreeResults(res.checks, res.blocks, '', byPath);
    failedAt.push(res ? failingAt(res) : []);
    for (const rl of checks) {
      const rr = byPath.get(rl.id);
      if (rr) withResult.add(rl.id);
      rl.marginPct.push(
        !rr || rr.status === 'na' || !Number.isFinite(rr.marginPct) ? null : rr.marginPct,
      );
    }
    for (let j = 0; j < rangeEndChecks.length; j++) {
      const rep = res?.rangeEnds?.[j];
      rangeEndChecks[j].marginPct.push(rep ? rangeEndMargin(rep) : null);
    }
  }
  for (const c of curves.values())
    c.on = c.y.map((y, i) => (y === null ? (noValueOn(itemsAt[i], c.name) ?? null) : null));
  const out: SheetSweep = {
    param,
    unit: v.unit ?? '',
    range,
    x: [...x],
    // A width is checked only where the table gives a smallest width, which the document does not say.
    checks: [
      ...checks.filter(({ id }) => withResult.has(id) || !isAbsentWithoutLimit(id)),
      ...rangeEndChecks,
    ],
    complete,
    verdicts,
    outside: beyond,
    stops,
    failing: failedAt,
    values: [...curves.values()],
  };
  // Between two given values there is nothing to find an edge at.
  if (!probe || typeof samples !== 'number') return out;
  const past = x.map((_, i): PastEdge => ({
    failing: failedAt[i],
    outside: beyond[i],
    stop: stops[i],
  }));
  const at = (t: number): PastEdge & { ok: boolean } => {
    const s = take(t, isOneFrom(x.filter((from) => from <= t).length - 1), probe);
    return {
      ok: passes(s),
      failing: s.res ? failingAt(s.res) : [],
      outside: s.res ? outsideIn(s.res) : [],
      stop: s.stop ?? null,
    };
  };
  return { ...out, windows: windowsOf(x, passed, past, at) };
}

/** Halvings that pin a window's edge between two samples: 2^-8 of their spacing, about a
 *  ten-thousandth of the range on a sweep of SWEEP_POINTS samples. */
export const WINDOW_EDGE_STEPS = 8;

/** What stops a stretch of passing samples at one value past its edge: the hard checks that fail
 *  there, the reads beyond a table, and why there is no design. */
interface PastEdge {
  readonly failing: string[];
  readonly outside: OutsideTable[];
  readonly stop: SampleStop | null;
}

/** Every run of passing samples as a window, each edge that lies between two samples located by
 *  halving the gap (see SweepWindow). */
function windowsOf(
  x: readonly number[],
  ok: readonly boolean[],
  pastAt: readonly PastEdge[],
  at: (t: number) => PastEdge & { ok: boolean },
): SweepWindow[] {
  /** The edge between the passing sample `good` and the failing one `bad`: the passing end of the
   *  last bracket, and what stops the other end — the failing sample's own, where no value
   *  between them failed. */
  const pin = (good: number, bad: number): { at: number; past: PastEdge } => {
    let g = x[good];
    let b = x[bad];
    let past = pastAt[bad];
    for (let k = 0; k < WINDOW_EDGE_STEPS; k++) {
      const m = (g + b) / 2;
      const s = at(m);
      if (s.ok) g = m;
      else {
        b = m;
        past = s;
      }
    }
    return { at: g, past };
  };
  const out: SweepWindow[] = [];
  for (let i = 0; i < ok.length; i++) {
    if (!ok[i]) continue;
    let j = i;
    while (j + 1 < ok.length && ok[j + 1]) j++;
    const lo = i === 0 ? undefined : pin(i, i - 1);
    const hi = j === ok.length - 1 ? undefined : pin(j, j + 1);
    out.push({
      lo: lo?.at ?? x[i],
      hi: hi?.at ?? x[j],
      ...(lo ? { below: lo.past.failing } : {}),
      ...(hi ? { above: hi.past.failing } : {}),
      ...(lo?.past.outside.length ? { belowOutside: lo.past.outside } : {}),
      ...(hi?.past.outside.length ? { aboveOutside: hi.past.outside } : {}),
      ...(lo?.past.stop ? { belowStop: lo.past.stop } : {}),
      ...(hi?.past.stop ? { aboveStop: hi.past.stop } : {}),
    });
    i = j;
  }
  return out;
}

/**
 * Trace a leaf sheet across one parameter's slider range: at each of `n` evenly spaced samples, or at each value of
 * the list `n`, override that parameter, evaluate — the design sized afresh at that value — and collect every
 * check's relative margin plus its verdict (see sweepOf). A choice that is a finger width takes only
 * the loaded ones (loadedFingers). `at` is the name of the parameter, or its address in the design, such as
 * `M1.gm_id`, and the result has it as `param`. Pure; never throws.
 */
export function sweepSheet(
  doc: LinedSheet,
  at: string,
  table?: DeviceTable,
  n: number | readonly number[] = SWEEP_POINTS,
  resolveDevice?: DeviceResolver,
  opts: SweepOptions = {},
): SheetSweep {
  const param = nameIn(doc, at);
  // Not checked, the sweep never sees the operating range: each sample, its window and its
  // validation are the design point's alone.
  const range = opts.range ?? 'not-checked';
  const over = withEnds(doc, param, opts.ends);
  const swept = range === 'checked' ? over : withoutRange(over);
  const sample: TakeSample = (d, findings, hasOne) => {
    const res = evaluateSheet(d, table, resolveDevice, { settings: opts.settings, hasOne });
    const { items, rangeEnds, verdict } = judged(d, res, findings);
    return {
      res: rangeEnds ? { ...res, rangeEnds } : res,
      verdict: verdict?.verdict ?? null,
      stop: stopOf(verdict),
      complete: isComplete({ items }),
    };
  };
  const samples = loadedFingers(doc, param, table, resolveDevice) ?? n;
  const windows = opts.windows ? sample : undefined;
  return {
    ...sweepOf(swept, param, samples, sample, windows, range),
    ...endsLeftOut(doc, range),
    param: at,
  };
}

// The structural analysis: read-only, table-free, and read by nothing an evaluation does.
export { STRUCTURE_ASSUMPTIONS, type StructureAssumption } from './types';
export { circuitGraph, searchOrder, type StructureOptions } from './structure';
export {
  decomposeGraph,
  type Decomposition,
  type RelationKind,
  type StructureGraph,
  type StructureRelation,
  type CircuitGraph,
  type StructureSet,
  type StructureUnknown,
} from './graph';
export { widthInvariant, type UnknownKind } from './meaning';
