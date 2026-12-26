// The folders and files of the designer that the bench reads tables from. The bench holds the header of each table,
// so it lists them at once. Their values are read from the files, and the browser keeps no copy. A file is found by
// the table in it (keyOf) and never by its name, so it can move inside its folder.
//
// Until the browser lets the app read a place, its tables are in `unread`. So a sheet that needs one of them shows
// no calculated number.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import {
  damagedFile,
  hasCurrentFacts,
  type ConditionDimension,
  type TableHeader,
} from '@gmid/mostab-core';
import { tableUid } from './dashboard';
import { putFileEntry, putPlace, type FilePlace, type LoadedTable } from './devstore';
import { askToRead, filesAt, isSamePlace, mayRead, type FoundFile, type Place } from './places';
import { checkValues } from './sheetEvaluator.svelte';
import { csvsOf, keyOf, openFile, openFiles, type RefusedFile, type TableFile } from './tablefiles';
import { closeValues, dropValues, files, holdValues, unread } from './tablevalues.svelte';

/** A table of the bench whose values are in a file. */
type InFile = LoadedTable & Required<Pick<LoadedTable, 'from'>>;
const isInFile = (d: LoadedTable): d is InFile => !!d.from;

/** The files of the designer that a line under the header is about: a folder, or every file that was chosen
 *  alone. */
export interface PlaceState {
  /** The folder. */
  readonly folder?: Place;
  /** The folder is not where it was. */
  readonly isGone: boolean;
  readonly tables: readonly InFile[];
  readonly closed: readonly InFile[];
  readonly missing: readonly InFile[];
  readonly damaged: readonly InFile[];
  /** The paths of the files that now hold another table. */
  readonly replaced: readonly string[];
  /** The paths of the CSV files that differ from their table files. */
  readonly csvs: readonly string[];
}

/** What the bench gives. */
interface Bench {
  readonly tables: () => readonly LoadedTable[];
  readonly dimensions: () => readonly ConditionDimension[];
  /** Puts `next` in the place of the table `uid`. */
  readonly replace: (uid: string, next: LoadedTable) => void;
  /** The browser did not store the place of the table `uid`. */
  readonly notStored: (uid: string) => void;
  /** Has the browser store the values of a table again. */
  readonly keep: (d: LoadedTable) => void;
  /** Adds the tables of files that the bench does not hold. */
  readonly add: (found: readonly TableFile[]) => void;
  /** Some files are open now that were not. */
  readonly opened: () => void;
}

/** What tells the file of a table from every other one that the bench reads from. */
const spotOf = (from: Pick<FilePlace, 'place' | 'path'>): string => `${from.place}/${from.path}`;

/** What tells some files as they are now from what they are after a change. */
const stampOf = (files: readonly FoundFile[]): string =>
  files.map(({ path, file: f }) => `${path} ${f.size} ${f.lastModified}`).join('\n');

/** How long the start of the app waits for the files, in ms. Later, the tables join the bench without them. */
const PATIENCE = 1000;

export class TablePlaces {
  /** Every place that a table of the bench names, by its id. */
  readonly #places = new SvelteMap<string, Place>();
  /** The folders that are not where they were, by their ids. */
  readonly #gone = new SvelteSet<string>();
  /** The files that hold another table now than the bench has of them, by spotOf. */
  readonly #others = new SvelteMap<string, TableFile>();
  /** The CSV files in a folder that differ from their table files, by the id of the folder. */
  readonly #csvs = new SvelteMap<string, readonly FoundFile[]>();
  /** What the files of a place were when the app last listed them, by its id. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
  readonly #listed = new Map<string, string>();
  /** The files of the tables that are in a place without a handle, by spotOf. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, never rendered
  readonly #given = new Map<string, FoundFile>();
  /** The stored tables until they join the bench. */
  #starting: LoadedTable[] | undefined;

  constructor(readonly bench: Bench) {
    files.again = (uid) => this.#openAgain(uid);
  }

