// The designs of one open sheet. Each design holds numbers for one version of the sheet, and one of the
// designs is open. A typed number changes the open design only. A changed equation, tie or name gives the open
// design another version of the sheet, and the other designs keep theirs.
//
// Pure. Every function gives a new list.

import { sheetFile } from '@gmid/mostab-core';
import { dayText, stampText } from './clock';
import {
  opened,
  sourceOf,
  storedReport,
  type LoadedSheet,
  type SheetReport,
  type Shelf,
  type StoredSheet,
} from './opensheet';

type Pair = sheetFile.Pair;

/** One version of a sheet, by the label that its content has. */
export interface SheetVersion {
  readonly version: string;
  /** Counts the changes of the sheet. The version with the highest number is the one that changed last. */
  readonly changed: number;
  readonly sheet: sheetFile.FileSheet;
}

/** One design in the list. */
export interface ListedDesign {
  readonly id: string;
  /** The version of the sheet that it is calculated with. */
  readonly version: string;
  readonly design: sheetFile.FileDesign;
  /** The newer version that the designer declined for it. */
  readonly keptAgainst?: string;
  /** What the conversion from an earlier format changed. */
  readonly report?: SheetReport;
}

export interface DesignList {
  /** The versions that the designs use, by their numbers. The one that changed last stands last. */
  readonly versions: readonly SheetVersion[];
  /** The designs in the order in which they were made. The example stands last. */
  readonly list: readonly ListedDesign[];
  /** The id of the open one. */
  readonly open: string;
}

/** The id and the title of the example. It has the numbers that the library had when the sheet was opened, and
 *  the designer can't change it. */
export const EXAMPLE = 'example';

/** Gives the sheet of a library with the numbers of its example. */
export type ExampleOf = (name: string) => Pair | undefined;

const NONE: DesignList = { versions: [], list: [], open: '' };

const uid = (): string => crypto.randomUUID();

// ---------------------------------------------------------------------------------------------
// What is in a list
// ---------------------------------------------------------------------------------------------

export const openDesign = ({ list, open }: DesignList): ListedDesign =>
  list.find(({ id }) => id === open)!;

/** The version of the sheet that a design is calculated with. */
const versionFor = ({ versions }: DesignList, { version }: ListedDesign): SheetVersion =>
  versions.find((v) => v.version === version)!;

/** One design with its version of the sheet. */
export const pairOf = (designs: DesignList, listed: ListedDesign): Pair => ({
  sheet: versionFor(designs, listed).sheet,
  design: listed.design,
});

export const openPair = (designs: DesignList): Pair => pairOf(designs, openDesign(designs));

/** The number of the version that the open design is calculated with. */
export const openChanged = (designs: DesignList): number =>
  versionFor(designs, openDesign(designs)).changed;

/** The designs of the designer, without the example. */
export const ownDesigns = ({ list }: DesignList): readonly ListedDesign[] =>
  list.filter(({ id }) => id !== EXAMPLE);

export function examplePair(designs: DesignList): Pair | undefined {
  const example = designs.list.find(({ id }) => id === EXAMPLE);
  return example && pairOf(designs, example);
}

/** What a design says, apart from its title and from what the tool found. */
const contentOf = ({ title: _, found: __, ...design }: sheetFile.FileDesign): string =>
  JSON.stringify(design);

/** Whether the list has a copy of the open design. */
export function isKept(designs: DesignList): boolean {
  const { id, version, design } = openDesign(designs);
  return ownDesigns(designs).some(
    (d) => d.id !== id && d.version === version && contentOf(d.design) === contentOf(design),
  );
}

// ---------------------------------------------------------------------------------------------
// Two versions of the sheet
// ---------------------------------------------------------------------------------------------

/** The version of the sheet that changed last. */
export const newestVersion = ({ versions }: DesignList): SheetVersion => versions.at(-1)!;

/** Whether a design is calculated with an earlier version of the sheet. The example belongs to the sheet of the
 *  library, so it is never one. */
export const isOlder = (designs: DesignList, { id, version }: ListedDesign): boolean =>
  id !== EXAMPLE && version !== newestVersion(designs).version;

