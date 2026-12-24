// An open sheet file: what the screen shows of it, and each change of it with its undo. The file itself
// stands in the bench. This host reads it there and writes it there, and keeps only the earlier files.
//
// Call once during component init.

import { sheetFile } from '@gmid/mostab-core';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { fileRows, idOf, placeAt, type CountedFile, type FileRows } from './filerows';

type FileSheet = sheetFile.FileSheet;
type Path = sheetFile.EntryPath;

/** The most changes that can be taken back. */
const MOST_CHANGES = 200;

export interface FileHostOpts {
  readonly file: () => FileSheet | undefined;
  readonly store: (file: FileSheet) => void;
  /** The file as it was made and what takes it back, such as the import of a netlist. `undo` does that
   *  after the last change is taken back. */
  readonly made?: () => { readonly file: FileSheet; readonly undo: () => void } | undefined;
}

export interface FileHost {
  /** The file with its lines and its count. Undefined while no file is open. */
  readonly counted: CountedFile | undefined;
  readonly rows: FileRows | undefined;
  /** Makes a change, or gives the reason why it is refused. */
  make(change: sheetFile.Change): string | undefined;
  /** Puts a typed text into the field at `path`, or gives the reason why it can't be there. */
  type(path: Path, text: string): string | undefined;
  /** Shows the field of `to` in the row of a transistor. What `from` states goes. */
  pick(transistor: number, from: string, to: string): void;
  /** Shows the field or the fields of a place that states nothing yet. */
  open(path: Path): void;
  readonly canUndo: boolean;
  undo(): void;
}

export function fileHost({ file: opened, store, made }: FileHostOpts): FileHost {
  // The bench keeps its state in proxies, and the functions of the core read a file many times.
  const file = $derived.by(() => {
    const now = opened();
    return now && $state.snapshot(now);
  }) as FileSheet | undefined;

  let changes = $state.raw<readonly { before: FileSheet; after: string }[]>([]);
  const text = $derived(JSON.stringify(file));
  /** The change that `undo` takes back. After a change from outside this host there is none, because
   *  `undo` would take that one back too. */
  const lastChange = $derived.by(() => {
    const change = changes.at(-1);
    return change?.after === text ? change : undefined;
  });
  /** What takes the whole sheet back, while it is as it was made. */
  const unmake = $derived.by(() => {
    const start = lastChange ? undefined : made?.();
    return start && JSON.stringify(start.file) === text ? start.undo : undefined;
  });
  /** The place that the designer changed last. Of two statements that disagree, it is the one to
   *  correct. */
  let last = $state.raw<sheetFile.StatementPlace>();
  const quantities = new SvelteMap<string, string>();
  const places = new SvelteSet<string>();

  const counted = $derived.by((): CountedFile | undefined => {
    if (!file) return undefined;
    const { lines, findings } = sheetFile.readSheet(file);
    return lines && { file, lines, findings, count: sheetFile.countStatements(lines, { last }) };
  });
  const rows = $derived(counted && fileRows(counted, { quantities, places }));

  function make(change: sheetFile.Change): string | undefined {
    if ('refused' in change) return change.refused;
    const after = JSON.stringify(change.file);
    if (!file || after === text) return undefined;
    changes = [...(lastChange ? changes : []), { before: file, after }].slice(-MOST_CHANGES);
    last = placeAt(change.file, change.path);
    store(change.file);
    return undefined;
  }

  return {
    get counted() {
      return counted;
    },
    get rows() {
      return rows;
    },
    make,
    type: (path, text) => (file ? make(sheetFile.typeValue(file, path, text)) : undefined),
    pick(transistor, from, to) {
      if (!file) return;
      const path = ['transistors', transistor];
      quantities.set(String(sheetFile.at(file, [...path, 'name'])), to);
      if (sheetFile.at(file, [...path, from]) !== undefined)
        make(sheetFile.typeValue(file, [...path, from], ''));
    },
    open: (path) => void places.add(idOf(path)),
    get canUndo() {
      return !!(lastChange ?? unmake);
    },
    undo() {
      if (!lastChange) {
        unmake?.();
        return;
      }
      const { before } = lastChange;
      changes = changes.slice(0, -1);
      last = undefined;
      quantities.clear();
      places.clear();
      store(before);
    },
  };
}
