// The sized design of a sheet, held at one condition: every width and length stays, and only the
// operating point is found again, as in a corner check. What a caller changes from there is a typed
// value, the table under a device, or the sheet itself.
//
// Pure; zero DOM.

import type { DeviceTable } from '../types';
import { boundTo, evaluateSheet } from './eval';
import { devicesOf } from './devices';
import {
  openCircuit,
  withSearches,
  type Asked,
  type Circuit,
  type DeviceResolver,
} from './circuit';
import { isLine, mapMembers, type LinedSheet } from './lines';
import type { SolveOptions } from './solvecontext';
import type { Settings } from './settings';
import { atRangeEnd, sizedDesign, type HoldOptions } from './sized';
import { hasDesign } from './states';
import { childPath, OWN_DEVICE, sameStructure, withoutRange, type SheetResult } from './types';

/** Which table a device is given: the one it is bound to, by its block path. */
export type Tables = (device: string, table: DeviceTable) => DeviceTable;
const AS_STORED: Tables = (_, table) => table;

/** The sized design of a sheet at one condition, ready to be evaluated. */
export interface HeldDesign {
  /** The sheet as it was sized, before its hardware was held. */
  readonly written: LinedSheet;
  /** The sheet with its hardware held, without its operating range. Each device is bound by its own
   *  block path. The sizes are not held where the design is open (openDesign). */
  readonly sheet: LinedSheet;
  /** The table of each device, by block path. */
  readonly tables: ReadonlyMap<string, DeviceTable>;
  /** The run that sized the design. */
  readonly sized: SheetResult;
  /** That run gave a value for each expression a corner check holds. */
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
  options?: HoldOptions,
): HeldDesign {
  const held = sizedDesign(doc, sized, options);
  const complete = held.unrecorded.length === 0;
  return { written: doc, ...withTables(held.doc, primary, resolve), sized, complete, settings };
}

/** The same design with its sheet as it was written, so its sizes follow from the typed values again. */
export const openDesign = (
  doc: LinedSheet,
  sized: SheetResult,
  primary: DeviceTable | undefined,
  resolve: DeviceResolver,
  settings: Settings | undefined,
): HeldDesign => ({
  written: doc,
  ...withTables(doc, primary, resolve),
  sized,
  complete: true,
  settings,
});

/** A held design with its sheet as it was written, on the same tables. */
export const asWritten = (design: HeldDesign): HeldDesign => ({
  ...design,
  sheet: boundByPath(withoutRange(design.written)),
  complete: true,
});

/** The design that such a sheet gave in the run `sized`, held on the same tables. */
export function heldFrom(design: HeldDesign, sized: SheetResult): HeldDesign {
  const { doc, unrecorded } = sizedDesign(design.written, sized);
  const sheet = boundByPath(withoutRange(doc));
  return { ...design, sheet, sized, complete: !unrecorded.length };
}

/** A sheet without its operating range and with the table of each of its devices. */
function withTables(
  doc: LinedSheet,
  primary: DeviceTable | undefined,
  resolve: DeviceResolver,
): Pick<HeldDesign, 'sheet' | 'tables'> {
  const bound = boundTo(withoutRange(doc), primary, resolve).doc;
  const tables = new Map<string, DeviceTable>();
  for (const [device, { table }] of devicesOf(bound, { table: primary }, resolve))
    if (table) tables.set(device, table);
  const sheet = boundByPath(bound);
  // The tables of its devices and the ends of its operating range change nothing about what depends on what.
  if (sheet !== doc) sameStructure(sheet, doc);
  return { sheet, tables };
}

/** A sheet with each device bound by its own path, so that one device can be given another table alone. */
const boundByPath = (doc: LinedSheet, path = ''): LinedSheet =>
  mapMembers(doc, (b) => {
    const at = childPath(path, b.name);
    return isLine(b) ? { ...b, device: at } : { ...b, doc: b.doc && boundByPath(b.doc, at) };
  });

/** One evaluation of the held design with the params in `set` at those values, each device on the
 *  table that `tables` gives it. Undefined where a value it holds was not recorded. */
export function evaluateHeld(
  design: HeldDesign,
  set: Readonly<Record<string, number>>,
  tables?: Tables,
): SheetResult | undefined {
  return design.complete ? evaluatePartly(design, set, tables) : undefined;
}

/** The sheet of a held design with the params in `set` at those values, and what gives each of its devices a
 *  table. */
function askedAt(
  design: HeldDesign,
  set: Readonly<Record<string, number>>,
  tables: Tables = AS_STORED,
): Asked {
  const give = (device: string): DeviceTable | undefined => {
    const t = design.tables.get(device);
    return t && tables(device, t);
  };
  return {
    doc: atRangeEnd(design.sheet, set),
    table: give(OWN_DEVICE),
    resolveDevice: Object.assign(give, { wasSized: true as const }),
  };
}

/** The same also where a value that it holds was not recorded. What rests on that value has no number then.
 *  `beside` says what the design has on almost the same tables. */
export function evaluatePartly(
  design: HeldDesign,
  set: Readonly<Record<string, number>>,
  tables?: Tables,
  beside: Pick<SolveOptions, 'near' | 'nearPoints' | 'notFound'> = {},
): SheetResult {
  const { doc, table, resolveDevice } = askedAt(design, set, tables);
  return evaluateSheet(doc, table, resolveDevice, {
    cornerCheck: true,
    operatingPoint: true,
    ...beside,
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

/** The circuit of a held design with the params in `set` at those values, with the values to find of its wiring. */
export function searchedCircuit(
  design: HeldDesign,
  set: Readonly<Record<string, number>>,
  tables?: Tables,
): Circuit {
  const asked = askedAt(design, set, tables);
  return openCircuit({ ...asked, doc: withSearches(asked) });
}

/** The evaluation where every device and search of it gave a result, and undefined otherwise. */
export const answered = (res: SheetResult | undefined): SheetResult | undefined =>
  res?.items && hasDesign(res.items) ? res : undefined;
