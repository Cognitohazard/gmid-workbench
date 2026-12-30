// The names of what a result has no number for. A screen shows a hatch in place of such a number, and a text
// has only the name.

import {
  hasNumber,
  PATH_SEP,
  pathOfItem,
  sheetFile,
  type Item,
  type SheetResult,
} from '@gmid/mostab-core';

/** The numbers in the row of a transistor. */
const IN_ROW = ['W', 'id', 'vgs', 'vds'];

/** The names of the values without a number, in the order of the result. A transistor or a block stands for all
 *  its numbers where none of them is there. */
export function namesWithoutNumber(result: SheetResult): string[] {
  const { items = [] } = result;
  const blocks = items.flatMap((i) =>
    i.kind === 'sheet' && i.status === 'withheld' && i.path.length ? [pathOfItem(i)] : [],
  );
  const isInBlock = (i: Item): boolean =>
    blocks.some((block) => pathOfItem(i).startsWith(block + PATH_SEP));
  return items.flatMap((i): string[] => {
    const name = pathOfItem(i);
    if (isInBlock(i)) return [];
    if (i.kind === 'sheet') return blocks.includes(name) ? [name] : [];
    if (i.kind === 'transistor') {
      const all = IN_ROW.map((q) => `${name}${PATH_SEP}${q}`);
      const without = all.filter((n) => sheetFile.numberAt(result, n) === undefined);
      return without.length === all.length ? [name] : without;
    }
    return (i.kind === 'value' || i.kind === 'search') && !hasNumber(i) ? [name] : [];
  });
}
