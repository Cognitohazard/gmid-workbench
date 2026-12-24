// The words at the field of a typed value that a run found outside the table of a transistor
// (typedOutside): what was typed, and what the table has.

import { formatQuantity, quantityText, type TypedOutside } from '@gmid/mostab-core';
import { valueText } from './eng';
import { qLabel } from './labels';

/** The message under the field, as safe HTML: "L is 0.5 m. The table has 150 nm to 2 µm." `at` names
 *  what the range follows from, where it is not the whole table: "At this L the table has 1.1 to 29.5."
 *  A ratio is then the number alone, because the field has its unit beside it. */
export function outsideText(
  o: Pick<TypedOutside, 'quantity' | 'value' | 'held' | 'reads'>,
  { unit, displayUnit, at }: { unit?: string; displayUnit?: string; at?: string },
): string {
  const plain = !!displayUnit || at !== undefined;
  const text = (x: number): string =>
    plain ? valueText(x, unit, displayUnit) : formatQuantity(x, unit ?? '');
  const name = o.quantity === 'l' ? 'L' : qLabel(o.quantity);
  // A length of 0.5 m keeps the digits that were typed, because the missing prefix is what is wrong.
  const typed = plain ? text(o.value) : quantityText(o.value, unit);
  if (!o.held) return `${name} is ${typed}. The tables of these transistors share no value.`;
  const span = `${text(o.held[0])} to ${text(o.held[1])}`;
  // The range of gm/ID follows from the length and the voltages of the transistor. Every other
  // quantity here is an axis of the table.
  const where = at ?? (o.quantity === 'gm_id' ? 'this bias' : undefined);
  if (where) return `${name} is ${typed}. At ${where} the table has ${span}.`;
  const apart = o.reads.some(({ held }) => held.some((x, i) => x !== o.held?.[i]));
  return `${name} is ${typed}. ${apart ? `The tables share ${span}` : `The table has ${span}`}.`;
}
