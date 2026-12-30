// The places of a sheet as the screen names them, such as "gm/ID of M1". An item leads to its field or its row in the
// Design tab.
//
// A text whose name ends in `Html` is safe for {@html}, and every other one is plain.

import { andList, kclLine, lineText, placeWords, sheetFile, shortList } from '@gmid/mostab-core';
import { idOf, type FieldView, type Fields, type Item } from './filefields';
import { escapeHtml, nodeName, qLabel, quantityWords, voltageHtml } from './labels';

const { FINGER, at, pathOf, statedAt } = sheetFile;

type FileSheet = sheetFile.FileSheet;
type Pair = sheetFile.Pair;
type Path = sheetFile.EntryPath;
type Place = sheetFile.StatementPlace;

export const FINGER_WORDS = quantityWords(FINGER);

/** The item that leads to `to`, with the name that the core has for the place. */
export function itemNamed(place: Place, to: string): Item {
  const { sheet, list, name, key } = place;
  if (key === undefined && ['transistors', 'elements', 'blocks'].includes(list))
    return { nameHtml: escapeHtml(name ? sheet + name : `an entry of ${list}`), to };
  const { what, of } = placeWords(place);
  if (of !== undefined)
    return {
      quantityHtml: quantityWords(what),
      nameHtml: escapeHtml(of),
      to,
    };
  const node = sheetFile.nodeOfVoltage(what);
  return { nameHtml: node === undefined ? qLabel(what) : voltageHtml(node), to };
}

/** The item for a field. The screen shows the values of a transistor and of a block in its row, and each
 *  other field has a name of its own there. */
export function itemFor(file: FileSheet, { path, id, labelHtml }: FieldView): Item {
  const isInRow =
    ['transistors', 'blocks'].includes(String(path[0])) && path[2] !== 'simplifications';
  const place = isInRow && placeInRow(file, path);
  return place ? itemNamed(place, id) : { nameHtml: labelHtml, to: id };
}

/** The item for a place of the file. A place without a field leads to its row. One field can show several
 *  places, and a row can show another quantity than the count names. */
export function itemOf(file: FileSheet, fields: Fields, place: Place): Item {
  const { sheet } = place;
  // The sheet of a block has no rows here, so the item leads to the block.
  const block = sheet && { sheet: '', list: 'blocks', name: sheet.split('.')[0] };
  const path = pathOf(file, block ? (block as Place) : place);
  const field = block ? undefined : fields.at(path);
  return field ? itemFor(file, field) : itemNamed(place, idOf(path?.slice(0, 2) ?? []));
}

/** An item in words, such as "gm/ID of M1". */
export const inWords = ({ quantityHtml, nameHtml }: Item): string =>
  quantityHtml ? `${quantityHtml} of ${nameHtml}` : nameHtml;

/** The name of a value that a block passes to its sheet, such as "gm/ID of ref". */
export const passedHtml = (param: string): string =>
  inWords(itemNamed({ sheet: '', list: 'params', name: param }, ''));

export const distinct = (items: readonly Item[]): Item[] => [
  ...new Map(items.map((item) => [`${item.quantityHtml} ${item.nameHtml}`, item])).values(),
];

/** Why a statement is one too many. The current balance of a node gives the value, or the other
 *  statements do. */
export function givenBy(
  what: string,
  balances: readonly string[],
  others: readonly string[],
): string {
  if (balances.length || !others.length) {
    const law = kclLine(balances.length === 1 ? nodeName(balances[0]) : undefined);
    return `${escapeHtml(lineText(law))} already gives ${what}.`;
  }
  const by = others.length > 3 ? [...others.slice(0, 2), `${others.length - 2} more`] : others;
  return `${andList(by)} already ${by.length > 1 ? 'give' : 'gives'} ${what}.`;
}

/** Items of one quantity, which the line names once. */
export interface ItemGroup {
  readonly quantityHtml?: string;
  readonly items: readonly Item[];
}

/** The items as the line under the title shows them: in groups, and how many it leaves out. */
export function itemLine(
  items: readonly Item[],
  isOpen = false,
): { groups: readonly ItemGroup[]; more: number } {
  const { shown, more } = isOpen ? { shown: items, more: 0 } : shortList(items);
  const groups: { quantityHtml?: string; items: Item[] }[] = [];
  for (const item of shown) {
    const same = item.quantityHtml && groups.find((g) => g.quantityHtml === item.quantityHtml);
    if (same) same.items.push(item);
    else groups.push({ quantityHtml: item.quantityHtml, items: [item] });
  }
  return { groups, more };
}

/** The place of a value in the row of a transistor or of a block. */
function placeInRow(sheet: FileSheet, [list, index, key, param]: Path): Place | undefined {
  const name = at(sheet, [list, index, 'name']);
  const own = list === 'blocks' ? param : key;
  if ((list !== 'transistors' && list !== 'blocks') || typeof name !== 'string') return undefined;
  return { sheet: '', list, name, key: own === undefined ? own : String(own) };
}

/** The place of a statement at `path`, as the count names it. */
export function placeAt(pair: Pair, path: Path): Place | undefined {
  const [list, index] = path;
  if (list === 'imposed' || list === 'required') return { sheet: '', list, name: String(index) };
  const name = at(pair.sheet, [list, index, 'name']);
  if (typeof name !== 'string') return undefined;
  if (list !== 'elements' && list !== 'params') return placeInRow(pair.sheet, path);
  const { param, held, name: own } = statedAt(pair, path);
  const isNamed = list === 'elements' && (param || held.value !== undefined);
  return isNamed
    ? { sheet: '', list: 'params', name: own, key: 'value' }
    : { sheet: '', list, name, key: 'value' };
}
