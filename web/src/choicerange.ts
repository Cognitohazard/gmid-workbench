// The feasible range of a choice in words: the limit on each side of it, and what a reader who does not
// see the bar hears.

import { WITHHELD_NAME, type FeasibleRange, type Limit } from '@gmid/mostab-core';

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

/** The bar of a choice as a sentence. `text` is the range as the screen writes it, if there is one. */
export function spokenRange(
  label: string,
  text: string,
  range: FeasibleRange | undefined,
  nameOf: (l: Limit) => string,
): string {
  const { low, high } = limitsOf(range);
  return [
    label,
    text.replace(/\u00a0/g, ' ') || `range ${WITHHELD_NAME}`,
    ...(low ? [`${range?.ends ? 'from ' : ''}${nameOf(low)}`] : []),
    ...(high ? [`${range?.ends ? 'up to ' : ''}${nameOf(high)}`] : []),
  ].join(', ');
}
