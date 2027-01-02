// The topology picker: a screening instrument over a library of design sheets. A designer
// states the spec they have; every candidate design-type is evaluated against it, the sheet's
// OWN implementation knobs are searched for a point that closes, and each candidate reports
// what it cost and what binds it.
//
// It is not an optimizer and it proves nothing. A sheet that did not close says so together
// with the budget it was given — never "cannot close", which would be an attainability claim
// this engine cannot make. The three verdicts are kept apart for exactly that reason: a sheet
// the search never got traction on must not borrow the language of a sheet that was searched
// and ran out of room.
//
// Pure, deterministic, DOM-free. The one impurity a budgeted search would normally carry — a
// clock — is INJECTED (PickerOptions.now), so a test can bound the search by evaluations alone
// and get the same answer on every machine.

import { namesOf } from '../expr';
import type { DeviceTable } from '../types';
import { lengthsTried, type SheetOnTables } from '../find/places';
import { noiseLabel } from '../derive';
import { endMeasured, type RunChecks } from '../sheet/readable';
import { isComplete, trialVerdict } from '../sheet/states';
import { lineText, briefLine, nm, VERDICT_WORDS, verdictBrief } from '../sheet/describe';
import { checkLabelOf, checkSideText } from '../sheet/labels';
import { differenceText, sameMargin } from '../sheet/quantity';
import { UNIT_SPACE } from '../units';
import {
  bindingCheck,
  choiceKnobs,
  clampMargin,
  finds,
  deviceName,
  devicesIn,
  engineSolved,
  limitingCheck,
  marginOf,
  MARGIN_PCT_CAP,
  measurable,
  noiseSourcesIn,
  outsideIn,
  PATH_SEP,
  addressOf,
  isMadeName,
  rangeEndNames,
  rangePoints,
  refusedIn,
  runSheet,
  sheetSensitivities,
  sweepSheet,
  sweepable,
  pointCheckResults,
  validateSheet,
  withoutRange,
  withFound,
  withParams,
  type ItemRef,
} from '../sheet';
import type {
  DesignVerdict,
  DeviceResolver,
  NamedMargin,
  RangeEndReport,
  SheetCheck,
  SheetResult,
  SheetSweep,
  SheetVar,
  Settings,
} from '../sheet';
import { devicesOf } from '../sheet/devices';
import { boundTo } from '../sheet/eval';
import { fingerChoices } from '../sheet/fingers';
import {
  heldAt,
  readSheet,
  withHeld,
  withRequirement,
  type FileDesign,
  type Pair,
} from '../sheet/file';
import { type LinedSheet } from '../sheet/lines';
import { blockPath, RANGE_END_SEP, SIDES } from '../sheet/types';

/** A sheet to search, as its document or as its lines. */
type Sheet = LinedSheet;

// ---------------------------------------------------------------------------------------
// Which sheets the search is specified over
// ---------------------------------------------------------------------------------------

// The two lists below are exported, though `searchable` is what every consumer calls, because
// the check that keeps THEM honest cannot be written through the predicate: a group prefix that
// matches no directory, or an exclusion naming a sheet that has been moved, quietly stops doing
// anything and `searchable` still answers. The suite asserts against the library on both.

/** The library groups that answer "which design-type closes on this spec" — the amplifier and
 *  buffer classes. The others are left out deliberately, not by oversight: applications/ sheets
 *  TRANSLATE a spec into amplifier requirements (a settling budget becomes an OTA's GBW) rather
 *  than answering one, and mirrors-bias/ answer a different question in a different vocabulary. */
export const SEARCHABLE_GROUPS: readonly string[] = ['stages/', 'otas/', 'multistage/'];

/** Sheets inside those groups that are still not candidates. Neither is a biased design with a
 *  supply branch of its own — stage2-current-source-load is a composable leaf, and the sampling
 *  switch is a passive element between two nodes — so neither has a quiescent current to report
 *  or a design to close. */
export const NOT_SEARCHABLE: readonly string[] = [
  'multistage/stage2-current-source-load',
  'stages/sampling-switch',
];

/**
 * Whether a curated sheet is one the picker searches, by its library id (`group/name`, no
 * extension). ONE home for the curation: the app's candidate list, the library suite's
 * quiescent-current gate and the picker's own goldens all read this, so adding or excluding a
 * sheet moves all three together instead of drifting between hand-kept copies.
 *
 * The end-to-end suite deliberately recomputes the set from the filesystem instead — an
 * independent oracle is worth having precisely because it cannot inherit a mistake made here.
 */
export function searchable(path: string): boolean {
  return SEARCHABLE_GROUPS.some((g) => path.startsWith(g)) && !NOT_SEARCHABLE.includes(path);
}

// ---------------------------------------------------------------------------------------
// The spec vocabulary
// ---------------------------------------------------------------------------------------

/**
 * One field of the common spec vocabulary: the parameter NAME the library converged on, and
 * the unit that name means. Both halves are the match key, never the name alone.
 *
 * A name-only match is a silent-wrong-answer machine, and the library already contains the
 * proof: `vn_target` is a noise DENSITY (V/sqrt(Hz)) on the amplifier sheets and an integrated
 * RMS (V) on the sampling switch, so typing "20 nV/sqrt(Hz)" into a name-only picker applies a
 * target thousands of times tighter than the sheet's own and reports the design as failing its
 * noise spec. Matching the pair turns that into a disclosure instead: the field lands in
 * `specIgnored` with the mismatch stated.
 */
export interface SpecField {
  readonly name: string;
  /** The unit string a sheet's param must declare for this field to apply to it. */
  readonly unit: string;
  /** What the field means, for the entry form's help text. */
  readonly note: string;
  /** Set where the field is a target that a design meets or misses: whether it is critical until
   *  the designer says otherwise. A condition, such as the supply or the load, has none. */
  readonly critical?: boolean;
}

/**
 * The common spec vocabulary — the parameter names that recur across the amplifier sheets,
 * each with the one unit it resolves to. This is a VIEW of the library's authoring
 * convention, not a schema: adding a field here does nothing until sheets declare a `spec`
 * param under that name and unit, and a sheet is free to have none of them.
 *
 * `CM_dc` is deliberately absent. It is an operating point the engine solves around, not a
 * requirement a designer states; `CM_lo`/`CM_hi` are the spec. The consequence is worth
 * knowing: when a common-mode check binds, the search cannot reach the parameter a designer
 * would move first, because the knob set is choice params only.
 */
export const SPEC_FIELDS = [
  { name: 'VDD', unit: 'V', note: 'supply voltage' },
  { name: 'CL', unit: 'F', note: 'load capacitance' },
  { name: 'Av_target', unit: 'V/V', note: 'required small-signal gain', critical: true },
  { name: 'GBW_target', unit: 'Hz', note: 'required gain-bandwidth product', critical: true },
  { name: 'SR_target', unit: 'V/s', note: 'required slew rate', critical: true },
  {
    name: 'vn_target',
    unit: 'V/sqrt(Hz)',
    note: 'input-referred noise density target',
    critical: false,
  },
  {
    name: 'vos_target',
    unit: 'V',
    note: 'holds at the number of sigmas beside it, plus the systematic offset',
    critical: true,
  },
  {
    name: 'n_sigma',
    unit: '1',
    note: 'standard deviations of the random offset that the offset target holds',
  },
  { name: 'PM_target', unit: 'deg', note: 'required phase margin', critical: true },
  { name: 'CM_lo', unit: 'V', note: 'lowest input common mode that must work' },
  { name: 'CM_hi', unit: 'V', note: 'highest input common mode that must work' },
] as const satisfies readonly SpecField[];

/** A name from the common spec vocabulary. */
export type SpecName = (typeof SPEC_FIELDS)[number]['name'];

/** A field of the vocabulary that is a target (SpecField.critical). */
type TargetField = Extract<(typeof SPEC_FIELDS)[number], { readonly critical: boolean }>;
export type TargetName = TargetField['name'];

/** The names of the fields that state where the circuit has to work, and not what it has to reach. */
const CONDITIONS: ReadonlySet<string> = new Set(
  SPEC_FIELDS.filter((f) => !('critical' in f)).map((f) => f.name),
);

/** Which targets are critical, as the designer marks them. One that is absent is as its field
 *  starts (SpecField.critical). */
export type CriticalTargets = Partial<Record<TargetName, boolean>>;

/** The designer's spec: any subset of the vocabulary. An absent (or non-finite) field means
 *  "not my requirement" — the sheet keeps its authored default rather than being pushed to
 *  some neutral value the picker invented. Where that default is a target, it is advisory, so an
 *  example value of the library never rejects a design (markTargets). */
export type PickerSpec = Partial<Record<SpecName, number>>;

/** A spec field the sheet had no use for, and the reason — ignorance is disclosed, never
 *  silent, because a candidate that consumed two of nine fields is answering a different
 *  question than the one that was asked. */
export interface SpecMismatch {
  name: string;
  reason: string;
}

// ---------------------------------------------------------------------------------------
// The result shape
// ---------------------------------------------------------------------------------------

/** Where a value of a candidate was read, where that is not its design point. */
interface Placed {
  /** The range end, as a text names it (rangeEndNames): "CM_dc = 950 mV". Absent at the design
   *  point. */
  place?: string;
}

