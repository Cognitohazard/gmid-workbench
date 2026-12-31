// The fields of a sheet in the Design tab. Each one has its text, its unit and its place in the sheet. The
// number that stands in it is in the design.
//
// A text whose name ends in `Html` is safe for {@html}, and every other one is plain.

import {
  UNIT_SPACE,
  formatDisplay,
  formatTick,
  nodeVoltageName,
  sheetFile,
  shownUnit,
  toleranceText,
} from '@gmid/mostab-core';
import { fieldText } from './eng';

const { at, entryOf, fieldAt, ownName, pathOf, requirementAt, statedAt, unitsIn } = sheetFile;

type FileSheet = sheetFile.FileSheet;
type Pair = sheetFile.Pair;
type Path = sheetFile.EntryPath;
type Place = sheetFile.LineEntry;
type Change = sheetFile.Change;
type Units = ReturnType<typeof unitsIn>;

/** A path of the file as one text. The element of a field or a row has it, so a link can go there. */
export const idOf = (path: Path): string => path.join('.');

/** The id of the row that a node has in `Nodes`. */
export const nodeRowId = (node: string): string => `node.${node}`;

/** `typed` holds what the designer typed, `empty` is left to set, and `find` leaves the value to the
 *  tool. */
export type FieldState = 'typed' | 'empty' | 'find';
const stateOf = (text: string): FieldState =>
  text === '' ? 'empty' : text === 'find' ? 'find' : 'typed';

/** The two ends of a range, each with its field. */
export interface RangeView {
  readonly min: FieldView;
  readonly max: FieldView;
}

/** The only end that a range has, where it needs no other one. */
export function oneEndOf({ min, max }: RangeView): 'min' | 'max' | undefined {
  const isNone = ({ state, isLeft }: FieldView): boolean => state === 'empty' && !isLeft;
  if (isNone(min) === isNone(max)) return undefined;
  return isNone(max) ? 'min' : 'max';
}

/** The only end that the range of a quantity of a transistor has. The screen writes it as a limit, such as "at least 12". */
export const limitEnd = ({ path, range }: FieldView): 'min' | 'max' | undefined =>
  path[0] === 'transistors' && range ? oneEndOf(range) : undefined;

export interface FieldView {
  readonly path: Path;
  readonly id: string;
  /** What the field holds, such as "gm/ID of M1". */
  readonly labelHtml: string;
  readonly state: FieldState;
  readonly text: string;
  /** The unit beside the field, and the units that a number in it is read and written in. */
  readonly unit: string;
  readonly units: Units;
  /** The number with its unit, as a sentence has it. Absent for an expression. */
  readonly number?: string;
  /** Whether the count misses it. An empty field that the designer opened is not left to set, and
   *  neither is one that nothing needs. */
  readonly isLeft: boolean;
  /** The name that an expression reads the value by, where the tool finds it. */
  readonly found?: string;
  /** The name that the calculation has for it then, such as "L_in" for the L of M1. */
  readonly param?: string;
  /** Between which values the tool looks for one that it finds. */
  readonly range?: RangeView;
  /** Where that range is, for a value that the tool finds. */
  readonly rangePath?: Path;
}

/** A field that is left to set or to correct. Items of one quantity stand together in the line under
 *  the title, such as "gm/ID of M0, M1". */
export interface Item {
  readonly quantityHtml?: string;
  readonly nameHtml: string;
  /** The id of the field or the row that it leads to. */
  readonly to: string;
}

/** A message at a field, and the buttons that correct it. The field is wrong without words where the
 *  message stands at another place. */
export interface Message {
  readonly html: string;
  readonly fixes: readonly { readonly html: string; readonly change: () => Change }[];
  /** Whether all of it is about the range of a value, and not about the value. */
  readonly isOfRange?: boolean;
  /** The field where it is corrected, for a message that stands at another place. */
  readonly lead?: Item;
}

/** A number as `show` writes it. Without a unit, a number that is long as a plain one has its prefix, as
 *  the designer types it: "10 M" or "80 µ". */
export const numberText = (
  v: number,
  { unit, displayUnit }: Units,
  show: (v: number, unit?: string, display?: string) => string,
): string => {
  const isLong = Math.abs(v) >= 1e3 || (v !== 0 && Math.abs(v) < 1e-3);
  return unit === undefined && isLong
    ? formatTick(v, 4).replace(/\u00a0/g, ' ')
    : show(v, unit, displayUnit);
};

/** A number with its unit as it is read, and not typed: "120 kΩ". */
export const readText = (v: number, unit?: string, display?: string): string =>
  formatDisplay(v, unit, display, true, true);

