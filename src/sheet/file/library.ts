// The copy of a library's sheet in the file of a sheet that uses it as a block: whether the library has
// another version, and which one is newer. A sheet is calculated with its own copies, so nothing here
// changes a result.
//
// Two facts decide. `libraryVersion` beside the copy is the version of the library's sheet when the
// designer last took it, or last kept the copy. `metadata.saved` in a sheet is the time at which it was
// last saved to a library.
//
// Pure; zero DOM.

import { versionOf } from './compare';
import { at, withEntry } from './entries';
import type { FileCopy, FileSheet } from './form';

/** What a block says of its version: the library has a newer one, or the sheet has one of its own. */
export type VersionMark = 'newer version' | 'own version';

/** The mark of a block, or undefined where the library has the same version. `library` is the sheet of
 *  that name in the library, if it has one. */
export function markOf(
  { libraryVersion, sheet }: Omit<FileCopy, 'name'>,
  library: FileSheet | undefined,
): VersionMark | undefined {
  if (!library) return 'own version';
  const version = versionOf(library);
  if (versionOf(sheet) === version) return undefined;
  // The designer changed the copy, or kept it when the library had this version.
  if (libraryVersion === version) return 'own version';
  const [ours, theirs] = [timeOf(sheet), timeOf(library)];
  if (ours !== undefined && theirs !== undefined && ours !== theirs)
    return theirs > ours ? 'newer version' : 'own version';
  // Whoever changes the library's file in a text editor leaves its time as it is.
  return libraryVersion === undefined ? 'own version' : 'newer version';
}

/** The library's sheet as the copy that a block gets when it is placed or updated. */
export const copyOf = (name: string, library: FileSheet): FileCopy =>
  keptAgainst({ name, sheet: library }, library);

/** The copy after the designer kept it, although the library has another version. */
export const keptAgainst = (copy: FileCopy, library: FileSheet): FileCopy => ({
  ...copy,
  libraryVersion: versionOf(library),
});

/** The time of the last save to a library, as the sheet states it in UTC. Undefined for a sheet that
 *  was never saved there. */
export function savedOf(sheet: FileSheet): string | undefined {
  const saved = at(sheet, ['metadata', 'saved']);
  const isTime =
    typeof saved === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(saved) &&
    Number.isFinite(Date.parse(saved));
  return isTime ? saved : undefined;
}

const timeOf = (sheet: FileSheet | undefined): number | undefined => {
  const saved = sheet && savedOf(sheet);
  return saved === undefined ? undefined : Date.parse(saved);
};

const SECOND = 1000;

/**
 * The sheet as it goes into a library at the time `now`, in place of `before` where the library has a
 * sheet of that name. The time in a sheet never goes back, so a clock that is behind can't make a newer
 * version look older. A save that changes only words keeps the time.
 */
export function asSaved(sheet: FileSheet, before: FileSheet | undefined, now: Date): FileSheet {
  const present = before && versionOf(before) === versionOf(sheet) && savedOf(before);
  const after = [before, sheet].map((s) => (timeOf(s) ?? -Infinity) + SECOND);
  const time = new Date(Math.max(now.getTime(), ...after)).toISOString();
  return withEntry(sheet, ['metadata', 'saved'], present || time.replace(/\.\d+Z$/, 'Z'));
}

/** A sheet from a file as it goes into a library in place of `before`. It keeps its own time where that
 *  is later, and else it counts as saved now. */
export const asImported = (
  sheet: FileSheet,
  before: FileSheet | undefined,
  now: Date,
): FileSheet =>
  (timeOf(sheet) ?? -Infinity) > (timeOf(before) ?? -Infinity)
    ? sheet
    : asSaved(sheet, before, now);