/** An advisory target that a design misses. */
export interface MissedTarget extends Placed {
  /** The field of the spec that gives the target. Absent where the spec gives none, so the target
   *  is the sheet's own. */
  name?: TargetName;
  /** The requirement of the sheet that compares with the target. */
  id: string;
  /** What the design reaches, and the target. */
  value: number;
  target: number;
  marginPct: number;
}

/**
 * What happened to one candidate, in three states that must never be conflated:
 *
 * - `closed` — a compliant design was found (at the sheet's defaults, or by the search): it meets
 *   every critical requirement at its design point and at every end of its operating range.
 * - `did-not-close` — no compliant point was reached inside the budget or the round cap, although
 *   there was a failing check to search against or a design that passes at its design point and not
 *   at every range end. This is a statement about the SEARCH, never about the design. It INCLUDES the case where the budget admitted no search round at all —
 *   which is not an edge case: on a real PDK table one evaluation of a solved OTA costs
 *   ~180 ms, so a wall-clock budget can expire before a knob is scanned, and that is expected
 *   to be a common outcome there. `cause` always leads with what stopped the search, and any
 *   margin it quotes is labelled as belonging to the last point reached.
 * - `could-not-be-searched` — the search never got traction: the design is not compliant for a
 *   reason that is not a failing check (a solve that could not bracket, a structural error), so
 *   there is no margin to descend on. Reporting this as "did not close within N
 *   evaluations" would be the misleading half of an honest-sounding message.
 */
export type PickerVerdict = 'closed' | 'did-not-close' | 'could-not-be-searched';

/** One design-type's answer to the spec. */
export interface PickerCandidate {
  /** The library id of the sheet searched (`group/name`), exactly as the ref index keys it. */
  path: string;
  title: string;
  /** The library group (`otas`, `stages`, `multistage`) — the leading path segment. */
  group: string;
  verdict: PickerVerdict;
  /** The engine's own verdict on the design at the reported point, never borderline (trialVerdict).
   *  `verdict` says how the search went; this says what the design it stopped on is, so a surface
   *  never has to infer one from the other. Absent when the sheet was refused before any point could be reported (a
   *  validation error, or a device the table cannot answer for). */
  sheetVerdict?: DesignVerdict;
  /** Knob values the search MOVED, by param name — the sheet's own defaults are not
   *  repeated here, so this reads as "what had to change". */
  knobs: Record<string, number>;
  /** Moved knobs that ended sitting on their authored minimum. The value there is a bound on
   *  the SEARCH (the author's slider ran out), never a property of the design, and a consumer
   *  must qualify it as such — the same doctrine as `budgetExhausted`. */
  atRangeFloor: string[];
  /** Whether the reported `I_q` is bounded by the author's slider rather than by the design:
   *  some current-class knob sits on its authored minimum. Decided here, where the unit that
   *  marks a knob current-class is defined — a length knob on its own minimum says nothing about
   *  the supply current and must not qualify that number. Wider than `atRangeFloor`, which lists
   *  only knobs the search MOVED: a current the author already shipped at its minimum bounds the
   *  reported number just as hard, and the back-off has nothing left to do there. */
  currentAtRangeFloor: boolean;
  /** The worst hard-check margin among the checks that COULD BE EVALUATED for the reported design,
   *  at its design point and at each range end that was checked, with the check that owns it —
   *  defined whether or not anything fails, so a closed candidate still says how much room it has. */
  worstMargin?: NamedMargin & Placed;
  /** The worst FAILING hard check of the reported design over those same points. Undefined on a
   *  closed candidate, and also on one whose failure is not a check — which is why
   *  `cause` exists. */
  bindingCheck?: NamedMargin & Placed;
  /** Why this candidate is not closed, in sentences, always present when it is not. It carries
   *  every fact that applies: what stopped the search, where the search ran, then the binding
   *  check, any error-severity warning, and what to change. Never left blank next to a red
   *  verdict. */
  cause?: string;
  /** Quiescent supply current at the reported point, resolved by name from the evaluation —
   *  the sheet's `I_q` interface equation, or its `I_q` param on the one topology that publishes
   *  the quantity as a parameter instead. Absent when the sheet does not publish one. */
  I_q?: number;
  /** The advisory targets that the reported point misses: those of the spec, then the sheet's own,
   *  each group the worst first. They do not stop a search from closing, so a closed candidate can
   *  carry them. Absent when it misses none. */
  missed?: MissedTarget[];
  /** The advisory targets that give no number at the reported point, in the same order. Absent when
   *  each gives one. */
  notCalculated?: Pick<MissedTarget, 'name' | 'id' | 'place'>[];
  /** Spec fields this sheet consumed, by name. */
  specApplied: string[];
  /** Spec fields this sheet had no use for, with the reason each was dropped. */
  specIgnored: SpecMismatch[];
  /** How much of what the designer typed this candidate actually answers. A candidate that
   *  consumed 1 of 9 supplied fields is not comparable with one that consumed 9, and a
   *  consumer must not rank them against each other on that basis. */
  specCoverage: { consumed: number; supplied: number };
  /** Full sheet evaluations charged to this candidate, where each range end is one. Two of them are
   *  charged and never gated, so the count can exceed `budget.evalBudget`: the screening evaluation,
   *  because a candidate the picker never evaluated has nothing to say, and the check of the range
   *  ends, because a design that was not checked there is not known to be compliant. */
  evals: number;
  /** Wall-clock spent, from the injected clock. Reads 0 when no clock was supplied. */
  elapsedMs: number;
  /** The budget this candidate was searched under, so a "did not close" is quotable with the
   *  numbers that bounded it. */
  budget: { evalBudget: number; msBudget: number };
  /** Whether a budget ran out during the search (as opposed to closing, stalling, or reaching
   *  the round cap). `cause` states it in words where the search did not close. On a closed
   *  candidate, a lower current may still pass. */
  budgetExhausted: boolean;
  /** Which of the two budgets ran out. Absent when neither did. */
  limit?: 'evaluations' | 'time';
  /** What the reported point rests on that the spec did not state, one sentence each, from the
   *  run that produced it (see runCaveats): noise figures read by the γ estimate or a lesser
   *  form or at an assumed temperature, a bias left at its default, a DC input the design was
   *  sized under, a coordinate read at a table's edge, a device sized on a table of the other
   *  polarity. A `closed` row can rest on any of them,
   *  so a consumer shows them beside the verdict. Absent when there are none. */
  caveats?: string[];
  /** How many separate things `caveats` names (a device, an axis of a device, an input, a
   *  coordinate) — the count a consumer shows, since one sentence can name several. Absent with
   *  `caveats`. */
  caveatItems?: number;
}

// ---------------------------------------------------------------------------------------
// Options and the budget meter
// ---------------------------------------------------------------------------------------

/**
 * Per-sheet wall-clock cap for the interactive default. Chosen against the measured cost
 * spread rather than a round number: one evaluation of a solved OTA costs
 * ~0.1 ms on a small table and ~180 ms on a real PDK table, a spread wide enough that any
 * fixed evaluation count is either wasteful on the cheap sheets or an eleven-second stall on
 * the expensive ones. A time cap equalizes effort instead of equalizing counts.
 */
export const PICKER_MS_BUDGET = 1500;

/** Per-sheet evaluation cap — the backstop that keeps the search bounded when no clock is
 *  supplied, and the ONLY budget a test should set, because it is the machine-independent
 *  one. Sized to allow roughly five full rounds on the library's widest sheets. */
export const PICKER_EVAL_BUDGET = 200;

/** How many rounds of "pick a knob, scan it, move" the repair stage may take. A cap rather
 *  than a convergence test: coordinate descent on a multi-check tree can cycle (closing one
 *  margin opens another), and a bounded search that reports its bound is preferable to one
 *  that decides for itself when it is finished. */
const PICKER_ROUND_CAP = 8;

/** Samples per knob scan. The scan spans the knob's WHOLE authored range, so this is a
 *  resolution, not a neighbourhood: the measured failure mode of a local probe is a knob whose
 *  margin is flat nearby and only moves after a 5x change, which a short step never reaches. */
const PICKER_SCAN_POINTS = 7;

/** Bisection steps in the last step (leastCurrent), between a factor that fails and one that
 *  passes. Six halvings resolve the factor to under 2% of the range they start from — finer than
 *  the authored slider granularity the answer is reported against. */
const PICKER_BISECT_STEPS = 6;

/** The factors that the last step raises the currents by, one after the other, until a design that
 *  fails at a range end passes. */
const PICKER_RAISES = [1.05, 1.15, 1.35, 1.7, 2.5];

/** The unit that marks a knob as current-class, for the back-off stage and for the report of
 *  whether the current landed on the author's floor. */
const CURRENT_UNIT = 'A';

/** How close to its authored minimum a moved knob counts as sitting ON it, as a fraction of the
 *  slider range. The bisection lands on the floor by arithmetic rather than by assignment, so an
 *  exact comparison would miss it by one ulp. */
const AT_FLOOR_EPS = 1e-9;