/** Where the file keeps the number that the field at `path` reads by its name. */
export function valueOf(file: FileSheet, path: Path): Path | undefined {
  const definition = entryOf(file, 'value', at(file, path));
  return definition && [...definition, 'value'];
}

/** The id of a place that the count names. The sheet of a block has no fields here. */
export const idAt = (file: FileSheet, place: Place): string =>
  place.sheet ? '' : idOf(pathOf(file, place) ?? []);

/** Whether a path leads to an end of a range, which stands beside the number of a field. */
const isEnd = (path: Path): boolean =>
  path.length > 3 && ['range', 'operatingRange'].includes(String(path[path.length - 2]));

/** The fields of a sheet on the screen, and which of them shows a place of the sheet. */
export class Fields {
  private readonly shown = new Map<string, FieldView>();
  private readonly missing: ReadonlySet<string>;
  /** The sheet with each number in its field. */
  private readonly file: FileSheet;

  /** `unitOf` gives the unit of a result, or undefined where it is not known. `withoutPrefix` holds the ids
   *  of the numbers that only lack their prefix. Each keeps its digits as typed, "0.5" and not "500 mm".
   *  `opened` holds the ids of the ranges that the designer opened. */
  constructor(
    private readonly pair: Pair,
    missing: readonly Place[] = [],
    private readonly unitOf: (name: string) => string | undefined = () => undefined,
    private readonly withoutPrefix: ReadonlySet<string> = new Set(),
    private readonly opened: ReadonlySet<string> = new Set(),
  ) {
    this.file = sheetFile.filled(pair);
    this.missing = new Set(missing.map((place) => idAt(this.file, place)));
  }

  /** What stands at a path. The range of a value that has a name in the sheet stands beside the value, and
   *  any other one beside its number in the design. */
  private saidAt(path: Path): unknown {
    if (!isEnd(path) || path[0] === 'params') return at(this.file, path);
    const [key, end] = path.slice(-2) as ['range' | 'operatingRange', 'min' | 'max'];
    return statedAt(this.pair, path.slice(0, -2))[key]?.[end];
  }

  /** The units of the number at `path`, or of the value `entry` that it reads. The limit of a result, or
   *  what the result must be, has the unit of the result where it states none. */
  unitsAt(path: Path, entry?: unknown): Units {
    const { file } = this;
    if (isEnd(path) && path[0] !== 'params') return this.unitsAt(path.slice(0, -2));
    const units = entry
      ? unitsIn(entry)
      : (fieldAt(file, path) ?? sheetFile.unitsOfNumber(file, path) ?? {});
    const [list, i, key] = path;
    if (units.unit !== undefined) return units;
    if (list === 'required') return { unit: this.unitOf(String(i)) };
    const isLimit = list === 'checks' && key === 'rhs';
    return isLimit ? { unit: this.unitOf(String(at(file, [list, i, 'lhs']))) } : units;
  }

  /** The field for the place at `path`, with the text and the unit that the file has there. A number
   *  that has a name in the file is shown as the number. The field can take the place of the one at
   *  `missing`, which the count names. */
  add(path: Path, labelHtml: string, missing: Path = path): FieldView {
    const { file } = this;
    const said = this.saidAt(path);
    const field = fieldAt(file, path);
    const definition = field && entryOf(file, 'value', said);
    const isOwn = definition !== undefined && ownName(file, path, field!) !== undefined;
    const key = definition?.[0] === 'equations' ? 'expr' : 'value';
    const value = definition && [...definition, key];
    const isNumber = value !== undefined && key === 'value';
    const held = isNumber || isOwn ? at(file, value!) : said;
    const units = this.unitsAt(path, isNumber ? at(file, definition!) : undefined);
    const text =
      typeof held === 'number'
        ? this.withoutPrefix.has(idOf(isNumber ? value : path))
          ? String(held)
          : numberText(held, units, fieldText)
        : typeof held === 'string'
          ? held
          : '';
    const state = stateOf(text);
    const isMissing = [missing, value].some((place) => place && this.missing.has(idOf(place)));
    // The tool looks for a length, a gm/ID or a voltage in the whole range that it can have. The count
    // misses the range of another value.
    const param = path[0] === 'params' ? path.slice(0, 2) : definition;
    const range = state === 'find' && !isEnd(path) ? [...(param ?? path), 'range'] : undefined;
    const view = {
      path,
      id: idOf(path),
      labelHtml,
      state,
      text,
      unit: shownUnit(units.unit, units.displayUnit),
      units,
      number: typeof held === 'number' ? numberText(held, units, readText) : undefined,
      isLeft: isMissing && state === 'empty',
      found: state === 'find' ? this.nameAt(path, definition) : undefined,
      param: state === 'find' ? statedAt(this.pair, path).name : undefined,
      range: undefined as FieldView['range'],
      rangePath: range,
    };
    this.shown.set(view.id, view);
    // The two ends come after the field, as on the screen.
    const hasEnd = (key: string): boolean => this.saidAt([...range!, key]) !== undefined;
    const isOpened = range !== undefined && this.opened.has(idOf(range));
    if (range && (isMissing || isOpened || hasEnd('min') || hasEnd('max')))
      view.range = this.rangeAt(param ?? path, labelHtml, isMissing);
    if (missing !== path) this.show(missing, view);
    if (isNumber) this.show(value, view, isOwn);
    return view;
  }

