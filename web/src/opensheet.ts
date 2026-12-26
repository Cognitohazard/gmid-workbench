// How the app opens a sheet: a file from the disk, a stored sheet, or one of the library. Each opens as a
// sheet and the design that holds its numbers. A sheet in an earlier format is converted, and a sheet that
// can't be read gives the reason.

import { formatQuantity, sheetFile } from '@gmid/mostab-core';

/** What a conversion changed, as it stands beside the converted sheet. */
export interface SheetReport extends sheetFile.ConversionReport {
  /** The values that differ from the earlier sheet, once the design was calculated. */
  readonly moved?: readonly sheetFile.MovedValue[];
  /** Whether the designer closed the line about it. */
  readonly isClosed?: boolean;
}

/** A sheet that could be read: the sheet with the one of each block, its design, and what a conversion
 *  changed. */
export interface LoadedSheet {
  readonly pair: sheetFile.Pair;
  readonly report?: SheetReport;
  /** What the design has for a part or a value that the sheet doesn't have. It is not used. */
  readonly unused?: readonly string[];
}

/** The sheets that a block can use, by their names, and the numbers of the example of each. A sheet in an
 *  earlier format can leave a number of a block to the library. */
export interface Shelf {
  readonly library: sheetFile.Library;
  readonly examples?: sheetFile.Examples;
}

/** The longest text that is read as a sheet. It is refused before it is parsed. */
export const MAX_SHEET_BYTES = 2_000_000;

/** The sheet in `source`, which is the text of a file or its data, or the reason why it can't be read. */
export function opened(
  source: unknown,
  { library, examples }: Shelf,
): LoadedSheet | { readonly refused: string } {
  if (typeof source === 'string' && source.length > MAX_SHEET_BYTES)
    return {
      refused: `The file is larger than ${formatQuantity(MAX_SHEET_BYTES, 'B')}, the limit for a sheet. A sheet file holds a few kilobytes.`,
    };
  const { pair, report, findings } = sheetFile.openSheet(source, library, examples);
  if (!pair) return { refused: findings[0].message };
  const unused = findings.filter((f) => f.inDesign && f.severity === 'warning');
  return {
    pair,
    ...(report ? { report } : {}),
    ...(unused.length ? { unused: unused.map((f) => f.message) } : {}),
  };
}

/** A sheet as the browser keeps it. An earlier version kept one `sheet` or `file` with its numbers. */
export interface StoredSheet {
  readonly pair?: unknown;
  readonly file?: unknown;
  readonly sheet?: unknown;
}

/** A stored sheet as `opened` takes it. */
export function sourceOf({ pair, file, sheet }: StoredSheet): unknown {
  if (pair === undefined) return file ?? sheet;
  const { sheet: own, design } = (pair ?? {}) as { sheet?: unknown; design?: unknown };
  const isObject = (part: unknown): boolean => typeof part === 'object' && part !== null;
  return isObject(own) && isObject(design) ? sheetFile.projectOf(pair as sheetFile.Pair) : pair;
}

/** A report as it was stored beside its sheet, or undefined for anything else. */
export function storedReport(stored: unknown): SheetReport | undefined {
  const { removed, toSet, renamed, moved = [] } = (stored ?? {}) as Partial<SheetReport>;
  const isList = (list: unknown): boolean =>
    Array.isArray(list) && list.every((entry) => typeof entry === 'object' && entry !== null);
  return [removed, toSet, renamed, moved].every(isList) ? (stored as SheetReport) : undefined;
}
