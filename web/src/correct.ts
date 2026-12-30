// The words at the field of a typed value that a run found outside the table of a transistor
// (typedOutside): what was typed, and what the table has.

import { UNIT_SPACE, quantityText, type TypedOutside } from '@gmid/mostab-core';
import { valueText } from './eng';
import { qLabel, valueWithUnit } from './labels';

/** The message under the field, as safe HTML: "L is 0.5 m. The table has 150 nm to 2 µm." `at` names
 *  what the range follows from, where it is not the whole table: "At this L the table has 1.1 to 29.5."
 *  A ratio is then the number alone, because the field has its unit beside it. */
export function outsideText(
  o: Pick<TypedOutside, 'quantity' | 'value' | 'held' | 'reads'>,
  { unit, displayUnit, at }: { unit?: string; displayUnit?: string; at?: string },
): string {
  const plain = !!displayUnit || at !== undefined;
  const text = (x: number): string =>
    plain ? valueText(x, unit, displayUnit) : valueWithUnit(x, unit ?? '');
  const name = o.quantity === 'l' ? 'L' : qLabel(o.quantity);
  // A length of 0.5 m keeps the digits that were typed, because the missing prefix is what is wrong.
  const typed = plain ? text(o.value) : quantityText(o.value, unit);
  if (!o.held) return `${name} is ${typed}. The tables of these transistors share no value.`;
  const [lo, hi] = o.held.map(text);
  // A unit that both ends have is written once.
  const [number, itsUnit] = lo.split(UNIT_SPACE);
  const span = `${itsUnit && hi.endsWith(UNIT_SPACE + itsUnit) ? number : lo} to ${hi}`;
  // The range of gm/ID and that of V* follow from the length, and the voltages can narrow it. Every other
  // quantity here is an axis of the table.
  const isOfBias = ['gm_id', 'vstar'].includes(o.quantity);
  const lengths = new Set(o.reads.map(({ L }) => L));
  const ofLength = lengths.size > 1 ? 'these lengths' : 'this L';
  const ofBias = lengths.has(undefined) ? 'this bias' : ofLength;
  // What the table reaches of another quantity depends on the gate voltage, so its end comes with the gm/ID.
  const [{ gmId, beside } = {}] = o.reads;
  if (gmId && !isOfBias && o.reads.length === 1) {
    const end = o.value < o.held[0] ? 0 : 1;
    const most = `${end ? 'at most' : 'at least'} ${end ? hi : lo}`;
    const size = beside ? ` and ${qLabel(beside)}` : '';
    return `${name} is ${typed}. At this L${size} the table has ${most}, at gm/ID ${valueText(gmId[end])}.`;
  }
  const where = at ?? (isOfBias ? ofBias : undefined);
  if (where) return `${name} is ${typed}. At ${where} the table has ${span}.`;
  const apart = o.reads.some(({ held }) => held.some((x, i) => x !== o.held?.[i]));
  return `${name} is ${typed}. ${apart ? `The tables share ${span}` : `The table has ${span}`}.`;
}