/** What the open design says of its version of the sheet. */
export function openMark(designs: DesignList): sheetFile.VersionMark | undefined {
  const design = openDesign(designs);
  if (!isOlder(designs, design)) return undefined;
  return design.keptAgainst === newestVersion(designs).version ? 'own version' : 'newer version';
}

/** The list after the designer declined the newest version of the sheet for the open design. */
export const withOwnVersion = (designs: DesignList): DesignList => ({
  ...designs,
  list: designs.list.map((d) =>
    d.id === designs.open ? { ...d, keptAgainst: newestVersion(designs).version } : d,
  ),
});

// ---------------------------------------------------------------------------------------------
// Titles
// ---------------------------------------------------------------------------------------------

const KEPT = 'kept';

/** The title of a design on the screen. The time of a copy that was kept today stands without its date. */
export const shownTitle = (title: string, now = Date.now()): string =>
  title.replace(`${KEPT} ${dayText(now)} `, `${KEPT} `);

/** `title`, or the next free one, such as `bias loop (2)`. */
function freeTitle(others: readonly ListedDesign[], title: string): string {
  const taken = new Set([EXAMPLE, ...others.map(({ design }) => design.title)]);
  let free = title;
  for (let n = 2; taken.has(free); n++) free = `${title} (${n})`;
  return free;
}

/** The first of `design 1`, `design 2` and so on that is free. */
function nextTitle(list: readonly ListedDesign[]): string {
  let n = 1;
  while (list.some(({ design }) => design.title === `design ${n}`)) n += 1;
  return `design ${n}`;
}

/** The open sheet and its design under another title. Where another design has that title, this one gets a
 *  number after it. */
export function withTitle(designs: DesignList, title: string): Pair {
  const { sheet, design } = openPair(designs);
  const others = designs.list.filter(({ id }) => id !== designs.open);
  return { sheet, design: { ...design, title: freeTitle(others, title) } };
}

// ---------------------------------------------------------------------------------------------
// Changes of a list
// ---------------------------------------------------------------------------------------------

/** The list without a version that no design uses. */
const tidied = ({ versions, list, open }: DesignList): DesignList => ({
  versions: versions.filter(({ version }) => list.some((d) => d.version === version)),
  list,
  open,
});

/** The versions with one more, in the order of their numbers. One that is there already gets the higher of the
 *  two numbers and the new text. */
function withVersion(
  versions: readonly SheetVersion[],
  { version, changed, sheet }: SheetVersion,
): readonly SheetVersion[] {
  const there = versions.find((v) => v.version === version);
  const entry = { version, changed: Math.max(changed, there?.changed ?? changed), sheet };
  return [...versions.filter((v) => v !== there), entry].sort((a, b) => a.changed - b.changed);
}

/** The list with one more design. A new version of the sheet gets a number below the others, because the
 *  sheet has not changed now. */
function added(
  { versions, list, open }: DesignList,
  { sheet, design }: Pair,
  id: string,
  rest: Pick<ListedDesign, 'report' | 'keptAgainst'> = {},
): DesignList {
  const version = sheetFile.versionOf(sheet);
  const entry = { id, version, design, ...rest };
  const own = list.filter((d) => d.id !== EXAMPLE);
  return {
    versions: versions.some((v) => v.version === version)
      ? versions
      : withVersion(versions, { version, changed: (versions[0]?.changed ?? 1) - 1, sheet }),
    list: [...own, entry, ...list.filter((d) => d.id === EXAMPLE)],
    open,
  };
}

/** The list with the design `id` open. */
export const withOpen = (designs: DesignList, id: string): DesignList => ({ ...designs, open: id });

/** The list of a sheet that opens with one design, and with the example of the library where that has other
 *  numbers. A design without a title of its own gets one. */
export function designsOf(
  { pair: { sheet, design }, report }: LoadedSheet,
  exampleOf: ExampleOf,
): DesignList {
  const hasTitle = design.title !== sheet.title && design.title !== EXAMPLE;
  const title = hasTitle ? design.title : nextTitle([]);
  const id = uid();
  const one = added(NONE, { sheet, design: { ...design, title } }, id, report && { report });
  const example = exampleOf(design.sheet);
  const isSame =
    example &&
    contentOf(example.design) === contentOf(design) &&
    sheetFile.versionOf(example.sheet) === sheetFile.versionOf(sheet);
  const both =
    example && !isSame
      ? added(one, { ...example, design: { ...example.design, title: EXAMPLE } }, EXAMPLE)
      : one;
  return withOpen(both, id);
}

