// How a verdict looks on screen: one class and one glyph for each verdict, so the five verdicts
// (and a value that was not calculated) are told apart at a glance, also without colour. The words come from
// the core's text module, and only `calculating` is a word of the app.
import {
  VERDICT_WORDS,
  type CheckStatus,
  type Compared,
  type DesignVerdict,
  type SizedVerdict,
} from '@gmid/mostab-core';

/** A design verdict or a sized-design verdict. */
export type AnyVerdict = DesignVerdict | SizedVerdict;

/** What stands in the place of a verdict: a verdict that is still compared with the error of the table reads
 *  as calculating, because it can change. */
export type ShownVerdict = AnyVerdict | 'calculating' | 'not-calculated';

/** What a verdict shows. */
export const shownAs = (
  v: (Compared & { readonly verdict: AnyVerdict }) | null | undefined,
): ShownVerdict => (!v ? 'not-calculated' : v.notCompared ? 'calculating' : v.verdict);

/** The word of a verdict. */
export const wordOf = (v: ShownVerdict): string => (v === 'calculating' ? v : VERDICT_WORDS[v]);

/** The look of one verdict: its CSS class, and the glyph shown before its word. */
export interface VerdictLook {
  readonly cls: string;
  readonly glyph: string;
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

/** The five looks. A sized-design verdict shares the look of the design verdict it stands beside:
 *  compliant with feasible, no operating point with infeasible (both are proved). */
export const LOOK: Readonly<Record<AnyVerdict, VerdictLook>> = {
  feasible: { cls: 'v-ok', glyph: '✓' },
  compliant: { cls: 'v-ok', glyph: '✓' },
  'non-compliant': { cls: 'v-fail', glyph: '✗' },
  infeasible: { cls: 'v-proved', glyph: '⊘' },
  'no-operating-point': { cls: 'v-proved', glyph: '⊘' },
  borderline: { cls: 'v-near', glyph: NEAR_MISS },
  undetermined: { cls: 'v-open', glyph: '?' },
};

/** The look of a value or a point that was not calculated, or not yet: no verdict, an em dash, dimmed. */
export const NOT_CALCULATED_LOOK = { cls: 'v-none', glyph: '—' } as const;

/** The look of a verdict, or the not-calculated look where there is none. */
export const lookOf = (v: ShownVerdict | null | undefined): { cls: string; glyph: string } =>
  !v || v === 'calculating' || v === 'not-calculated' ? NOT_CALCULATED_LOOK : LOOK[v];

const WORD_CLASS: Readonly<Record<string, string>> = {
  'v-ok': 'ok',
  'v-fail': 'fail',
  'v-proved': 'fail',
  'v-near': 'near',
  'v-open': 'und',
  'v-none': 'no',
};

/** The status colour of a verdict as a word or as a glyph in a text: one of the classes of a status glyph. */
export const wordClass = (v: ShownVerdict | undefined): string => WORD_CLASS[lookOf(v).cls];
