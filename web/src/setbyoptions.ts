// The quantities that can set a transistor in the Design tab, and why the sheet gives some of them already.

import { sheetFile } from '@gmid/mostab-core';
import { Fields } from './filefields';
import { distinct, inWords, itemOf } from './fileitems';
import { givenBy, type TransistorRow } from './filerows';
import { quantityWords } from './labels';

const { at, statedAt } = sheetFile;

type Pair = sheetFile.Pair;
type StatementCount = sheetFile.StatementCount;

/** The quantities that a designer sets a transistor by, beside its length. */
const SET_BY = ['gm_id', 'vstar', 'ft', 'gm', 'W', 'id'] as const;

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

/** The quantities that can take the place of `quantity` in the row of a transistor, with the reason for
 *  each one that the sheet gives already. */
export function setByOptions(
  pair: Pair,
  { path, name }: TransistorRow,
  quantity: string,
): SetByOption[] {
  const field = [...path, quantity];
  const { param, address } = statedAt(pair, field);
  const without: Pair = {
    sheet: sheetFile.withEntry(pair.sheet, field, undefined),
    design: param ? pair.design : sheetFile.withHeld(pair.design, address, {}),
  };
  const file = sheetFile.filled(without);
  const others = SET_BY.filter((q) => q !== quantity && at(file, [...path, q]) === undefined);
  const options = [quantity, ...others].map((q): SetByOption => {
    const conflict = q === quantity ? undefined : conflictWith(without, { path, name }, q);
    if (!conflict) return { quantity: q };
    const fields = new Fields(pair);
    const others = distinct(
      conflict.statements.slice(1).map((p) => itemOf(sheetFile.filled(pair), fields, p)),
    );
    return {
      quantity: q,
      givenHtml: givenBy(quantityWords(q), conflict.balances, others.map(inWords)),
    };
  });
  const order = (q: string): number => [...SET_BY, q].indexOf(q);
  return options.sort((a, b) => order(a.quantity) - order(b.quantity));
}