export interface PickerOptions {
  /** By-reference child index, exactly as `runSheet` takes it. */
  /** The tolerances and caps every evaluation of the search runs under (see Settings). */
  settings?: Settings;
  /** Which targets of the spec are critical. It replaces the kind that the sheet states for the
   *  requirement of each target that the spec supplies. Every other target is advisory
   *  (markTargets). */
  critical?: CriticalTargets;
  /** Per-sheet wall-clock cap, honoured only when `now` is supplied. */
  msBudget?: number;
  /** Per-sheet evaluation cap. */
  evalBudget?: number;
  /**
   * The clock the wall-clock budget reads. The core owns no clock — a module that called
   * `Date.now` itself would make its own results machine-dependent and untestable — so the
   * caller decides what time is: `() => Date.now()` in the app, absent in tests.
   *
   * With no clock, time stands at 0 and `elapsedMs` reads 0, so a POSITIVE `msBudget` is never
   * enforced. A budget of 0 (or less) is, and blocks the search outright: zero elapsed is not
   * inside a zero cap. That is the honest reading of "no time at all", not a special case — but
   * it means a clockless caller asking for a zero time budget gets one screening evaluation and
   * nothing else, rather than an unbounded search.
   */
  now?: () => number;
}

/** The running cost of one sheet's search. */
interface Meter {
  evals: number;
  exhausted: boolean;
  /** Which of the two limits ended the search, once one did. */
  limit?: PickerCandidate['limit'];
  readonly evalBudget: number;
  readonly msBudget: number;
  readonly started: number;
  readonly clock: () => number;
}

/** Whether `n` more evaluations fit in what is left. Asks without answering for the
 *  consequence — a caller with a cheaper plan B is not starved just because plan A did not
 *  fit. */
function fits(m: Meter, n: number): boolean {
  return m.evals + n <= m.evalBudget && m.clock() - m.started < m.msBudget;
}

/** `fits`, and marks the meter exhausted when it does not — for the calls where not fitting IS
 *  the end of the search, so that the decision to stop and the reason it stopped are one fact. */
function afford(m: Meter, n: number): boolean {
  if (fits(m, n)) return true;
  m.exhausted = true;
  m.limit = m.evals + n > m.evalBudget ? 'evaluations' : 'time';
  return false;
}

// ---------------------------------------------------------------------------------------
// Scoring: one objective, two readings of it
// ---------------------------------------------------------------------------------------

/**
 * The search's objective: the WORST hard-check relative margin anywhere in the tree. Bigger is
 * better; compliant points land at or above zero.
 *
 * Descending on the currently-binding check alone is what makes a multi-check search chase its own
 * tail, so the objective is the minimum over every hard check the evaluation could measure.
 *
 * It is read at the design point alone, which keeps each evaluation of the search as short as it
 * can be: the operating range is left out of every document that the search evaluates. The last step
 * (leastCurrent) asks the design that the search found at the range ends.
 *
 * A point where the evaluation did not complete — a solve that never landed — has NO DESIGN, and
 * its check margins were read wherever the solve stopped. It is still ordered by its own worst
 * margin, but inside a BAND of its own, strictly below every score a real design can reach (see
 * `noDesign`). Both halves matter. Without the ordering the search cannot climb out of a region
 * where nothing evaluates; without the band it climbs the wrong way — a margin read off a
 * bracket-end probe is not smaller than a real design's worst margin, so a bare score lets the
 * search trade a design it has for one that does not exist, and then report the phantom's
 * numbers. Nothing else distinguishes the two: `beats` compares first whether a point closes, and neither
 * kind of point does.
 */
function scoreResult(res: SheetResult): number {
  const worst = limitingCheck(res);
  const s =
    worst === undefined ? (closes(res) ? 0 : -MARGIN_PCT_CAP) : clampMargin(worst.marginPct);
  return isComplete(res) ? s : noDesign(s);
}

/** Whether an evaluation closes the sheet: the design is compliant over every point that the document asks. */
const closes = (res: SheetResult): boolean => res.verdict?.verdict === 'compliant';

/** Whether one sample of a sweep closes the sheet: its verdict is compliant. */
const sampleCloses = (sw: SheetSweep, i: number): boolean => sw.verdicts[i] === 'compliant';

/** One score demoted into the no-design band: ordered among its own kind, and below everything
 *  else. `clampMargin` bounds a real score to ±MARGIN_PCT_CAP, so this lands in
 *  [-2.5, -1.5]·MARGIN_PCT_CAP — under the floor a standing point can reach, monotone in `s`. */
function noDesign(s: number): number {
  return -2 * MARGIN_PCT_CAP + s / 2;
}

/**
 * The same objective read off one sample of a sweep. The sweep carries every hard check in the
 * tree, so the minimum over those is the same number `scoreResult` computes from a full result
 * — deliberately, since the search compares the two against each other: an incumbent scored
 * from a full result against a move scored from a sweep. "This sample produced no design" is
 * the sweep's own per-sample `complete`, the same rule `scoreResult` reads (isComplete).
 *
 * Admissibility is the core's own `measurable`, read off the two fields a sweep row carries: a
 * check parked on its own boundary by construction reads zero forever and would otherwise be the
 * minimum forever, hiding every check that can actually move.
 */
function scoreSample(sw: SheetSweep, i: number): number {
  let worst = Infinity;
  for (const r of sw.checks) {
    // `m === null` is not redundant against `measurable`: TypeScript needs it to narrow.
    const m = r.marginPct[i];
    if (m === null || !measurable(r.kind, m)) continue;
    if (m < worst) worst = m;
  }
  const s = worst === Infinity ? (sampleCloses(sw, i) ? 0 : -MARGIN_PCT_CAP) : clampMargin(worst);
  return sw.complete[i] ? s : noDesign(s);
}

/** Whether `(closes, score)` beats the incumbent, a point that closes first. Strict, so the first
 *  of equal samples wins and the scan's answer does not depend on iteration order. */
function beats(f: boolean, s: number, bf: boolean, bs: number): boolean {
  if (f !== bf) return f;
  return s > bs;
}

// ---------------------------------------------------------------------------------------
// Naming the cause
// ---------------------------------------------------------------------------------------

/** The room that a reason has beside its result, in characters: one cause and one fix. */
const REASON_CHARS = 220;

const FULL_REASON = 'Open the sheet for the full reason.';

/**
 * Why a sheet has no compliant design, for a table cell: what ended the search, one cause, one fix.
 * The end of the search comes first, because a margin at the point where a search was cut off
 * moves with the cut: one sheet at one spec read from -42 % to -166 % as the limit changed. The
 * cause is the failing requirement with the worst margin, at a point that the text names: a range end
 * by its value, where the design passes at its design point. Where no
 * requirement fails, it is the sheet's own account of its verdict, for example a block whose
 * device is not loaded. Where the sheet says more, the text ends by saying where to read it. Never
 * blank, because an empty reason beside a red verdict reads as a defect in the tool.
 */
function causeOf(
  res: SheetResult,
  doc: Sheet,
  { stop, moved }: { stop?: Stopped; moved: boolean },
): string {
  const b = worstOver(res, bindingCheck);
  const v = res.verdict;
  const end = b ? b.end?.name : v?.failed[0]?.end;
  const at = end === undefined ? undefined : `At ${placeOf(doc, res, end)}`;
  const own = moved ? 'There' : "With the sheet's own choices";
  // A run that is not complete has its own reason beside the requirement.
  const said = b
    ? {
        text: `${at ?? own}, ${failText(b.run, doc, b.id)}`,
        fix: false,
        cut: !isComplete(b.run),
      }
    : v
      ? verdictBrief(v, res.items, REASON_CHARS)
      : { text: '', fix: false, cut: false };
  if (at && !b && said.text) {
    const word = res.rangeEnds?.find((e) => e.name === end)?.verdict?.verdict;
    const has = word === 'no-operating-point' ? 'the design has' : 'the design is';
    said.text = `${at}, ${has} ${VERDICT_WORDS[trialVerdict(word ?? 'not-calculated')]}. ${said.text}`;
  }
  const cause =
    said.text ||
    (res.warnings.find((x) => x.severity === 'error')?.message ??
      `The verdict is ${VERDICT_WORDS[trialVerdict(v?.verdict ?? 'not-calculated')]}.`);
  const fix = said.fix ? undefined : stop?.fix;
  return [
    stop?.why,
    cause,
    fix,
    said.cut && !fix?.startsWith('Open the sheet') ? FULL_REASON : undefined,
  ]
    .filter((x) => x !== undefined)
    .join(' ');
}

/** A range end of a run, as a text names it: "CM_dc = 950 mV". */
const placeOf = (doc: Sheet, res: SheetResult, end: string): string =>
  rangeEndNames(doc, res.rangeEnds).get(end) ?? end;

/** The check that `of` names over a run: at its design point, or at the range end where its margin is
 *  smaller, with the run it was read in. A range end counts where its margins may be read
 *  (endMeasured). */
