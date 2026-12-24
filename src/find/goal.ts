// What the best design is measured by: the smallest gate area. A search reads only its name, its value
// for a calculated design, and that smaller is better. Pure; zero DOM.

import { sizedDevices, type LinedSheet, type SheetDoc, type SheetResult } from '../sheet';

export const GOAL = 'gate area';

/** W times L of every transistor of the design that `result` is a run of, each placement counted [m²].
 *  Undefined where the design has no transistor or one of them has no size. `doc` has its blocks
 *  resolved. */
export function gateArea(doc: SheetDoc | LinedSheet, result: SheetResult): number | undefined {
  const area = sizedDevices(doc, result).reduce((sum, d) => sum + d.W * d.L * d.placements, 0);
  return area > 0 && Number.isFinite(area) ? area : undefined;
}
