// What a parameter and a check are called on screen, and the unit each is shown in: one place
// for every reader (the sheet panel, the picker, the sensitivity view, an export). The sheet
// document is the source: each parameter and check may carry its label and display unit, and a
// check's unit otherwise comes from the parameter or equation it reads. The scripting name
// (`name`, `id`) is what expressions read; it is never replaced, only shown beside the label.

import type { SheetBlock, SheetCheck, SheetDoc, SheetGivens, SheetVar } from './types';
import { RANGE_END_SEP, REGION_CHECK_ID, regionRequirement, unitOfSides } from './types';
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

/** The region check of a device by the region it requires: "saturation", or "triode region". */
function regionLabel(givens: SheetGivens | undefined): string {
  const region = regionRequirement(givens)?.region;
  return region === 'triode' ? 'triode region' : (region ?? 'region');
}

/** The sheet at a block path below `doc`. A block that only references a sheet is read through
 *  `resolve`, where the reader gives one. */
function sheetAt<D extends Pick<SheetDoc, 'blocks'>>(
  doc: D | undefined,
  path: readonly string[],
  resolve?: (ref: string) => SheetDoc | undefined,
): D | SheetDoc | undefined {
  let at: D | SheetDoc | undefined = doc;
  for (const name of path) {
    const b: SheetBlock | undefined = at?.blocks?.find((q) => q.name === name);
    at = b?.doc ?? (b?.ref !== undefined ? resolve?.(b.ref) : undefined);
  }
  return at;
}

/** A check of `doc` by id (a range-end-qualified id names its own check), in the designer's
 *  words; its id where the sheet gives none or has no such check. A check inside a block is named
 *  by its path (`nmir_r.region`): its label in the block's sheet, after the block's name, and the
 *  region check that the engine adds by the region that the block's device requires. A block that only references a
 *  sheet is read through `resolve`, where the reader gives one. */
export function checkLabelOf(
  doc: Pick<SheetDoc, 'checks'> | undefined,
  id: string,
  resolve?: (ref: string) => SheetDoc | undefined,
): string {
  const own = ownCheckId(id);
  const c = doc?.checks.find((q) => q.id === own);
  if (c) return checkLabel(c);
  const parts = own.split('.');
  if (parts.length < 2) return own;
  const path = parts.slice(0, -1);
  const last = parts[parts.length - 1];
  const at = sheetAt<Pick<SheetDoc, 'checks' | 'blocks' | 'givens'>>(doc, path, resolve);
  const inner = at?.checks.find((q) => q.id === last);
  if (inner) return `${checkLabel(inner)} of ${path.join('.')}`;
  if (last !== REGION_CHECK_ID) return own;
  return `${regionLabel(at?.givens)} of ${path.join('.')}`;
}

/** The unit a check of `doc` is measured in, by id (checkUnit). */
export function checkUnitOf(
  doc: Pick<SheetDoc, 'params' | 'equations' | 'checks'> | undefined,
  id: string,
): string | undefined {
  const c = doc?.checks.find((q) => q.id === ownCheckId(id));
  return doc && c ? checkUnit(doc, c) : undefined;
}

/**
 * A side of a check of `doc` as a reader reads it: in the unit the sheet shows that check in,
 * else its own unit, spelled as a reader writes it; the number alone for a check the sheet does
 * not write (one the engine adds). A check inside a block is named by its path, as checkLabelOf
 * names it.
 */
export function checkSideText(
  doc: Pick<SheetDoc, 'params' | 'equations' | 'checks' | 'blocks'> | undefined,
  id: string,
  v: number,
): string {
  const own = ownCheckId(id);
  let at = doc;
  let c = doc?.checks.find((q) => q.id === own);
  if (!c) {
    const parts = own.split('.');
    at = sheetAt(doc, parts.slice(0, -1));
    c = at?.checks.find((q) => q.id === parts[parts.length - 1]);
  }
  if (!at || !c) return formatDisplay(v, undefined, undefined);
  return formatDisplay(v, checkUnit(at, c), checkDisplayUnit(at, c), false, true);
}
