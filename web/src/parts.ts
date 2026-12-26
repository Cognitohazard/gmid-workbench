// The transistors and the blocks of a sheet, found by name. A path has the names from the top sheet down
// to one of them, such as `['bias', 'ref']`, and the path of the sheet itself is empty. The app finds and
// changes each one through the functions here, so no other file knows where a design names their tables.

import { PATH_SEP, sheetFile } from '@gmid/mostab-core';

type Pair = sheetFile.Pair;

/** The names from the top sheet down to a transistor or a block. */
export type PartPath = readonly string[];

/** A transistor with a table of its own. */
export interface PartOnDevice {
  readonly path: PartPath;
  readonly device: string;
}

/** The sheet with the transistor or the block at a path on another table. Without one, it follows the table
 *  that the panel is on. */
export function withDevice(pair: Pair, path: PartPath, device: string | undefined): Pair {
  const change = sheetFile.setTable(pair, [path.join(PATH_SEP)], device ?? '');
  return 'pair' in change ? change.pair : pair;
}

/** Every transistor that names a table of its own, also in the blocks. The design holds these names. */
export const devicesNamed = ({ design }: Pair): PartOnDevice[] =>
  Object.entries(design.tables ?? {}).map(([address, device]) => ({
    path: address.split(PATH_SEP),
    device,
  }));
