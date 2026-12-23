// What the tests of the engine read through the transistor lines (lines.ts), as a document again.

import { cornerCheckDoc, cornerCheckShape, type SizedHardware } from './coverage';
import { linesOf, writtenOf } from './lines';
import type { SheetDoc } from './types';

/** A document as the engine reads it: each diode connection that its nodes make is stated. */
export const asRead = (doc: SheetDoc): SheetDoc => writtenOf(linesOf(doc));

/** The corner check of a document (cornerCheckDoc), with the sheet it gives as a file writes it. */
export function heldDocument(
  doc: SheetDoc,
  base: Parameters<typeof cornerCheckDoc>[1],
): Omit<SizedHardware, 'doc'> & { doc: SheetDoc } {
  const held = cornerCheckDoc(linesOf(doc), base);
  return { ...held, doc: writtenOf(held.doc) };
}

/** The shape of the document that a corner check of `doc` evaluates, before any design exists. */
export const heldShape = (doc: SheetDoc): SheetDoc => writtenOf(cornerCheckShape(linesOf(doc)));
