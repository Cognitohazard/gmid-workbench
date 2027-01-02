// The rules that decide a verdict: that of a design at one point from its items, and that over all the points
// where it was checked. Pure; zero DOM.

import type { NetlistProblem } from '../types';
import type { StructureWhy } from './gate';
import {
  type Cause,
  type Compared,
  type DesignVerdict,
  type Item,
  type ItemRef,
  type MissedRequirement,
  type TopologyVerdict,
  type Verdict,
  type VerdictOver,
  decidesNothing,
  heldIn,
  isInLimit,
  inRegionsOf,
  isFoundOutside,
  isMeasured,
  isOneOfSeveral,
  isToCompare,
  isToJudgeBeside,
  isOpenBeside,
  isWithinTableError,
  rootsFirst,
  setOf,
} from './states';

/** The items that failed, the roots first. A miss that another operating point can meet (Status.openBy) counts as
 *  the voltages that leave it open. It is left out where the list has these voltages. */
export function failedItems(items: readonly Item[]): (ItemRef & { cause: Cause })[] {
  const failed = items.flatMap((i) => (i.status === 'failed' ? [i] : []));
  const isNamed = failed.some((i) => isOneOfSeveral(i.cause));
  return rootsFirst(
    failed
      .filter((i) => !i.openBy || !isNamed)
      .map(({ kind, path, name, cause, openBy }) => ({ kind, path, name, cause: openBy ?? cause })),
  );
}

/**
 * The verdict of a design at one point: the design point, a range end or another condition. The first rule that
 * applies decides:
 *  1. The currents at a node do not balance, or a line has a mistake (isOtherDesign): undetermined.
 *  2. It is proved that no voltages and currents fit the values: no operating point.
 *  3. The circuit does not do what was asked, by more than the error of the table: non-compliant. A critical
 *     requirement fails, a value lies outside the range that the designer typed for it, or it is proved that
 *     the circuit cannot give a value that the sheet requires, or not with each transistor in its region.
 *  4. Every item is ok: compliant.
 *  5. Every failed item misses by less than the error of the table (isWithinTableError), and nothing else is
 *     withheld than what waits for them: borderline.
 *  6. A search found nothing, or a transistor is outside its table, and a proof about the simplified circuit
 *     that the sheet declares (`simplified`, its items) decides as in rules 2 and 3. The verdict names the
 *     circuit.
 *  7. Otherwise: undetermined, with each other failed item and its cause.
 * Rule 1 comes first, because the point that was evaluated is not a solution of the sheet. Every proof of
 * rule 2 reads the circuit, so a sheet without one never gets that verdict.
 * A part that is not supported fails, so the verdict is undetermined where rules 2 and 3 decide
 * nothing. Those two read only numbers that do not follow from the part.
 * No rule reads an item that decides nothing (decidesNothing): an advisory requirement that fails or
 * gives no number, or an equation that only such requirements read. The verdict lists those
 * requirements in `missed` and `notCalculated`. A miss that another operating point can meet (Status.openBy)
 * leaves the verdict to the other items, and it is never ok.
 * Rule 3 before rule 4 is three-valued logic: one requirement that fails decides, whatever else is
 * not known. The sheet is an item, so a sheet that was not read cannot reach rule 4. Withheld items
 * follow from failed ones, which the list already holds.
 */
export function verdictOf(items: readonly Item[], simplified: readonly Item[] = []): Verdict {
  const counted = items.filter((i) => !decidesNothing(i));
  const failed = failedItems(counted);
  const open = failed.filter((f) => !isWithinTableError(f.cause));
  let v: Verdict = { verdict: 'undetermined', failed: open.length ? open : failed };
  for (const rule of VERDICT_RULES) {
    const by = rule(counted, failed, failedItems(simplified));
    if (!by) continue;
    v = by;
    break;
  }
  return { ...v, ...advisoryOf(items) };
}

/** The advisory requirements of a list that fail, and those that give no number (Verdict). */
function advisoryOf(items: readonly Item[]): Pick<Verdict, 'missed' | 'notCalculated'> {
  const missed: MissedRequirement[] = [];
  const notCalculated: ItemRef[] = [];
  for (const i of items) {
    if (i.kind !== 'requirement' || !decidesNothing(i)) continue;
    const ref = { kind: i.kind, path: i.path, name: i.name };
    if (i.status === 'failed' && i.cause.kind === 'fails') missed.push({ ...ref, cause: i.cause });
    else notCalculated.push(ref);
  }
  return {
    ...(missed.length ? { missed } : {}),
    ...(notCalculated.length ? { notCalculated } : {}),
  };
}

