// A quantity of a transistor that a sheet states stands at that transistor. A sheet file can also have it in `required`,
// under a name such as `M1.gm`. Reading a sheet moves it, so everything after the reader has one form. An equation
// between several parts, such as `M1.id` of `tail.id*share`, stays in `required`. Pure; zero DOM.

import { isObject } from '../types';
import { targetIn } from './address';
import { at, listOf, withEntry } from './entries';
import type { FileSheet } from './form';
import { withReads } from './names';

/** Whether an expression reads a quantity of a part. */
function readsPart(expr: string): boolean {
  let isRead = false;
  withReads(expr, (name, of) => {
    isRead ||= of === 'part';
    return name;
  });
  return isRead;
}

/** The sheet, and each sheet in it, with the quantities of its transistors at the transistors. One that a transistor
 *  states already stays in `required`, because the two are two statements. One whose number is in the design (null)
 *  leaves no entry, because the design has the number under the name of the quantity. */
export function withQuantitiesAtParts(file: FileSheet): FileSheet {
  const { required } = file;
  let sheet = file;
  if (isObject(required))
    for (const [address, value] of Object.entries(required)) {
      const { required: _, ...rest } = sheet;
      const to = targetIn(rest as FileSheet, address);
      if (!to || !('path' in to) || to.path[0] !== 'transistors') continue;
      if (at(sheet, to.path) !== undefined || readsPart(String(value))) continue;
      sheet = withEntry(sheet, ['required', address], undefined);
      if (value !== null) sheet = withEntry(sheet, to.path, value);
    }
  listOf(file, 'sheets').forEach(({ sheet: copy }, i) => {
    if (!isObject(copy)) return;
    const next = withQuantitiesAtParts(copy);
    if (next !== copy) sheet = withEntry(sheet, ['sheets', i, 'sheet'], next);
  });
  return sheet;
}
