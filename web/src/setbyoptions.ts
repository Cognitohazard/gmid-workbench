// The quantities that can set a transistor in the Design tab, and why the sheet gives some of them already.

import { quantitiesIn, sheetFile, widthInvariant, type AnyTable } from '@gmid/mostab-core';
import { Fields } from './filefields';
import { distinct, givenBy, inWords, itemOf } from './fileitems';
import type { TransistorRow } from './filerows';
import { quantityWords } from './labels';
import { nameIn, quantityOptions, type QuantityOption, type UsualOf } from './quantities';

const { at, statedAt } = sheetFile;

type Pair = sheetFile.Pair;
type StatementCount = sheetFile.StatementCount;

export interface SetByOption {
  readonly quantity: string;
  /** Why the quantity can't be stated, because the sheet gives it already. */
  readonly givenHtml?: string;
}

/** The statements that a number for the quantity `q` of a transistor would disagree with, because they give
 *  it already. */
function conflictWith(
  { sheet, design }: Pair,
  { path, name }: Pick<TransistorRow, 'path' | 'name'>,
  q: string,
): StatementCount['tooMany'][number] | undefined {
  const { address } = statedAt({ sheet, design }, [...path, q]);
  const { lines } = sheetFile.readSheet(sheet, sheetFile.withHeld(design, address, { value: 1 }));
  const last = { sheet: '', list: 'transistors', name, key: q } as const;
  return (
    lines &&
    sheetFile
      .countStatements(lines, { last })
      .tooMany.find(({ statements: [first] }) => first.name === name && first.key === q)
  );
}

/** The quantities of a transistor that its circuit reads too, and the two that hardly change with V_DS and V_SB. */
const APART: readonly string[] = ['L', 'W', 'id', 'vgs', 'vds', 'vsb', 'gm', 'gm_id'];

/** The quantities of `list` that can take the place of `quantity` in the row of a transistor, with the reason for
 *  each one that the sheet gives already. The own one stands before them where the list leaves it out. */
export function setByOptions(
  pair: Pair,
  { path, name }: Pick<TransistorRow, 'path' | 'name'>,
  quantity: string,
  list: readonly string[],
): SetByOption[] {
  const field = [...path, quantity];
  const { param, address } = statedAt(pair, field);
  const without: Pair = {
    sheet: sheetFile.withEntry(pair.sheet, field, undefined),
    design: param ? pair.design : sheetFile.withHeld(pair.design, address, {}),
  };
  const file = sheetFile.filled(without);
  const isStated = (q: string): boolean => at(file, [...path, q]) !== undefined;
  // The sheet gives two quantities for the same reason, if both or neither grow with the width, and if they follow from
  // the same ones that the sheet reads. One count then serves both, because each count takes about 10 ms.
  const known = new Map<string, StatementCount['tooMany'][number] | undefined>();
  const conflictOf = (q: string): StatementCount['tooMany'][number] | undefined => {
    const parts = [q, ...quantitiesIn(q)].filter((x) => APART.includes(x) || isStated(x));
    const like = JSON.stringify([widthInvariant(q), parts]);
    if (!known.has(like)) known.set(like, conflictWith(without, { path, name }, q));
    return known.get(like);
  };
  const others = list.filter((q) => q !== quantity && !isStated(q));
  return [...(list.includes(quantity) ? [] : [quantity]), ...list]
    .filter((q) => q === quantity || others.includes(q))
    .map((q): SetByOption => {
      const conflict = q === quantity ? undefined : conflictOf(q);
      if (!conflict) return { quantity: q };
      const fields = new Fields(pair);
      const by = distinct(
        conflict.statements.slice(1).map((p) => itemOf(sheetFile.filled(pair), fields, p)),
      );
      return {
        quantity: q,
        givenHtml: givenBy(quantityWords(q), conflict.balances, by.map(inWords)),
      };
    });
}

const regionOf = ({ entry }: Pick<TransistorRow, 'entry'>): UsualOf =>
  entry.region === 'triode' ? 'triode' : 'saturation';

/** The name of a quantity in the row of a transistor, as safe HTML. */
export const nameInRow = (row: Pick<TransistorRow, 'entry'>, q: string): string =>
  nameIn(q, regionOf(row));

/** The list that opens at `quantity` in the row of a transistor, whose table is `table`. */
export function setByList(
  pair: Pair,
  row: TransistorRow,
  quantity: string,
  table: AnyTable | undefined,
): (QuantityOption & { readonly unavailableHtml?: string })[] {
  const all = quantityOptions(table, regionOf(row));
  const listed = new Map(all.map((o) => [o.value, o]));
  return setByOptions(pair, row, quantity, [...listed.keys()]).map((o) => ({
    ...{ value: o.quantity, label: o.quantity, nameHtml: nameInRow(row, o.quantity) },
    ...listed.get(o.quantity),
    unavailableHtml: o.givenHtml,
  }));
}
