// An open sheet with its open design: what the screen shows of the two, and each change of them with its undo.
// The bench has the sheet and its designs. This host reads them there and writes them there, and keeps only the
// earlier ones. Each design has changes of its own, so an undo never opens another design.
//
// Call once during component init.

import { addressOf, sheetFile } from '@gmid/mostab-core';
import { untrack } from 'svelte';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { Show } from './canvas';
import type { Drawings } from './drawaside';
import { idOf } from './filefields';
import { isFinger } from './fingerrows';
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
  readonly pair: () => Pair;
  /** The id of the open design. */
  readonly id: () => string;
  /** The number of the version of the sheet, which counts the changes of the sheet. */
  readonly changed: () => number;
  /** Stores a change. The id is another one after it where the change gives a new design. An undo gives the
   *  number that the version had. */
  readonly store: (pair: Pair, changed?: number) => void;
  /** Another design was opened, or another sheet. */
  readonly onOther?: () => void;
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
  /** The sheet and its design, with the lines and the count. */
  readonly counted: CountedFile;
  readonly rows: FileRows;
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
  /** Closes the empty field that `open` showed at `path`. */
  close(path: Path): void;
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
const textOf = ({ sheet, design }: Pair): string =>
  JSON.stringify([sheet, { ...design, found: undefined }]);

const RANGES: ReadonlySet<string> = new Set(['range', 'operatingRange']);

/** Whether a value has the range at `path`, in the sheet or in its design. */
function hasRange(pair: Pair, path: Path): boolean {
  const key = path.at(-1) as 'range' | 'operatingRange';
  return sheetFile.statedAt(pair, path.slice(0, -1))[key] !== undefined;
}

interface MadeChange {
  /** The design that it changed. */
  readonly of: string;
  readonly before: Pair;
  /** The number of the version of the sheet before the change. */
  readonly changed: number;
  readonly after: string;
  readonly path: Path;
}

export function fileHost({
  pair: opened,
  id,
  changed,
  store,
  onOther,
  known,
  made,
}: FileHostOpts): FileHost {
  // The bench keeps its state in proxies, and the functions of the core read a sheet many times.
  const pair = $derived($state.snapshot(opened()) as Pair);

  let changes = $state.raw<readonly MadeChange[]>([]);
  const text = $derived(textOf(pair));
  /** The change that `undo` takes back. After a change from outside this host there is none, because
   *  `undo` would take that one back too. */
  const lastChange = $derived.by(() => {
    const change = changes.findLast(({ of }) => of === id());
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

  const counted = $derived(countedOf(pair, last));
  const rows = $derived(fileRows(counted, { quantities, places, turns }, known?.()));

  function make(change: sheetFile.Change): string | undefined {
    if ('refused' in change) return change.refused;
    if (textOf(change.pair) === text) return undefined;
    const [before, number] = [pair, changed()];
    const others = lastChange ? changes : changes.filter(({ of }) => of !== shown);
    last = placeAt(change.pair, change.path);
    store(change.pair);
    const isNew = id() !== shown;
    shown = id();
    const { title } = pair.design;
    const own = isNew ? { ...before, design: { ...before.design, title } } : before;
    const entry = { of: shown, before: own, changed: number, after: text, path: change.path };
    changes = [...others, entry].slice(-MOST_CHANGES);
    return undefined;
  }

  function takeBack(change: MadeChange): void {
    changes = changes.filter((c) => c !== change);
    last = undefined;
    store(change.before, change.changed);
  }

  /** Closes the fields that the designer opened in the rows. */
  function closeFields(): void {
    quantities.clear();
    places.clear();
    turns = [];
  }

  /** The design that the open fields and the last place belong to. */
  let shown = id();
  $effect.pre(() => {
    if (id() === shown) return;
    shown = id();
    untrack(() => {
      last = undefined;
      closeFields();
      onOther?.();
    });
  });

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
      const change = sheetFile.typeValue(pair, path, text);
      const refused = make(change);
      // A range without its two ends is no range any more.
      const range = path.slice(0, -1);
      if ('pair' in change && RANGES.has(String(range.at(-1))) && !hasRange(change.pair, range))
        places.delete(idOf(range));
      // A transistor without a finger width of its own follows another one, and its row shows which.
      if ('pair' in change && text === '' && isFinger(path)) places.delete(idOf(path));
      return refused;
    },
    keepFound({ values, ...others }) {
      const { found: _, ...design } = pair.design;
      const at = Object.entries(values).map(([name, value]) => [addressOf(name), value]);
      const found = { ...others, values: Object.fromEntries(at) };
      store({ sheet: pair.sheet, design: at.length ? { ...design, found } : design });
    },
    setValues(values) {
      const { sheet } = pair;
      const file = sheetFile.filled(pair);
      const at = Object.entries(values).map(([name, value]) => [addressOf(name), value] as const);
      const before = at.map(([address]) => {
        const path = sheetFile.placeInSheet(sheet, ['values', address]);
        return [address, path && sheetFile.at(file, path)];
      });
      make(sheetFile.setNumbers(pair, Object.fromEntries(at)));
      return () => void make(sheetFile.setNumbers(pair, Object.fromEntries(before)));
    },
    pick(transistor, from, to) {
      const path = ['transistors', transistor];
      quantities.set(String(sheetFile.at(pair.sheet, [...path, 'name'])), to);
      make(sheetFile.typeValue(pair, [...path, from], ''));
    },
    open: (path) => void places.add(idOf(path)),
    close: (path) => void places.delete(idOf(path)),
    find(path, instead) {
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
      closeFields();
    },
  };
}
