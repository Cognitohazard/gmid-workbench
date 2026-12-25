// The sized design of a sheet, held at one of the conditions of its device tables.
//
// Pure; zero DOM.

import type { ConditionKey } from '../types';
import type { RunOptions, SheetDoc, SheetRefIndex } from '../sheet';
import type { HeldDesign } from '../sheet/held';
import type { LinedSheet } from '../sheet/lines';
import { openedSheet } from '../sheet/resolve';
import { hasDesign } from '../sheet/states';
import { sameCondition } from '../condition';
import {
  designAt,
  runConditions,
  type CharacterizedDevice,
  type CompliancePoint,
  type ConditionRun,
  type DeviceLookup,
} from './index';

/** What holding a design takes besides the sheet, its devices and the condition. */
export interface HeldOptions extends Pick<RunOptions, 'settings'> {
  /** What runConditions returned for this sheet, this condition and this base, where the caller has
   *  it. Absent: it is run first. */
  readonly runs?: readonly ConditionRun[];
  /** Also hold what a design without every value has, where a point of this condition waits for the error of
   *  its requirements (Compared.notCompared). */
  readonly partly?: true;
}

/** Whether the verdict of a point waits for the table errors of its requirements. */
const isWaiting = ({ verdict }: CompliancePoint): boolean => verdict?.notCompared === true;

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
  const { settings, partly } = options;
  const runs =
    options.runs ??
    runConditions(doc, primaryDevice, [key], deviceOf, refs, base, {
      settings,
      trial: true,
    });
  const at = (k: ConditionKey): ConditionRun => runs.find((r) => sameCondition(r.key, k))!;
  const [run, sized] = [at(key), at(base)];
  const isHeld = hasDesign(sized.result?.items ?? []) || (partly && run.points.some(isWaiting));
  if (!sized.result?.items || !isHeld) return { run, sized };
  const sheet = openedSheet(doc, refs).doc;
  return {
    run,
    sized,
    design: designAt(sheet, sized.result, primaryDevice, key, deviceOf, settings),
  };
}
