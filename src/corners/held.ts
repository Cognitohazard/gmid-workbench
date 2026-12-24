// The sized design of a sheet, held at one condition: every width and length stays, and only the
// operating point is found again, as in a corner check. What a caller changes from there is a typed
// value, the table under a device, or the sheet itself.
//
// Pure; zero DOM.

import type { ConditionKey, DeviceTable } from '../types';
import {
  OWN_DEVICE,
  withParams,
  withoutRange,
  type RunOptions,
  type SheetDoc,
  type SheetRefIndex,
  type SheetResult,
} from '../sheet';
import { cornerCheckDoc } from '../sheet/coverage';
import { openCircuit, type Circuit } from '../sheet/circuit';
import { boundTo, evaluateLines } from '../sheet/eval';
import { fingerOf, withFingers } from '../sheet/fingers';
import { belowOf, isLine, mapMembers, type LinedSheet } from '../sheet/lines';
import { devicesOf } from '../sheet/devices';
import { openedSheet } from '../sheet/resolve';
import { atRangeEnd } from '../sheet/sized';
import { hasDesign } from '../sheet/states';
import { childPath } from '../sheet/types';
import { sameCondition } from '../condition';
import {
  projectingResolver,
  runConditions,
  tableAt,
  valuesOf,
  type CharacterizedDevice,
  type ConditionRun,
  type DeviceLookup,
} from './index';

/** What holding a design takes besides the sheet, its devices and the condition. */
export interface HeldOptions extends Pick<RunOptions, 'settings'> {
  /** What runConditions returned for this sheet, this condition and this base, where the caller has
   *  it. Absent: it is run first. */
  readonly runs?: readonly ConditionRun[];
}

/** Which table a device is given: the one it is bound to, by its block path. */
export type Tables = (device: string, table: DeviceTable) => DeviceTable;
const AS_STORED: Tables = (_, table) => table;

/** The sized design of a sheet at one condition, ready to be evaluated. */
export interface HeldDesign {
  /** The sheet with its hardware held, without its operating range. Each device is bound by its own
   *  block path. */
  readonly sheet: LinedSheet;
  /** The table of each device, by block path. */
  readonly tables: ReadonlyMap<string, DeviceTable>;
  /** The run that sized the design gave a value for each expression a corner check holds. */
  readonly complete: boolean;
  readonly settings: HeldOptions['settings'];
}

function holdDesign(
  doc: LinedSheet,
  sized: SheetResult,
  primary: DeviceTable | undefined,
  resolve: ReturnType<typeof projectingResolver>,
  settings: HeldOptions['settings'],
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
  return { sheet, tables, complete: held.unrecorded.length === 0, settings };
}

/** One evaluation of the held design with the params in `set` at those values, each device on the
 *  table that `tables` gives it. Undefined where a value it holds was not recorded. */
export function evaluateHeld(
  design: HeldDesign,
  set: Readonly<Record<string, number>>,
  tables: Tables = AS_STORED,
): SheetResult | undefined {
  if (!design.complete) return undefined;
  const give = (device: string): DeviceTable | undefined => {
    const t = design.tables.get(device);
    return t && tables(device, t);
  };
  const sheet = withParams(atRangeEnd(design.sheet, set), set);
  return evaluateLines(sheet, give(OWN_DEVICE), give, {
    cornerCheck: true,
    operatingPoint: true,
    settings: design.settings,
  });
}

/** The circuit of a held design, with the directions of its tables. */
export const circuitOf = ({ sheet, tables }: HeldDesign): Circuit =>
  openCircuit({
    doc: sheet,
    table: tables.get(OWN_DEVICE),
    resolveDevice: (device) => tables.get(device),
  });

/** The evaluation where every device and search of it gave a result, and undefined otherwise. */
export const answered = (res: SheetResult | undefined): SheetResult | undefined =>
  res?.items && hasDesign(res.items) ? res : undefined;

/** The sized design of a sheet, held for its evaluation at `key`, with the condition's own run and
 *  the run that sized the design. Undefined design: there is none. */
export function heldAt(
  doc: SheetDoc | LinedSheet,
  primaryDevice: CharacterizedDevice,
  key: ConditionKey,
  deviceOf: DeviceLookup,
  refs: SheetRefIndex | undefined,
  base: ConditionKey,
  options: HeldOptions,
): { readonly run: ConditionRun; readonly sized: ConditionRun; readonly design?: HeldDesign } {
  const { settings } = options;
  const runs =
    options.runs ?? runConditions(doc, primaryDevice, [key], deviceOf, refs, base, { settings });
  const at = (k: ConditionKey): ConditionRun => runs.find((r) => sameCondition(r.key, k))!;
  const [run, sized] = [at(key), at(base)];
  if (!sized.result?.items || !hasDesign(sized.result.items)) return { run, sized };
  const sheet = openedSheet(doc, refs).doc;
  return {
    run,
    sized,
    design: holdDesign(
      sheet,
      sized.result,
      valuesOf(tableAt(primaryDevice, key, fingerOf(withFingers(sheet)))),
      projectingResolver(deviceOf, key, primaryDevice),
      settings,
    ),
  };
}
