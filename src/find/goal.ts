// What the best design is measured by: the smallest gate area. A search reads only its name, its value
// for a calculated design, and that smaller is better. The supply current is the other cost of a design,
// for a table that compares two of them. Pure; zero DOM.

import {
  GROUND,
  OWN_DEVICE,
  sheetFile,
  sizedDevices,
  type LinedSheet,
  type SheetDoc,
  type SheetResult,
} from '../sheet';
import { asLines, transistorsIn } from '../sheet/lines';

export const GOAL = 'gate area';

/** W times L of every transistor of the design that `result` is a run of, each placement counted [m²].
 *  Undefined where the design has no transistor, or where one of them has no size. `doc` has its blocks
 *  resolved. A block that is not resolved also leaves no area, because its transistors are not known. */
export function gateArea(doc: SheetDoc | LinedSheet, result: SheetResult): number | undefined {
  const areas = new Map(sizedDevices(doc, result).map((d) => [d.device, d.W * d.L * d.placements]));
  const area = transistorsIn(asLines(doc)).reduce(
    (sum, { device, line }) => sum + ((line && areas.get(device || OWN_DEVICE)) ?? NaN),
    0,
  );
  return area > 0 ? area : undefined;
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
