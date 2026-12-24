// The live sheet library: the bundled curated entries plus the user's imported sheets,
// unioned into one by-reference index and one picker menu. User sheets are untrusted
// JSON — sanitized on the way in — kept in $state and persisted to localStorage, so a
// sheet imported once keeps resolving refs across reloads (the runtime stand-in for
// the sheets/ folder the browser cannot read). Ids live under an implicit `user/`
// folder, so a bare name that collides with a curated sheet stays disambiguable.

import {
  buildSheetRefIndex,
  formatQuantity,
  sheetFile,
  sheetFormat,
  sheetRefusal,
  inWordsOfCause,
  validateSheet,
  type SheetDoc,
  type SheetRefIndex,
} from '@gmid/mostab-core';
import { CURATED_ENTRIES, SHEET_MENU, type SheetLibraryGroup } from './library';
import { sanitizeSheet } from './dashboard';
import { loadJSON, removeJSON, saveJSON, storedKey } from './storage';
import { sentence } from './importscreen';

export interface UserSheet {
  name: string; // bare id (filename sans .json); addressable as `user/<name>` or bare
  doc: SheetDoc;
  /** Restored from storage with a loss: the document exactly as it was stored, and what the
   *  restore could not read (the loader's `lost` paths, or why nothing could be read). Such an
   *  entry is listed with that reason but neither offered nor resolved by reference — the import
   *  door refuses a document that loses pieces, and the library does not serve one either — and
   *  the stored copy is what is written back, so the loss never replaces it. */
  stored?: unknown;
  lost?: string[];
}

/** A user sheet the library offers and resolves: one restored whole. */
const served = (s: UserSheet): boolean => !s.lost;

/** A stored entry the loader could not take into the library — one with no usable name, or an
 *  earlier entry of a name a later one replaces — kept exactly as it was stored, with why. */
export interface DroppedEntry {
  raw: unknown;
  why: string;
}

/** The list as it is written to storage: a sheet restored with a loss writes back what was
 *  stored, and every entry the loader dropped is written back too, ahead of the kept ones, so a
 *  later entry of the same name still wins on the next load and nothing stored is lost. */
const persisted = (sheets: readonly UserSheet[]): unknown[] => [
  ...store.dropped.map((d) => d.raw),
  ...sheets.map((s) => (s.lost ? { name: s.name, doc: s.stored } : { name: s.name, doc: s.doc })),
];

// `.v2` since the document's keys were renamed: a build from before the rename reads a sheet
// in the new keys as an empty one, so it must not find them in its own slot. The earlier slot
// is read once, when this one is empty, and then left alone for that earlier build.
const KEY = storedKey('gmid.sheets.v2', 'the sheets you imported');
const KEY_BEFORE = storedKey('gmid.sheets', 'the sheets you imported, in an earlier format');

/** A sheet document is KBs; this cap (on the raw JSON text) refuses a multi-MB import
 *  before it is parsed or persisted — the resolver's expansion budget bounds ref
 *  blowup, not raw document size. The persisted blob gets the matching pre-parse
 *  guard via loadJSON's maxLen below. */
export const MAX_SHEET_JSON_BYTES = 2_000_000;

/** The one id contract for a user sheet, shared by the import path (which reports the
 *  violation) and the persisted-list loader (which drops the entry): bare non-empty
 *  name, no '/' (the folder separator is the index's namespace qualifier). */
const validSheetName = (name: string): boolean => !!name.trim() && !name.includes('/');

/** Coerce the persisted list — each entry re-sanitized like any untrusted sheet, and
 *  held to the SAME id contract as a fresh import (last one wins on duplicates) so
 *  hand-edited localStorage cannot mint ids the import path would refuse. What is not taken in
 *  — an entry with no usable name, an earlier entry of a repeated name, a stored list that is
 *  not a list — goes to `dropped`, kept as stored, to be listed and written back. */
