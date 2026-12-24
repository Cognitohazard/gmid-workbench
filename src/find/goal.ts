// What the best design is measured by: the smallest gate area. A search reads only its name, its value
// for a calculated design, and that smaller is better. The supply current is the other cost of a design,
// for a table that compares two of them. Pure; zero DOM.

import {
  GROUND,
  sheetFile,
  sizedDevices,
  type LinedSheet,
  type SheetDoc,
  type SheetResult,
} from '../sheet';
import { placedDevices } from '../sheet/flat';
import { asLines } from '../sheet/lines';
import { treeOf } from '../sheet/structure';

export const GOAL = 'gate area';

/** W times L of every transistor of the design that `result` is a run of, each placement counted [m²].
 *  Undefined where the design has no transistor or one of them has no size. `doc` has its blocks
 *  resolved. */
export function gateArea(doc: SheetDoc | LinedSheet, result: SheetResult): number | undefined {
  const sized = sizedDevices(doc, result);
  const names = new Set(sized.map((d) => d.device));
  // The sum without a transistor that has no size is too small, and nothing would show that.
  if (placedDevices(treeOf(asLines(doc)).levels.values()).some((d) => !names.has(d.name)))
    return undefined;
  const area = sized.reduce((sum, d) => sum + d.W * d.L * d.placements, 0);
  return area > 0 && Number.isFinite(area) ? area : undefined;
}

/** The current that the supplies of a circuit deliver together [A], with the currents of its loads. A
 *  supply that only takes current back, as ground does, adds nothing. Undefined where the sheet has no
 *  supply, or where the currents at one of them are not known. `lines` are those of `file`. */
export function supplyCurrent(
  file: sheetFile.FileSheet,
  lines: LinedSheet,
  { nodes }: SheetResult,
): number | undefined {
  const words = sheetFile.outsideWords(file, lines);
  const sources = sheetFile.listOf(file, 'elements').filter((e) => e.kind === 'V');
  const held = [
    ...Object.keys(file.imposed ?? {}).filter((node) => words.ofVoltage(node) === 'supply'),
    ...sources.flatMap((e) =>
      'between' in e && e.between && words.ofElement({ kind: 'V', between: e.between }) === 'supply'
        ? [e.between[0]]
        : [],
    ),
  ];
  // What the parts take from a node is what its source delivers.
  const delivered = [...new Set(held)]
    .filter((node) => node !== GROUND)
    .map((node) => nodes?.balance.find((b) => b.wire === node)?.residual);
  if (!delivered.length || delivered.includes(undefined)) return undefined;
  return delivered.reduce<number>((sum, residual) => sum + Math.max(0, -residual!), 0);
}
