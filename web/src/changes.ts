// How a result moves with a choice and why, as the Sensitivity tab writes it. A choice rises by 1 %. A length rises to
// the next one that its tables store, so its changes are of another size, and the lengths stand in a group of
// their own.

import {
  lengthText,
  UNIT_SPACE,
  type MovedValue,
  type NextLength,
  type ReasonPart,
  type SheetReason,
  type SheetSensitivityCheck,
} from '@gmid/mostab-core';
import { END_WORDS } from './choicerange';
import { escapeHtml, isRatioZero, namesHtml, signedRatio } from './labels';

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

/** The digits after the point of a change in the list of its reason. */
const decimalsOf = (percent: number): number => (Math.abs(percent) < 10 ? 2 : 1);
/** A change in the list of its reason: "+7.62 %", and "−38.6 %" from 10 % up. */
export const percentText = (part: number, decimals = decimalsOf(100 * part)): string =>
  `${signedRatio(100 * part, decimals)}${UNIT_SPACE}%`;
/** The changes of parts that match, in one unit. They can differ in the last digit, and the text then leaves this digit
 *  out. Where they differ by more, it has the lowest and the highest: "+1.04 to +1.32 %". */
function together(changes: readonly number[], unit: string): string {
  const [lowest, highest] = [Math.min(...changes), Math.max(...changes)];
  const [from, to] = [lowest, highest].map((x) => signedRatio(x, decimalsOf(x)));
  const shorter = decimalsOf(highest) - 1;
  const [short, other] = [lowest, highest].map((x) => signedRatio(x, shorter));
  const isShort = !isRatioZero(lowest, shorter) && short === other;
  const text = from === to ? from : isShort ? short : `${from} to ${to}`;
  return `${text}${UNIT_SPACE}${unit}`;
}
/** Some changes, as parts of the values that they are of. */
export const percentsText = (parts: readonly number[]): string =>
  together(
    parts.map((x) => 100 * x),
    '%',
  );
/** Some changes of voltages: "−2.22 mV". A percent of a voltage would follow from the node that it is measured to. */
export function voltsText(changes: readonly number[]): string {
  const isSmall = changes.every((x) => Math.abs(x) < 1e-3);
  const [perVolt, unit] = isSmall ? [1e6, 'µV'] : [1e3, 'mV'];
  return together(
    changes.map((x) => x * perVolt),
    unit,
  );
}
/** How far each quantity of a part moves, as its row gives it: in volts for a voltage, and else as a part of its value. */
export const changesOf = (of: readonly MovedValue[]): readonly number[] =>
  of.map(({ value, change }) => (inVolts(of) ? change : change / value));
export const inVolts = (of: readonly MovedValue[]): boolean => of.every(({ unit }) => unit === 'V');
/** How much a part is of a sum: "18 %". */
export const shareText = (part: number): string =>
  `${part < 0.01 ? '< 1' : Math.round(100 * part)}${UNIT_SPACE}%`;

/** What a change comes down to, as a sentence. Undefined where none of the three fits (ReasonInShort). `choice` is the
 *  choice in the words of the tab, and `inText` is the result inside a sentence. */
export function inShortHtml(
  { inShort, result, choice }: SheetReason,
  words: { readonly choice: string; readonly resultHtml: string; readonly inTextHtml: string },
): string | undefined {
  if (!inShort) return undefined;
  if (inShort.kind === 'against') {
    const { more, less } = inShort;
    const [a, b] = [more, less].map(higherHtml);
    if (!a || !b) return undefined;
    const [does, undoes] =
      more.moves / result.value > 0 ? ['raises', 'lowers'] : ['lowers', 'raises'];
    const almost = Math.abs(less.moves / more.moves) > 0.99 ? '' : 'almost ';
    return `A ${a} ${does} ${words.inTextHtml}, but a ${b} ${undoes} it ${almost}as much.`;
  }
  const { of, share } = inShort.part;
  if (!share) return undefined;
  const [first] = of;
  const name = namesHtml(of.map((x) => x.name));
  const part = `${shareText(share.of)} of the sum in ${share.in === undefined ? words.resultHtml : namesHtml([share.in])}`;
  if (of.length === 1 && first.name === choice.name) return `${name} is ${part}.`;
  if (share.of < 0.5) return `${escapeHtml(words.choice)} moves only ${name}, which is ${part}.`;
  const change = first.change / first.value;
  const by = percentText(Math.abs(change)).slice(1);
  return `${name} ${change > 0 ? 'rises' : 'falls'} ${by}, and it is ${part}.`;
}

/** "higher gm of in, inr", or undefined where not all quantities of the part move in one direction. */
function higherHtml({ of }: ReasonPart): string | undefined {
  const changes = changesOf(of);
  const names = namesHtml(of.map(({ name }) => name));
  if (changes.every((x) => x > 0)) return `higher ${names}`;
  return changes.every((x) => x < 0) ? `lower ${names}` : undefined;
}
