// What a parameter and a check are called on screen, and the unit each is shown in: one place
// for every reader (the sheet panel, the picker, the sensitivity view, an export). The sheet
// document is the source: each parameter and check may carry its label and display unit, and a
// check's unit otherwise comes from the parameter or equation it reads. The scripting name
// (`name`, `id`) is what expressions read; it is never replaced, only shown beside the label.

import type { SheetCheck, SheetDoc, SheetVar } from './types';
import { unitOfSides } from './types';

/** A parameter in the designer's words, or its scripting name where the sheet gives none. */
export const paramLabel = (p: Pick<SheetVar, 'name' | 'label'>): string => p.label ?? p.name;

/** A check in the designer's words, or its id where the sheet gives none. */
export const checkLabel = (c: Pick<SheetCheck, 'id' | 'label'>): string => c.label ?? c.id;

/** The side of a check that is a parameter or equation, as written. */
const sideNames = (c: Pick<SheetCheck, 'lhs' | 'rhs'>): string[] => [c.lhs.trim(), c.rhs.trim()];

/** The unit both sides of a check are in: its own `unit`, else the unit of the first side that
 *  is a parameter or equation stating one. Undefined where neither says. */
export function checkUnit(
  doc: Pick<SheetDoc, 'params' | 'equations'>,
  c: Pick<SheetCheck, 'lhs' | 'rhs' | 'unit'>,
): string | undefined {
  return c.unit ?? unitOfSides(doc, ...sideNames(c));
}

/** The unit a check's sides are shown in: its own `displayUnit`, else the display unit of the
 *  first side that is a parameter stating one (a gain target shown in dB shows the gain it is
 *  checked against in dB too). */
export function checkDisplayUnit(
  doc: Pick<SheetDoc, 'params'>,
  c: Pick<SheetCheck, 'lhs' | 'rhs' | 'displayUnit'>,
): string | undefined {
  if (c.displayUnit) return c.displayUnit;
  for (const n of sideNames(c)) {
    const d = doc.params.find((p) => p.name === n)?.displayUnit;
    if (d) return d;
  }
  return undefined;
}
