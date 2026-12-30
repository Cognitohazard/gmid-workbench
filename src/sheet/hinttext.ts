// The words of the hints about a design: a node that only output resistances hold, a required voltage that has moved
// at another condition, typed values that fix the design only weakly, and what moves an input towards its limit. A screen and a script show the same
// words. Pure; zero DOM.

import { nodeVoltageName } from '../expr';
import { CURRENT_ERROR, type NodeMoves } from '../smallsignal/moves';
import { capitalized, nm, quantityText, t, type Line } from './describe';
import type { LooseNode, MovedNode } from './loose';
import type { InputMove, InputMoves } from './limithint';
import { TYPED_ERROR, type TypedMove, type WeakValue } from './weak';

/** A hint in three parts. The number in the middle can open the list of everything that moves the value. */
export interface Hint {
  readonly before: Line;
  readonly number: string;
  readonly after: Line;
}

/** A hint as one line. */
export const lineOfHint = ({ before, number, after }: Hint): Line => t`${before}${number}${after}`;

/** An error in a current as a hint writes it: "0.2 %". */
export const errorShareText = (part: number): string =>
  `${quantityText(part * 100, undefined, 1)} %`;

/** How far a voltage moves either way. */
export const moveText = (by: number): string => `± ${quantityText(Math.abs(by), 'V', 2)}`;

const currentOf = (device: string): Line => [nm(`${device}.id`)];

/** Lines joined as a choice reads: "a, b or c". */
const orLines = (lines: readonly Line[]): Line =>
  lines.reduce((all, line, i) => t`${all}${i === lines.length - 1 ? ' or ' : ', '}${line}`);

/** What such a node lacks. */
export const looseNodeText = (node: string): Line =>
  t`Only output resistances hold ${nm(nodeVoltageName(node))}.`;

/** The hint at a node that only output resistances hold: how far it moves, or where a transistor leaves saturation
 *  first, at which error. */
export function looseText({ leaves }: LooseNode, { moves: [most] }: NodeMoves): Hint {
  if (leaves)
    return {
      before: [],
      number: errorShareText(leaves.error),
      after: t` of ${currentOf(most.device)} takes ${nm(leaves.device)} out of saturation.`,
    };
  return {
    before: t`${errorShareText(CURRENT_ERROR)} of ${currentOf(most.device)} moves it `,
    number: moveText(most.by),
    after: t`.`,
  };
}

/** The hint at a required voltage that has moved. `where` says at which condition or range end, such as "at ff". */
export const movedText = ({ node, from, to }: MovedNode, where: string): Line =>
  t`${nm(nodeVoltageName(node))} is ${quantityText(to, 'V', 4)} ${where}, not ${quantityText(from, 'V', 4)}.`;

/** Above these, the straight line says little about how far a value really moves [V], and as a ratio. */
const MOST_VOLTAGE = 0.1;
const MOST_RATIO = 2;

/** How far a typed value moves a node or a width that it fixes only weakly. */
export function weakMoveText({ of }: Pick<WeakValue, 'of'>, { by }: TypedMove): string {
  if ('node' in of)
    return Math.abs(by) > MOST_VOLTAGE
      ? `more than ${quantityText(MOST_VOLTAGE, 'V')}`
      : moveText(by);
  const ratio = Math.exp(Math.abs(by));
  return ratio > MOST_RATIO
    ? `more than ${MOST_RATIO} times`
    : `${quantityText(ratio, undefined, 2)} times`;
}

/** The hint at a node or a width that the typed values fix only weakly. */
export function weakText(weak: WeakValue): Hint {
  const [most] = weak.moves;
  const isFar = Math.abs(most.by) > MOST_VOLTAGE;
  const what = 'node' in weak.of ? `moves it ${isFar ? 'by ' : ''}` : 'changes W ';
  return {
    before: t`${errorShareText(TYPED_ERROR)} of ${nm(most.typed)} ${what}`,
    number: weakMoveText(weak, most),
    after: t`.`,
  };
}

/** The most typed values that the advice names. */
export const MOST_NAMED = 3;

/** The advice at such a value: to type it in place of one of the others. `open` are the typed values that can give way
 *  to it, and there is no advice without one. */
export function weakAdvice(
  { of }: Pick<WeakValue, 'of'>,
  open: readonly string[],
): Line | undefined {
  const names = open.slice(0, MOST_NAMED).map((name): Line => [nm(name)]);
  if (!names.length) return undefined;
  const loose = 'node' in of ? nm(nodeVoltageName(of.node)) : 'W';
  return t`Type ${loose} in place of ${orLines(names)}.`;
}

/** The words for the quantities of a transistor in a hint. */
const SYMBOLS: Readonly<Record<string, string>> = { gm_id: 'gm/ID', id_w: 'I_D/W', vstar: 'V*' };

/** A change of a typed value: "a lower V(x)" or "a larger W of M2". */
function changeText({ typed, isLarger, isSize }: InputMove): Line {
  const how = isSize ? (isLarger ? 'larger' : 'smaller') : isLarger ? 'higher' : 'lower';
  const [, of, quantity] = /^(.+)\.(\w+)$/.exec(typed) ?? [];
  return of === undefined
    ? t`a ${how} ${nm(typed)}`
    : t`a ${how} ${SYMBOLS[quantity] ?? quantity} of ${nm(of)}`;
}

/** The hint at an input that misses its limit: "A lower V(x) or a larger W of M2 lowers it." */
export const limitText = ({ isAbove, by }: InputMoves): Line =>
  capitalized(t`${orLines(by.map(changeText))} ${isAbove ? 'lowers' : 'raises'} it.`);
