// How a result moves with a choice, as the Sensitivity tab writes it. A choice rises by 1 %. A length rises to
// the next one that its tables store, so its changes are of another size, and the lengths stand in a group of
// their own.

import { lengthText, type NextLength, type SheetSensitivityCheck } from '@gmid/mostab-core';
import { END_WORDS } from './choicerange';
import { isRatioZero, signedRatio } from './labels';

/** The headings of the two groups. */
export const IF_RISES = {
  step: 'If this value rises 1\u00a0%',
  length: 'If L rises to the next length in the table',
} as const;

/** The choices of one kind, or their rows. */
export interface Group<T> {
  readonly kind: keyof typeof IF_RISES;
  readonly of: readonly T[];
}

/** The groups that have something in them, the lengths last. */
export const inGroups = <T>(all: readonly T[], isLength: (x: T) => boolean): Group<T>[] =>
  [
    { kind: 'step' as const, of: all.filter((x) => !isLength(x)) },
    { kind: 'length' as const, of: all.filter(isLength) },
  ].filter((g) => g.of.length);

const NO_NEXT = {
  table: 'longest in the table',
  range: END_WORDS.range,
  apart: 'longest shared length',
} as const;

/** The next length, or why there is none. */
export const nextText = (next: NextLength): string =>
  typeof next === 'number' ? lengthText(next) : NO_NEXT[next];

/** The change of a result in percent: as text, and its size, which is 0 where the text reads zero. */
export interface Change {
  readonly text: string;
  readonly size: number;
}

/** The change of a requirement or a result in the row of a choice of that kind. Undefined where it has
 *  none. */
export function changeIn(
  record: Pick<SheetSensitivityCheck, 'relPerPct' | 'changePct'> | undefined,
  kind: Group<unknown>['kind'],
): Change | undefined {
  const [value, decimals] = kind === 'step' ? [record?.relPerPct, 2] : [record?.changePct, 1];
  if (value === undefined) return undefined;
  return {
    text: signedRatio(value, decimals),
    size: isRatioZero(value, decimals) ? 0 : Math.abs(value),
  };
}
