// The sheets that the blocks of an earlier sheet name. Pure; zero DOM.

import { MAX_BLOCK_DEPTH } from '../../types';
import { isSheetFile } from '../entries';
import type { FileSheet } from '../form';
import type { OldSheet } from './oldsheet';

/** The sheets that a block can name, each an earlier one or a sheet file. */
export type OldLibrary = ReadonlyMap<string, OldSheet | FileSheet>;

/** The path of the sheet that `ref` names: a whole path, or the last part of one where no other sheet has
 *  the same. */
export function pathOf(library: OldLibrary, ref: string | undefined): string | undefined {
  if (ref === undefined || library.has(ref)) return ref;
  const paths = [...library.keys()].filter((path) => path.slice(path.lastIndexOf('/') + 1) === ref);
  return paths.length === 1 ? paths[0] : undefined;
}

/** How many sheets the blocks can bring in. Real sheets have some tens of blocks, but a few small files
 *  that name one another can have millions. */
export const MAX_SHEETS = 256;

/** The sheet with the earlier sheet of each block, and of the blocks inside. A block that names a sheet
 *  file, a sheet that isn't there or one that is around the block stays without one. */
export function withBlockSheets(sheet: OldSheet, library: OldLibrary): OldSheet {
  let left = MAX_SHEETS;
  const filled = (at: OldSheet, around: readonly string[]): OldSheet =>
    at.blocks
      ? {
          ...at,
          blocks: at.blocks.map((block) => {
            if (block.doc) return { ...block, doc: filled(block.doc, around) };
            const path = pathOf(library, block.ref);
            const found = path === undefined ? undefined : library.get(path);
            const isOpen = !!found && !isSheetFile(found) && !around.includes(path!);
            if (!isOpen || around.length >= MAX_BLOCK_DEPTH || !left) return block;
            left -= 1;
            return { ...block, doc: filled(found, [...around, path!]) };
          }),
        }
      : at;
  return filled(sheet, []);
}