function worstOver(
  res: SheetResult,
  of: typeof limitingCheck,
):
  | (NamedMargin & { run: RunChecks & Pick<SheetResult, 'items'>; end?: RangeEndReport })
  | undefined {
  let worst: ReturnType<typeof worstOver>;
  for (const end of [undefined, ...(res.rangeEnds ?? []).filter(endMeasured)]) {
    const run = end ?? res;
    const found = of(run);
    if (found && (!worst || found.marginPct < worst.marginPct))
      worst = { ...found, run, ...(end ? { end } : {}) };
  }
  return worst;
}

/** A margin of worstOver as a candidate reports it, with the range end that it was read at. */
function placed(
  m: ReturnType<typeof worstOver>,
  doc: Sheet,
  res: SheetResult,
): (NamedMargin & Placed) | undefined {
  if (!m) return undefined;
  const { run: _run, end, ...margin } = m;
  return { ...margin, ...(end ? { place: placeOf(doc, res, end.name) } : {}) };
}

/** A requirement that fails, as values: its label with the block it is in, both sides in the unit that the
 *  sheet shows them in, and the margin. */
function failText(res: RunChecks, doc: Sheet, id: string): string {
  const whole = withFound(doc);
  const label = checkLabelOf(whole, id);
  const r = pointCheckResults(res).get(id);
  if (!r || !Number.isFinite(r.lhsValue) || !Number.isFinite(r.rhsValue)) return `${label} fails.`;
  const [value, limit] = [r.lhsValue, r.rhsValue].map((v) => checkSideText(whole, id, v));
  const name = [nm(`${label} fails:`)];
  return `${lineText(briefLine({ name, value, limit, difference: differenceText(marginOf(r)) }))}.`;
}

// ---------------------------------------------------------------------------------------
// Stage 0 — apply the spec
// ---------------------------------------------------------------------------------------

/**
 * Which of the designer's fields this sheet can consume, decided from the SHEET'S OWN params
 * rather than from whether an override appeared to land: `withParams` silently drops a name
 * the sheet does not have, so trusting it would make the coverage report agree with itself
 * instead of with the document.
 *
 * The overrides ARE the applied list — `Object.keys(over)`, in vocabulary order — so there is
 * one account of what was consumed rather than two accumulators to keep in step.
 */
function applySpec(
  doc: Sheet,
  spec: PickerSpec,
): { ignored: SpecMismatch[]; over: Record<string, number> } {
  const ignored: SpecMismatch[] = [];
  const over: Record<string, number> = {};
  for (const field of SPEC_FIELDS) {
    const value = spec[field.name];
    if (value === undefined || !Number.isFinite(value)) continue;
    const p = doc.params.find((q) => q.name === field.name);
    if (!p) {
      ignored.push({ name: field.name, reason: `this sheet has no "${field.name}" parameter` });
    } else if ((p.unit ?? '') !== field.unit) {
      ignored.push({
        name: field.name,
        reason:
          `this sheet's "${field.name}" is in ${p.unit ? p.unit : 'no declared unit'}, ` +
          `not ${field.unit} — the same name for a different quantity`,
      });
    } else if (p.role === undefined) {
      // Not the same statement as "it is a knob": the sheet said nothing, and `knobsOf` will
      // not treat it as a knob either, so claiming it is one would contradict the other half
      // of the same candidate.
      ignored.push({
        name: field.name,
        reason:
          `this sheet's "${field.name}" declares no role, so the picker cannot tell whether it ` +
          `is a requirement to set or a value the sheet chooses for itself`,
      });
    } else if (p.role !== 'spec') {
      ignored.push({
        name: field.name,
        reason: `"${field.name}" is an implementation choice on this sheet, not a stated requirement`,
      });
    } else if (engineSolved(p)) {
      ignored.push({
        name: field.name,
        reason: `the engine solves "${field.name}" on this sheet, so it is not free to set`,
      });
    } else {
      over[field.name] = value;
    }
  }
  // A field the vocabulary does not carry is disclosed too. TypeScript blocks it at this
  // module's own boundary, but the spec arrives from an entry form and from persisted layout,
  // neither of which the type system reaches.
  const vocabulary = new Set<string>(SPEC_FIELDS.map((f) => f.name));
  for (const name of Object.keys(spec).sort()) {
    if (vocabulary.has(name)) continue;
    ignored.push({
      name,
      reason: `"${name}" is not one of the spec fields this picker knows how to apply`,
    });
  }
  return { ignored, over };
}

/**
 * The requirement of a sheet that a spec field is the target of: the one with the name of the field
 * alone on one side. The library writes one for each target field that a sheet takes. A physical
 * limit that reads the name, such as the common mode inside its range, says nothing of a target.
 */
export function requirementOf<
  C extends {
    readonly kind: string;
    readonly op: string;
    readonly lhs: unknown;
    readonly rhs?: unknown;
  },
>(doc: { readonly checks?: readonly C[] }, field: string): C | undefined {
  // A sheet is searched only after it validates, but it is read here before that.
  if (!Array.isArray(doc.checks)) return undefined;
  const alone = (side: unknown): boolean => typeof side === 'string' && side.trim() === field;
  return doc.checks.find(
    (c) => c && c.kind !== 'physical' && c.op !== '==' && (alone(c.lhs) || alone(c.rhs)),
  );
}

/**
 * The targets of a sheet, those that `fields` give before the sheet's own. A target of the sheet's
 * own is a requirement whose right side reads only parameters that the sheet takes as given (role
 * `spec`), for example `linrange >= linrange_target`. A requirement whose limit has no name in the sheet,
 * such as a loop gain that stays below 1, is a rule of the circuit and not a target. One whose right side reads
 * only conditions (SpecField.critical), such as `CM_in >= CM_lo`, is a limit: it says where the
 * circuit has to work.
 */
function targetsOf(
  doc: Sheet,
  fields: readonly string[],
): { check: SheetCheck; field?: TargetField }[] {
  // A sheet is searched only after it validates, but it is read here before that.
  if (!Array.isArray(doc.checks) || !Array.isArray(doc.params)) return [];
  const typed = SPEC_FIELDS.flatMap((field) => {
    if (!('critical' in field) || !fields.includes(field.name)) return [];
    const check = requirementOf(doc, field.name);
    return check ? [{ check, field }] : [];
  });
  const isNamed = ({ name }: SheetVar): boolean => !isMadeName(name);
  const given = new Set(
    doc.params.filter((p) => p?.role === 'spec' && isNamed(p)).map((p) => p.name),
  );
  const own = doc.checks.filter((c) => {
    if (!c || c.kind === 'physical' || c.op === '==' || typed.some((t) => t.check === c))
      return false;
    const reads = namesOf(c.rhs);
    return reads.every((n) => given.has(n)) && reads.some((n) => !CONDITIONS.has(n));
  });
  return [...typed, ...own.map((check) => ({ check }))];
}

/**
 * `doc` with each target marked critical or advisory, in place of the kind that the sheet states. A
 * target among `fields` is as the designer marks it. Every other target is advisory, because its
 * value is an example of the library and nobody asked for it. The search and the sheet that a
 * result opens as both read it.
 */
export function markTargets<D extends Sheet>(
  doc: D,
  fields: readonly string[],
  critical: CriticalTargets = {},
): D {
  const kinds = new Map<SheetCheck, SheetCheck['kind']>(
    targetsOf(doc, fields).map(({ check, field }) => [
      check,
      field && (critical[field.name] ?? field.critical) ? 'spec' : 'advisory',
    ]),
  );
  if (kinds.size === 0) return doc;
  return { ...doc, checks: doc.checks.map((c) => ({ ...c, kind: kinds.get(c) ?? c.kind })) };
}

/**
 * The design that a result opens as, for the sheet of `pair`. It has the values of the spec and those that the
 * search found, and each target is critical or advisory as the search read it, so the sheet gives the verdict
 * of the result.
 */
export function pickedDesign(
  { sheet, design: { found: _, ...example } }: Pair,
  { knobs, specApplied }: Pick<PickerCandidate, 'knobs' | 'specApplied'>,
  spec: PickerSpec,
  critical?: CriticalTargets,
): FileDesign {
  const design = { ...example, title: sheet.title };
  const given = Object.entries(spec).filter(([name]) => specApplied.includes(name));
  const numbers = Object.entries({ ...knobs, ...Object.fromEntries(given) });
  const picked = numbers.reduce<FileDesign>((to, [name, value]) => {
    const address = addressOf(name);
    return value === undefined ? to : withHeld(to, address, { ...heldAt(to, address), value });
  }, design);
  const { lines } = readSheet(sheet, design);
  const marked = lines ? markTargets(lines, specApplied, critical).checks : [];
  return marked.reduce((to, { id, kind }) => {
    const says = sheet.checks?.find((c) => c.id === id)?.kind;
    const is = kind === 'advisory' ? 'advisory' : 'critical';
    return says === undefined
      ? to
      : withRequirement(to, id, { kind: is === says ? undefined : is });
  }, picked);
}

/** The advisory targets that a run misses and those that give no number, in the order that
 *  PickerCandidate states. */
