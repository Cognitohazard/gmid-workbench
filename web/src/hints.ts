// The hints under the rows of the Design tab: that only output resistances hold a node, and that typed values fix
// a node or a width only weakly. Each says how far a small error moves the value, and what to do. A press on the
// number opens the list of everything that moves it. The sentences are those of the core.
//
// It is data, so a test reads it without a browser.

import {
  ADD_FEEDBACK,
  CURRENT_ERROR,
  errorShareText,
  lineText,
  looseNodeText,
  looseText,
  moveText,
  nodeOfName,
  nodeVoltageName,
  sheetFile,
  weakAdvice,
  weakMoveText,
  weakText,
  type Hint,
  type Line,
  type LooseNode,
  type Move,
  type NodeMoves,
  type PointTableErrors,
  type WeakValue,
} from '@gmid/mostab-core';
import { escapeHtml, nameHtml, qLabel } from './labels';
import type { SumList } from './sumlist';

/** A part of the advice. A press on a name with `typed` leaves that typed value open. */
export interface AdvicePart {
  readonly html: string;
  readonly typed?: string;
}

/** A hint as the screen shows it. Every text is safe HTML. */
export interface RowHint {
  readonly beforeHtml: string;
  readonly number: string;
  readonly afterHtml: string;
  readonly list: () => SumList;
  /** The node that needs a feedback loop. */
  readonly feedback?: string;
  /** What to type in place of what. */
  readonly inPlace?: { readonly loose: WeakValue; readonly parts: readonly AdvicePart[] };
}

/** The words of the link that opens the field of a feedback loop. The full stop stands after the link. */
export const FEEDBACK_LINK = lineText(ADD_FEEDBACK).replace(/\.$/, '');

/** Whether a typed value can be left open where another one is typed in its place. */
type CanGiveWay = (loose: WeakValue, typed: string) => boolean;

/** A transistor that moves a value by less than this part of the largest move has no row in the list. */
const LEAST_PART = 0.05;

/** The hints of a design by the name of the value that each is about, such as `V(out)` or `M1.W`. */
export function rowHints(
  { held, weak = [] }: Pick<PointTableErrors, 'held' | 'weak'>,
  canGiveWay: CanGiveWay,
): ReadonlyMap<string, RowHint> {
  const loose = (held?.loose ?? []).map((l): [string, RowHint] => [
    nodeVoltageName(l.node),
    looseHint(l, held!.nodes[l.node]),
  ]);
  return new Map([
    ...loose,
    ...weak.map((w): [string, RowHint] => [w.name, weakHint(w, canGiveWay)]),
  ]);
}

/** The name of a value as a requirement has it: I_D,M1 for the current of M1, and the name of a component for its
 *  value. Inside a block, it is "I_D of bias.M1". */
function valueHtml(name: string): string {
  if (nodeOfName(name) !== undefined) return escapeHtml(name);
  const own = name.replace(/\.value$/, '');
  return own.split('.').length > 2 ? nameHtml(own) : qLabel(sheetFile.withJoinedNames(own));
}

/** A line of the core with its names as their rows have them. The name of a transistor stays as it is written. */
const htmlOf = (line: Line, transistor?: string): string =>
  line
    .map(({ kind, text }) =>
      kind === 'text' || text === transistor ? escapeHtml(text) : valueHtml(text),
    )
    .join('');

/** The three parts of a hint. */
function partsOf({ before, number, after }: Hint, transistor?: string) {
  return {
    beforeHtml: htmlOf(before, transistor),
    number,
    afterHtml: htmlOf(after, transistor),
  };
}

function looseHint(loose: LooseNode, moves: NodeMoves): RowHint {
  const { node, leaves } = loose;
  const [most] = moves.moves;
  const voltage = valueHtml(nodeVoltageName(node));
  /** Only the transistors that count: `size` is how far one moves the node, as a part of the largest. */
  const row = (device: string, size: number, number: string): string[][] =>
    size >= LEAST_PART ? [[valueHtml(`${device}.id`), number]] : [];
  const rows = leaves
    ? leaves.errors.flatMap(({ device, error }) =>
        row(device, leaves.error / error, errorShareText(error)),
      )
    : moves.moves.flatMap(({ device, by }) => row(device, Math.abs(by / most.by), moveText(by)));
  return {
    ...partsOf(looseText(loose, moves), leaves?.device),
    list: () => ({
      nameHtml: voltage,
      // Each current can take another transistor out of saturation, so the head names none.
      wordsHtml: leaves
        ? 'the error that takes a transistor out of saturation'
        : `for ${errorShareText(CURRENT_ERROR)} of a current`,
      columns: ['name', 'number'],
      rows,
      notes: [{ html: htmlOf(looseNodeText(node)) }],
    }),
    feedback: node,
  };
}

/** The hint at a value that the typed values fix only weakly. */
export function weakHint(loose: WeakValue, canGiveWay: CanGiveWay): RowHint {
  const open = loose.isOpen
    ? loose.moves.map(({ typed }) => typed).filter((typed) => canGiveWay(loose, typed))
    : [];
  const advice = weakAdvice(loose, open);
  const parts = advice?.map((s): AdvicePart => ({
    html: s.kind === 'text' ? escapeHtml(s.text) : valueHtml(s.text),
    ...(s.kind !== 'text' && open.includes(s.text) ? { typed: s.text } : {}),
  }));
  return {
    ...partsOf(weakText(loose)),
    list: () => ({
      nameHtml: valueHtml(loose.name),
      wordsHtml: 'for 1 % of a typed value',
      columns: ['name', 'number'],
      rows: loose.moves.map((move) => [valueHtml(move.typed), weakMoveText(loose, move)]),
      // One value alone can do it too, such as gm/ID close to the largest one of the table.
      notes:
        loose.moves.length > 1 ? [{ html: 'These typed values say almost the same thing.' }] : [],
    }),
    ...(parts && { inPlace: { loose, parts } }),
  };
}

/** How far 1 % of a current moves a node, for the list of its voltage: "1 % of I_D,M1 moves it ± 0.4 mV." Where a
 *  loop holds only the mean of the node and another one, it is their difference that moves. */
export function movesHtml(node: string, { moves: [most], apart }: NodeMoves): string {
  const moved = (what: string, { device, by }: Move): string =>
    `${errorShareText(CURRENT_ERROR)} of ${valueHtml(`${device}.id`)} moves ${what} ${moveText(by)}.`;
  if (!apart) return moved('it', most);
  const [a, b] = [node, apart.node].map((n) => valueHtml(nodeVoltageName(n)));
  return `The loop holds only the mean of ${a} and ${b}. ${moved('their difference', apart)}`;
}
