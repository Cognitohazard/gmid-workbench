// The names of what a result has no number for. A screen shows a hatch in place of such a number, and a text
// has only the name.

import { PATH_SEP, pathOfItem, sheetFile, type Item, type SheetResult } from '@gmid/mostab-core';

/** The numbers in the row of a transistor. */
const IN_ROW = ['W', 'id', 'vgs', 'vds'];

/** The names of the values and the nodes without a number, in the order of the result. A transistor or a block
 *  stands for all its numbers where none of them is there. */
export function namesWithoutNumber(result: SheetResult): string[] {
  const { items = [], withheld = {} } = result;
  const isMissing = (name: string): boolean => sheetFile.numberAt(result, name) === undefined;
  const blocks = items.flatMap((i) =>
    i.kind === 'sheet' && i.status === 'withheld' && i.path.length ? [pathOfItem(i)] : [],
  );
  const isInBlock = (i: Item): boolean =>
    blocks.some((block) => pathOfItem(i).startsWith(block + PATH_SEP));
  const ofItems = items.flatMap((i): string[] => {
    const name = pathOfItem(i);
    if (isInBlock(i)) return [];
    if (i.kind === 'sheet') return blocks.includes(name) ? [name] : [];
    if (i.kind === 'transistor') {
      const without = IN_ROW.map((q) => `${name}${PATH_SEP}${q}`).filter(isMissing);
      return without.length === IN_ROW.length ? [name] : without;
    }
    const isValue = i.kind === 'value' || i.kind === 'search';
    return isValue && isMissing(name) ? [name] : [];
  });
  // A node whose voltage follows from a transistor has no item. The names inside a part have dots.
  const others = Object.keys(withheld).filter(
    (name) => !sheetFile.withDots(name).includes(PATH_SEP) && isMissing(name),
  );
  return [...new Set([...ofItems, ...others])];
}