/** Whether the numbers at a point are those of the design. They are not where they belong to another design
 *  (isOtherDesign), or where no voltages and currents fit the values (rules 1 and 2). A number that is missing at such
 *  a point is withheld on its own item, and so is what follows from it. */
export const isOfDesign = ({ verdict, failed }: Verdict): boolean =>
  verdict !== 'no-operating-point' && !failed.some((f) => isOtherDesign(f.cause));

type Failed = (ItemRef & { cause: Cause })[];
type VerdictRule = (
  items: readonly Item[],
  failed: Failed,
  /** The failed items of the simplified circuit. */
  simplified: Failed,
) => Verdict | undefined;

/** What the structure check finds where a line has a mistake. A value that is left to set is none. */
const MISTAKES: ReadonlySet<StructureWhy> = new Set(['file', 'unresolved', 'cycle', 'duplicate']);

/** What the check of the netlist finds where its values are not those of the design. */
const OFF_DESIGN: ReadonlySet<NetlistProblem> = new Set(['unbalanced', 'one-way', 'not-finite']);

/** Whether the values are not those of the design in the sheet: the currents at a node cannot balance or
 *  do not, a component has no finite value, or a line has a mistake, such as one that cannot be read or that reads itself. */
const isOtherDesign = (c: Cause): boolean =>
  c.kind === 'not-determined'
    ? (c.data.netlist ?? []).some((n) => OFF_DESIGN.has(n.problem)) ||
      (c.data.structure ?? []).some((f) => MISTAKES.has(f.why))
    : c.kind === 'cannot-evaluate' &&
      (c.data.why === 'syntax' || !!c.data.notFinite?.includes(c.data.name));

/** Rule 1. The values are not those of the design, so a requirement that fails on them says nothing about it. */
const otherDesignRule: VerdictRule = (_items, failed) => {
  const off = failed.filter((f) => isOtherDesign(f.cause));
  return off.length ? { verdict: 'undetermined', failed: off } : undefined;
};

/** Whether known values alone prove that the design cannot have what its values ask for: the circuit cannot
 *  take a voltage or a current, a current source would have less than 0 V, or a choice cannot be in its range.
 *  No search changes that. */
export const isProofOfKnown = (c: Cause): boolean =>
  (c.kind === 'outside-range' && c.data.proved !== undefined) || isImpossible(c);

/** Whether known values alone prove that a circuit has no operating point. */
const isImpossible = (c: Cause): boolean =>
  (c.kind === 'impossible' && !isWithinTableError(c)) ||
  (c.kind === 'fails' && !!c.data.currentSource?.proved);

/** Whether a cause proves that a circuit has no operating point, or none with a value that the sheet requires
 *  (heldIn). A search with the others of its set held where they stood says nothing about the set, even
 *  proved. */
export const isProof = (c: Cause): boolean =>
  isImpossible(c) ||
  (c.kind === 'no-solution' && !setOf(c)) ||
  (c.kind === 'no-point' && !!c.data.direction?.shown);

/** A proof about the simplified circuit, marked as one. A search says it already (SearchData.circuit). */
export const ofSimplified = (c: Cause): Cause => {
  const circuit = 'simplified';
  if (c.kind === 'impossible') return { ...c, data: { ...c.data, circuit } };
  return c.kind === 'fails' ? { ...c, data: { ...c.data, circuit } } : c;
};

/** Whether a statement of the sheet can be the one that is wrong where known values contradict each other: one
 *  that cannot be read, or one too many. Nothing that is still to set or to load can end a contradiction. */
export const isContradicted = (sheet: Failed): boolean =>
  sheet.some(
    ({ cause: c }) =>
      (c.kind === 'not-read' && !c.data.device) ||
      (c.kind === 'not-determined' && !!c.data.structure?.some((f) => f.why === 'many')),
  );

/** The items of a circuit that prove something about it (isProof). `sheet` has the failed items of the sheet as
 *  it is written, because a proof can rest on a statement that is not right yet. */