/** The list with one more design, which is open and has no numbers yet. It reads the same tables as the
 *  design that was open. */
export function withEmpty(designs: DesignList): DesignList {
  const { sheet } = newestVersion(designs);
  const { sheet: name, tables } = openDesign(designs).design;
  const { design } = sheetFile.emptyPair(sheet, name);
  const title = nextTitle(designs.list);
  const id = uid();
  return withOpen(
    added(designs, { sheet, design: { ...design, title, ...(tables ? { tables } : {}) } }, id),
    id,
  );
}

/** The list with a copy of `pair`, which has the time as its title. */
function withKept(designs: DesignList, { sheet, design }: Pair, at: number): DesignList {
  const title = freeTitle(designs.list, `${KEPT} ${stampText(at)}`);
  return added(designs, { sheet, design: { ...design, title } }, uid());
}

/** The list with a copy of the open design, which stays open. */
export const withCopy = (designs: DesignList, now = Date.now()): DesignList =>
  withKept(designs, openPair(designs), now);

/** The list without the design `id`. Where it was open, the one beside it opens. The last design stays. */
export function without(designs: DesignList, id: string): DesignList {
  const at = designs.list.findIndex((d) => d.id === id);
  const list = designs.list.filter((d) => d.id !== id);
  const next = list[at] ?? list.at(-1);
  if (!next) return designs;
  return tidied({ ...designs, list, open: designs.open === id ? next.id : designs.open });
}

/** The list with another report at the open design. */
export const withReport = (designs: DesignList, report: SheetReport | undefined): DesignList => ({
  ...designs,
  list: designs.list.map(({ report: before, ...d }) => {
    const own = d.id === designs.open ? report : before;
    return own ? { ...d, report: own } : d;
  }),
});

/**
 * The list after a change of the design `of` or of its sheet. A sheet with other content is another version,
 * and it is the one that changed last. Where the change is taken back, `changed` is the number that the version
 * had before it, so the versions get their order back. A change of the words of a sheet, or of a place on the
 * canvas, shows at each design of the same version. Every version has the same title.
 *
 * The example never changes. A change of its numbers, its tables or its sheet gives a new design, which is
 * then open where the example was. What the tool found is no change, so the example takes it.
 */
export function withPair(
  designs: DesignList,
  { sheet, design }: Pair,
  { of = designs.open, changed }: { readonly of?: string; readonly changed?: number } = {},
): DesignList {
  const before = designs.list.find(({ id }) => id === of);
  if (!before) return designs;
  const version = sheetFile.versionOf(sheet);
  const last =
    version === before.version
      ? versionFor(designs, before).changed
      : newestVersion(designs).changed + 1;
  const { title } = sheet;
  // A sheet that is not in a library has its title as its name.
  const nameOf = (name: string): string => (name === before.design.sheet ? design.sheet : name);
  const isNew =
    of === EXAMPLE &&
    (version !== before.version || contentOf(design) !== contentOf(before.design));
  const versions = withVersion(designs.versions, { version, changed: changed ?? last, sheet });
  const next: DesignList = {
    versions: versions.map((v) => ({ ...v, sheet: { ...v.sheet, title } })),
    list: designs.list.map((d) =>
      d.id === of && !isNew
        ? { ...d, version, design }
        : { ...d, design: { ...d.design, sheet: nameOf(d.design.sheet) } },
    ),
    open: designs.open,
  };
  if (!isNew) return tidied(next);
  const id = uid();
  const own = { ...design, title: nextTitle(designs.list) };
  const more = added(next, { sheet, design: own }, id);
  return designs.open === of ? withOpen(more, id) : more;
}

// ---------------------------------------------------------------------------------------------
// The stored form
// ---------------------------------------------------------------------------------------------

type Fields<T> = { readonly [K in keyof T]?: unknown };
const fieldsOf = <T>(stored: unknown): Fields<T> =>
  typeof stored === 'object' && stored !== null ? (stored as Fields<T>) : {};
