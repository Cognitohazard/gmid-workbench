// The fields of the row under the title of a sheet panel, for the parts that several reasons share. Which of them the
// row has is in verdictWords.svelte.ts.

import {
  lineText,
  nm,
  nodeVoltageName,
  quantityText,
  type Field,
  type Line,
  type MovedNode,
  type NearestValues,
  type PointsText,
} from '@gmid/mostab-core';
import type { FindingMark } from './finding';
import { named, wordsField, type RowAction, type RowField, type RowPart } from './fieldrow';
import { inWords } from './fileitems';
import { kindText, type OpenEntries } from './filerows';
import type { Item } from './filefields';

/** What a press does where a field of the core offers it. A loop needs the node that lacks it. */
const actionOf = ({ action }: Field, node?: string): RowAction | undefined => {
  if (action !== 'feedback') return action && { do: action };
  return node === undefined ? undefined : { do: action, node };
};

/** Fields of the core in the row. `mark` stands before the value that misses. */
export const rowFields = (
  fields: readonly Field[],
  mark?: FindingMark,
  node?: string,
): RowField[] =>
  fields.map((field): RowField => {
    const { name, value, isMiss, difference, error } = field;
    const action = actionOf(field, node);
    const part: RowPart = action ? { line: value, action } : { line: value };
    if (!name && !isMiss) return { ...wordsField(value, 'what to change'), value: [part] };
    return {
      ...(name ? { name: [{ line: name }] } : { ...wordsField(value) }),
      value: [part],
      ...(isMiss && mark ? { mark } : {}),
      ...(difference ? { small: difference } : {}),
      ...(error ? { error: { text: `±\u00a0${error}`, about: lineText(name ?? value) } } : {}),
    };
  });

/** The digits that give a hinted number exactly. Its search rounds it to three digits or to whole millivolts. */
const EXACT = 6;

/** The values that bring an input inside its limit, each by itself. A press types the number that is shown. */
export const nearestFields = ({ by }: NearestValues, itemFor: (name: string) => Item): RowField[] =>
  by.flatMap(({ typed, value, unit, W }, k): RowField[] => {
    const nameHtml = inWords(itemFor(typed));
    const number = quantityText(value, unit, EXACT);
    const press: RowPart = {
      html: number,
      action: { do: 'type', name: typed, value },
      title: `Type this number. Undo takes it back.`,
    };
    return [
      { name: [{ html: `${k ? 'or' : 'passes'} with ${nameHtml}` }], value: [press] },
      ...(W === undefined
        ? []
        : [
            {
              ...named('and W', { value: [{ html: quantityText(W, 'm') }] }),
              isSame: true,
            } as const,
          ]),
    ];
  });

/** While those values are looked for. */
export const LOOKING: RowField = named('◌ working on', {
  value: [{ html: 'the nearest design' }],
  isWords: true,
});

/** A required voltage that has moved at another condition, and the loop that would hold it. */
export const movedFields = ({ node, to }: MovedNode, isNamed: boolean): RowField[] => [
  ...(isNamed
    ? []
    : [
        {
          name: [
            { line: [nm(nodeVoltageName(node)), { kind: 'text', text: ' moves to' }] as Line },
          ],
          value: [{ html: quantityText(to, 'V', 4) }],
        },
      ]),
  wordsAction('Add feedback', { do: 'feedback', node }),
];

/** An action that needs no number. */
export const wordsAction = (html: string, action: RowAction, isButton?: true): RowField =>
  named('what to do', {
    isNameHidden: true,
    isWords: true,
    value: [{ html, action, ...(isButton ? { isButton } : {}) }],
  });

/** The operating points of the design. The count opens their list. `where` is the condition of them, where the row has
 *  not named it yet, and `isNamed` says that the miss names one of them. */
export function pointsFields(
  { count, apart, standing }: PointsText,
  { isShown, isNamed, where }: { isShown: boolean; isNamed: boolean; where?: string | undefined },
): RowField[] {
  const place = where ? `, ${where}` : '';
  const many = count === 1 ? 'operating point' : 'operating points';
  const press = (html: string): RowPart => ({ html, action: { do: 'points' } });
  if (isNamed) return [named(`more operating points${place}`, { value: [press(String(count))] })];
  const title = `${count}${isShown ? ' more' : ''} ${many}`;
  if (!apart)
    return [
      {
        name: [{ html: `${title}${place}` }],
        value: [standing ? { line: standing } : press('list')],
        isWords: true,
      },
    ];
  const at: Line = [{ kind: 'text', text: `${place}, ` }, ...apart.name];
  return [{ name: [press(title), { line: at }], value: [{ html: apart.value }] }];
}

/** Names of fields or rows that stop the numbers, with how many there are. */
export const itemsField = (open: OpenEntries): RowField =>
  named(`${kindText(open)}, ${open.count ?? open.items.length}`, {
    items: open.items,
    isWords: true,
  });
