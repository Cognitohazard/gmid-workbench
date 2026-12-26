// The transistors and the blocks of a sheet, found by name. A path has the names from the top sheet down
// to one of them, such as `['bias', 'ref']`, and the path of the sheet itself is empty. The app finds and
// changes each one through the functions here, so no other file knows where a design names their tables.

import {
  PATH_SEP,
  sheetFile,
  type SheetBlock,
  type SheetBlockReport,
  type SheetDoc,
  type SheetResult,
} from '@gmid/mostab-core';

/** A sheet as the bench keeps it: a sheet in an earlier format, or one with its design. */
export type KeptSheet = SheetDoc | sheetFile.Pair;
const isPair = (sheet: KeptSheet): sheet is sheetFile.Pair => 'design' in sheet;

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

/** A transistor or a block that names a device of its own. */
export interface PartOnDevice {
  readonly path: PartPath;
  readonly kind: 'transistor' | 'block';
  readonly device: string;
}

/** The device that an entry names. */
const deviceOf = (part: object): string | undefined =>
  'device' in part && typeof part.device === 'string' && part.device ? part.device : undefined;

/** The sheet with the transistor or the block at a path on another device, in the same place of its entry.
 *  Without a device, it follows the sheet around it. */
export function withDevice<S extends KeptSheet>(
  sheet: S,
  path: PartPath,
  device: string | undefined,
): S;
export function withDevice(
  sheet: KeptSheet,
  path: PartPath,
  device: string | undefined,
): KeptSheet {
  if (isPair(sheet)) {
    const change = sheetFile.setTable(sheet, [path.join(PATH_SEP)], device ?? '');
    return 'pair' in change ? change.pair : sheet;
  }
  return withPart(sheet, path, (part) => {
    if (device) return { ...part, device };
    const { device: _, ...rest } = part;
    return rest;
  });
}

/** Every transistor and block that names a device of its own. A design names those of transistors, also in
 *  its blocks. The inside of an earlier sheet from the library belongs to the library, so nothing in it is
 *  listed. */
export function devicesNamed(sheet: KeptSheet, within: PartPath = []): PartOnDevice[] {
  if (isPair(sheet))
    return Object.entries(sheet.design.tables ?? {}).map(([address, device]) => ({
      path: address.split(PATH_SEP),
      kind: 'transistor',
      device,
    }));
  return partsOf(sheet).flatMap((part) => {
    const path = [...within, part.name];
    const device = deviceOf(part);
    const own: PartOnDevice[] = device ? [{ path, kind: 'block', device }] : [];
    return [...own, ...(part.doc && !part.ref ? devicesNamed(part.doc, path) : [])];
  });
}