function missedTargetsOf(
  res: SheetResult,
  doc: Sheet,
  fields: readonly string[],
): Pick<PickerCandidate, 'missed' | 'notCalculated'> {
  const missed: MissedTarget[] = [];
  const notCalculated: NonNullable<PickerCandidate['notCalculated']> = [];
  for (const { check: c, field } of targetsOf(doc, fields)) {
    const own = (i: ItemRef): boolean =>
      i.kind === 'requirement' && i.path.length === 0 && i.name === c.id;
    const named = { ...(field ? { name: field.name } : {}), id: c.id };
    const at = ({ end }: { end?: string }): Placed =>
      end === undefined ? {} : { place: placeOf(doc, res, end) };
    const missedAt = res.verdict?.missed?.find(own);
    const none = res.verdict?.notCalculated?.find(own);
    if (missedAt) {
      const miss = missedAt.cause.data;
      const [value, target] =
        c.lhs.trim() === field?.name ? [miss.rhs, miss.lhs] : [miss.lhs, miss.rhs];
      missed.push({ ...named, value, target, marginPct: miss.marginPct, ...at(missedAt) });
    } else if (none) {
      notCalculated.push({ ...named, ...at(none) });
    }
  }
  missed.sort((a, b) => Number(!a.name) - Number(!b.name) || a.marginPct - b.marginPct);
  return {
    ...(missed.length ? { missed } : {}),
    ...(notCalculated.length ? { notCalculated } : {}),
  };
}

/** The knobs the search may move: the author's implementation choices (`choiceKnobs`, the same
 *  set the sensitivity readout ranks — so the ranking and the scan can never disagree about
 *  what is in play) narrowed to those with a finite slider range to scan across. A length the sheet
 *  gives to its own search is not moved: it is read at the value found for it. Neither is a finger
 *  width, because there is no table between two of them. */
function knobsOf(doc: Sheet): Knob[] {
  const fingers = fingerChoices(doc);
  return choiceKnobs(doc).filter(
    (p): p is Knob => sweepable(p) && !finds(p) && !fingers.has(p.name),
  );
}

/** A knob is a param with a finite authored range — the guarantee `sweepable` states, carried
 *  in the type so the search can read `min`/`max` without re-proving it at every site. */
type Knob = SheetVar & { min: number; max: number };

// ---------------------------------------------------------------------------------------
// Stage 1 — repair a sheet that is not compliant
// ---------------------------------------------------------------------------------------

/**
 * Rank the knobs the readout can score by how strongly each moves the check that currently
 * binds, best first — or return no ranking at all when it has no signal to give.
 *
 * The statistic is the margin change at the readout's own 1%-of-value step, NOT the slope.
 * The slope is margin per SI unit and the library's knobs span currents (1e-5), lengths
 * (1e-7) and inversion coefficients (1e1), so ranking by slope ranks by unit and reliably
 * picks a length; measured on the five-transistor OTA, the top-slope knob is 2.5x WEAKER per
 * equal relative move than the one the step-based statistic picks.
 *
 * No signal is a normal outcome, not an error: the readout refuses to differentiate around a
 * point where the evaluation did not stand, which is exactly the sheet class the repair stage
 * exists for. The caller falls back to scanning every knob — sensitivity is an
 * accelerator here, never a dependency.
 *
 * The returned list holds ONLY the knobs that were scored, never the unscored ones sorted to the
 * end. That is load-bearing for the caller's ranking cache, not tidiness: the cache hands back
 * the list minus what has been tried, so a remainder that is empty has to mean "nothing here has
 * signal" — the case that must fall through to the breadth scan. Padding the list with unscored
 * knobs would make the cached round descend on a knob a fresh ranking would have refused.
 */
function rankKnobs(
  doc: Sheet,
  knobs: readonly Knob[],
  target: string | undefined,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  settings: Settings | undefined,
): { ranked?: Knob[]; evals: number } {
  if (target === undefined) return { evals: 0 };
  const at = target.indexOf(RANGE_END_SEP);
  const id = target.slice(at + 1);
  const sens = sheetSensitivities(doc, table, resolveDevice, {
    settings,
    params: knobs.map((k) => k.name),
    ...(at < 0 ? {} : { points: new Map([[id, { rangeEnd: target.slice(0, at) }]]) }),
  });
  // Charge each probe as one evaluation, which is the most that it can cost (sheetSensitivities): a knob
  // the readout refused cost no probes, and a readout that refused the whole sheet
  // cost only its base evaluation. Over-charging would make a budget report describe work never done. One
  // residual, not worth string-matching an error message to close: a readout that refused
  // because the DOC does not validate returns before evaluating anything, and is charged 1.
  const evals =
    1 + sens.flatMap((s) => SIDES.filter((side) => typeof s[side]?.to === 'number')).length;
  const strength = new Map<string, number>();
  for (const s of sens) {
    const r = (at < 0 ? s.checks : s.pointChecks).find((x) => x.id === id);
    const deltas = SIDES.map((side) => r?.[side].delta ?? NaN).filter(Number.isFinite);
    if (deltas.length) strength.set(s.param, Math.max(...deltas));
  }
  if (strength.size === 0) return { evals };
  // Only the knobs the readout SCORED: one it gave no signal for is not ranked last, it is not
  // ranked at all, so a caller left holding only those falls through to a breadth scan instead
  // of descending on whatever sorted to the end. Stable sort over the knobs in document order,
  // so ties resolve the way the author wrote them rather than by whatever order the readout
  // happened to return.
  const of = (k: Knob): number => strength.get(k.name) ?? -Infinity;
  const ranked: Knob[] = knobs.filter((k) => strength.has(k.name)).sort((a, b) => of(b) - of(a));
  return { ranked, evals };
}

/** What the scan of a knob tries: a number of values over its range. For a length, it is a list of the stored lengths in
 *  the range, as in the search for a length, because the tables hold nothing between two of them. */
function scanOf(
  doc: Sheet,
  k: Knob,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
): number | readonly number[] {
  const on = devicesOf(boundTo(doc, table, resolveDevice).doc, { table }, resolveDevice);
  const tables: SheetOnTables['tables'] = (chain) => {
    const at = on.get(blockPath(chain.map(({ name }) => name + PATH_SEP).join('')))?.table;
    return at ? [at] : [];
  };
  const stored = lengthsTried({ doc, tables }, k);
  if (!stored || stored.length <= PICKER_SCAN_POINTS) return stored ?? PICKER_SCAN_POINTS;
  const step = (stored.length - 1) / (PICKER_SCAN_POINTS - 1);
  return Array.from({ length: PICKER_SCAN_POINTS }, (_, i) => stored[Math.round(i * step)]);
}

/** The best sample of one knob scan: one that closes first, then the objective, first-wins on
 *  ties. Returns `undefined` for an empty sweep (a knob the sweep refused). */
function bestSample(sw: SheetSweep): { x: number; closes: boolean; score: number } | undefined {
  let best: { x: number; closes: boolean; score: number } | undefined;
  for (let i = 0; i < sw.x.length; i++) {
    const f = sampleCloses(sw, i);
    const s = scoreSample(sw, i);
    if (!best || beats(f, s, best.closes, best.score)) best = { x: sw.x[i], closes: f, score: s };
  }
  return best;
}

interface RepairOutcome {
  doc: Sheet;
  res: SheetResult;
  /** Set whenever the search stopped without closing — the budget, the round cap, or nothing
   *  left to try — so a "did not close" is never a bare margin the reader could mistake for a
   *  property of the design. Absent only when the search closed. */
  stopped?: Stopped;
}

/** What ended a search that did not close, and what the designer can do about it: a sentence
 *  each. */
interface Stopped {
  why: string;
  fix: string;
}

/** The stop at a limit of the search, with the limit that ended it. The fix names the limit as Settings does. */
const limitStop = (meter: Meter): Stopped => ({
  why: `The search stopped at its ${
    meter.limit === 'time'
      ? `time limit of ${meter.msBudget}${UNIT_SPACE}ms`
      : `limit of ${meter.evalBudget} evaluations`
  }.`,
  fix: `Raise picker ${meter.limit === 'time' ? 'time' : 'evaluations'} per sheet in Settings.`,
});

/**
 * Bounded coordinate descent on the worst hard margin: rank the knobs against the binding
 * check, scan the best one across its whole authored range with the existing sweep, move to the
 * best sample, repeat.
 *
 * The scan rather than a step is the load-bearing choice. A derivative says which way to lean;
 * it does not say how far, and several of the library's knobs are flat for a factor of five
 * before they bite. One sweep is seven evaluations and returns the whole 1-D landscape —
 * the verdicts included — so it is strictly more information than a short probe for the same
 * cost, and it is immune to the plateaus that make the derivative pick nothing.
 *
 * A knob that was scanned without improving is not re-scanned until the point moves: the
 * ranking is a function of the point, so re-ranking at an unchanged point would return the
 * same knob and burn the round cap on one knob. That the ranking is a function of the point is
 * also what lets it be kept and reused while the point holds, instead of being bought twice.
 */
