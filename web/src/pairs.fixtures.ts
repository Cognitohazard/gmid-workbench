// A sheet with its design for a test, from one file that has the numbers in the fields.

import { sheetFile } from '@gmid/mostab-core';

type Pair = sheetFile.Pair;

export const pairOf = (file: object): Pair => sheetFile.split(file as sheetFile.FileSheet);

/** What a change made. A refused one fails the test with its reason. */
export function made(change: sheetFile.Change): Pair {
  if ('refused' in change) throw new Error(change.refused);
  return change.pair;
}
