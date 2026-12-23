// What a parameter and a check are called on screen, and the unit each is shown in: one place
// for every reader (the sheet panel, the picker, the sensitivity view, an export). The sheet
// document is the source: each parameter and check may carry its label and display unit, and a
// check's unit otherwise comes from the parameter or equation it reads. The scripting name
// (`name`, `id`) is what expressions read; it is never replaced, only shown beside the label.

import type { SheetBlock, SheetCheck, SheetDoc, SheetGivens, SheetVar } from './types';
import {
  MIN_WIDTH_CHECK_ID,
  PATH_SEP,
  RANGE_END_SEP,
  REGION_CHECK_ID,
  engineCheck,
  regionRequirement,
  unitOfSides,
  type EngineCheckId,
} from './types';
import { formatDisplay } from '../units/display';

/** A parameter in the designer's words, or its scripting name where the sheet gives none. */
export const paramLabel = (p: Pick<SheetVar, 'name' | 'label'>): string => p.label ?? p.name;

/** A check in the designer's words, or its id where the sheet gives none. */
export const checkLabel = (c: Pick<SheetCheck, 'id' | 'label'>): string => c.label ?? c.id;

/** The side of a check that is a parameter or equation, as written. */
const sideNames = (c: Pick<SheetCheck, 'lhs' | 'rhs'>): string[] => [c.lhs.trim(), c.rhs.trim()];

/** The unit both sides of a check are in: its own `unit`, else the unit of the first side that
 *  is a parameter or equation stating one. Undefined where neither says. */
export function checkUnit(
  doc: Pick<SheetDoc, 'params' | 'equations'>,
  c: Pick<SheetCheck, 'lhs' | 'rhs' | 'unit'>,
): string | undefined {
  return c.unit ?? unitOfSides(doc, ...sideNames(c));
}

/** The unit a check's sides are shown in: its own `displayUnit`, else the display unit of the
 *  first side that is a parameter stating one (a gain target shown in dB shows the gain it is
 *  checked against in dB too). */
export function checkDisplayUnit(
  doc: Pick<SheetDoc, 'params'>,
  c: Pick<SheetCheck, 'lhs' | 'rhs' | 'displayUnit'>,
): string | undefined {
  if (c.displayUnit) return c.displayUnit;
  for (const n of sideNames(c)) {
    const d = doc.params.find((p) => p.name === n)?.displayUnit;
    if (d) return d;
  }
  return undefined;
}

/** A check id without the range end it may be qualified by (`CM_dc=lo@gain-spec` → `gain-spec`). */
const ownCheckId = (id: string): string => {
  const at = id.indexOf(RANGE_END_SEP);
  return at < 0 ? id : id.slice(at + RANGE_END_SEP.length);
};

/** A parameter of `doc` by name, in the designer's words; its name where the sheet gives none
 *  or has no such parameter. */
export function paramLabelOf(doc: Pick<SheetDoc, 'params'> | undefined, name: string): string {
  const p = doc?.params.find((q) => q.name === name);
  return p ? paramLabel(p) : name;
}

/** A check that the engine adds to a device, in words: the region it requires ("saturation", or
 *  "triode region"), or "smallest width". */
function addedLabel(id: EngineCheckId, givens: SheetGivens | undefined): string {
  if (id === MIN_WIDTH_CHECK_ID) return 'smallest width';
  const region = regionRequirement(givens)?.region;
  return region === 'triode' ? 'triode region' : (region ?? 'region');
}

/** What the readers below take of a sheet to find a check by its id. */
type Holder = Pick<SheetDoc, 'checks' | 'blocks' | 'givens'>;

/** The sheet that holds a check, by the check's tree key: `doc` for its own, or the sheet of the
 *  block that a path names (`nmir_r.region`), with the path and the id there. A block that only
 *  references a sheet is read through `resolve`, where the reader gives one. */
