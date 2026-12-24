// What the tests of the engine read through the transistor lines (lines.ts), as a document again.

import { cornerCheckDoc, cornerCheckShape, type SizedHardware } from './coverage';
import { linesOf, writtenOf } from './lines';
import type { SheetDoc } from './types';

/** A document as the engine reads it: each diode connection that its nodes make is stated. */
export const asRead = (doc: SheetDoc): SheetDoc => writtenOf(linesOf(doc));

/** The same design with its netlist taken away. The diode connections that the nodes state are first
 *  written on the devices, so each device still reads what its line states. No current then follows
 *  from Kirchhoff's current law, so a search finds each split of a current that the sheet solves for. */
export const unwired = (doc: SheetDoc): SheetDoc => {
  const strip = (d: SheetDoc): SheetDoc => {
    const {
      nodes: _n,
      levels: _l,
      elements: _e,
      ports: _p,
      analyses: _a,
      feedback: _f,
      ...rest
    } = d;
    if (!rest.blocks) return rest;
    const blocks = rest.blocks.map((b) => {
      const { nodes: _bn, ports: _bp, ...kept } = b;
      return kept.doc ? { ...kept, doc: strip(kept.doc) } : kept;
    });
    return { ...rest, blocks };
  };
  return { ...strip(asRead(doc)), nodes: 'none' };
};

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
