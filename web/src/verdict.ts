// How a verdict looks on screen: one class and one glyph for each verdict, so the five verdicts
// (and a value that was not calculated) are told apart at a glance, also without colour. The words come from
// the core's text module, and only `calculating` is a word of the app.
import {
  VERDICT_WORDS,
  type CheckStatus,
  type Compared,
  type CompliancePoint,
  type DesignVerdict,
  type TopologyVerdict,
} from '@gmid/mostab-core';

/** What stands in the place of a verdict: a verdict that is still compared with the error of the table reads
 *  as calculating, because it can change. */
export type ShownVerdict = DesignVerdict | 'calculating' | 'not-calculated';

/** What stands in the place of the verdict of a topology. */
export type ShownTopology = TopologyVerdict | 'calculating' | 'not-calculated';

/** What a verdict shows. */
export const shownAs = (
  v: (Compared & { readonly verdict: DesignVerdict }) | null | undefined,
): ShownVerdict => (!v ? 'not-calculated' : v.notCompared ? 'calculating' : v.verdict);

/** The word of a verdict. */
export const wordOf = (v: ShownVerdict | ShownTopology): string =>
  v === 'calculating' ? v : VERDICT_WORDS[v];

/** The look of one verdict. */
export interface VerdictLook {
  /** The class of its badge. */
  readonly cls: string;
  /** The glyph shown before its word. */
  readonly glyph: string;
  /** The status colour of its word, or of its glyph in a text: one of the classes of a status glyph. A
   *  proof has no colour, so its word is in ink. */
  readonly word: string;
  /** The class of a corner's row in the table of conditions. */
  readonly row: 'ok' | 'no' | 'near' | 'skip';
}

/** The mark of a miss that is smaller than the error of the table. */
export const NEAR_MISS = '◐';

/** The mark of a check: its status, or a miss that is smaller than its table error. */
export type CheckMark = CheckStatus | 'borderline';

/** The mark of a check whose margin is smaller than its table error (`isWithin`), or larger. The table can't
 *  decide the first, whether it passes or fails. */
export function checkMark(status: CheckStatus, isWithin: boolean): CheckMark {
  if (!isWithin) return status;
  return status === 'fail' ? 'borderline' : status === 'pass' ? 'amber' : status;
}

/** The look of each verdict of a design and of a topology. */
export const LOOK: Readonly<Record<DesignVerdict | TopologyVerdict, VerdictLook>> = {
  compliant: { cls: 'v-ok', glyph: '✓', word: 'ok', row: 'ok' },
  'non-compliant': { cls: 'v-fail', glyph: '✗', word: 'fail', row: 'no' },
  'no-operating-point': { cls: 'v-proved', glyph: '⊘', word: 'proved', row: 'no' },
  borderline: { cls: 'v-near', glyph: NEAR_MISS, word: 'near', row: 'near' },
  undetermined: { cls: 'v-open', glyph: '?', word: 'und', row: 'skip' },
  feasible: { cls: 'v-ok', glyph: '✓', word: 'ok', row: 'ok' },
  infeasible: { cls: 'v-fail', glyph: '✗', word: 'fail', row: 'no' },
};

/** The look of a value or a point that was not calculated, or not yet: no verdict, an em dash, dimmed. */
export const NOT_CALCULATED_LOOK: VerdictLook = {
  cls: 'v-none',
  glyph: '—',
  word: 'no',
  row: 'skip',
};

/** The look of a verdict, or the not-calculated look where there is none. */
export const lookOf = (v: ShownVerdict | ShownTopology | null | undefined): VerdictLook =>
  !v || v === 'calculating' || v === 'not-calculated' ? NOT_CALCULATED_LOOK : LOOK[v];

/** One checked point of a run. A miss counts as one before it is compared with its table error. */
type Point = Pick<CompliancePoint, 'verdict'>;
export const passes = ({ verdict }: Point): boolean => verdict?.verdict === 'compliant';
export const fails = ({ verdict }: Point): boolean =>
  verdict?.verdict === 'non-compliant' || verdict?.verdict === 'no-operating-point';
/** Whether a point misses by less than the table error. */
export const isNear = ({ verdict }: Point): boolean => verdict?.verdict === 'borderline';
export const misses = (pt: Point): boolean => fails(pt) || isNear(pt);
/** Whether the engine has no answer at a point: undetermined, or not calculated. */
export const noAnswer = ({ verdict }: Point): boolean =>
  !verdict || verdict.verdict === 'undetermined';
/** The verdict of a point in words. */
export const pointWord = (pt: Point): string => wordOf(shownAs(pt.verdict));