function holderOf<D extends Partial<Holder>>(
  doc: D | undefined,
  key: string,
  resolve?: (ref: string) => SheetDoc | undefined,
): { at: D | SheetDoc | undefined; path: string[]; id: string } {
  const path = key.split(PATH_SEP);
  const id = path.pop() ?? key;
  let at: D | SheetDoc | undefined = doc;
  for (const name of path) {
    const b: SheetBlock | undefined = at?.blocks?.find((q) => q.name === name);
    at = b?.doc ?? (b?.ref !== undefined ? resolve?.(b.ref) : undefined);
  }
  return { at, path, id };
}

/** Which of the checks that the engine adds this is, if any: no sheet writes those. */
const addedCheck = ({
  at,
  id,
}: {
  at: Partial<Holder> | undefined;
  id: string;
}): EngineCheckId | undefined => engineCheck(id, at?.givens);

/** A check of `doc` by id (a range-end-qualified id names its own check), in the designer's
 *  words; its id where the sheet gives none or has no such check. A check inside a block is named
 *  by its path (`nmir_r.region`): its label in the block's sheet, after the block's name, and a check
 *  that the engine adds in the words of addedLabel. A block that only references a sheet is read
 *  through `resolve`, where the reader gives one. */
export function checkLabelOf(
  doc: Pick<SheetDoc, 'checks'> | undefined,
  id: string,
  resolve?: (ref: string) => SheetDoc | undefined,
): string {
  const own = ownCheckId(id);
  const c = doc?.checks.find((q) => q.id === own);
  if (c) return checkLabel(c);
  const held = holderOf<Partial<Holder>>(doc, own, resolve);
  const { at, path } = held;
  if (!path.length) {
    const added = addedCheck(held);
    return added ? addedLabel(added, at?.givens) : own;
  }
  const inner = at?.checks?.find((q) => q.id === held.id);
  if (inner) return `${checkLabel(inner)} of ${path.join(PATH_SEP)}`;
  if (held.id !== REGION_CHECK_ID && held.id !== MIN_WIDTH_CHECK_ID) return own;
  return `${addedLabel(held.id, at?.givens)} of ${path.join(PATH_SEP)}`;
}

/** The unit each check that the engine adds is measured in. */
const ADDED_UNIT: Readonly<Record<EngineCheckId, string>> = {
  [REGION_CHECK_ID]: 'V',
  [MIN_WIDTH_CHECK_ID]: 'm',
};

/** The unit a check of `doc` is measured in, by id (checkUnit). The check of a device's region
 *  requirement compares two voltages, and the check of the smallest width two widths, also in a
 *  block. */
export function checkUnitOf(
  doc: Pick<SheetDoc, 'params' | 'equations' | 'checks'> | undefined,
  id: string,
): string | undefined {
  const c = doc?.checks.find((q) => q.id === ownCheckId(id));
  if (doc && c) return checkUnit(doc, c);
  const added = addedCheck(holderOf(doc, ownCheckId(id)));
  return added && ADDED_UNIT[added];
}

/**
 * A side of a check of `doc` as a reader reads it: in the unit the sheet shows that check in,
 * else its own unit, spelled as a reader writes it; in ADDED_UNIT for a check that the engine adds,
 * and the number alone for any other check the sheet does not write. A check inside a
 * block is named by its path, as checkLabelOf names it.
 */
export function checkSideText(
  doc: Pick<SheetDoc, 'params' | 'equations' | 'checks' | 'blocks'> | undefined,
  id: string,
  v: number,
): string {
  const own = ownCheckId(id);
  const written = doc?.checks.some((q) => q.id === own);
  const { at, id: last } = written ? { at: doc, id: own } : holderOf(doc, own);
  const c = at?.checks.find((q) => q.id === last);
  if (!at || !c) return formatDisplay(v, checkUnitOf(doc, id), undefined, false, true);
  return formatDisplay(v, checkUnit(at, c), checkDisplayUnit(at, c), false, true);
}