function parseUserSheets(raw: unknown, dropped: DroppedEntry[]): UserSheet[] {
  if (!Array.isArray(raw)) {
    dropped.push({ raw, why: 'the stored library is not a list of sheets' });
    return [];
  }
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- non-reactive dedup scratch, discarded on return
  const byName = new Map<string, UserSheet>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- non-reactive dedup scratch, discarded on return
  const rawByName = new Map<string, unknown>();
  for (const [i, e] of raw.entries()) {
    if (!e || typeof e !== 'object') {
      dropped.push({ raw: e, why: `stored entry ${i + 1} is not a sheet entry` });
      continue;
    }
    const o = e as Record<string, unknown>;
    if (typeof o.name !== 'string' || !validSheetName(o.name)) {
      dropped.push({ raw: e, why: `stored entry ${i + 1} has no usable name` });
      continue;
    }
    if (rawByName.has(o.name))
      dropped.push({
        raw: rawByName.get(o.name),
        why: `an earlier stored "${o.name}", replaced by a later one of the same name`,
      });
    rawByName.set(o.name, e);
    const lost: string[] = [];
    const doc = sanitizeSheet(o.doc, lost);
    // Keep whatever is structurally a sheet, valid or not: validity is reported where the sheet
    // is opened, and evaluation refuses an invalid one. A document in a format this app does not
    // read is kept whole and refused by its own reason wherever it is opened, so it is no loss.
    if (doc && (!lost.length || sheetFormat(doc).format === 'unknown'))
      byName.set(o.name, { name: o.name, doc });
    else
      byName.set(o.name, {
        name: o.name,
        doc: doc ?? { title: o.name, polarity: 'n', params: [], equations: [], checks: [] },
        stored: o.doc,
        lost: lost.length ? lost : ['the stored sheet is not a sheet document'],
      });
  }
  return [...byName.values()];
}

const droppedAtLoad: DroppedEntry[] = [];
const store = $state({
  // 4× the per-sheet cap bounds the whole persisted blob BEFORE parse (loadJSON maxLen)
  // — past it the store is treated as corrupt and reset, never re-parsed on every boot.
  sheets: loadJSON(
    KEY,
    (raw) => parseUserSheets(raw, droppedAtLoad),
    () =>
      loadJSON(
        KEY_BEFORE,
        (raw) => parseUserSheets(raw, droppedAtLoad),
        (): UserSheet[] => [],
        4 * MAX_SHEET_JSON_BYTES,
      ),
    4 * MAX_SHEET_JSON_BYTES,
  ),
  dropped: droppedAtLoad,
});

export function userSheets(): readonly UserSheet[] {
  return store.sheets;
}

/** The stored entries the loader could not take into the library, with why — listed beside it
 *  and written back with it. */
export function droppedUserSheets(): readonly DroppedEntry[] {
  return store.dropped;
}

/**
 * A user sheet a reference names that is withheld from the library — restored with a loss, so
 * neither offered nor resolved (see UserSheet.lost) — or undefined. For the panel that reports a
 * reference to it as unresolved, so it can say why.
 */
export function withheldSheet(ref: string): UserSheet | undefined {
  const name = ref.startsWith('user/') ? ref.slice('user/'.length) : ref;
  return store.sheets.find((s) => s.lost && s.name === name);
}

/**
 * Reads a sheet file (format version 3) from the text of a JSON file, or gives the reason why it can't
 * be read. Undefined for a text in another format, which goes to the library (importSheetJSON).
 */
export function readSheetFile(
  text: string,
): { readonly file: sheetFile.FileSheet } | { readonly refused: string } | undefined {
  if (text.length > MAX_SHEET_JSON_BYTES) return undefined;
  const { file, findings } = sheetFile.readText(text);
  if (!file) return undefined;
  // The mistakes of the text alone come last: a key that is written twice. The file no longer has it.
  const twice = findings[sheetFile.readSheet(file).findings.length];
  return twice ? { refused: twice.message } : { file };
}

/**
 * Import one sheet JSON (file picker / drag-drop). Returns an error message, or null on
 * success. The bare filename becomes the id; re-importing the same name replaces the
 * old version (matching the index's last-wins rule for a repeated full path).
 */