  /** The field for how far a result can be from the limit of the `==` at `path`. It has only what the design says. */
  toleranceAt(path: Path, labelHtml: string): FieldView {
    const { tolPct } = requirementAt(this.pair.design, String(at(this.file, [...path, 'id'])));
    const text = tolPct === undefined ? '' : toleranceText(tolPct).replaceAll(UNIT_SPACE, ' ');
    const own = [...path, 'tolPct'];
    const view = {
      ...{ path: own, id: idOf(own), labelHtml, state: stateOf(text), text },
      ...{ unit: '', units: {}, isLeft: false },
    };
    this.show(own, view);
    return view;
  }

  /** The two ends of the range of the value at `path`. Where the tool needs both, an empty one is left to set. */
  rangeAt(path: Path, labelHtml: string, isNeeded = false): RangeView {
    const end = (key: 'min' | 'max', word: string): FieldView => {
      const at = [...path, 'range', key];
      const view = this.add(at, `${word} ${labelHtml}`);
      return { ...view, isLeft: isNeeded && this.saidAt(at) === undefined };
    };
    return { min: end('min', 'Lowest'), max: end('max', 'Highest') };
  }

  /** The ranges that the design has for the quantities of the transistor at `path` that it gives no number for. The rest
   *  of the sheet sets these, and a range says which values are accepted. */
  limitsAt(
    path: Path,
    labelOf: (quantity: string) => string,
  ): { readonly quantity: string; readonly range: RangeView }[] {
    const name = at(this.file, [...path, 'name']);
    return Object.keys(this.pair.design.values ?? {}).flatMap((address) => {
      const [part, quantity, ...rest] = address.split('.');
      if (part !== name || quantity === undefined || rest.length) return [];
      const own = [...path, quantity];
      const { range, value, by } = statedAt(this.pair, own);
      return range && value === undefined && by === undefined
        ? [{ quantity, range: this.rangeAt(own, labelOf(quantity)) }]
        : [];
    });
  }

  /** The name that an expression reads the value at `path` by. `definition` is the entry of a value that
   *  has a name of its own in the file. */
  private nameAt(path: Path, definition: Path | undefined): string | undefined {
    const { file } = this;
    const [list, i, key] = path;
    if (list === 'transistors') return `${String(at(file, [list, i, 'name']))}.${String(key)}`;
    if (list === 'imposed') return nodeVoltageName(String(i));
    const name = at(file, [...(definition ?? path.slice(0, 2)), 'name']);
    return typeof name === 'string' ? name : undefined;
  }

  /** Lets `view` stand for another place too. The first field that shows a place keeps it, unless
   *  another one `isOwn`. */
  show(path: Path, view: FieldView, isOwn = false): void {
    const id = idOf(path);
    if (isOwn || !this.shown.has(id)) this.shown.set(id, view);
  }

  /** The field that shows the place at `path`. */
  at(path: Path | undefined): FieldView | undefined {
    return path && this.byId(idOf(path));
  }

  byId(id: string): FieldView | undefined {
    return this.shown.get(id);
  }

  /** Every field on the screen, in the order of the screen. */
  all(): FieldView[] {
    return [...new Set(this.shown.values())];
  }

  /** The items in the order of their fields on the screen. One without a field comes last. */
  inOrder<T extends { readonly to: string }>(items: readonly T[]): T[] {
    return [...items].sort((a, b) => this.placeOf(a.to) - this.placeOf(b.to));
  }

  /** Where the field `id` stands among the fields on the screen. */
  placeOf(id: string): number {
    const place = [...this.shown.keys()].indexOf(id);
    return place < 0 ? this.shown.size : place;
  }
}