function repair(
  doc0: Sheet,
  res0: SheetResult,
  table: DeviceTable | undefined,
  resolveDevice: DeviceResolver | undefined,
  settings: Settings | undefined,
  meter: Meter,
): RepairOutcome {
  let doc = doc0;
  let res = res0;
  let score = scoreResult(res0);
  const tried = new Set<string>();
  /** The ranking, kept beside the point it was ranked AT. The readout is deterministic and
   *  per-knob independent, so while the point holds, every strength a fresh ranking would
   *  return is one this list already carries — which is why re-ranking an unmoved point costs
   *  ZERO evaluations here, and why a round that scanned without finding a move leaves the
   *  budget for depth instead of spending it on numbers already in hand. Dropped the moment a
   *  move lands, because the ranking is a statement about the point it was taken at. */
  let ranked: Knob[] | undefined;
  const starved = (): RepairOutcome => ({ doc, res, stopped: limitStop(meter) });

  for (let round = 0; round < PICKER_ROUND_CAP; round++) {
    const knobs = knobsOf(doc).filter((k) => !tried.has(k.name));
    if (knobs.length === 0) {
      return {
        doc,
        res,
        stopped: {
          why: 'The search tried every design choice across its range and found no better point.',
          fix: 'Widen the range of a choice.',
        },
      };
    }
    let candidates: readonly Knob[] = knobs;
    const left = ranked?.filter((k) => !tried.has(k.name));
    if (left !== undefined) {
      // The point has not moved, so the ranking it already carries still holds: filtering that
      // by the tried set is the same answer as re-ranking the survivors — the sort key is
      // per-knob and the sort is stable, so their relative order is unchanged — for no
      // evaluations at all. An empty remainder means every knob the readout could score has
      // been scanned, which is the no-signal case: drop to breadth rather than pay a ranking to
      // rediscover it.
      if (left.length > 0) candidates = [left[0]];
    } else if (fits(meter, 1 + 2 * knobs.length)) {
      // The readout costs a base evaluation plus two probes per knob at worst. When that worst
      // case does not fit, the round falls back to breadth rather than ending the search: on a
      // real PDK table one evaluation costs ~180 ms, so a wall-clock budget routinely affords a
      // scan but not a ranking, and spending the remainder on an unranked scan beats spending
      // it on nothing. `fits`, not `afford`, so a plan that did not fit does not declare the
      // meter spent while plan B still can be paid for.
      const rank = rankKnobs(doc, knobs, limitingCheck(res)?.id, table, resolveDevice, settings);
      meter.evals += rank.evals;
      ranked = rank.ranked;
      // With a ranking, one knob per round is enough and the rest of the budget goes into
      // depth; without one, breadth is all that is left, so every knob gets scanned.
      if (rank.ranked) candidates = [rank.ranked[0]];
    }

    let move: { name: string; x: number; closes: boolean; score: number } | undefined;
    for (const k of candidates) {
      if (!afford(meter, PICKER_SCAN_POINTS)) break;
      const samples = scanOf(doc, k, table, resolveDevice);
      const sw = sweepSheet(doc, k.name, table, samples, resolveDevice, { settings, trial: true });
      meter.evals += sw.x.length; // what the sweep actually evaluated, not what it was asked for
      tried.add(k.name);
      const b = bestSample(sw);
      // A "move" back onto the value we are already at is not a move: accepting one would
      // clear the tried set and re-rank at an unchanged point, spending the round cap in a
      // circle. The two scores are computed by different readings of the same objective, so
      // this guards the float-noise case rather than a real preference.
      if (b && b.x === k.value) continue;
      if (b && (!move || beats(b.closes, b.score, move.closes, move.score))) {
        move = { name: k.name, ...b };
      }
    }

    if (!move || !beats(move.closes, move.score, closes(res), score)) {
      if (meter.exhausted) return starved();
      continue; // this knob had nothing; the next round takes the next one down the ranking
    }
    if (!afford(meter, 1)) return starved();
    doc = withParams(doc, { [move.name]: move.x });
    res = runSheet(doc, table, resolveDevice, { settings, trial: true, hasOnePoint: true });
    meter.evals += 1;
    score = scoreResult(res);
    tried.clear();
    ranked = undefined; // the point moved; the ranking was about where it was
    if (closes(res)) return { doc, res };
  }
  return {
    doc,
    res,
    stopped: {
      why: `The search stopped at its limit of ${PICKER_ROUND_CAP} rounds.`,
      fix: 'Open the sheet to continue from this point.',
    },
  };
}

// ---------------------------------------------------------------------------------------
// Stage 2 — the least current that passes at every range end
// ---------------------------------------------------------------------------------------

/**
 * Ask the design that the search found at every end of its operating range, and scale every
 * current-class knob together by one factor, to the smallest factor with which it still passes at
 * each of these points — the designer's own move, and the only thing that gives a current column
 * any content beyond "what the author happened to ship".
 *
 * The range ends decide the factor as the design point does. A current that just meets the gain or
 * the bandwidth at the design point is a little short at one end of the input range, so a design
 * lowered at the design point alone would fail there. Where the design fails at an end with the
 * currents that the search found, they are raised until it passes (PICKER_RAISES), and the factor is
 * then bisected as it is on the way down. The step raises them to 2.5 times at most, inside the
 * sliders. It stops sooner where the worst margin no longer improves, because no current repairs
 * such a miss: at a fixed gm/ID, the saturation voltage of a transistor stays the same at every
 * current. Where no factor passes, the design is returned as it was found, with the run that says
 * what fails.
 *
 * `lower` is whether the current may go below the one that the search found: see pickTopology.
 *
 * ONE factor rather than one knob at a time, for two reasons. Moving knobs individually
 * is order-dependent (I1-then-I2 and I2-then-I1 are both deterministic and different), and it
 * breaks the topology's own branch ratios — a folded cascode requires its fold branch to carry
 * more than half the tail, so driving one to its floor while the other holds is not a smaller
 * version of the same design.
 *
 * The factor stays between the largest ratio that any knob needs to stay above its authored minimum
 * and the smallest that keeps one below its maximum, so no knob is ever clamped and the authored
 * ratios survive the whole bisection exactly.
 *
 * A point that fails with no failing check to name — the signature of a design constraint whose
 * bracket no longer straddles its target — STOPS the bisection with the last compliant point kept. It
 * is not an error: the design was compliant where we left it, and a search that cannot see past a
 * bracket miss should say less, not throw.
 */
function leastCurrent(
  doc0: Sheet,
  res0: SheetResult,
  lower: boolean,
  run: (doc: Sheet) => SheetResult,
  meter: Meter,
): { doc: Sheet; res: SheetResult } {
  // One evaluation at the design point and one at each range end.
  const cost = 1 + rangePoints(doc0).length;
  const asked = (doc: Sheet): { doc: Sheet; res: SheetResult } => {
    meter.evals += cost;
    return { doc, res: run(doc) };
  };
  let best = cost > 1 ? asked(doc0) : { doc: doc0, res: res0 };
  const knobs = knobsOf(doc0).filter((k) => k.unit === CURRENT_UNIT && k.value > 0);
  if (knobs.length === 0) return best;
  const scaled = (s: number): Sheet =>
    withParams(doc0, Object.fromEntries(knobs.map((k) => [k.name, k.value * s])));

  let lo: number; // fails
  let hi = 1; // passes
  if (closes(best.res)) {
    lo = Math.max(...knobs.map((k) => k.min / k.value));
    if (!lower || !(lo < 1) || !afford(meter, cost)) return best;
    // Try the floor first. Several sheets ride all the way down to it, and finding that in one
    // evaluation is worth more than the bisection it saves.
    const floor = asked(scaled(lo));
    if (closes(floor.res)) return floor;
    if (!worstOver(floor.res, bindingCheck)) return best;
  } else {
    // A range end that is undetermined or has no operating point says nothing of the current.
    let miss = worstOver(best.res, bindingCheck);
    if (!miss) return best;
    const top = Math.min(...knobs.map((k) => k.max / k.value));
    let raised: typeof best | undefined;
    lo = 1;
    for (const s of PICKER_RAISES.map((r) => Math.min(r, top))) {
      if (!(s > lo) || !afford(meter, cost)) return best;
      raised = asked(scaled(s));
      if (closes(raised.res)) {
        hi = s;
        break;
      }
      const left = worstOver(raised.res, bindingCheck);
      if (!left || left.marginPct < miss.marginPct || sameMargin(left.marginPct, miss.marginPct))
        return best;
      miss = left;
      lo = s;
    }
    if (!raised || !closes(raised.res)) return best;
    best = raised;
  }

  for (let i = 0; i < PICKER_BISECT_STEPS && afford(meter, cost); i++) {
    const mid = asked(scaled((lo + hi) / 2));
    if (closes(mid.res)) {
      hi = (lo + hi) / 2;
      best = mid;
    } else {
      // A failure with no check to name is a solve that stopped standing, not a design that
      // ran out of current; bisecting further would be bisecting noise.
      if (!worstOver(mid.res, bindingCheck)) break;
      lo = (lo + hi) / 2;
    }
  }
  return best;
}

/** What one run rests on that its document did not state: the sentences a consumer shows, and
 *  how many separate things they name — a device, an axis of a device, an input, a coordinate. */
export interface RunCaveats {
  sentences: string[];
  items: number;
}

/** `axis → devices` as one sentence per axis, the devices named as findings name them. */
function byAxis(
  pairs: readonly (readonly [string, string])[],
  say: (axis: string) => string,
): string[] {
  const groups = new Map<string, string[]>();
  for (const [device, axis] of pairs)
    groups.set(axis, [...(groups.get(axis) ?? []), deviceName(device)]);
  return [...groups].map(([axis, devices]) => `${say(axis)}: ${devices.join(', ')}`);
}

