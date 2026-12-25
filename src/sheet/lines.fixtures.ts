// What the tests of the engine read through the transistor lines (lines.ts), as a document again.

import type { Circuit } from './circuit';
import { cornerCheckDoc, cornerCheckShape, type SizedHardware } from './coverage';
import { circuitOfVoltages } from './driven';
import {
  givensOf,
  isLine,
  linesOf,
  mapMembers,
  membersOf,
  ownLine,
  type LinedSheet,
  type Member,
  type Statement,
  type TransistorLine,
} from './lines';
import { atMostOnePoint, type OnePoint } from './onepoint';
import type { SheetBlock, SheetDoc } from './types';

/** The document that says what the lines say, as a file writes it: each line as the sheet's givens or as
 *  its block again. It states each diode connection, also one the nodes make. It leaves out the ceiling
 *  check of a line (isCeilingCheck). */
export function writtenOf(at: LinedSheet | TransistorLine): SheetDoc {
  if (isLine(at)) {
    const small = at.block?.doc as SheetDoc;
    return { ...small, params: [...at.entries], givens: givensOf(at), checks: [] };
  }
  const { transistors: _transistors, blocks: _blocks, ...rest } = at;
  const own = ownLine(at);
  const blocks = membersOf(at).map(writtenBlock);
  return {
    ...rest,
    ...(own ? { givens: givensOf(own) } : {}),
    ...(blocks.length ? { blocks } : {}),
  };
}

function writtenBlock(member: Member): SheetBlock {
  if (isLine(member)) {
    const { device, channel, block } = member;
    return {
      ...(block as SheetBlock),
      ...(device !== undefined ? { device } : {}),
      ...(channel !== undefined ? { channel } : {}),
      doc: writtenOf(member),
    };
  }
  const { at: _at, doc, ...rest } = member;
  return { ...rest, ...(doc ? { doc: writtenOf(doc) } : {}) };
}

/** A sheet that a test writes in the older form, because it tests a key that a sheet file does not have. */
export const olderForm = <Doc extends SheetDoc>(doc: Doc): Doc => doc;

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

/** The sheet with each named transistor as a sheet file gives it: it states its quantities in the names
 *  of the sheet, and it keeps nothing of a small sheet. A sheet file has no axis-sign selectors, so each
 *  one stays at its typed value. For a table that holds negative voltages, set them from the table first
 *  (withTableSelectors). */
export function inSheetNames(lines: LinedSheet): LinedSheet {
  const params = lines.params.map(({ convention: _, ...p }) => p);
  return mapMembers({ ...lines, params }, (member) => {
    if (!isLine(member)) return member.doc ? { ...member, doc: inSheetNames(member.doc) } : member;
    const { block: _, params: __, ...line } = member;
    const states = Object.fromEntries(
      Object.entries(line.states).flatMap(([q, s]): [string, Statement][] =>
        s ? [[q, { expr: s.expr, written: s.expr }]] : [],
      ),
    );
    return { ...line, entries: [], states };
  });
}

/** Whether a sheet with fixed sizes has at most one operating point, from the circuit of its searched voltages. */
export const onePointOf = (circuit: Circuit): OnePoint =>
  atMostOnePoint(circuitOfVoltages(circuit, circuit.graph.searched.flat(), false));
