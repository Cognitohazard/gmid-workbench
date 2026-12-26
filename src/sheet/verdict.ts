// The rules that decide a verdict: that of one result from its items, that of a sized design, and that of a
// sheet from all the points that were checked. Pure; zero DOM.

import type { NetlistProblem } from '../types';
import type { StructureWhy } from './gate';
import {
  type Cause,
  type Compared,
  type DesignVerdict,
  type Item,
  type ItemRef,
  type MissedRequirement,
  OPEN_RULINGS,
  type SizedVerdict,
  type Verdict,
  type VerdictOver,
  decidesNothing,
  heldIn,
  isFoundOutside,
  isImposed,
  isOneOfSeveral,
  isWithinTableError,
  rootsFirst,
  setOf,
} from './states';

/** The items that failed, the roots first. A miss that another operating point can meet (Status.openBy) counts as
 *  the voltages that leave it open. It is left out where the list has these voltages. */
function failedItems(items: readonly Item[]): (ItemRef & { cause: Cause })[] {
  const failed = items.flatMap((i) => (i.status === 'failed' ? [i] : []));
  const isNamed = failed.some((i) => isOneOfSeveral(i.cause));
  return rootsFirst(
    failed
      .filter((i) => !i.openBy || !isNamed)
      .map(({ kind, path, name, cause, openBy }) => ({ kind, path, name, cause: openBy ?? cause })),
  );
}

/**
 * The verdict of one result, by four rules, the first that applies, after two rules ahead of them. Both
 * give undetermined, because the point evaluated is not a solution of the sheet. One is for an item that
 * the run imposed at a given value instead of solving, which the verdict names in `imposed`. The other is
 * for a node whose currents do not balance, and for a line with a mistake (isOtherDesign).
 * The six rules are:
 *  1. a search failed with "no solution (proved)", or it is proved that a choice cannot be in its range or
 *     that a current source has less than 0 V: infeasible (at a checked point, no operating point);
 *  2. a critical requirement or a physical limit failed with "fails", by more than the error of the table or
 *     not compared with it: non-compliant;
 *  3. every item is ok: feasible (at a checked point, compliant); a sheet with no device and no
 *     search reads OPEN_RULINGS.equationOnly;
 *  4. every failed item misses by less than the error of the table (isWithinTableError), and nothing else is
 *     withheld than what waits for them: borderline;
 *  5. a search found nothing, or a transistor is outside its table, and the simplified circuit that the
 *     sheet declares is proved to have no design (`simplified`, the items of that circuit): infeasible, and
 *     the verdict names the circuit;
 *  6. otherwise: undetermined, with each other failed item and its cause.
 * A part that is not supported fails, so the verdict is undetermined where rules 1 and 2 decide
 * nothing. Those two read only numbers that do not follow from the part.
 * No rule reads an item that decides nothing (decidesNothing): an advisory requirement that fails or
 * gives no number, or an equation that only such requirements read. The verdict lists those
 * requirements in `missed` and `notCalculated`. A miss that another operating point can meet (Status.openBy)
 * leaves the verdict to the other items, and it is never ok.
 * Rule 2 before rule 3 is three-valued logic: one requirement that fails decides, whatever else is
 * not known. The sheet is an item, so a sheet that was not read cannot reach rule 3. Withheld items
 * follow from failed ones, which the list already holds.
 */