  /** What the files of the designer are now, a state for each folder and one for the other files. */
  readonly states = $derived.by((): PlaceState[] => {
    const inFiles = this.bench.tables().filter(isInFile);
    const stateOf = (tables: InFile[], folder?: Place): PlaceState => {
      const those = (why: string): InFile[] =>
        tables.filter((d) => unread.get(tableUid(d.table)) === why);
      const others = tables.flatMap((d) => this.#others.get(spotOf(d.from)) ?? []);
      const csvs = (folder && this.#csvs.get(folder.id)) ?? [];
      return {
        folder,
        isGone: !!folder && this.#gone.has(folder.id),
        tables,
        closed: those('closed'),
        missing: those('missing'),
        damaged: those('damaged'),
        replaced: others.map((f) => f.found.path),
        csvs: folder?.closedCsvs === stampOf(csvs) ? [] : csvs.map((f) => f.path),
      };
    };
    const folders = [...this.#places.values()].filter((p) => p.isFolder);
    const alone = inFiles.filter((d) => !this.#places.get(d.from.place)?.isFolder);
    return [
      ...folders.map((p) =>
        stateOf(
          inFiles.filter((d) => d.from.place === p.id),
          p,
        ),
      ),
      stateOf(alone),
    ].filter((s) => s.tables.length > 0);
  });

  /** Takes the places of the last time, and the stored tables that name them. Opens each place that the browser
   *  lets the app read. Gives the tables as they join the bench, and later the files that the bench does not
   *  hold. */
  async start(
    places: ReadonlyMap<string, Place>,
    stored: readonly LoadedTable[],
  ): Promise<{ tables: readonly LoadedTable[]; more: Promise<TableFile[]> }> {
    this.#starting = [...stored];
    for (const { table, from } of stored) {
      if (!from) continue;
      this.#places.set(from.place, places.get(from.place)!);
      closeValues(tableUid(table), 'closed');
    }
    const more = this.#openEach([...this.#places.values()]);
    const waited = new Promise((resolve) => setTimeout(resolve, PATIENCE));
    await Promise.race([more, waited]);
    const tables = this.#starting;
    this.#starting = undefined;
    return { tables, more };
  }

  /** Has the browser ask for every place that it closed since the last time, and opens those that the designer
   *  allows. Call it in the event of a click. */
  async open(): Promise<void> {
    const closed = [...this.#places.values()].filter(
      ({ id, handle }) =>
        handle && this.#in(id).some((d) => unread.get(tableUid(d.table)) === 'closed'),
    );
    await askToRead(closed);
    this.bench.add(await this.#openEach(closed));
    this.bench.opened();
  }

  /** Looks for changes in the files, when the designer comes back to the page. */
  async lookAgain(): Promise<void> {
    await this.#openEach([...this.#places.values()].filter((p) => this.#in(p.id).length > 0));
    this.bench.opened();
  }

  /** Opens the places that the browser lets the app read, and gives the files with tables that the bench does not
   *  hold. */
  async #openEach(places: readonly Place[]): Promise<TableFile[]> {
    const found = places.map(async (p) => ((await mayRead(p)) ? this.#look(p, false) : []));
    return (await Promise.all(found)).flat();
  }

  /** Lists the files of a place and finds its tables in them. Gives the files with tables that the bench does not
   *  hold. Without `isForced`, it does nothing where no file changed since the last time. */
  async #look(place: Place, isForced: boolean): Promise<TableFile[]> {
    const { id } = place;
    let listed: FoundFile[];
    try {
      listed = await filesAt(place);
    } catch (e) {
      const isGone = e instanceof DOMException && e.name === 'NotFoundError';
      if (isGone) this.#gone.add(id);
      this.#listed.delete(id);
      for (const d of this.#in(id)) this.#close(d, isGone ? 'missing' : 'closed');
      return [];
    }
    this.#gone.delete(id);
    const now = stampOf(listed);
    if (!isForced && now === this.#listed.get(id)) return [];
    this.#listed.set(id, now);
    const { opened, refused } = await openFiles(listed, this.bench.dimensions());
    const more = this.#match(place, opened, refused);
    if (place.isFolder) this.#setCsvs(id, (await csvsOf(listed, opened)).differ);
    return more;
  }

  #setCsvs(id: string, differ: readonly FoundFile[]): void {
    if (differ.length) this.#csvs.set(id, differ);
    else this.#csvs.delete(id);
  }

  /** Finds the tables of a place in its files, and gives the files with tables that the bench does not hold. */
  #match(place: Place, opened: readonly TableFile[], refused: readonly RefusedFile[]): TableFile[] {
    const own = this.#in(place.id);
    const known = this.#tables().map(keyIn);
    const replacing: TableFile[] = [];
    for (const d of own) {
      const { key, path } = d.from;
      const isThere = ({ found }: TableFile | RefusedFile): boolean => found.path === path;
      const same = opened.filter((f) => f.key === key);
      const file = same.find(isThere) ?? same[0];
      const other = opened.find((f) => isThere(f) && !known.includes(f.key));
      if (file) this.#take(d, file, place);
      else if (other) {
        replacing.push(other);
        this.#close(d, 'replaced');
        this.#others.set(spotOf(d.from), other);
      } else this.#close(d, refused.some(isThere) ? 'damaged' : 'missing');
    }
    return opened.filter((f) => !known.includes(f.key) && !replacing.includes(f));
  }

  #tables(): readonly LoadedTable[] {
    return this.#starting ?? this.bench.tables();
  }
  /** The tables of a place. */
  #in(id: string): InFile[] {
    return this.#tables()
      .filter(isInFile)
      .filter((d) => d.from.place === id);
  }

  #close(d: InFile, why: 'closed' | 'missing' | 'replaced' | 'damaged'): void {
    this.#others.delete(spotOf(d.from));
    closeValues(tableUid(d.table), why);
  }

  /** Reads the values of the table `d` from `file` from now on. */
  #take(d: LoadedTable, file: TableFile, place: Place): void {
    const uid = tableUid(d.table);
    const next: InFile = { ...d, table: withPartsOf(file, d), from: fromOf(file, place) };
    this.#note(file, place);
    if (d.from) this.#others.delete(spotOf(d.from));
    if (!d.from || spotOf(d.from) !== spotOf(next.from)) this.#replace(uid, next);
    if (hasCurrentFacts(d.table)) holdValues(uid, file.values, next.table.parts);
    else void this.#correct(next, file.values);
  }

  /** Keeps what the browser doesn't: the files that were chosen in a browser that gives no handle to them. */
  #note(file: TableFile, place: Place): void {
    this.#places.set(place.id, place);
    if (!place.handle) this.#given.set(spotOf(fromOf(file, place)), file.found);
  }

