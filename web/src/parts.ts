// The transistors and the blocks of a sheet, found by name. A path has the names from the top sheet down
// to one of them, such as `['bias', 'ref']`, and the path of the sheet itself is empty. The app finds and
// changes each one through the functions here, so no other file knows where a sheet file holds them.

import {
  PATH_SEP,
  sheetFile,
  type SheetBlock,
  type SheetBlockReport,
  type SheetDoc,
  type SheetResult,
} from '@gmid/mostab-core';

type FileSheet = sheetFile.FileSheet;
/** A sheet as the bench keeps it: a stored sheet, or a sheet file. */
export type KeptSheet = SheetDoc | FileSheet;
const isFile = (sheet: KeptSheet): sheet is FileSheet =>
  sheet.formatVersion === sheetFile.FILE_VERSION;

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

/** A place where a sheet file can name the device of a transistor or of a block. */
interface DevicePlace extends Omit<PartOnDevice, 'device'> {
  readonly at: sheetFile.EntryPath;
  /** The device that it names there. */
  readonly device?: string;
  /** The device that it has without it: the one that the sheets of its blocks name. */
  readonly without?: string;
}

/** The device that an entry names. */
const deviceOf = (part: object): string | undefined =>
  'device' in part && typeof part.device === 'string' && part.device ? part.device : undefined;

/** Every such place of a sheet file, also inside its blocks. The entry of a block names each device in it,
 *  also in the blocks further in, so its sheet stays the version that the designer took. */
const devicePlaces = (file: FileSheet): DevicePlace[] => [
  ...sheetFile.listOf(file, 'transistors').map((t, i): DevicePlace => ({
    path: [String(t.name)],
    kind: 'transistor',
    at: ['transistors', i, 'device'],
    device: deviceOf(t),
  })),
  ...sheetFile.listOf(file, 'blocks').flatMap((block, i): DevicePlace[] => {
    const path = [String(block.name)];
    return [
      { path, kind: 'block', at: ['blocks', i, 'device'], device: deviceOf(block) },
      ...placesIn(file, block, [], () => undefined).map((place) => {
        const way = place.path.join(PATH_SEP);
        const at = ['blocks', i, 'devices', way];
        return { ...place, path: [...path, ...place.path], at, device: block.devices?.[way] };
      }),
    ];
  }),
];

/** The places in a block of `sheet`, which is at `within` in a block of the file. `around` gives the device
 *  that the blocks between the two name for a place. */
function placesIn(
  sheet: FileSheet,
  block: Partial<sheetFile.FileBlock>,
  within: PartPath,
  around: (way: string) => string | undefined,
): Omit<DevicePlace, 'at' | 'device'>[] {
  const copies = sheetFile.listOf(sheet, 'sheets');
  const own = copies.find(({ name }) => name !== undefined && name === block.ref)?.sheet;
  if (!own) return [];
  const place = (kind: PartOnDevice['kind'], part: { readonly name?: string }) => {
    const path = [...within, String(part.name)];
    return { path, kind, without: around(path.join(PATH_SEP)) ?? deviceOf(part) };
  };
  return [
    ...sheetFile.listOf(own, 'transistors').map((t) => place('transistor', t)),
    ...sheetFile.listOf(own, 'blocks').flatMap((b) => {
      const here = place('block', b);
      const inside = `${here.path.join(PATH_SEP)}${PATH_SEP}`;
      const ofEntry = (way: string) => around(way) ?? b.devices?.[way.slice(inside.length)];
      return [here, ...placesIn(own, b, here.path, ofEntry)];
    }),
  ];
}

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
  if (isFile(sheet)) {
    const place = devicePlaces(sheet).find((p) => p.path.join() === path.join());
    const named = device === place?.without ? undefined : device || undefined;
    return place ? sheetFile.withEntry(sheet, place.at, named) : sheet;
  }
  return withPart(sheet, path, (part) => {
    if (device) return { ...part, device };
    const { device: _, ...rest } = part;
    return rest;
  });
}

/** Every transistor and block that names a device of its own. The inside of a sheet from the library
 *  belongs to the library, so nothing in it is listed. A sheet file holds its own copy of each sheet, so
 *  the transistors in its blocks are listed too. */
export function devicesNamed(sheet: KeptSheet, within: PartPath = []): PartOnDevice[] {
  if (isFile(sheet))
    return devicePlaces(sheet).flatMap(({ path, kind, device, without }) => {
      const named = device ?? without;
      return named ? [{ path, kind, device: named }] : [];
    });
  return partsOf(sheet).flatMap((part) => {
    const path = [...within, part.name];
    const device = deviceOf(part);
    const own: PartOnDevice[] = device ? [{ path, kind: 'block', device }] : [];
    return [...own, ...(part.doc && !part.ref ? devicesNamed(part.doc, path) : [])];
  });
}
