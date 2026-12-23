// How a verdict looks on screen: one class and one glyph for each verdict, so the four verdicts
// (and a value that was not calculated) are told apart at a glance, also without colour. The words themselves come from the core's text module; this file holds no word.
import type { DesignVerdict, SizedVerdict } from '@gmid/mostab-core';

/** A design verdict or a sized-design verdict. */
export type AnyVerdict = DesignVerdict | SizedVerdict;

/** The look of one verdict: its CSS class, and the glyph shown before its word. */
export interface VerdictLook {
  readonly cls: string;
  readonly glyph: string;
}

/** The four looks. A sized-design verdict shares the look of the design verdict it stands beside:
 *  compliant with feasible, no operating point with infeasible (both are proved). */
export const LOOK: Readonly<Record<AnyVerdict, VerdictLook>> = {
  feasible: { cls: 'v-ok', glyph: '✓' },
  compliant: { cls: 'v-ok', glyph: '✓' },
  'non-compliant': { cls: 'v-fail', glyph: '✗' },
  infeasible: { cls: 'v-proved', glyph: '⊘' },
  'no-operating-point': { cls: 'v-proved', glyph: '⊘' },
  undetermined: { cls: 'v-open', glyph: '?' },
};

/** The look of a value or a point that was not calculated: no verdict, an em dash, dimmed. */
export const NOT_CALCULATED_LOOK = { cls: 'v-none', glyph: '—' } as const;

/** The look of a verdict, or the not-calculated look where there is none. */
export const lookOf = (v: AnyVerdict | null | undefined): { cls: string; glyph: string } =>
  v ? LOOK[v] : NOT_CALCULATED_LOOK;
