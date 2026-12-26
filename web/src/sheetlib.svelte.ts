// The designer's own library, "My library", beside the one of the app. Both are sheet files without numbers,
// and each can have an example, which is a design with numbers. The sheets are kept in the browser, each with
// the sheets of its blocks. A sheet that can't be read stays in the list as it was stored, with the reason, so
// nothing that is stored gets lost.

import { sheetFile } from '@gmid/mostab-core';
import { EARLIER_LIBRARIES, earlierLibrary } from './earliersheets';
import { BLOCKS, exampleAt, SHEET_MENU, type SheetGroup } from './library';
import {
  MAX_SHEET_BYTES,
  opened,
  sourceOf,
  storedReport,
  type LoadedSheet,
  type Shelf,
  type StoredSheet,
} from './opensheet';
import { loadJSON, removeJSON, saveJSON, storedKey } from './storage';

/** A sheet in My library. */
export interface MySheet {
  /** The name of the file that it came from. Empty for a stored record without a name. */
  readonly name: string;
  /** The sheet with its example. The design is empty for a sheet that has none. */
  readonly loaded?: LoadedSheet;
  /** In place of `loaded` where the sheet can't be read: what was stored, and why. */
  readonly unread?: { readonly stored: unknown; readonly why: string };
}

/** A sheet as it is stored. What can't be read stands under `sheet`, as it was. */
interface Stored extends StoredSheet {
  readonly name: unknown;
  readonly report?: unknown;
}

// The slot changed its name with each format, so an earlier version of the app never finds a sheet that
// it can't read. An earlier slot is read once, while this one is empty, and it stays as it is.
const KEY = storedKey('gmid.sheets.v3', 'the sheets in My library');
/** Longer text in a slot is not read. */
const MAX_LENGTH = 4 * MAX_SHEET_BYTES;

const isName = (name: unknown): name is string =>
  typeof name === 'string' && !!name.trim() && !name.includes('/');

/** The name of a sheet of My library in a block or in a design. */
const nameOf = (name: string): string => `user/${name}`;

/** The sheets of the app and of the designer by the names that a block uses. */
const shelfOf = (
  own: readonly { name: string; sheet: unknown; design?: sheetFile.FileDesign }[],
): Shelf => ({
  library: new Map<string, unknown>([
    ...BLOCKS,
    ...own.map(({ name, sheet }) => [nameOf(name), sheet] as const),
  ]),
  examples: (of) => {
    const mine = own.find(({ name }) => nameOf(name) === of);
    return mine ? mine.design : exampleAt(of)?.design;
  },
});

/** The sheet and its example, as a block takes them from a stored list. */
function blockIn(stored: Stored): { sheet: unknown; design?: sheetFile.FileDesign } {
  const { sheet, design } = (stored.pair ?? {}) as Partial<sheetFile.Pair>;
  return { sheet: sheet ?? stored.sheet, design };
}

/** The sheets of a stored list. One of a name that a later one has too is not used, so a block that names
 *  it gets the later one. */
function readList(list: readonly Partial<Stored>[]): MySheet[] {
  const named = list.flatMap((s) =>
    isName(s?.name) ? [{ ...blockIn(s as Stored), name: s.name }] : [],
  );
  const shelf = shelfOf(named);
  return list.map((stored, i): MySheet => {
    const unread = (why: string, name = ''): MySheet => ({
      name,
      unread: { stored: sourceOf(stored ?? {}) ?? stored, why },
    });
    if (!isName(stored?.name)) return unread('The stored sheet has no name.');
    const { name, report: kept } = stored;
    if (list.slice(i + 1).some((s) => s?.name === name))
      return unread('Another sheet in My library has the same name.', name);
    const loaded = opened(sourceOf(stored), shelf);
    if ('refused' in loaded) return unread(loaded.refused, name);
    const report = loaded.report ?? storedReport(kept);
    return { name, loaded: report ? { ...loaded, report } : loaded };
  });
}

const asList = (raw: unknown): readonly unknown[] => (Array.isArray(raw) ? raw : [{ sheet: raw }]);

