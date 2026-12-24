// The transistors and the blocks of a sheet, found by name. A path has the names from the top sheet down
// to one of them, such as `['bias', 'ref']`, and the path of the sheet itself is empty. The app finds and
// changes each one through the functions here, so no other file knows where a sheet file holds them.

import type { SheetBlock, SheetBlockReport, SheetDoc, SheetResult } from '@gmid/mostab-core';

/** The names from the top sheet down to a transistor or a block. */
export type PartPath = readonly string[];

/** The transistors and the blocks that a sheet writes. A stored sheet in a format that the app doesn't read
 *  can hold anything there. */
const partsOf = (doc: SheetDoc | undefined): SheetBlock[] =>
  Array.isArray(doc?.blocks) ? doc.blocks.filter(Boolean) : [];

/** What a sheet writes at a path. Undefined where it writes nothing there, for example inside a block
 *  whose sheet is in the library. */
export function partAt(doc: SheetDoc, path: PartPath): SheetBlock | undefined {
  let part: SheetBlock | undefined;
  let sheet: SheetDoc | undefined = doc;
  for (const name of path) {
    part = partsOf(sheet).find((b) => b.name === name);
    sheet = part?.doc;
  }
  return part;
}

/** What a result says about the transistor or the block at a path. */
export function reportAt(
  result: Pick<SheetResult, 'blocks'> | undefined,
  path: PartPath,
): SheetBlockReport | undefined {
  let report: SheetBlockReport | undefined;
  let blocks = result?.blocks;
  for (const name of path) {
    report = blocks?.find((b) => b.name === name);
    blocks = report?.blocks;
  }
  return report;
}

/** The names of the transistors and the blocks in a sheet, in the order of the file. */
export const partsIn = (doc: SheetDoc): string[] => partsOf(doc).map((b) => b.name);

/** The sheet with what it writes at a path changed by `change`. Everything else stays the same object,
 *  and so does the whole sheet where it writes nothing there. */
export function withPart(
  doc: SheetDoc,
  path: PartPath,
  change: (part: SheetBlock) => SheetBlock,
): SheetDoc {
  const [name, ...rest] = path;
  const part = partAt(doc, [name]);
  if (!part || (rest.length && !part.doc)) return doc;
  const next = rest.length ? { ...part, doc: withPart(part.doc!, rest, change) } : change(part);
  return { ...doc, blocks: doc.blocks?.map((b) => (b === part ? next : b)) };
}

/** The sheet with the transistor or the block at a path on another device, in the same place of its entry.
 *  Without a device, it follows the sheet around it. */
export const withDevice = (doc: SheetDoc, path: PartPath, device: string | undefined): SheetDoc =>
  withPart(doc, path, (part) => {
    if (device) return { ...part, device };
    const { device: _, ...rest } = part;
    return rest;
  });

/** The device that a transistor or a block reads: the one that it names, or that of the nearest block
 *  around it that names one. Undefined for the active device. */
export const deviceAt = (doc: SheetDoc, path: PartPath): string | undefined =>
  path
    .map((_, i) => partAt(doc, path.slice(0, i + 1))?.device)
    .findLast((device) => typeof device === 'string' && device !== '');

/** Every transistor and block that names a device of its own, with its path. The inside of a sheet from
 *  the library belongs to the library, so nothing in it is listed. */
export function devicesNamed(
  doc: SheetDoc,
  within: PartPath = [],
): { path: PartPath; device: string }[] {
  return partsOf(doc).flatMap((part) => {
    const path = [...within, part.name];
    const own =
      typeof part.device === 'string' && part.device ? [{ path, device: part.device }] : [];
    return [...own, ...(part.doc && !part.ref ? devicesNamed(part.doc, path) : [])];
  });
}