function provedOf(failed: Failed, sheet: Failed): Failed {
  const ofKnown = isContradicted(sheet) ? [] : failed.filter((f) => isImpossible(f.cause));
  if (ofKnown.length) return ofKnown;
  // A search rests on the whole sheet, its wiring among it.
  const isDetermined = !sheet.some(
    (f) => f.cause.kind === 'not-read' || f.cause.kind === 'not-determined',
  );
  return isDetermined ? failed.filter((f) => isProof(f.cause)) : [];
}

/** Whether a proof holds only with a value that the sheet requires, only with each transistor in its region, or only
 *  with an input in its limit. The circuit can have an operating point without that. */
const isOfAsked = ({ cause: c }: { cause: Cause }): boolean =>
  heldIn(c).length > 0 ||
  (c.kind === 'no-solution' && (!!inRegionsOf(c.data) || isInLimit(c.data))) ||
  (c.kind === 'no-point' &&
    (!!inRegionsOf(c.data) || c.data.members.some(({ range }) => !!range?.wiring?.limit)));

/** Whether a failed item proves that a circuit has no operating point at all. */
export const provesNoPoint = (f: { cause: Cause }): boolean => isProof(f.cause) && !isOfAsked(f);

/** Rule 2, for the proofs of one circuit. */
const noPointBy = (proved: Failed): Verdict | undefined => {
  const none = proved.filter(provesNoPoint);
  return none.length ? { verdict: 'no-operating-point', failed: none } : undefined;
};

/** Rule 2. */
const noPointRule: VerdictRule = (_items, failed) => noPointBy(provedOf(failed, failed));

/** Whether a miss still waits for its comparison with the error of the table. A limit without a value reads no
 *  table, and a proof was compared where it was made. */
const isNotCompared = (c: Cause): boolean =>
  c.kind === 'fails' ? !c.data.tableError : isFoundOutside(c) && !c.data.tableError;

/** Rule 3. */
const missesRule: VerdictRule = (_items, failed) => {
  const ofRequired = new Set(provedOf(failed, failed).filter(isOfAsked));
  const isLimit = (c: Cause): boolean => c.kind === 'outside-range' && !isContradicted(failed);
  const misses = failed.filter(
    (f) =>
      ofRequired.has(f) ||
      ((f.cause.kind === 'fails' || isMeasured(f.cause) || isLimit(f.cause)) &&
        !isWithinTableError(f.cause)),
  );
  return misses.length
    ? {
        verdict: 'non-compliant',
        failed: misses,
        ...(misses.every((f) => isNotCompared(f.cause)) ? { notCompared: true as const } : {}),
      }
    : undefined;
};

/** Rule 4. */
const okRule: VerdictRule = (items, failed) =>
  failed.length === 0 && items.every((i) => i.status !== 'withheld')
    ? {
        verdict: 'compliant',
        failed: [],
        ...(items.some(isToCompare) ? { notCompared: true as const } : {}),
      }
    : undefined;

/** Rule 5. */
const borderlineRule: VerdictRule = (items, failed) => {
  const isAmong = (o: ItemRef): boolean =>
    failed.some(
      (f) => f.kind === o.kind && f.name === o.name && f.path.join('.') === o.path.join('.'),
    );
  return failed.length &&
    failed.every((f) => isWithinTableError(f.cause)) &&
    items.every((i) => i.status !== 'withheld' || i.on.every((o) => !o.frame && isAmong(o)))
    ? {
        verdict: 'borderline',
        failed,
        ...(items.some(isToJudgeBeside) && items.some(isOpenBeside)
          ? { notCompared: true as const }
          : {}),
      }
    : undefined;
};

/** Rule 6. The full circuit decides where it has a design, and the rules before this one read its proofs. A
 *  node voltage can follow from the statements without a search, and a transistor outside its table is then
 *  what stops the full circuit. */
const simplifiedRule: VerdictRule = (_items, failed, simplified) => {
  const isUnfound = failed.some(
    ({ kind, cause }) =>
      cause.kind === 'outside-table' || (kind === 'search' && !isFoundOutside(cause)),
  );
  const proved = isUnfound ? provedOf(simplified, failed) : [];
  if (!proved.length) return undefined;
  const by: Verdict = noPointBy(proved) ?? { verdict: 'non-compliant', failed: proved };
  return { ...by, circuit: 'simplified' };
};

/** The rules in the order they apply. Rule 7, undetermined, is what none of them decides. */
const VERDICT_RULES: readonly VerdictRule[] = [
  otherDesignRule,
  noPointRule,
  missesRule,
  okRule,
  borderlineRule,
  simplifiedRule,
];