/** The sheets as they are stored. */
const written = (list: readonly MySheet[]): readonly Stored[] =>
  list.map(({ name, loaded, unread }) => ({
    name,
    ...(loaded ? { pair: loaded.pair } : { sheet: unread?.stored }),
    ...(loaded?.report ? { report: loaded.report } : {}),
  }));

/** The stored sheets. Those of an earlier version are converted and written into the present slot at once,
 *  so the next start finds them there. */
function load(): readonly MySheet[] {
  const present = loadJSON<readonly MySheet[] | null>(
    KEY,
    (raw) => readList(asList(raw) as Partial<Stored>[]),
    () => null,
    MAX_LENGTH,
  );
  if (present) return present;
  const earlier = earlierLibrary();
  if (!earlier) return [];
  const converted = readList(earlier);
  saveJSON(KEY, written(converted));
  return converted;
}

let sheets = $state.raw(load());

function store(changed: readonly MySheet[]): void {
  sheets = changed;
  saveJSON(KEY, written(changed));
}

export const mySheets = (): readonly MySheet[] => sheets;

/** The sheets that a block can use, by their names: those of the app, and those of My library under
 *  `user/`. */
export const shelf = (): Shelf =>
  shelfOf(sheets.flatMap(({ name, loaded }) => (loaded ? [{ ...loaded.pair, name }] : [])));

/** The sheet of a library with the numbers of its example, by the name that a design has for the sheet.
 *  Undefined where the library has no example of it. */
export function exampleOf(name: string): sheetFile.Pair | undefined {
  const pair = sheets.find((s) => nameOf(s.name) === name)?.loaded?.pair ?? exampleAt(name);
  return pair && !sheetFile.isEmpty(pair.design) ? pair : undefined;
}

/**
 * Puts a sheet into My library under the name of its file, with its numbers as the example, and gives it with
 * the name that it has there. A sheet of that name with other content stays, and the new one gets the next
 * free name, such as `ota (2)`. Nothing is added where one of them is the same sheet, or where the sheet is
 * the one of the app's library that its design names.
 */
export function addToMyLibrary(fileName: string, loaded: LoadedSheet): LoadedSheet {
  const { sheet, design } = loaded.pair;
  const content = JSON.stringify(sheet);
  if (JSON.stringify(exampleAt(design.sheet)?.sheet) === content) return loaded;
  const base =
    fileName
      .replace(/\.json$/i, '')
      .replaceAll('/', '-')
      .trim() || 'sheet';
  const named = (name: string): LoadedSheet => ({
    ...loaded,
    pair: { sheet, design: { ...design, sheet: nameOf(name) } },
  });
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} (${n})`;
    const there = sheets.find((s) => s.name === name);
    if (there && JSON.stringify(there.loaded?.pair.sheet) !== content) continue;
    if (!there) store([...sheets, { name, loaded: named(name) }]);
    return named(name);
  }
}

export const removeMySheet = (sheet: MySheet): void => store(sheets.filter((s) => s !== sheet));

/** Removes every sheet of My library, with the copies in the slots of earlier versions. */
export function clearMyLibrary(): void {
  sheets = [];
  for (const key of [KEY, ...EARLIER_LIBRARIES]) removeJSON(key);
}

/** A sheet of My library without the numbers of its example. The values of an earlier sheet are compared with
 *  those of its example only, so there is nothing to compare yet. */
const empty = (name: string, { pair, report }: LoadedSheet): LoadedSheet => ({
  pair: sheetFile.emptyPair(pair.sheet, nameOf(name)),
  ...(report ? { report: { ...report, moved: [] } } : {}),
});

const mine = $derived<SheetGroup | undefined>(
  sheets.some(({ name }) => name)
    ? {
        label: 'My library',
        sheets: sheets.flatMap(({ name, loaded }) =>
          name
            ? [
                {
                  title: loaded?.pair.sheet.title || name,
                  ...(loaded && { open: () => empty(name, loaded) }),
                },
              ]
            : [],
        ),
      }
    : undefined,
);

/** My library as a group of a menu. Undefined while it is empty. */
export const myLibrary = (): SheetGroup | undefined => mine;

/** The menu of the sheets: the library of the app, then My library. */
export const sheetMenu = (): readonly SheetGroup[] => (mine ? [...SHEET_MENU, mine] : SHEET_MENU);
