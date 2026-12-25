// An open sheet file: what the screen shows of it, and each change of it with its undo. The file itself
// stands in the bench. This host reads it there and writes it there, and keeps only the earlier files.
//
// Call once during component init.

import { sheetFile } from '@gmid/mostab-core';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { Show } from './canvas';
import type { Drawings } from './drawaside';
import { idOf } from './filefields';
import {
  fileRows,
  placeAt,
  type CountedFile,
  type FileRows,
  type Known,
  type Turn,
} from './filerows';

type FileSheet = sheetFile.FileSheet;
type Path = sheetFile.EntryPath;

/** The most changes that can be taken back. */
const MOST_CHANGES = 200;

export interface FileHostOpts {
  readonly file: () => FileSheet | undefined;
  readonly store: (file: FileSheet) => void;
  /** What the tables and the calculation tell of the file. */
  readonly known?: () => Known;
  /** The file as it was made and what takes it back, such as the import of a netlist. `undo` does that
   *  after the last change is taken back. */
  readonly made?: () => { readonly file: FileSheet; readonly undo: () => void } | undefined;
}

/** The canvas of an open sheet, as the designer left it. */
export interface CanvasState {
  /** What the switch shows. */
  view: 'rows' | 'canvas' | 'voltages';
  /** The id of the row under it, which is that of the part clicked last. */
  row?: string;
  /** The transistor that was clicked last in Voltages, such as `bias.M1`. */
  transistor?: string;
  show: Show;
  readonly drawings: Drawings;
}

export interface FileHost {
  readonly canvas: CanvasState;
  /** The file with its lines and its count. Undefined while no file is open. */
  readonly counted: CountedFile | undefined;
  readonly rows: FileRows | undefined;
  /** The file before the last change, which `undo` gives back. Undefined where there is none. */
  readonly before: FileSheet | undefined;
  /** Makes a change, or gives the reason why it is refused. */
  make(change: sheetFile.Change): string | undefined;
  /** Puts a typed text into the field at `path`, or gives the reason why it can't be there. */
  type(path: Path, text: string): string | undefined;
  /** Keeps what the tool found for the open values with the file. The designer changed nothing, so `undo`
   *  passes over it. */
  keepFound(found: sheetFile.FileFound): void;
  /** Puts numbers in SI units in the place of values, by the names that the file has for them. */
  setValues(values: Readonly<Record<string, number>>): void;
  /** Shows the field of `to` in the row of a transistor. What `from` states goes. */
  pick(transistor: number, from: string, to: string): void;
  /** Shows the field or the fields of a place that states nothing yet. */
  open(path: Path): void;
  /** Leaves the value at `path` to the tool. With `instead`, the field at that place opens, where the
   *  designer types the value that gives it. */
  find(path: Path, instead?: Path): void;
  /** Takes the last `find` back, if it opened the field `id`. Gives the id of the field that it was in. */
  takeFindBack(id: string): string | undefined;
  readonly canUndo: boolean;
  /** Whether `undo` takes back a change in the sheet, and not the whole sheet. */
  readonly canUndoChange: boolean;
  undo(): void;
}

/** What the designer has in a file, as one text. What the tool found for it is left out. */
const textOf = (file: FileSheet | undefined): string =>
  JSON.stringify({ ...file, found: undefined });