/**
 * What one run's answer rests on that its document did not state, each a sentence: the devices whose
 * noise figures are the γ estimate, or read by a lesser form, or under a corner or a temperature their
 * table did not declare (SizingReport.noise and fallbacks, in the noise line's words, grouped by what
 * they say); bias axes left at their defaults (SizingReport.assumed); reads a device was asked beyond
 * its table and so was not sized (SizingReport.outside); devices sized on a table of the other
 * polarity, or read as n-channel because their sheet's polarity cannot be read (the run's
 * `sheet-polarity` warnings); tables read for a gate capacitance of which they hold only the channel
 * part, or for a flicker slope that they do not give (its `sheet-channel-capacitance` and
 * `sheet-flicker-slope` warnings). Empty when the run rests on none of them. A device whose noise is
 * its table's own, by its definition, owes no sentence. `isOutsideSaid` leaves out the reads beyond a
 * table, where the findings of the run stand beside the sentences.
 */
export function runCaveats(
  res: SheetResult,
  { isOutsideSaid = false }: { isOutsideSaid?: boolean } = {},
): RunCaveats {
  const sentences: string[] = [];
  let items = 0;
  const byLabel = new Map<string, string[]>();
  for (const d of noiseSourcesIn(res)) {
    if (d.source !== 'estimated' && d.fallbacks.length === 0) continue;
    const label = noiseLabel(d.source, d.fallbacks);
    byLabel.set(label, [...(byLabel.get(label) ?? []), deviceName(d.device)]);
    items++;
  }
  for (const [label, devices] of byLabel) sentences.push(`noise: ${label} — ${devices.join(', ')}`);
  const defaulted = devicesIn(res, ({ sizing }, at) =>
    (sizing?.assumed ?? []).map((axis) => [at, axis] as const),
  );
  sentences.push(...byAxis(defaulted, (axis) => `${axis} left at its default`));
  items += defaulted.length;
  const outside = isOutsideSaid ? [] : outsideIn(res).map((r) => [r.device, r.quantity] as const);
  sentences.push(...byAxis(outside, (axis) => `${axis} asked beyond the table, not sized`));
  items += outside.length;
  // A device read as a channel type no one stated: sized on a table of the other polarity (a block
  // naming no device inherits its parent's table), or a sheet whose polarity cannot be read, read
  // as n. The run says each as a `sheet-polarity` warning; an information finding (a sheet that
  // declares no polarity, read as n on an n table) is no caveat. The two kinds of warning differ in
  // where they point: a mismatch at the block, an unreadable polarity at the sheet's `polarity` key.
  const otherPolarity: string[] = [];
  const unreadPolarity: string[] = [];
  for (const w of res.warnings) {
    if (w.rule !== 'sheet-polarity' || w.severity !== 'warning') continue;
    const at = w.location ?? '';
    if (at === 'polarity' || at.endsWith(`${PATH_SEP}polarity`))
      unreadPolarity.push(deviceName(at.slice(0, -'polarity'.length - 1)));
    else otherPolarity.push(deviceName(at));
  }
  if (otherPolarity.length) {
    sentences.push(
      `sized on a table of the other polarity (n-channel data for a p-channel device, or the reverse), so its figures are not that device's: ${otherPolarity.join(', ')} — load a table of the right polarity and bind each to it`,
    );
    items += otherPolarity.length;
  }
  for (const [rule, says] of [
    ['sheet-channel-capacitance', 'no overlap capacitance, so cgg reads low and fT reads high'],
    ['sheet-flicker-slope', 'no flicker slope, so a slope of 1 is assumed'],
    ['sheet-gm-slope', 'a wide V_GS step, so dgm and d2gm are not exact'],
  ]) {
    const tables = res.warnings.flatMap((w) => (w.rule === rule ? [w.symbol ?? ''] : []));
    if (!tables.length) continue;
    sentences.push(`${says}: table ${tables.join(', ')}`);
    items += tables.length;
  }
  if (unreadPolarity.length) {
    sentences.push(
      `polarity could not be read, so the device is read as n-channel: ${unreadPolarity.join(', ')}`,
    );
    items += unreadPolarity.length;
  }
  return { sentences, items };
}

// ---------------------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------------------

/**
 * Search ONE sheet against the spec. The only entry point, because the search is per-sheet by
 * construction — each candidate carries its own budget — so a caller drains its own sheet list
 * and renders each candidate on arrival (a chunked queue on the main thread, say), with no
 * streaming machinery in the core and no collect-all wrapper hiding the loop.
 *
 * The results carry NO ordering opinion of their own: which candidate is "best" depends on what
 * the designer is short of, so ranking is a separate step (`rankCandidates`) a consumer opts
 * into. Which sheets are offered at all is likewise the caller's (see `searchable`).
 */
export function pickTopology(
  spec: PickerSpec,
  sheet: { readonly path: string; readonly doc: Sheet },
  table?: DeviceTable,
  resolveDevice?: DeviceResolver,
  opts: PickerOptions = {},
): PickerCandidate {
  const clock = opts.now ?? (() => 0);
  const meter: Meter = {
    evals: 0,
    exhausted: false,
    evalBudget: opts.evalBudget ?? PICKER_EVAL_BUDGET,
    msBudget: opts.msBudget ?? PICKER_MS_BUDGET,
    started: clock(),
    clock,
  };
  const { settings } = opts;

  // Every candidate of a run shares the sheets of the library, so a change here makes a new sheet
  // and leaves the given one as it is. The search evaluates the design point alone, so the
  // operating range is left out until the last step (leastCurrent). The sheet is validated as it
  // will be searched, with the spec applied, and one that does not validate is refused before any
  // search, whole range included: a defect IN the range stops the candidate the way it stops the
  // sheet everywhere else, and an entry the spec replaces is not one the search would meet.
  const whole = withFound(sheet.doc);
  const { ignored, over } = applySpec(whole, spec);
  const applied = Object.keys(over);
  const supplied = SPEC_FIELDS.filter((f) => {
    const v = spec[f.name];
    return v !== undefined && Number.isFinite(v);
  }).length;
  const specified = withParams(markTargets(whole, applied, opts.critical), over);
  const invalid = validateSheet(withFound(specified))
    .filter((w) => w.severity === 'error')
    .map((w) => w.message);
  const start = invalid.length ? specified : withoutRange(specified);
  const defaults = new Map(start.params.map((p) => [p.name, p.value]));
  /** The values of a sheet that the search changed. A value to find has no number of its own. */
  const movedIn = ({ params }: Sheet): readonly SheetVar[] =>
    params.filter((p) => Number.isFinite(p.value) && p.value !== defaults.get(p.name));

  const run = (d: Sheet): SheetResult =>
    runSheet(d, table, resolveDevice, { settings, trial: true, hasOnePoint: true });
  const res0 = run(start);
  meter.evals += 1;

  let doc = start;
  let res = res0;
  let verdict: PickerVerdict;
  /** What ended the search, or kept it from starting, when that is a fact in its own right. */
  let stopped: Stopped | undefined;

  // A device the table cannot answer for (see SizingReport.unswept). No knob sizes it, and the
  // checks that fail beside it were evaluated on a design with that device missing — so there
  // is nothing to search and no binding check to report: the refusal is the whole answer.
  const refused = invalid.length ? invalid : refusedIn(res0);

  if (invalid.length) {
    verdict = 'could-not-be-searched';
  } else if (closes(res0)) {
    verdict = 'closed';
  } else if (refused.length) {
    verdict = 'could-not-be-searched';
  } else if (bindingCheck(res0) === undefined) {
    // Nothing failing to descend on. The interior checks that DO evaluate are all passing here,
    // so a search would improve a number that was never the problem and report progress.
    // Nothing ended a search here: `causeOf` already carries the whole answer for this one.
    verdict = 'could-not-be-searched';
  } else if (knobsOf(start).length === 0) {
    verdict = 'could-not-be-searched';
    stopped = {
      why: 'The sheet has no design choice with a range to search.',
      fix: 'Give a choice a range.',
    };
  } else {
    const out = repair(start, res0, table, resolveDevice, settings, meter);
    doc = out.doc;
    res = out.res;
    stopped = out.stopped;
    verdict = closes(res) ? 'closed' : 'did-not-close';
  }

  // The lowest current is an answer only where a critical target of the spec asks for something that
  // the current pays for. Without one, a back-off would end at the lowest slider value on every
  // sheet, so the design keeps the sheet's own current.
  const asked = targetsOf(start, applied).some((t) => t.field && t.check.kind === 'spec');

  // A sheet refused for a validation error gets its one screening evaluation and nothing more,
  // whatever that evaluation reads.
  if (!invalid.length && closes(res)) {
    const found = Object.fromEntries(movedIn(doc).map((p) => [p.name, p.value]));
    ({ doc, res } = leastCurrent(withParams(specified, found), res, asked, run, meter));
    if (!closes(res)) {
      verdict = 'did-not-close';
      if (meter.exhausted) stopped = limitStop(meter);
    }
  }

  const onFloor = (k: SheetVar & { min: number; max: number }): boolean =>
    k.value - k.min <= AT_FLOOR_EPS * (k.max - k.min);

  const knobs: Record<string, number> = {};
  const atRangeFloor: string[] = [];
  for (const p of movedIn(doc)) {
    knobs[p.name] = p.value;
    if (sweepable(p) && onFloor(p as Knob)) atRangeFloor.push(p.name);
  }
  // Over EVERY current-class knob, not only the ones that moved. A sheet shipping a current
  // already at its authored minimum leaves the back-off nothing to do — the floor ratio is 1,
  // so it returns without scaling anything — and yet that current is exactly as slider-bounded
  // as one the search drove down to the same place. No sheet in the library ships that way
  // today, so this is a case kept honest rather than one anyone can currently see.
  const currentAtRangeFloor = knobsOf(doc).some((k) => k.unit === CURRENT_UNIT && onFloor(k));

  // Why this is not closed. A refusal before any point is the whole answer: the device that the
  // table cannot answer for, or the first of the errors of a sheet that does not validate.
  let cause: string | undefined;
  if (refused.length) {
    const [first, ...rest] = refused;
    cause = rest.length ? `${first} ${FULL_REASON}` : first;
  } else if (!closes(res)) {
    cause = causeOf(res, doc, {
      moved: Object.keys(knobs).length > 0,
      ...(stopped ? { stop: stopped } : {}),
    });
  }

  const said = refused.length ? undefined : res.verdict?.verdict;
  const sheetVerdict = said && trialVerdict(said);
  const [worst, binding] = refused.length
    ? []
    : [limitingCheck, bindingCheck].map((of) => placed(worstOver(res, of), doc, res));
  const targets = refused.length ? {} : missedTargetsOf(res, doc, applied);
  const iq = res.values['I_q'];
  // A refused candidate reports no point, so nothing rests on one.
  const caveats = refused.length ? { sentences: [], items: 0 } : runCaveats(res);
  return {
    path: sheet.path,
    title: doc.title,
    group: sheet.path.includes('/') ? sheet.path.slice(0, sheet.path.indexOf('/')) : '',
    verdict,
    ...(sheetVerdict === undefined ? {} : { sheetVerdict }),
    knobs,
    atRangeFloor,
    currentAtRangeFloor,
    ...(worst === undefined ? {} : { worstMargin: worst }),
    ...(binding === undefined ? {} : { bindingCheck: binding }),
    ...(cause === undefined ? {} : { cause }),
    ...(Number.isFinite(iq) ? { I_q: iq } : {}),
    ...targets,
    specApplied: applied,
    specIgnored: ignored,
    specCoverage: { consumed: applied.length, supplied },
    evals: meter.evals,
    elapsedMs: clock() - meter.started,
    budget: { evalBudget: meter.evalBudget, msBudget: meter.msBudget },
    budgetExhausted: meter.exhausted,
    ...(meter.limit === undefined ? {} : { limit: meter.limit }),
    ...(caveats.items ? { caveats: caveats.sentences, caveatItems: caveats.items } : {}),
  };
}

