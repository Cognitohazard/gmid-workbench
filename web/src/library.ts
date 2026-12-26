// The library: the sheet files under /sheets, grouped by directory, each with a design beside it that has the
// numbers of an example. import.meta.glob resolves them when the app is built, so the offline file has every
// sheet in it.

import { NOT_SEARCHABLE, searchable, sheetFile, type LinedSheet } from '@gmid/mostab-core';
import type { LoadedSheet } from './opensheet';

/** A sheet of the library or of the designer's own, as a menu lists it. */
export interface MenuSheet {
  readonly title: string;
  /** Gives the sheet with a design that is empty. Absent for one that can't be read. */
  readonly open?: () => LoadedSheet;
}

export interface SheetGroup {
  readonly label: string;
  readonly sheets: readonly MenuSheet[];
}

/** The directories in the order of the menu, with the name of each. */
const GROUPS: readonly (readonly [dir: string, label: string])[] = [
  ['examples', 'Examples'],
  ['stages', 'Stages'],
  ['mirrors-bias', 'Mirrors & bias'],
  ['otas', 'OTAs'],
  ['multistage', 'Multi-stage & buffers'],
  ['applications', 'Applications'],
];

/** A sheet of the library with its name there, such as `otas/five-transistor-ota`, and the numbers of its
 *  example. */
export interface LibrarySheet {
  readonly path: string;
  readonly sheet: sheetFile.FileSheet;
  readonly example?: sheetFile.FileDesign;
}

const EXAMPLE = '.example';

const FILES: ReadonlyMap<string, sheetFile.FileSheet | sheetFile.FileDesign> = new Map(
  Object.entries(
    import.meta.glob<sheetFile.FileSheet | sheetFile.FileDesign>('../../sheets/*/*.json', {
      eager: true,
      import: 'default',
    }),
  ).map(([path, file]) => [
    path.slice(path.indexOf('/sheets/') + '/sheets/'.length).replace(/\.json$/, ''),
    file,
  ]),
);

const SHEETS: readonly LibrarySheet[] = [...FILES]
  .filter(([path]) => !path.endsWith(EXAMPLE))
  .map(([path, sheet]) => ({
    path,
    sheet: sheet as sheetFile.FileSheet,
    example: FILES.get(path + EXAMPLE) as sheetFile.FileDesign | undefined,
  }));

const ALL: sheetFile.Library = new Map(SHEETS.map(({ path, sheet }) => [path, sheet]));

/** The sheets that a block can use, by their names. The examples show how a sheet is written, and no
 *  block uses one. */
export const BLOCKS: sheetFile.Library = new Map(
  [...ALL].filter(([path]) => !path.startsWith('examples/')),
);

/** A sheet of the library with the sheets of its blocks, and its example. Each sheet is read when it is first
 *  asked for. */
const READ = new Map<string, sheetFile.OpenedSheet | undefined>();
function readAt(path: string): sheetFile.OpenedSheet | undefined {
  if (!READ.has(path)) {
    const found = SHEETS.find((s) => s.path === path);
    READ.set(path, found && sheetFile.openSheet(found.example ?? found.sheet, ALL));
  }
  return READ.get(path);
}

/** The sheet of the library with the numbers of its example, and the lines of the two, which the
 *  calculations take. */
export const exampleAt = (path: string): sheetFile.Pair | undefined => readAt(path)?.pair;
export const linesAt = (path: string): LinedSheet | undefined => readAt(path)?.lines;

const byTitle = (a: LibrarySheet, b: LibrarySheet): number =>
  a.sheet.title.localeCompare(b.sheet.title);

/** The sheets that the Picker searches, by title, which is the order in which its results come in. The
 *  core has the rule (`searchable`). */
export const SEARCHABLE_SHEETS: readonly LibrarySheet[] = SHEETS.filter(({ path }) =>
  searchable(path),
).sort(byTitle);

/** The titles of the amplifiers and buffers that the Picker leaves out (NOT_SEARCHABLE). */
export const NOT_SEARCHED_TITLES: readonly string[] = SHEETS.filter(({ path }) =>
  NOT_SEARCHABLE.includes(path),
).map(({ sheet }) => sheet.title);

const inMenu = ({ path, sheet }: LibrarySheet): MenuSheet => ({
  title: sheet.title,
  open: () => ({ pair: sheetFile.emptyPair(exampleAt(path)!.sheet, path) }),
});

/** The sheets that the menu of a new sheet names. It opens the others on a click. */
export const FIRST_EXAMPLES: SheetGroup = {
  label: 'Examples',
  sheets: [
    'otas/five-transistor-ota',
    'multistage/two-stage-miller-ota',
    'otas/folded-cascode-ota',
  ].flatMap((path) => SHEETS.filter((s) => s.path === path).map(inMenu)),
};

/** The whole library as groups of a menu. */
export const SHEET_MENU: readonly SheetGroup[] = GROUPS.map(([dir, label]) => ({
  label,
  sheets: SHEETS.filter(({ path }) => path.startsWith(`${dir}/`))
    .sort(byTitle)
    .map(inMenu),
}));