export function fileHost({ file: opened, store, known, made }: FileHostOpts): FileHost {
  // The bench keeps its state in proxies, and the functions of the core read a file many times.
  const file = $derived.by(() => {
    const now = opened();
    return now && $state.snapshot(now);
  }) as FileSheet | undefined;

  let changes = $state.raw<readonly { before: FileSheet; after: string; path: Path }[]>([]);
  const text = $derived(textOf(file));
  /** The change that `undo` takes back. After a change from outside this host there is none, because
   *  `undo` would take that one back too. */
  const lastChange = $derived.by(() => {
    const change = changes.at(-1);
    return change?.after === text ? change : undefined;
  });
  /** What takes the whole sheet back, while it is as it was made. */
  const unmake = $derived.by(() => {
    const start = lastChange ? undefined : made?.();
    return start && textOf(start.file) === text ? start.undo : undefined;
  });
  /** The place that the designer changed last. Of two statements that disagree, it is the one to
   *  correct. */
  let last = $state.raw<sheetFile.StatementPlace>();
  const quantities = new SvelteMap<string, string>();
  const places = new SvelteSet<string>();
  let turns = $state.raw<readonly Turn[]>([]);

  const counted = $derived.by((): CountedFile | undefined => {
    if (!file) return undefined;
    const { lines, findings } = sheetFile.readSheet(file);
    return lines && { file, lines, findings, count: sheetFile.countStatements(lines, { last }) };
  });
  const rows = $derived(counted && fileRows(counted, { quantities, places, turns }, known?.()));

  function make(change: sheetFile.Change): string | undefined {
    if ('refused' in change) return change.refused;
    const after = textOf(change.file);
    if (!file || after === text) return undefined;
    changes = [...(lastChange ? changes : []), { before: file, after, path: change.path }].slice(
      -MOST_CHANGES,
    );
    last = placeAt(change.file, change.path);
    store(change.file);
    return undefined;
  }

  function takeBack({ before }: { before: FileSheet }): void {
    changes = changes.slice(0, -1);
    last = undefined;
    store(before);
  }

  const canvas = $state<CanvasState>({
    view: 'rows',
    show: 'headroom',
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a store of finished work, never rendered
    drawings: new Map(),
  });

  return {
    canvas,
    get counted() {
      return counted;
    },
    get rows() {
      return rows;
    },
    get before() {
      return lastChange?.before;
    },
    make,
    type(path, text) {
      if (!file) return undefined;
      const change = sheetFile.typeValue(file, path, text);
      const refused = make(change);
      // A range without its two ends is no range any more.
      const range = path.slice(0, 3);
      if ('file' in change && sheetFile.at(change.file, range) === undefined)
        places.delete(idOf(range));
      return refused;
    },
    keepFound(found) {
      if (!file) return;
      const { found: _, ...rest } = file;
      store(Object.keys(found.values).length ? { ...rest, found } : rest);
    },
    setValues(values) {
      if (!file) return;
      let next = file;
      let path: Path = [];
      for (const [name, value] of Object.entries(values)) {
        const entry = sheetFile.entryOf(file, 'value', name);
        if (entry?.[0] !== 'params') continue;
        path = [...entry, 'value'];
        next = sheetFile.withEntry(next, path, value);
      }
      make({ file: next, path });
    },
    pick(transistor, from, to) {
      if (!file) return;
      const path = ['transistors', transistor];
      quantities.set(String(sheetFile.at(file, [...path, 'name'])), to);
      if (sheetFile.at(file, [...path, from]) !== undefined)
        make(sheetFile.typeValue(file, [...path, from], ''));
    },
    open: (path) => void places.add(idOf(path)),
    find(path, instead) {
      if (!file) return;
      make(sheetFile.typeValue(file, path, 'find'));
      if (!instead) return;
      places.add(idOf(instead));
      turns = [{ from: path, to: instead }, ...turns];
    },
    takeFindBack(id) {
      const [turn, ...others] = turns;
      if (!turn || idOf(turn.to) !== id) return undefined;
      const from = idOf(turn.from);
      if (!lastChange || idOf(lastChange.path) !== from) return undefined;
      takeBack(lastChange);
      places.delete(id);
      turns = others;
      return from;
    },
    get canUndo() {
      return !!(lastChange ?? unmake);
    },
    get canUndoChange() {
      return lastChange !== undefined;
    },
    undo() {
      if (!lastChange) {
        unmake?.();
        return;
      }
      takeBack(lastChange);
      quantities.clear();
      places.clear();
      turns = [];
    },
  };
}