export function verdictOf(
  items: readonly Item[],
  unread: ReadonlySet<string> = NONE,
  simplified: readonly Item[] = [],
): Verdict {
  const counted = items.filter((i) => !decidesNothing(i) && !onlyNotCalculated(i, unread));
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

const NONE: ReadonlySet<string> = new Set();

/** Whether an item only shows as not calculated and decides nothing (OPEN_RULINGS.unreadValue): a
 *  value of the sheet's own that is not ok and that no requirement and no output reads (`unread`,
 *  see unreadValues). Never, until that is ruled. */
const onlyNotCalculated = (i: Item, unread: ReadonlySet<string>): boolean =>
  OPEN_RULINGS.unreadValue === 'not-calculated' &&
  i.kind === 'value' &&
  i.path.length === 0 &&
  i.status !== 'ok' &&
  unread.has(i.name);

type Failed = (ItemRef & { cause: Cause })[];
type VerdictRule = (
  items: readonly Item[],
  failed: Failed,
  /** The failed items of the simplified circuit. */
  simplified: Failed,
) => Verdict | undefined;

/** A solved param imposed instead of solved: the point evaluated is not a solution of the sheet. */
const imposedRule: VerdictRule = (items, failed) => {
  const held = items.filter(isImposed).map((i) => ({ kind: i.kind, path: i.path, name: i.name }));
  return held.length ? { verdict: 'undetermined', failed, imposed: held } : undefined;
};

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

/** The values are not those of the design, so a requirement that fails on them says nothing about it. */
const otherDesignRule: VerdictRule = (_items, failed) => {
  const off = failed.filter((f) => isOtherDesign(f.cause));
  return off.length ? { verdict: 'undetermined', failed: off } : undefined;
};

/** Whether known values alone prove that a circuit has no design: a value cannot be in its range, or a
 *  current source would have less than 0 V. */
const isProofOfKnown = (c: Cause): boolean =>
  (c.kind === 'outside-range' && c.data.proved !== undefined) ||
  (c.kind === 'fails' && !!c.data.currentSource?.proved);

/** Whether a cause proves that a circuit has no design. A search with the others of its set held where they
 *  stood says nothing about the set, even proved. */
export const isProof = (c: Cause): boolean =>
  isProofOfKnown(c) ||
  (c.kind === 'no-solution' && !setOf(c)) ||
  (c.kind === 'no-point' && !!c.data.direction?.shown);

/** A proof about the simplified circuit, marked as one. A search says it already (SearchData.circuit). */
export const ofSimplified = (c: Cause): Cause => {
  const circuit = 'simplified';
  if (c.kind === 'outside-range') return { ...c, data: { ...c.data, circuit } };
  return c.kind === 'fails' ? { ...c, data: { ...c.data, circuit } } : c;
};

/** The items of a circuit that prove that it has no design. `sheet` has the failed items of the sheet as it is
 *  written, because a proof can rest on a statement that is not right yet. */
function provedOf(failed: Failed, sheet: Failed): Failed {
  // Nothing that is still to set or to load can bring a value back into its range, or give a current source
  // the voltage that known values take from it. One statement too many can be the one that does this.
  const isContradicted = sheet.some(
    ({ cause: c }) =>
      (c.kind === 'not-read' && !c.data.device) ||
      (c.kind === 'not-determined' && !!c.data.structure?.some((f) => f.why === 'many')),
  );
  const ofKnown = isContradicted ? [] : failed.filter((f) => isProofOfKnown(f.cause));
  if (ofKnown.length) return ofKnown;
  // A search rests on the whole sheet, its wiring among it.
  const isDetermined = !sheet.some(
    (f) => f.cause.kind === 'not-read' || f.cause.kind === 'not-determined',
  );
  return isDetermined ? failed.filter((f) => isProof(f.cause)) : [];
}

/** Rule 1. */
const provedRule: VerdictRule = (_items, failed) => {
  const proved = provedOf(failed, failed);
  return proved.length ? { verdict: 'infeasible', failed: proved } : undefined;
};

/** Rule 2. */
const failsRule: VerdictRule = (_items, failed) => {
  const fails = failed.filter((f) => f.cause.kind === 'fails' && !isWithinTableError(f.cause));
  if (!fails.length) return undefined;
  const isCompared = fails.some((f) => f.cause.kind === 'fails' && f.cause.data.tableError);
  return {
    verdict: 'non-compliant',
    failed: fails,
    ...(isCompared ? {} : { notCompared: true as const }),
  };
};

/** Rule 3. */
const okRule: VerdictRule = (items, failed) =>
  failed.length === 0 && items.every((i) => i.status !== 'withheld')
    ? {
        verdict: items.some((i) => i.kind === 'device' || i.kind === 'search')
          ? 'feasible'
          : OPEN_RULINGS.equationOnly,
        failed: [],
      }
    : undefined;

/** Rule 4. */
const borderlineRule: VerdictRule = (items, failed) => {
  const isAmong = (o: ItemRef): boolean =>
    failed.some(
      (f) => f.kind === o.kind && f.name === o.name && f.path.join('.') === o.path.join('.'),
    );
  return failed.length &&
    failed.every((f) => isWithinTableError(f.cause)) &&
    items.every((i) => i.status !== 'withheld' || i.on.every((o) => !o.frame && isAmong(o)))
    ? { verdict: 'borderline', failed }
    : undefined;
};

/** Rule 5. The full circuit decides where it has a design, and the rules before this one read its proofs. A
 *  node voltage can follow from the statements without a search, and a transistor outside its table is then
 *  what stops the full circuit. */
const simplifiedRule: VerdictRule = (_items, failed, simplified) => {
  const isUnfound = failed.some(
    ({ kind, cause }) =>
      cause.kind === 'outside-table' || (kind === 'search' && !isFoundOutside(cause)),
  );
  const proved = isUnfound ? provedOf(simplified, failed) : [];
  return proved.length
    ? { verdict: 'infeasible', failed: proved, circuit: 'simplified' }
    : undefined;
};

/** The rules in the order they apply; rule 6, undetermined, is what none of them decides. The
 *  imposed rule comes first: whether an imposed value or a failing hard requirement decides first is an
 *  open ruling, and this order is the one line that holds it. */
const VERDICT_RULES: readonly VerdictRule[] = [
  imposedRule,
  otherDesignRule,
  provedRule,
  failsRule,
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

/** A verdict in the words of one point. */
export function atPoint(v: Verdict): Verdict<SizedVerdict> {
  const word: Record<DesignVerdict, SizedVerdict> = {
    infeasible: 'no-operating-point',
    'non-compliant': 'non-compliant',
    feasible: 'compliant',
    borderline: 'borderline',
    undetermined: 'undetermined',
  };
  return { ...v, verdict: word[v.verdict] };
}

/** The verdict of a checked point: verdictOf, in the words of one point. A circuit that cannot hold a required
 *  voltage can have an operating point without it, so it is non-compliant. */
export function sizedVerdictOf(
  items: readonly Item[],
  unread: ReadonlySet<string> = NONE,
): Verdict<SizedVerdict> {
  const v = atPoint(verdictOf(items, unread));
  const isNotHeld =
    v.verdict === 'no-operating-point' && v.failed.every((f) => heldIn(f.cause).length);
  return isNotHeld ? { ...v, verdict: 'non-compliant' } : v;
}

/** A point where one design is checked. */
export interface PointChecked<P> {
  readonly at: P;
  /** The design is sized here, so a proof that this point has no operating point is a proof that no
   *  design exists. At every other point only the sizes of one design were checked. */
  readonly sized?: boolean;
  /** Absent where the engine did not calculate the point. */
  readonly verdict?: Compared & { readonly verdict: SizedVerdict };
}

/** The verdicts of a point that decide over several points, the first that any point has. */
const DECIDING = ['non-compliant', 'no-operating-point', 'undetermined', 'borderline'] as const;

/**
 * The worst of several points of one design, in the words of one point (DECIDING). A point that the
 * engine did not calculate counts as undetermined, because nothing shows that the design complies
 * there. Absent where the engine calculated none of them.
 */
export function worstOf<P>(
  points: readonly PointChecked<P>[],
): VerdictOver<SizedVerdict, P> | undefined {
  if (!points.some((p) => p.verdict)) return undefined;
  for (const verdict of DECIDING) {
    const by = points.filter((p) => (p.verdict?.verdict ?? 'undetermined') === verdict);
    if (!by.length) continue;
    // A point where the engine proved that there is no operating point decides as much.
    const isOpen =
      by.every((p) => p.verdict?.notCompared) &&
      !points.some((p) => p.verdict?.verdict === 'no-operating-point');
    return {
      verdict,
      decidedBy: by.map((p) => p.at),
      ...(isOpen ? { notCompared: true as const } : {}),
    };
  }
  return { verdict: 'compliant', decidedBy: [] };
}

/**
 * The verdict of a sheet over every point where it is checked: the design point, each range end and
 * each other condition. The first line that applies decides:
 *  1. the engine proved at the point where the design is sized that no design exists: infeasible;
 *  2. a critical requirement fails at any point: non-compliant;
 *  3. the engine proved that the sized design has no operating point at a point: non-compliant,
 *     because a design with other sizes can have one there;
 *  4. a point is undetermined, or the engine did not calculate it: undetermined;
 *  5. a point is borderline: borderline;
 *  6. otherwise: feasible.
 * Absent where the engine calculated no point.
 */
export function sheetVerdictOf<P>(
  points: readonly PointChecked<P>[],
): VerdictOver<DesignVerdict, P> | undefined {
  const none = points.filter((p) => p.sized && p.verdict?.verdict === 'no-operating-point');
  if (none.length) return { verdict: 'infeasible', decidedBy: none.map((p) => p.at) };
  const worst = worstOf(points);
  const word: Record<SizedVerdict, DesignVerdict> = {
    'non-compliant': 'non-compliant',
    'no-operating-point': 'non-compliant',
    undetermined: 'undetermined',
    borderline: 'borderline',
    compliant: 'feasible',
  };
  return worst && { ...worst, verdict: word[worst.verdict] };
}
