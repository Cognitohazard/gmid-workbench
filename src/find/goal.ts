// What the best design is measured by: the smallest gate area. A search reads only its name, its value
// for a calculated design, and that smaller is better. Pure; zero DOM.

import {
  OWN_DEVICE,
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