/**
 * The sheet item of a range end's own list where the end's own entry is not well formed: the item
 * of kind sheet with no path, wherever it is in the list, failed with a finding of validation, or
 * with a `set` expression that does not parse (cannot-evaluate, `syntax`, with `rangeEnd`), the one
 * case where the evaluation's more specific cause replaces validation's. Undefined where the entry
 * is well formed: a `set` that gives no number at this design is the end's own business, as when it
 * reads a device beyond its table.
 */
export function endEntryNotWellFormed(
  items: readonly Item[] | undefined,
): (Item & { status: 'failed' }) | undefined {
  for (const i of items ?? []) {
    if (i.kind !== 'sheet' || i.path.length || i.status !== 'failed') continue;
    const c = i.cause;
    const validated =
      (c.kind === 'not-read' || c.kind === 'not-determined') && c.data.stage === 'validation';
    const syntax =
      c.kind === 'cannot-evaluate' && c.data.why === 'syntax' && c.data.rangeEnd !== undefined;
    if (validated || syntax) return i;
  }
  return undefined;
}

/** A point where one design is checked. */
export interface PointChecked<P> {
  readonly at: P;
  /** Absent where the engine did not calculate the point. */
  readonly verdict?: Compared & { readonly verdict: DesignVerdict };
}

/**
 * The verdict of a design over every point where it is checked. `own` is the one of `points` that the others stand
 * around: the design point of a sheet or a block, and the centre of a condition with its range ends. It is absent
 * where `points` does not have it. The first line that applies decides:
 *  1. `own` has no operating point: no operating point.
 *  2. A point is non-compliant, or another point has no operating point: non-compliant.
 *  3. A point is undetermined, or the engine did not calculate it: undetermined.
 *  4. A point is borderline: borderline.
 *  5. Otherwise: compliant.
 * Absent where the engine calculated no point.
 */
export function verdictOver<P>(
  points: readonly PointChecked<P>[],
  own: PointChecked<P> | undefined,
): VerdictOver<P> | undefined {
  if (!points.some((p) => p.verdict)) return undefined;
  const wordOf = (p: PointChecked<P>): DesignVerdict => {
    const word = p.verdict?.verdict ?? 'undetermined';
    return word === 'no-operating-point' && p !== own ? 'non-compliant' : word;
  };
  for (const verdict of DECIDING) {
    const by = points.filter((p) => wordOf(p) === verdict);
    if (!by.length) continue;
    return {
      verdict,
      decidedBy: by.map((p) => p.at),
      ...(by.every((p) => p.verdict?.notCompared) ? { notCompared: true as const } : {}),
    };
  }
  return {
    verdict: 'compliant',
    decidedBy: [],
    ...(points.some((p) => p.verdict?.notCompared) ? { notCompared: true as const } : {}),
  };
}

/** The verdicts from the worst one to the best one. Over the points of one design, the first one that any point has
 *  decides. Over several designs, it is the last one that any design has (bestFit). */
export const DECIDING = [
  'no-operating-point',
  'non-compliant',
  'undetermined',
  'borderline',
] as const;

/** The place of a verdict from the best one, `compliant`, to the worst one. */
export const rankOf = (verdict: DesignVerdict): number =>
  verdict === 'compliant' ? 0 : DECIDING.length - DECIDING.indexOf(verdict);

/** A design that was calculated for the question about a topology: with its targets and ranges, the numbers that
 *  it holds, and its conditions. */
export interface TriedDesign {
  /** Its verdict over every point that is checked (verdictOver). Absent where it has none. */
  readonly verdict?: DesignVerdict;
  /** Whether each choice that can change lies in its range. */
  readonly isInRanges: boolean;
}

/**
 * The verdict of a topology from the designs that were tried. The best verdict of a design in the ranges decides
 * (rankOf):
 *  1. Compliant: feasible.
 *  2. Borderline: borderline.
 *  3. Otherwise: undetermined, because a design that fails says nothing about the other ones.
 */
export function topologyVerdict(tried: readonly TriedDesign[]): TopologyVerdict {
  const best = Math.min(
    ...tried.flatMap(({ isInRanges, verdict }) => (isInRanges && verdict ? [rankOf(verdict)] : [])),
  );
  if (best === rankOf('compliant')) return 'feasible';
  return best === rankOf('borderline') ? 'borderline' : 'undetermined';
}