// ---------------------------------------------------------------------------------------
// Reading the results: the ordering, and the honesty rules that constrain it
// ---------------------------------------------------------------------------------------

/** What a consumer may rank candidates by. Both keys are properties of the reported point, and
 *  neither is a quality score — "best" depends on what the designer is short of. */
export type PickerSortKey = 'margin' | 'current';

/**
 * Whether `worstMargin` speaks for this candidate, or is a comfortable-looking number on a
 * design that cannot close. The field covers the checks that COULD be evaluated at the reported
 * point, so on a design stopped by something no check measures — a solve that could not
 * bracket — it reads as a pass on a point that cannot be built. That class is exactly the one
 * with no binding check.
 *
 * The predicate ships beside the hazard its doc comment describes, rather than being
 * re-derived from two other fields by every surface that shows the number.
 */
export const marginSpeaksFor = (c: PickerCandidate): boolean =>
  c.verdict === 'closed' || c.bindingCheck !== undefined;

/** A ranked reading of one run's candidates. */
export interface PickerRanking {
  /** The comparable candidates, best first under `sortKey`. */
  ranked: PickerCandidate[];
  /** The rest — the ones answering a smaller question — alphabetically, carrying no ranking
   *  claim of any kind. */
  other: PickerCandidate[];
  /** How many supplied fields a candidate had to consume to be ranked. */
  threshold: number;
  /** How many fields the designer supplied, as the candidates themselves report it. */
  supplied: number;
}

/**
 * Split and order one run's candidates, with the two honesty rules that go with showing results
 * in a row.
 *
 * A candidate that consumed fewer than two of the fields the designer actually supplied is
 * answering a different question, so it is PARTITIONED OUT rather than ranked: a source follower
 * that consumed only VDD has no business sitting above a two-stage OTA that met the gain and the
 * bandwidth as well. The threshold degrades with the spec — with one field supplied, consuming
 * that one IS full coverage, and with none supplied there is nothing to be short of.
 *
 * A closed candidate that misses an advisory target of the spec, or gives no number for one, sits
 * below those that meet every target of the spec, whatever the key: it is a design, but it is not
 * all that the designer asked for. A missed target of the sheet's own moves nothing, because the
 * designer did not ask for it.
 *
 * Candidates that did not close sit below compliant ones whatever the key: what failed and why is
 * worth reading, but it is not a ranking against designs that closed. Under the margin key the
 * rest are grouped by the engine's verdict — non-compliant, then no operating point, then undetermined —
 * and only the non-compliant group is ordered by margin (see verdictGroup). Ties — and two candidates that
 * both LACK the key — break by title, so the table never reshuffles rows the sort has no opinion
 * about, and the comparator stays transitive when only one side lacks the key (the subtraction is
 * then ±Infinity, which is a real answer: the sheet with no published value sorts last).
 *
 * The margin key is read through `marginSpeaksFor`, and that is not a detail: a candidate gated
 * by something no check measures typically has a COMFORTABLE margin (its interior checks all pass),
 * so a comparator reading the number directly floats exactly the rows whose margin cell prints
 * "—" to the top of the failures, above genuine near misses. Position in a sorted table is a
 * presentation of the key, so a margin no surface may print is a margin the order may not use
 * either; such a candidate has no value for this key and sorts last, like a sheet with no I_q.
 */
/**
 * The group a candidate's verdict puts it in, in reading order: 0 compliant (the search closed),
 * 1 compliant with an advisory target of the spec that is missed or not calculated, 2 non-compliant,
 * 3 no operating point, 4 undetermined or never evaluated. A search that did
 * not close and carries no engine verdict reads as non-compliant only when the engine gave none
 * because none was asked of it (a synthetic candidate); a sheet that could not be searched has
 * no point to judge, and groups with the undetermined.
 */
function verdictGroup(c: PickerCandidate): number {
  if (c.verdict === 'closed')
    return [...(c.missed ?? []), ...(c.notCalculated ?? [])].some((t) => t.name) ? 1 : 0;
  if (c.sheetVerdict === 'no-operating-point') return 3;
  if (c.sheetVerdict === 'undetermined' || c.verdict === 'could-not-be-searched') return 4;
  return 2;
}

export function rankCandidates(
  results: readonly PickerCandidate[],
  sortKey: PickerSortKey,
): PickerRanking {
  const supplied = results[0]?.specCoverage.supplied ?? 0;
  const threshold = Math.min(2, supplied);
  const byTitle = (a: PickerCandidate, b: PickerCandidate): number =>
    a.title.localeCompare(b.title);
  /** The margin as a sort key: the number only where it speaks for the candidate, and the
   *  bottom of the order otherwise. Both sides lacking it yields NaN, which falls to the title. */
  const mv = (c: PickerCandidate): number =>
    marginSpeaksFor(c) && c.worstMargin ? c.worstMargin.marginPct : -Infinity;
  const cmp = (a: PickerCandidate, b: PickerCandidate): number => {
    const ga = verdictGroup(a);
    const gb = verdictGroup(b);
    if (sortKey === 'margin') {
      // Grouped by the engine's verdict first, in the order the verdicts are read: compliant,
      // non-compliant, no operating point, undetermined. Only the first two have a margin to sort by.
      // The others have none that speaks for them, so they never mix into a margin order, and
      // their group reads by title.
      if (ga !== gb) return ga - gb;
      if (ga >= 3) return byTitle(a, b);
    } else if (ga !== gb && Math.min(ga, gb) < 2) {
      // By current, the designs come first, and the rest are one group.
      return ga - gb;
    }
    const d = sortKey === 'current' ? (a.I_q ?? Infinity) - (b.I_q ?? Infinity) : mv(b) - mv(a);
    // `Math.sign`, not `d`: an infinite difference is an ordering, and returning it raw is fine
    // — but NaN (both sides missing the key) is not, and must fall through to the title.
    return !Number.isNaN(d) && d !== 0 ? Math.sign(d) : byTitle(a, b);
  };
  return {
    ranked: results.filter((c) => c.specCoverage.consumed >= threshold).sort(cmp),
    other: results.filter((c) => c.specCoverage.consumed < threshold).sort(byTitle),
    threshold,
    supplied,
  };
}
