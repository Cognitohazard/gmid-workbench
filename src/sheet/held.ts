// The sized design of a sheet, held at one condition: every width and length stays, and only the
// operating point is found again, as in a corner check. What a caller changes from there is a typed
// value, the table under a device, or the sheet itself.
//
// Pure; zero DOM.

import type { DeviceTable } from '../types';
import { boundTo, evaluateLines } from './eval';
import { cornerCheckDoc } from './coverage';
import { devicesOf } from './devices';
import { openCircuit, type Circuit, type DeviceResolver } from './circuit';
import { belowOf, isLine, mapMembers, type LinedSheet } from './lines';
import type { Settings } from './settings';
import { atRangeEnd } from './sized';
import { hasDesign } from './states';
import {
  childPath,
  OWN_DEVICE,
  sameStructure,
  withParams,
  withoutRange,
  type SheetResult,
} from './types';

/** Which table a device is given: the one it is bound to, by its block path. */
export type Tables = (device: string, table: DeviceTable) => DeviceTable;
const AS_STORED: Tables = (_, table) => table;

/** The sized design of a sheet at one condition, ready to be evaluated. */
export interface HeldDesign {
  /** The sheet as it was sized, before its hardware was held. */
  readonly written: LinedSheet;
  /** The sheet with its hardware held, without its operating range. Each device is bound by its own
   *  block path. */
  readonly sheet: LinedSheet;
  /** The table of each device, by block path. */
  readonly tables: ReadonlyMap<string, DeviceTable>;
  /** The run that sized the design gave a value for each expression a corner check holds. */
  readonly complete: boolean;
  readonly settings: Settings | undefined;
}

/** The design that the run `sized` gave a sheet, with the tables of the devices at the condition that it is
 *  held at. */
export function holdDesign(
  doc: LinedSheet,
  sized: SheetResult,
  primary: DeviceTable | undefined,
  resolve: DeviceResolver,
  settings: Settings | undefined,
): HeldDesign {
  const held = cornerCheckDoc(doc, sized);
  const bound = boundTo(withoutRange(held.doc), primary, resolve).doc;
  const tables = new Map<string, DeviceTable>();
  for (const [device, { table }] of devicesOf(bound, { table: primary }, resolve))
    if (table) tables.set(device, table);
  // Each device is bound by its own path, so that one device can be given another table alone.
  const own = (d: LinedSheet, path: string): LinedSheet =>
    mapMembers(d, (b) => {
      if (!belowOf(b)) return b;
      const at = childPath(path, b.name);
      // A block has no table where only its transistors state their finger widths.
      const device = isLine(b) || tables.has(at) ? at : undefined;
      return isLine(b) ? { ...b, device } : { ...b, device, doc: b.doc && own(b.doc, at) };
    });
  const sheet = own(bound, '');
  // The tables of its devices and the ends of its operating range change nothing about what depends on what.
  if (sheet !== held.doc) sameStructure(sheet, held.doc);
  return { written: doc, sheet, tables, complete: held.unrecorded.length === 0, settings };
}

/** One evaluation of the held design with the params in `set` at those values, each device on the
 *  table that `tables` gives it. Undefined where a value it holds was not recorded. */
export function evaluateHeld(
  design: HeldDesign,
  set: Readonly<Record<string, number>>,
  tables?: Tables,
): SheetResult | undefined {
  return design.complete ? evaluatePartly(design, set, tables) : undefined;
}

/** The same also where a value that it holds was not recorded. What rests on that value has no number then.
 *  `near` has the solved values of the design on almost the same tables, and `notFound` the ones that were not
 *  found there (SolveOptions). */
export function evaluatePartly(
  design: HeldDesign,
  set: Readonly<Record<string, number>>,
  tables: Tables = AS_STORED,
  near?: Readonly<Record<string, number>>,
  notFound?: readonly string[],
): SheetResult {
  const give = (device: string): DeviceTable | undefined => {
    const t = design.tables.get(device);
    return t && tables(device, t);
  };
  const resolve: DeviceResolver = Object.assign(give, { wasSized: true as const });
  const sheet = withParams(atRangeEnd(design.sheet, set), set);
  return evaluateLines(sheet, give(OWN_DEVICE), resolve, {
    cornerCheck: true,
    operatingPoint: true,
    ...(near ? { near } : {}),
    ...(notFound ? { notFound } : {}),
    settings: design.settings,
  });
}

/** The circuit of a held design, with the directions of its tables. */
export const circuitOf = ({ sheet, tables }: HeldDesign): Circuit =>
  openCircuit({
    doc: sheet,
    table: tables.get(OWN_DEVICE),
    resolveDevice: Object.assign((device: string) => tables.get(device), {
      wasSized: true as const,
    }),
  });

/** The evaluation where every device and search of it gave a result, and undefined otherwise. */
export const answered = (res: SheetResult | undefined): SheetResult | undefined =>
  res?.items && hasDesign(res.items) ? res : undefined;
