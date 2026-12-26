// An open sheet with its design: what the screen shows of the two, and each change of them with its undo. The
// bench has the sheet and the design. This host reads them there and writes them there, and keeps only the
// earlier ones.
//
// Call once during component init.

import { addressOf, sheetFile } from '@gmid/mostab-core';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { Show } from './canvas';
import type { Drawings } from './drawaside';
import { idOf } from './filefields';
import {
  countedOf,
  fileRows,
  placeAt,
  type CountedFile,
  type FileRows,
  type Known,
  type Turn,
} from './filerows';

type Pair = sheetFile.Pair;
type Path = sheetFile.EntryPath;

/** The most changes that can be taken back. */
const MOST_CHANGES = 200;

export interface FileHostOpts {
  readonly pair: () => Pair | undefined;
  readonly store: (pair: Pair) => void;
  /** What the tables and the calculation tell of the sheet. */
  readonly known?: () => Known;
  /** The sheet as it was made and what takes it back, such as the import of a netlist. `undo` does that
   *  after the last change is taken back. */
  readonly made?: () => { readonly pair: Pair; readonly undo: () => void } | undefined;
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
  /** The sheet and its design, with the lines and the count. Undefined while no sheet is open. */
  readonly counted: CountedFile | undefined;
  readonly rows: FileRows | undefined;
  /** The sheet and the design before the last change, which `undo` gives back. Undefined where there is
   *  none. */
  readonly before: Pair | undefined;
  /** Makes a change, or gives the reason why it is refused. */
  make(change: sheetFile.Change): string | undefined;
  /** Puts a typed text into the field at `path`, or gives the reason why it can't be there. */
  type(path: Path, text: string): string | undefined;
  /** Keeps what the tool found for the open values with the design, by the names that the calculation has for
   *  them. The designer changed nothing, so `undo` passes over it. */
  keepFound(found: sheetFile.FileFound): void;
  /** Puts numbers in SI units in the place of values, by the names that the calculation has for them. The
   *  function that it gives puts back what stood there, also `find`. */
  setValues(values: Readonly<Record<string, number>>): () => void;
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

/** What the designer has in a sheet and its design, as one text. What the tool found is left out. */
const textOf = (pair: Pair | undefined): string =>
  JSON.stringify([pair?.sheet, { ...pair?.design, found: undefined }]);

const RANGES: ReadonlySet<string> = new Set(['range', 'operatingRange']);

/** Whether a value has the range at `path`, in the sheet or in its design. */
function hasRange(pair: Pair, path: Path): boolean {
  const key = path.at(-1) as 'range' | 'operatingRange';
  return sheetFile.statedAt(pair, path.slice(0, -1))[key] !== undefined;
}

export function fileHost({ pair: opened, store, known, made }: FileHostOpts): FileHost {
  // The bench keeps its state in proxies, and the functions of the core read a sheet many times.
  const pair = $derived.by(() => {
    const now = opened();
    return now && $state.snapshot(now);
  }) as Pair | undefined;

  let changes = $state.raw<readonly { before: Pair; after: string; path: Path }[]>([]);
  const text = $derived(textOf(pair));
  /** The change that `undo` takes back. After a change from outside this host there is none, because
   *  `undo` would take that one back too. */
  const lastChange = $derived.by(() => {
    const change = changes.at(-1);
    return change?.after === text ? change : undefined;
  });
  /** What takes the whole sheet back, while it is as it was made. */
  const unmake = $derived.by(() => {
    const start = lastChange ? undefined : made?.();
    return start && textOf(start.pair) === text ? start.undo : undefined;
  });
  /** The place that the designer changed last. Of two statements that disagree, it is the one to
   *  correct. */
  let last = $state.raw<sheetFile.StatementPlace>();
  const quantities = new SvelteMap<string, string>();
  const places = new SvelteSet<string>();
  let turns = $state.raw<readonly Turn[]>([]);

  const counted: CountedFile | undefined = $derived(pair && countedOf(pair, last));
  const rows = $derived(counted && fileRows(counted, { quantities, places, turns }, known?.()));

  function make(change: sheetFile.Change): string | undefined {
    if ('refused' in change) return change.refused;
    const after = textOf(change.pair);
    if (!pair || after === text) return undefined;
    changes = [...(lastChange ? changes : []), { before: pair, after, path: change.path }].slice(
      -MOST_CHANGES,
    );
    last = placeAt(change.pair, change.path);
    store(change.pair);
    return undefined;
  }

  function takeBack({ before }: { before: Pair }): void {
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
      if (!pair) return undefined;
      const change = sheetFile.typeValue(pair, path, text);
      const refused = make(change);
      // A range without its two ends is no range any more.
      const range = path.slice(0, -1);
      if ('pair' in change && RANGES.has(String(range.at(-1))) && !hasRange(change.pair, range))
        places.delete(idOf(range));
      return refused;
    },
    keepFound({ values, ...others }) {
      if (!pair) return;
      const { found: _, ...design } = pair.design;
      const at = Object.entries(values).map(([name, value]) => [addressOf(name), value]);
      const found = { ...others, values: Object.fromEntries(at) };
      store({ sheet: pair.sheet, design: at.length ? { ...design, found } : design });
    },
    setValues(values) {
      if (!pair) return () => {};
      const { sheet } = pair;
      const file = sheetFile.filled(pair);
      const at = Object.entries(values).map(([name, value]) => [addressOf(name), value] as const);
      const before = at.map(([address]) => {
        const path = sheetFile.placeInSheet(sheet, ['values', address]);
        return [address, path && sheetFile.at(file, path)];
      });
      make(sheetFile.setNumbers(pair, Object.fromEntries(at)));
      return () => void (pair && make(sheetFile.setNumbers(pair, Object.fromEntries(before))));
    },
    pick(transistor, from, to) {
      if (!pair) return;
      const path = ['transistors', transistor];
      quantities.set(String(sheetFile.at(pair.sheet, [...path, 'name'])), to);
      make(sheetFile.typeValue(pair, [...path, from], ''));
    },
    open: (path) => void places.add(idOf(path)),
    find(path, instead) {
      if (!pair) return;
      make(sheetFile.typeValue(pair, path, 'find'));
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