  /** Finds what the table says of its values again, because an earlier build of the app found it. The table is
   *  not used before. */
  async #correct(d: InFile, values: Blob): Promise<void> {
    const uid = tableUid(d.table);
    const table = await checkValues(d.table, values).catch(() => 'unread' as const);
    if (table === 'unread') return closeValues(uid, 'damaged');
    dropValues(uid);
    holdValues(tableUid(table), values);
    this.#replace(uid, { ...d, table });
  }

  #replace(uid: string, next: InFile): void {
    const i = this.#starting?.findIndex((d) => tableUid(d.table) === uid) ?? -1;
    if (i >= 0) this.#starting![i] = next;
    else this.bench.replace(uid, next);
    if (next.stored)
      void this.store(next, uid).then((isStored) => {
        if (!isStored) this.bench.notStored(tableUid(next.table));
      });
  }

  /** Stores the entry of a table with its place. `before` is the uid that it had before. */
  store(d: LoadedTable, before?: string): Promise<boolean> {
    const { stored: _, ...entry } = $state.snapshot(d) as LoadedTable;
    return putFileEntry(tableUid(d.table), entry, this.#places.get(d.from!.place)!, before);
  }

  /** A read of the table `uid` failed. Finds its file again, and gives whether the same table is there. */
  async #openAgain(uid: string): Promise<boolean> {
    const d = this.#tables()
      .filter(isInFile)
      .find((t) => tableUid(t.table) === uid);
    const place = d && this.#places.get(d.from.place);
    if (!place) return false;
    if (place.handle) await this.#look(place, true);
    else {
      // The browser gives this file only as long as it stays as it was.
      const file = this.#given.get(spotOf(d.from));
      const opened = file && (await openFile(file).catch(() => undefined));
      if (opened?.ok && opened.key === d.from.key)
        holdValues(uid, opened.values, opened.table.parts);
      else this.#close(d, 'closed');
    }
    return !unread.has(uid);
  }

  /**
   * Takes the files that the designer chose: a table that waits for its file has it then. Gives what is left for
   * the import screen.
   *
   * A chosen folder that holds a table of a folder that is not open is the same folder in another place.
   */
  async take(files: readonly FoundFile[]): Promise<Chosen> {
    const { opened, refused } = await openFiles(files, this.bench.dimensions());
    const marks = this.#tables().map((d) => d.table.csv);
    const tables: TableFile[] = [];
    const open: string[] = [];
    const serve = async (file: TableFile): Promise<boolean> => {
      const served = await this.#serve(file);
      if (served === 'damaged') refused.push({ ...damagedFile(), found: file.found });
      else if (served) open.push(...served);
      return !!served;
    };
    const others: FoundFile[] = files.filter((f) => !/\.(gmid|csv)$/i.test(f.path));
    const isAt =
      (place: Place) =>
      ({ found }: TableFile | RefusedFile): boolean =>
        found.place === place;
    const places = files.map((f) => f.place);
    for (const place of places.filter((p, i) => places.indexOf(p) === i)) {
      const listed = files.filter((f) => f.place === place);
      const own = opened.filter(isAt(place));
      if (!place.isFolder) {
        for (const file of own) if (!(await serve(file))) tables.push(file);
        others.push(...(await csvsOf(listed, opened)).alone);
        continue;
      }
      const known = await this.#known(place, own);
      const { name, handle } = place;
      const now: Place = known ? { ...known, name, handle } : place;
      this.#places.set(now.id, now);
      this.#gone.delete(now.id);
      if (known) void putPlace(now);
      const there = own.map((f) => f.at(now));
      const more = this.#match(now, there, refused.filter(isAt(place)));
      tables.push(...more);
      for (const file of there) if (!more.includes(file)) await serve(file);
      const { alone, differ } = await csvsOf(listed, own, marks);
      const inPlace = (f: FoundFile): FoundFile => ({ ...f, place: now });
      this.#setCsvs(now.id, differ.map(inPlace));
      others.push(...alone.map(inPlace));
    }
    this.bench.opened();
    return { tables, others, refused, open };
  }

  /** Gives a file to the tables that wait for it. Gives the uids of the tables that had their values before, or
   *  undefined where the bench doesn't hold the table of the file. */
  async #serve(file: TableFile): Promise<string[] | 'damaged' | undefined> {
    const { place } = file.found;
    const same = this.#tables().filter((d) => keyIn(d) === file.key);
    const open = same.map((d) => tableUid(d.table)).filter((uid) => !unread.has(uid));
    for (const d of same) {
      const isUnread = unread.has(tableUid(d.table));
      if (d.from) {
        if (isUnread) this.#take(d, file, place);
      } else if (place.handle || isUnread) {
        // The file takes the place of what the browser stored, so every number of it is compared before.
        if (!(await isSound(file, d))) return 'damaged';
        if (place.handle) this.#take(d, file, place);
        else this.#restore(d, file);
      }
    }
    return same.length ? open : undefined;
  }

  /** The browser lost the values of the table `d`, and stores them again from `file`, because it can't open the
   *  file at the next start. */
  #restore(d: LoadedTable, file: TableFile): void {
    const uid = tableUid(d.table);
    const next = { ...d, table: withPartsOf(file, d) };
    holdValues(uid, file.values);
    this.bench.replace(uid, next);
    this.bench.keep(next);
  }

  /** The app wrote the table `uid` into `file`, and the bench reads it from there from now on. The browser
   *  deletes its copy, so every number of the file is compared before. */
  async saved(uid: string, file: TableFile, isKept: boolean): Promise<void> {
    const { place } = file.found;
    const d = this.#tables().find((t) => tableUid(t.table) === uid);
    if (!d) return;
    if (!(await isSound(file, d)))
      throw new Error(`The file ${file.found.path} does not hold the table.`);
    this.#take({ ...d, stored: isKept, noRoom: undefined }, file, place);
  }

  /** A folder that the designer chose to write into, as the bench knows it where it has it already. */
  async folderOf(folder: Place): Promise<Place> {
    const { name, handle } = folder;
    for (const known of this.#places.values())
      if (known.isFolder && (await isSamePlace(known, folder))) return { ...known, name, handle };
    return folder;
  }

  /** The folder of the bench that a chosen one is. */
  async #known(folder: Place, opened: readonly TableFile[]): Promise<Place | undefined> {
    const folders = [...this.#places.values()].filter((p) => p.isFolder);
    for (const known of folders) if (await isSamePlace(known, folder)) return known;
    const isWaiting = (d: InFile): boolean =>
      unread.has(tableUid(d.table)) && opened.some((f) => f.key === d.from.key);
    return folders.find((p) => this.#in(p.id).some(isWaiting));
  }

  /** A table of `file` joins the bench. Gives what its entry says of the file. */
  add(file: TableFile): FilePlace {
    const { place } = file.found;
    const from = fromOf(file, place);
    this.#note(file, place);
    this.#others.delete(spotOf(from));
    return from;
  }

  /** The files at `state` that hold another table now than the bench has of them. */
  others({ tables }: PlaceState): TableFile[] {
    return tables.flatMap((d) => this.#others.get(spotOf(d.from)) ?? []);
  }

  /** The CSV files in a folder that differ from their table files. */
  csvs(folder: Place): readonly FoundFile[] {
    return this.#csvs.get(folder.id) ?? [];
  }
  /** Forgets every place, with the tables of the bench. */
  clear(): void {
    this.#places.clear();
    this.#gone.clear();
    this.#others.clear();
    this.#csvs.clear();
    this.#listed.clear();
    this.#given.clear();
  }

  /** Whether a CSV file differs from the table file beside it. */
  differs({ place, path }: FoundFile): boolean {
    return this.csvs(place).some((f) => f.path === path);
  }
  /** The table file of a CSV file was written. */
  wrote({ place, path }: FoundFile): void {
    this.#setCsvs(
      place.id,
      this.csvs(place).filter((f) => f.path !== path),
    );
  }
  /** Leaves out the line about these CSV files until one of them changes. */
  closeCsvs(folder: Place): void {
    const now = { ...folder, closedCsvs: stampOf(this.csvs(folder)) };
    this.#places.set(now.id, now);
    void putPlace(now);
  }
}

/** What is left of the files that the designer chose. */
interface Chosen {
  /** The files with tables that the bench does not hold. */
  readonly tables: readonly TableFile[];
  /** The table files that do not open. */
  readonly refused: readonly RefusedFile[];
  /** The CSV files that no table file was made from, and every file of another kind. */
  readonly others: readonly FoundFile[];
  /** The uids of the tables that were open before, in the order of their files. */
  readonly open: readonly string[];
}

const fromOf = ({ found, key }: TableFile, place: Place): FilePlace => ({
  place: place.id,
  path: found.path,
  key,
});

/** The table `d` with the values in `file`. Another version of the app can have written the same numbers in other
 *  parts. */
const withPartsOf = ({ table: { parts } }: TableFile, { table }: LoadedTable): TableHeader => ({
  ...table,
  parts,
});

/** Whether every part of `file` has the bytes that were written, for the table `d`. */
const isSound = (file: TableFile, d: LoadedTable): Promise<boolean> =>
  checkValues(withPartsOf(file, d), file.values).then(
    (checked) => checked !== 'unread',
    () => false,
  );

/** What tells the table in the file of `d` from every other one. */
const keyIn = (d: LoadedTable): string => d.from?.key ?? keyOf(d.table);
