// The finger width that a table describes. A transistor is drawn as a number of equal fingers, and the
// width of one finger changes gm/gds, the current for each micrometre and V_GS. So each finger width has
// tables of its own, and no table is read in place of one of another finger width.
//
// Pure; zero DOM.

import { extraScalar } from './condition';
import type { AnyTable } from './types';
import { formatQuantity, UNIT_SPACE } from './units';

/** How near two finger widths are that count as one, as a fraction of the wider one. */
const SAME = 1e-3;

/** Whether two finger widths [m] are one: the number in a header and the one that a designer types can
 *  differ in the last digits. */
export const isSameFinger = (a: number, b: number): boolean =>
  Math.abs(a - b) <= SAME * Math.max(a, b);

/** A finger width as a reader sees it. */
export const fingerText = (width: number): string => formatQuantity(width, 'm');

/** The finger width of a table as a part of its name. Empty where its device has tables of one, the widths
 *  in `loaded`. */
export const fingerPart = (finger: number | undefined, loaded: readonly number[]): string =>
  loaded.length > 1 && finger !== undefined ? `${fingerText(finger)}${UNIT_SPACE}finger` : '';

/** The name of a device whose tables of one finger width are meant. */
export const fingerName = (
  device: string,
  finger: number | undefined,
  loaded: readonly number[],
): string => [device, fingerPart(finger, loaded)].filter(Boolean).join(' · ');

/** The width [m] of one finger of the transistor that a table describes: `# finger_width:` where the
 *  header has it, else `# W:`. A table of a transistor with several fingers states both. Undefined
 *  where the header has neither, or none that is a width. */
export function fingerWidthOf(table: Pick<AnyTable, 'meta'>): number | undefined {
  const stated = Number(extraScalar(table, FINGER_WIDTH));
  if (stated > 0 && Number.isFinite(stated)) return stated;
  const { W } = table.meta;
  return W !== undefined && W > 0 ? W : undefined;
}

/** The header that states the width of one finger. The importer keeps it as written. */
export const FINGER_WIDTH = 'finger_width';

/** The tables of one device that describe one finger width [m]. No `width` where they state none. */
export interface FingerTables {
  readonly width?: number;
  readonly tables: readonly AnyTable[];
}

/**
 * The tables of one device by finger width, the narrowest first. Each group keeps the order of
 * `tables`. A table that states no width is no other one, so it joins the only width there is. Between
 * several widths, nothing says which one it is, so it stands apart.
 */
export function byFinger(tables: readonly AnyTable[]): readonly FingerTables[] {
  const widths: number[] = [];
  const of = tables.map((t) => {
    const width = fingerWidthOf(t);
    if (width === undefined) return undefined;
    const known = widths.find((w) => isSameFinger(w, width));
    if (known === undefined) widths.push(width);
    return known ?? width;
  });
  if (widths.length <= 1) return tables.length ? [{ width: widths[0], tables }] : [];
  const groups = widths
    .sort((a, b) => a - b)
    .map((width): FingerTables => ({ width, tables: tables.filter((_, i) => of[i] === width) }));
  const blank = tables.filter((_, i) => of[i] === undefined);
  return blank.length ? [...groups, { tables: blank }] : groups;
}