const listOf = <T>(stored: unknown): readonly Fields<T>[] =>
  Array.isArray(stored) ? stored.map((entry) => fieldsOf<T>(entry)) : [];

/** A sheet or a design as a text names it, or `at` where it has no title. */
const nameIn = (kind: string, stored: unknown, at: string): string => {
  const { title } = fieldsOf<{ title: string }>(stored);
  return typeof title === 'string' && title ? `the ${kind} ${title}` : at;
};

interface StoredPanel extends StoredSheet {
  readonly designs?: unknown;
  readonly report?: unknown;
  readonly kept?: unknown;
}

/** What reads a stored panel: the sheets that a block can use, and the examples. */
export interface StoredContext {
  readonly shelf: Shelf;
  readonly exampleOf: ExampleOf;
}

/**
 * The designs in a stored panel, or undefined where none can be read. `at` is the place of the panel in the
 * layout. What can't be read is named in `lost`. The label of each version is calculated again.
 */
export function storedDesigns(
  panel: StoredPanel,
  context: StoredContext,
  at: string,
  lost: string[] = [],
): DesignList | undefined {
  if (panel.designs === undefined) return earlierDesigns(panel, context, at, lost);
  const stored = fieldsOf<DesignList>(panel.designs);
  const sheets = listOf<SheetVersion>(stored.versions);
  const read = listOf<ListedDesign>(stored.list).flatMap((entry, i) => {
    const { id, version: was, design, keptAgainst } = entry;
    const sheet = sheets.find((v) => v.version === was)?.sheet;
    const loaded = opened(sourceOf({ pair: { sheet, design } }), context.shelf);
    if (typeof id === 'string' && 'pair' in loaded) {
      const [{ pair }, report] = [loaded, storedReport(entry.report)];
      return [{ id, was, pair, version: sheetFile.versionOf(pair.sheet), report, keptAgainst }];
    }
    lost.push(nameIn('design', design, `${at}.designs.list[${i}]`));
    return [];
  });
  if (!read.length) {
    lost.push(nameIn('sheet', sheets.at(-1)?.sheet, at));
    return undefined;
  }
  // Two versions can have one label by now. Their entry is then the one that changed last.
  const versions = sheets.reduce<readonly SheetVersion[]>(
    (before, { version: was, changed }, i) => {
      const of = read.find((d) => d.was === was);
      const number = Number.isFinite(changed) ? Number(changed) : i;
      return of
        ? withVersion(before, { version: of.version, changed: number, sheet: of.pair.sheet })
        : before;
    },
    [],
  );
  const list = read.reduce<DesignList>(
    (designs, { id, pair, report, keptAgainst: was }) => {
      const keptAgainst = read.find((d) => d.was === was)?.version;
      const rest = { ...(report && { report }), ...(keptAgainst && { keptAgainst }) };
      return added(designs, pair, id, rest);
    },
    { ...NONE, versions },
  );
  const open = read.find(({ id }) => id === stored.open) ?? read[0];
  return withOpen(list, open.id);
}

/** The designs in a panel of an earlier version of the app. It stored one sheet with its design, and the
 *  copies that the designer kept, each with its time. */
function earlierDesigns(
  { report, kept, ...stored }: StoredPanel,
  { shelf, exampleOf }: StoredContext,
  at: string,
  lost: string[],
): DesignList | undefined {
  const loaded = opened(sourceOf(stored), shelf);
  if ('refused' in loaded) {
    const { sheet = stored.file ?? stored.sheet } = fieldsOf<Pair>(stored.pair);
    lost.push(nameIn('sheet', sheet, at));
    return undefined;
  }
  const first = designsOf({ report: storedReport(report), ...loaded }, exampleOf);
  return listOf<StoredSheet & { at: number }>(kept).reduce((designs, { at: time, ...copy }, i) => {
    const loadedCopy = opened(sourceOf(copy), shelf);
    if (typeof time === 'number' && 'pair' in loadedCopy)
      return withKept(designs, loadedCopy.pair, time);
    lost.push(`${at}.kept[${i}]`);
    return designs;
  }, first);
}
