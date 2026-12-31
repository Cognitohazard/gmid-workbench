// The nodes of a sheet that hold their charge, because only switches that are off reach them.

import { structureMessage, type SheetResult, type sheetFile } from '@gmid/mostab-core';

/** A node that holds its charge, so the designer types its voltage. */
export interface HeldNode {
  readonly at: sheetFile.StatementPlace;
  /** Which switches are off, and what to do. */
  readonly says: string;
}

/** The nodes of a result that only switches which are off reach. */
export const heldNodes = ({ structure = [] }: Pick<SheetResult, 'structure'>): HeldNode[] =>
  structure.flatMap((f) =>
    f.off ? (f.statements ?? []).map((at) => ({ at, says: structureMessage([f]) })) : [],
  );
