// The feasible range of a choice in words: the limit on each side of it, and what a reader who does not
// see the bar hears.

import { GONE, WITHHELD_NAME, type FeasibleRange, type Limit } from '@gmid/mostab-core';

/** What an end of the range that was searched is, where no requirement ends the feasible range before it. */
export const END_WORDS = {
  range: 'end of your range',
  table: 'end of the table',
  sweep: 'end of the sweep range',
} as const;

/** The limits of a range, on the side where each one stands. */
export function limitsOf(range: FeasibleRange | undefined): { low?: Limit; high?: Limit } {
  const { ends, none } = range ?? {};
  if (ends) return { low: ends[0].by, high: ends[1].by };
  if (none?.why === 'conflict') return { low: none.far, high: none.near };
  return none && 'by' in none ? { low: none.by } : {};
}

/** How strong the mark of a value is that misses by `share` of its table error: full at the limit, half
 *  where borderline ends, and gone at twice the error. */
export const strengthOf = (share: number): number => Math.min(Math.max(1 - share / GONE, 0), 1);

/** A piece of a bar. Each place is in percent. */
export interface BarSpan {
  readonly kind: 'removed' | 'allowed' | 'open' | 'gap';
  readonly from: number;
  readonly to: number;
}

/** The pieces of a bar, where the parts `open` of what is removed were not calculated. Two pieces of one kind
 *  that touch are one. */
export function withOpen(
  spans: readonly BarSpan[],
  open: readonly (readonly [from: number, to: number])[],
): readonly BarSpan[] {
  const cut = spans.flatMap((s): BarSpan[] => {
    if (s.kind !== 'removed') return [s];
    const cuts = open.flat().filter((x) => x > s.from && x < s.to);
    const ends = [s.from, ...new Set(cuts.sort((a, b) => a - b)), s.to];
    return ends.slice(1).map((to, i) => {
      const from = ends[i];
      const isOpen = open.some(([a, b]) => a <= from && b >= to);
      return { kind: isOpen ? 'open' : 'removed', from, to };
    });
  });
  const out: BarSpan[] = [];
  for (const s of cut) {
    const last = out[out.length - 1];
    if (last?.kind === s.kind && last.to === s.from) out[out.length - 1] = { ...last, to: s.to };
    else out.push(s);
  }
  return out;
}

/** The bar of a choice as a sentence. `text` is the range as the screen writes it, if there is one, and `near`
 *  the values beside it that are borderline (nearText). */
export function spokenRange(
  label: string,
  { text, near }: { readonly text: string; readonly near: string },
  range: FeasibleRange | undefined,
  nameOf: (l: Limit) => string,
): string {
  const { low, high } = limitsOf(range);
  return [
    label,
    text.replace(/\u00a0/g, ' ') || `range ${WITHHELD_NAME}`,
    ...(near ? [`borderline ${near.replace(/\u00a0/g, ' ')}`] : []),
    ...(low ? [`${range?.ends ? 'from ' : ''}${nameOf(low)}`] : []),
    ...(high ? [`${range?.ends ? 'up to ' : ''}${nameOf(high)}`] : []),
  ].join(', ');
}