export function importSheetJSON(filename: string, text: string): string | null {
  if (text.length > MAX_SHEET_JSON_BYTES) {
    return `The file is larger than ${formatQuantity(MAX_SHEET_JSON_BYTES, 'B')}, the limit for a sheet. A sheet file holds a few kilobytes.`;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return `The file is not valid JSON. The browser reports "${e instanceof Error ? e.message : String(e)}". Correct the file there.`;
  }
  // A document that cannot be read as a sheet at all — the file, or a child embedded in it — is
  // refused for that alone: its JSON is fine, and nothing else in it is read.
  const refused = sheetRefusal(parsed);
  if (refused) return refused;
  const lost: string[] = [];
  const doc = sanitizeSheet(parsed, lost)!;
  // Sanitization DROPS malformed pieces — tolerable when rescuing our own persisted
  // state, but at the import door a dropped check would let the sheet validate cleanly
  // and read feasible WITHOUT that check. Fail closed instead.
  if (lost.length) {
    const others = lost.length - 1;
    return (
      `The app cannot read ${lost[0]}. A sheet has no such key, or its value is of the wrong ` +
      'kind. Correct or remove it.' +
      (others
        ? ` The app cannot read ${others} other ${others === 1 ? 'key' : 'keys'} either.`
        : '')
    );
  }
  // Shape sanitization says "it is a sheet"; core validation says "it is a COHERENT
  // sheet" (parseable expressions, resolvable names, sane givens). Fail closed on
  // errors at the door — a broken sheet in the library would otherwise resolve into
  // every document that references it.
  const bad = validateSheet(doc)
    .filter((w) => w.severity === 'error')
    .map((w) => inWordsOfCause(w, doc));
  if (bad.length) {
    const others = bad.length - 1;
    return (
      (others ? `The sheet has ${bad.length} errors, and this is the first. ` : '') +
      sentence(bad[0].message)
    );
  }
  const name = filename.replace(/\.json$/i, '').trim();
  if (!validSheetName(name)) {
    return name
      ? 'The file name becomes the name of the sheet, and that name cannot contain "/". Rename the file.'
      : 'The file name becomes the name of the sheet, and this file has no name. Rename the file.';
  }
  const i = store.sheets.findIndex((s) => s.name === name);
  if (i >= 0) store.sheets[i] = { name, doc };
  else store.sheets.push({ name, doc });
  saveJSON(KEY, persisted(store.sheets));
  return null;
}

export function removeUserSheet(name: string): void {
  store.sheets = store.sheets.filter((s) => s.name !== name);
  // An earlier stored entry of the same name goes with it: written back, it would win next time.
  store.dropped = store.dropped.filter(
    (d) => !(d.raw && typeof d.raw === 'object' && (d.raw as { name?: unknown }).name === name),
  );
  saveJSON(KEY, persisted(store.sheets));
}

/** Remove every imported sheet, with the stored entries the loader could not take in, and the
 *  stored copy (in both spellings of its key). */
export function clearUserSheets(): void {
  store.sheets = [];
  store.dropped = [];
  removeJSON(KEY);
  removeJSON(KEY_BEFORE);
}

/** The stored size of one imported sheet, in bytes of its JSON text. */
export function userSheetBytes(s: UserSheet): number {
  return 2 * JSON.stringify(s.doc).length;
}

// One index over both halves. Rebuilt when the user list changes; the curated half is
// static. Bare-name collisions (user file shadowing a curated name) become explicit
// ambiguous markers — a ref then fails with the qualified candidates, never a guess.
const refIndex = $derived(
  buildSheetRefIndex([
    ...CURATED_ENTRIES,
    ...store.sheets.filter(served).map((s) => ({ path: `user/${s.name}`, doc: s.doc })),
  ]),
);

export function sheetRefIndex(): SheetRefIndex {
  return refIndex;
}

const mine = $derived.by((): SheetLibraryGroup | undefined => {
  const sheets = store.sheets.filter(served).map((s) => s.doc);
  return sheets.length ? { label: 'My library', sheets } : undefined;
});

/** The sheets that the designer imported, as a group of a menu. Undefined while there are none. */
export function myLibrary(): SheetLibraryGroup | undefined {
  return mine;
}

/** The picker menu: the curated groups, then the sheets that the designer imported. */
export function sheetMenu(): readonly SheetLibraryGroup[] {
  return mine ? [...SHEET_MENU, mine] : SHEET_MENU;
}
