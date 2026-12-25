// What the Design tab shows of a sheet file: the transistors with their fields, what stands outside the
// circuit, the nodes, the components, and what is left to set or to correct.
//
// It is data, so a test reads it without a browser. A field carries its place in the file, and a change
// of it goes through the functions of the core (`sheetFile`), which also has the count of what is
// missing. A text whose name ends in `Html` is safe for {@html}, and every other one is plain.

import {
  GROUND,
  andList,
  formatDisplay,
  formatTick,
  lengthText,
  nodeVoltageName,
  placeWords,
  sheetFile,
  shortList,
  shownUnit,
  type CheckStatus,
  type LengthBetween,
  type Mistake,
  type TypedOutside,
} from '@gmid/mostab-core';
import { outsideText } from './correct';
import { fieldText, unitText } from './eng';
import type { CheckMarks, ErrorMark } from './errorHost.svelte';
import { escapeHtml, htmlPlain, qLabel } from './labels';
import { blockNote, lengthNote, storedLengths, storedNote, type LengthsRead } from './lengthnote';
import { mistakeWords } from './typingwords';

const { QUANTITIES, at, entryOf, fieldAt, fieldsOf, listOf, ownName, pathOf, readsOf, unitsIn } =
  sheetFile;

type FileSheet = sheetFile.FileSheet;
type Path = sheetFile.EntryPath;
type Place = sheetFile.StatementPlace;
type Change = sheetFile.Change;
type Units = ReturnType<typeof unitsIn>;
type StatementCount = sheetFile.StatementCount;
type LeftToSet = StatementCount['left'][number];
type AnyTransistor = Partial<sheetFile.FileSized & sheetFile.FilePlaced>;
type AnyElement = Partial<
  Omit<sheetFile.FileElement, 'kind'> & Omit<sheetFile.FileUnsupported, 'kind'>
> & { readonly kind?: unknown };

/** A path of the file as one text. The element of a field or a row has it, so a link can go there. */
export const idOf = (path: Path): string => path.join('.');

/** What a component of each kind is. */
export const ELEMENT_WORDS = [
  ['R', 'resistor'],
  ['C', 'capacitor'],
  ['I', 'current source'],
  ['V', 'voltage source'],
] as const;

/** The name of a node as the screen writes it. The file has the reference node in lower case. */
export const nodeName = (node: string): string => (node === GROUND ? 'GND' : node);
/** The id of the row that a node has in `Nodes`. */
export const nodeRowId = (node: string): string => `node.${node}`;
export const voltageHtml = (node: string): string => `V(${escapeHtml(nodeName(node))})`;
const between = ([a, b]: readonly string[]): string => `${nodeName(a)} to ${nodeName(b)}`;
const toGround = (nodes: readonly string[]): string =>
  between([andList(nodes.map(nodeName)), GROUND]);

// ---------------------------------------------------------------------------------------------
// A field
// ---------------------------------------------------------------------------------------------

/** `typed` holds what the designer typed, `empty` is left to set, and `find` leaves the value to the
 *  tool. */
export type FieldState = 'typed' | 'empty' | 'find';
const stateOf = (text: string): FieldState =>
  text === '' ? 'empty' : text === 'find' ? 'find' : 'typed';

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
  /** The name of the value of the sheet that it is then, such as "L_in" for the L of M1. */
  readonly param?: string;
  /** Between which values the tool looks for one that it finds. */
  readonly range?: { readonly min: FieldView; readonly max: FieldView };
}

/** A message at a field, and the buttons that correct it. The field is wrong without words where the
 *  message stands at another place. */
export interface Message {
  readonly html: string;
  readonly fixes: readonly { readonly html: string; readonly change: () => Change }[];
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
const readText = (v: number, unit?: string, display?: string): string =>
  formatDisplay(v, unit, display, true, true);

/** Where the file keeps the number that the field at `path` reads by its name. */
function valueOf(file: FileSheet, path: Path): Path | undefined {
  const definition = entryOf(file, 'value', at(file, path));
  return definition && [...definition, 'value'];
}

/** The id of a place that the count names. The sheet of a block has no fields here. */
const idAt = (file: FileSheet, place: Place): string =>
  place.sheet ? '' : idOf(pathOf(file, place) ?? []);

/** The fields of a sheet file on the screen, and which of them shows a place of the file. */
class Fields {
  private readonly shown = new Map<string, FieldView>();
  private readonly missing: ReadonlySet<string>;

  /** `unitOf` gives the unit of a result, or undefined where it is not known. */
  constructor(
    private readonly file: FileSheet,
    missing: readonly Place[] = [],
    private readonly unitOf: (name: string) => string | undefined = () => undefined,
  ) {
    this.missing = new Set(missing.map((place) => idAt(file, place)));
  }

  /** The units of the number at `path`, or of the value `entry` that it reads. The limit of a result, or
   *  what the result must be, has the unit of the result where it states none. */
  unitsAt(path: Path, entry?: unknown): Units {
    const { file } = this;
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
    const said = at(file, path);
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
        ? numberText(held, units, fieldText)
        : typeof held === 'string'
          ? held
          : '';
    const state = stateOf(text);
    const isMissing = [missing, value].some((place) => place && this.missing.has(idOf(place)));
    // The tool looks for a length, a gm/ID or a voltage in the whole range that it can have. The count
    // misses the range of another value.
    const param = path[0] === 'params' ? path.slice(0, 2) : definition;
    const range = param && state === 'find' ? [...param, 'range'] : undefined;
    const end = (key: 'min' | 'max', word: string): FieldView => ({
      ...this.add([...range!, key], `${word} ${labelHtml}`),
      isLeft: isMissing && at(file, [...range!, key]) === undefined,
    });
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
      param: param && state === 'find' ? String(at(file, [...param, 'name'])) : undefined,
      range: undefined as FieldView['range'],
    };
    this.shown.set(view.id, view);
    // The two ends come after the field, as on the screen.
    if (range && (isMissing || at(file, range) !== undefined))
      view.range = { min: end('min', 'Lowest'), max: end('max', 'Highest') };
    if (missing !== path) this.show(missing, view);
    if (isNumber) this.show(value, view, isOwn);
    return view;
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
  inOrder(items: readonly Item[]): Item[] {
    return [...items].sort((a, b) => this.placeOf(a.to) - this.placeOf(b.to));
  }

  /** Where the field `id` stands among the fields on the screen. */
  placeOf(id: string): number {
    const place = [...this.shown.keys()].indexOf(id);
    return place < 0 ? this.shown.size : place;
  }
}

// ---------------------------------------------------------------------------------------------
// The rows
// ---------------------------------------------------------------------------------------------

export interface TransistorRow {
  readonly index: number;
  readonly path: Path;
  readonly name: string;
  /** Its type and its nodes, such as "n-channel, drain net2, gate VFB, source net1, body GND". */
  readonly circuit: string;
  readonly entry: AnyTransistor;
  /** Its length, or the name of the transistor that it takes the length from. */
  readonly length: FieldView | string;
  /** The transistor that it takes the width from, with the factor. */
  readonly width?: WidthView;
  /** What sets it beside the length: each quantity with its field. None where the rest of the sheet
   *  gives all of it. */
  readonly setBy: readonly { readonly quantity: string; readonly field: FieldView }[];
}

export interface WidthView {
  readonly of: string;
  /** The field of the factor. Absent where the two widths are equal. */
  readonly factor?: FieldView;
  /** Whether the width can be a multiple. A second placement always has the width of the first one. */
  readonly canScale: boolean;
}

export interface TransistorGroup {
  readonly kind?: sheetFile.TiedKind;
  readonly rows: readonly TransistorRow[];
}

export interface OutsideRow {
  readonly path: Path;
  /** What it is, such as "supply". */
  readonly word: string;
  /** What its connections say that it is, also where the designer calls it something else. */
  readonly use: sheetFile.OutsideWord;
  /** Where the file keeps a word that the designer types. Absent while the value has no name. */
  readonly wordPath?: Path;
  /** Its name, where something else in the sheet reads it. */
  readonly nameHtml?: string;
  /** Its name in the circuit. A voltage has none. */
  readonly part?: string;
  /** The nodes that a voltage holds. The two inputs of a pair have one row where they have one value. */
  readonly nodes?: readonly string[];
  /** The other input of its pair, whose value it can take. Absent where one value holds both. */
  readonly tieTo?: string;
  readonly between: string;
  readonly field: FieldView;
  /** The name of its number in the file. Absent where the row holds no number of its own. */
  readonly param?: string;
  /** Where the file keeps the range that the design must work over. Absent where it can have none. */
  readonly rangePath?: Path;
  readonly range?: { readonly min: FieldView; readonly max: FieldView };
}

export interface NodeRow {
  readonly name: string;
  /** Where a voltage that is typed at the node goes. Absent where another section has its field. */
  readonly path?: Path;
  readonly field?: FieldView;
  /** The row of `Outside the circuit` that gives the voltage. */
  readonly outside?: OutsideRow;
}

export interface ComponentRow {
  readonly path: Path;
  readonly name: string;
  readonly between: string;
  /** Absent for a part that the tool can't calculate, such as a bipolar transistor. */
  readonly field?: FieldView;
}

export interface BlockRow {
  readonly path: Path;
  readonly name: string;
  /** The name of the sheet that it is, or of the block that it is a second copy of. */
  readonly sheet: string;
  readonly ports: string;
  readonly fields: readonly FieldView[];
}

export interface RequirementRow {
  readonly path: Path;
  readonly nameHtml: string;
  readonly op: string;
  readonly field: FieldView;
  /** The result that it limits, as an expression. */
  readonly of: string;
  /** The line that states it, such as "T0 >= 45 dB". Absent for what the design must reach exactly. */
  readonly line?: string;
  /** Whether that line has a mistake. */
  readonly isWrong: boolean;
  /** The id of the row that gives the result, which the name leads to. */
  readonly givenBy?: string;
  readonly waitsFor: readonly string[];
  /** Absent for what the design must reach exactly, which is never advisory. */
  readonly kind?: { readonly path: Path; readonly isCritical: boolean };
}

export interface EquationRow {
  readonly id: string;
  /** One for each row, and the same before and after an equation is typed in it. */
  readonly key: string;
  readonly name: string;
  /** Its place in the file with its expression. Absent for a name that nothing defines, whose line is
   *  empty. */
  readonly equation?: { readonly path: Path; readonly expr: string };
  /** The text of the line: `Rout = M1.ro`, or `Rout = ` for an empty one. */
  readonly line: string;
  /** Whether the line has a mistake. */
  readonly isWrong: boolean;
  /** Whether the message stands at another equation, because the two read each other. */
  readonly isInLoop?: boolean;
  /** For an empty line, the name that was probably meant. */
  readonly near?: string;
  readonly waitsFor: readonly string[];
}

/** What stands at the place of a number: the number with its unit and its table error, the names of what it
 *  waits for as safe HTML, or why it has none. */
export type ShownValue =
  | { readonly html: string; readonly mark?: ErrorMark }
  | { readonly waitsFor: readonly string[] }
  | { readonly why: string };

/** The table error that a number shows. */
export const markOf = (value: ShownValue | undefined): ErrorMark | undefined =>
  value && 'html' in value ? value.mark : undefined;

/** The most names that the text of a hatched cell gives. */
const MOST_NAMES = 2;

/** Why there is no number, as a hatched cell says it. */
export function noValueWords(value: ShownValue | undefined): string {
  if (value && 'why' in value) return value.why;
  const names = value && 'waitsFor' in value ? value.waitsFor.map(htmlPlain) : [];
  if (!names.length) return 'not calculated';
  const more = names.length - MOST_NAMES;
  return `waits for ${names.slice(0, MOST_NAMES).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

/** What the calculation gives for a requirement at one point of the design. */
export interface RequirementPoint {
  readonly value: number;
  readonly valueHtml: string;
  readonly marginHtml: string;
  readonly status: Exclude<CheckStatus, 'na'>;
  readonly mark?: ErrorMark;
  /** Set where the margin is smaller than its table error, so the table can't decide. */
  readonly within?: CheckMarks['within'];
  /** The transistor that has the value, where the least one of several counts, as for the headroom. */
  readonly partHtml?: string;
}

/** The mark of a requirement at a point: its look, its glyph, and the glyph in words. */
export const MARKS: Readonly<Record<RequirementPoint['status'], [string, string, string]>> = {
  pass: ['ok', '✓', 'met'],
  amber: ['near', '!', 'met, close to the limit'],
  fail: ['fail', '✗', 'not met'],
};

export interface RequirementResult {
  readonly atDesign: RequirementPoint;
  /** The point with the smallest margin, where it is another one, with its conditions: "supply 1.62 V". */
  readonly worst?: RequirementPoint & { readonly whereHtml: string };
}

/** A field that is left to set or to correct. Items of one quantity stand together in the line under
 *  the title, such as "gm/ID of M0, M1". */
export interface Item {
  readonly quantityHtml?: string;
  readonly nameHtml: string;
  /** The id of the field or the row that it leads to. */
  readonly to: string;
}

export interface FileRows {
  readonly reader: sheetFile.LineReader;
  readonly groups: readonly TransistorGroup[];
  readonly outside: readonly OutsideRow[];
  readonly nodes: readonly NodeRow[];
  readonly components: readonly ComponentRow[];
  /** The parts that the tool can't calculate, also those inside a block. */
  readonly unsupported: readonly Item[];
  readonly blocks: readonly BlockRow[];
  readonly requirements: readonly RequirementRow[];
  readonly equations: readonly EquationRow[];
  /** The values that only equations read. */
  readonly values: readonly FieldView[];
  readonly left: readonly Item[];
  readonly toCorrect: readonly Item[];
  /** The values that the tool should find though nothing sets them, and how many of them the designer
   *  has to choose. */
  readonly choices: { readonly count: number; readonly items: readonly Item[] };
  /** The message at each field or row, by its id. */
  readonly messages: ReadonlyMap<string, Message>;
  /** Units that don't fit in the expression of a field or a row, by its id. The value stays. */
  readonly unitNotes: ReadonlyMap<string, string>;
  /** The note at a length that a table doesn't store, by the id of its field or its row. */
  readonly lengthNotes: ReadonlyMap<string, Message>;
  /** The name of a place that the count names, as the line under the title has it. */
  readonly nameOf: (place: Place) => string;
  /** The item for a value or a voltage by its name, such as V(tail). */
  readonly itemFor: (name: string) => Item;
  /** The field that holds a value, by the name of the value. */
  readonly fieldFor: (name: string) => FieldView | undefined;
  /** What stands in grey under a field, by its id. */
  readonly notes: ReadonlyMap<string, Note>;
  /** What can be done about an empty field. */
  readonly offersAt: (view: FieldView) => FieldOffers | undefined;
  /** The field that is left to set after the field `id`, or else the first one. */
  readonly nextLeft: (id: string) => string | undefined;
}

/** What stops the calculation of a sheet: what is wrong in it, or else what it leaves open. */
export interface OpenEntries {
  readonly items: readonly Item[];
  readonly kind: 'left to set' | 'to correct' | 'choice open';
  /** How many there are, where that is another number than that of the names. */
  readonly count?: number;
}

/** What is left open in a sheet, or undefined where nothing is. While there is something, the sheet is
 *  undetermined. */
export function openEntries({ toCorrect, left, choices }: FileRows): OpenEntries | undefined {
  if (toCorrect.length) return { items: toCorrect, kind: 'to correct' };
  if (left.length) return { items: left, kind: 'left to set' };
  return choices.count ? { ...choices, kind: 'choice open' } : undefined;
}

/** A few words under a field, such as "V(out) sets it", where `by` leads to V(out). */
export interface Note {
  readonly by?: Item;
  readonly says: string;
}

/** One entry of the list under an empty field. */
export interface FieldOffer {
  readonly nameHtml: string;
  readonly meaningHtml?: string;
  /** The field where the designer types instead, while the tool finds the empty one. */
  readonly instead?: Path;
  /** The current source that the test bench gets, whose current the designer types instead. */
  readonly source?: BiasSource;
}
type BiasSource = ReturnType<typeof sheetFile.biasSources>[number];

export interface FieldOffers {
  readonly headingHtml: string;
  readonly offers: readonly FieldOffer[];
}

/** What the designer opened and has not typed in yet. No file has it. */
export interface Opened {
  /** The quantity that is picked for a transistor, by the name of the transistor. */
  readonly quantities?: ReadonlyMap<string, string>;
  /** The ids of the places whose fields are opened, such as the voltage of a node or a range. */
  readonly places?: ReadonlySet<string>;
  /** The fields that got `find` from their list, each with the field where the designer types instead. */
  readonly turns?: readonly Turn[];
}

export interface Turn {
  readonly from: Path;
  readonly to: Path;
}

/** What the rows come from: a sheet file with the lines, the findings and the count of it. */
export interface CountedFile {
  readonly file: FileSheet;
  readonly lines: sheetFile.LinedSheet;
  readonly findings: readonly sheetFile.FileFinding[];
  readonly count: StatementCount;
}

/** What the tables and the calculation tell of a sheet file. */
export interface Known {
  /** The columns in the table of each transistor. Absent while no table is loaded. */
  readonly columnsOf?: sheetFile.ColumnsOf;
  /** The typed values that the calculation found outside a table. */
  readonly outside?: readonly TypedOutside[];
  /** The lengths that a table doesn't store. */
  readonly lengths?: LengthsRead;
}

const TERMINALS = { d: 'drain', g: 'gate', s: 'source', b: 'body' } as const;

const circuitOf = (t: AnyTransistor): string =>
  [
    t.type === 'p' ? 'p-channel' : 'n-channel',
    ...(['d', 'g', 's', 'b'] as const).flatMap((k) =>
      typeof t[k] === 'string' ? [`${TERMINALS[k]} ${nodeName(t[k])}`] : [],
    ),
  ].join(', ');

/** The nodes of the circuit itself, without those that only the test bench has. The ports come first. */
function nodesInside(file: FileSheet): string[] {
  const inside = [
    ...(listOf(file, 'transistors') as AnyTransistor[]).flatMap((t) => [t.d, t.g, t.s, t.b]),
    ...(listOf(file, 'elements') as AnyElement[]).flatMap((e) =>
      e.testbench ? [] : (e.between ?? Object.values(e.nodes ?? {})),
    ),
    ...listOf(file, 'blocks').flatMap((b) => Object.values(b.ports ?? {})),
  ];
  const isInside = new Set(inside);
  const ports = Array.isArray(file.ports) ? file.ports : [];
  return [...new Set([...ports.filter((p) => isInside.has(p)), ...inside])].filter(
    (node): node is string => typeof node === 'string' && node !== GROUND,
  );
}

/** Whether an element is a part with a value between two nodes. Another one has no field: a part that
 *  the tool can't calculate, or one that is wrong in the file. */
const isPart = (e: AnyElement): e is sheetFile.FileElement =>
  ['R', 'C', 'I', 'V'].includes(String(e.kind)) &&
  Array.isArray(e.between) &&
  e.between.length === 2 &&
  e.between.every((node) => typeof node === 'string');

/** The parts that the tool can't calculate. One inside a block leads to the row of the block. A part whose
 *  entry has a mistake is to correct, and not one of these. */
function unsupportedIn(file: FileSheet, lines: sheetFile.LinedSheet): Item[] {
  const inside = ({ unsupported = [], blocks }: sheetFile.LinedSheet): string[] => [
    ...unsupported.filter((part) => !part.leftOut).map((part) => part.name),
    ...blocks.flatMap(({ name, doc }) => (doc ? inside(doc).map((n) => `${name}.${n}`) : [])),
  ];
  return inside(lines).map((name) => ({
    nameHtml: escapeHtml(name),
    to: idOf(entryOf(file, 'part', name.split('.')[0]) ?? []),
  }));
}

/** The rows of a sheet file. */
export function fileRows(
  { file, lines, findings, count }: CountedFile,
  { quantities, places, turns }: Opened = {},
  { columnsOf, outside: outsideTable = [], lengths }: Known = {},
): FileRows {
  const left = withTurns(file, count.left, turns);
  const missing = left.map((l) => l.at);
  const allMissing = [...missing, ...count.noRange];
  const reader = sheetFile.lineReader(file, lines, columnsOf);
  const fields = new Fields(file, allMissing, reader.unitOf);
  const isShown = (path: Path): boolean =>
    at(file, path) !== undefined ||
    !!places?.has(idOf(path)) ||
    missing.some((p) => idAt(file, p) === idOf(path));

  const groups = sheetFile.tiedGroups(file).map(({ members, kind }): TransistorGroup => ({
    kind,
    rows: members.map((i) => transistorRow(file, fields, missing, i, { quantities, places })),
  }));
  const outside = outsideRows(file, lines, fields, missing, places);
  const nodes = nodeRows(file, lines, fields, outside, isShown);

  const components = (listOf(file, 'elements') as AnyElement[]).flatMap((e, i): ComponentRow[] => {
    if (e.testbench && isPart(e)) return [];
    const [path, name] = [['elements', i], String(e.name)];
    return [
      isPart(e)
        ? {
            path,
            name,
            between: between(e.between),
            field: fields.add([...path, 'value'], escapeHtml(name)),
          }
        : {
            path,
            name,
            between: Object.values(e.nodes ?? {})
              .map((node) => nodeName(String(node)))
              .join(', '),
          },
    ];
  });

  const blocks = listOf(file, 'blocks').map((block, i): BlockRow => {
    const [path, name] = [['blocks', i], String(block.name)];
    const names = [
      ...Object.keys(block.params ?? {}),
      ...missing.flatMap((p) =>
        !p.sheet && p.list === 'blocks' && p.name === name ? [p.key!] : [],
      ),
    ];
    return {
      path,
      name,
      sheet: block.ref ?? block.placed ?? '',
      ports: Object.entries(block.ports ?? {})
        .flatMap(([port, node]) => (node === null ? [] : [`${port} to ${nodeName(node)}`]))
        .join(', '),
      fields: [...new Set(names)].map((param) =>
        fields.add([...path, 'params', param], `${qLabel(param)} of ${escapeHtml(name)}`),
      ),
    };
  });

  const equations = equationRows(file, reader);
  const requirements = requirementRows(file, fields, reader, equations);
  const values = listOf(file, 'params').flatMap(({ name }, i) =>
    fields.at(['params', i, 'value'])
      ? []
      : [fields.add(['params', i, 'value'], qLabel(String(name)))],
  );
  const lineItem = ({ id, name }: EquationRow): Item => ({ nameHtml: qLabel(name), to: id });
  // The line of a requirement has the message for its limit.
  const limits = requirements.flatMap((row) => (row.line === undefined ? [] : [row.field.id]));
  const { toCorrect, messages } = corrections(
    file,
    fields,
    findings,
    count,
    (view) => (limits.includes(view.id) ? undefined : reader.mistakeAt(view.path)),
    outsideTable,
  );
  const expressions = [
    ...equations.flatMap((row) =>
      row.equation && !row.isWrong ? [{ id: row.id, path: row.equation.path }] : [],
    ),
    ...requirements.flatMap((row) =>
      row.line !== undefined && !row.isWrong ? [{ id: idOf(row.path), path: row.path }] : [],
    ),
    ...fields.all().filter(({ id }) => !limits.includes(id) && !messages.has(id)),
  ];

  const toSet = fields.inOrder(
    distinct([
      ...allMissing.map((place) => itemToSet(file, fields, place)),
      ...equations.filter((row) => !row.equation).map(lineItem),
    ]),
  );
  return {
    reader,
    groups,
    outside,
    nodes,
    components,
    unsupported: unsupportedIn(file, lines),
    blocks,
    requirements,
    equations,
    values,
    left: toSet,
    notes: notesOf(file, fields, count, outside, places),
    toCorrect: [
      ...toCorrect,
      ...requirements
        .filter((row) => row.isWrong)
        .map(({ nameHtml, path }) => ({ nameHtml, to: idOf(path) })),
      ...equations.filter((row) => row.isWrong && !row.isInLoop).map(lineItem),
    ],
    messages,
    unitNotes: new Map(
      expressions.flatMap(({ id, path }): [string, string][] => {
        const clash = reader.unitClashAt(path);
        return clash === undefined ? [] : [[id, `${clash}.`]];
      }),
    ),
    // What is wrong at a field comes first.
    lengthNotes: new Map(
      [...lengthNotes(file, fields, lengths)].filter(([id]) => !messages.has(id)),
    ),
    choices: {
      count: count.choices,
      items: distinct(
        count.found.filter(({ setBy }) => !setBy).map((x) => itemOf(file, fields, x.at)),
      ),
    },
    nameOf: (place) => inWords(itemOf(file, fields, place)),
    fieldFor: (name) => fields.at(pathOf(file, { sheet: '', list: 'params', name, key: 'value' })),
    itemFor(name) {
      const node = sheetFile.nodeOfVoltage(name);
      // What is typed in the row of a transistor, such as `M1.id`.
      const [part, key] = name.split('.');
      const typed = fields.at(pathOf(file, { sheet: '', list: 'transistors', name: part, key }));
      if (typed) return itemFor(file, typed);
      return node === undefined
        ? itemOf(file, fields, { sheet: '', list: 'params', name, key: 'value' })
        : { nameHtml: voltageHtml(node), to: idOf(['node', node]) };
    },
    offersAt(view) {
      const at = left.find((l) => itemOf(file, fields, l.at).to === view.id);
      return at && offersFor(file, lines, fields, view, at);
    },
    nextLeft(id) {
      const place = fields.placeOf(id);
      return (toSet.find(({ to }) => fields.placeOf(to) > place) ?? toSet[0])?.to;
    },
  };
}

const distinct = (items: readonly Item[]): Item[] => [
  ...new Map(items.map((item) => [`${item.quantityHtml} ${item.nameHtml}`, item])).values(),
];

function transistorRow(
  file: FileSheet,
  fields: Fields,
  missing: readonly Place[],
  index: number,
  { quantities, places }: Opened,
): TransistorRow {
  const t = listOf(file, 'transistors')[index] as AnyTransistor;
  const [path, name] = [['transistors', index], String(t.name)];
  const tie = sheetFile.widthTie(file, index);
  const width =
    tie && widthOf(file, fields, tie, [...path, 'W'], name, t.placed === undefined, places);
  const stated = QUANTITIES.filter((q) => q !== 'L' && t[q] !== undefined && !(q === 'W' && width));
  const open = missing.flatMap(({ sheet, list, name: of, key }) =>
    !sheet && list === 'transistors' && of === name && key !== 'L' && !stated.includes(key!)
      ? [key!]
      : [],
  );
  const field = (q: string, instead = q): FieldView =>
    fields.add([...path, q], `${qLabel(q)} of ${escapeHtml(name)}`, [...path, instead]);
  // A picked quantity takes the place of the one that the count names.
  const picked = quantities?.get(name);
  const isPicked = picked !== undefined && !stated.includes(picked);
  const opened = QUANTITIES.filter((q) => places?.has(idOf([...path, q])));
  const shown = new Set([...(isPicked ? [picked, ...open.slice(1)] : open), ...opened]);
  const setBy = [...new Set([...stated, ...shown])]
    .filter((q) => q !== 'L' && !(q === 'W' && width))
    .map((quantity) => ({
      quantity,
      field: field(quantity, quantity === picked && isPicked ? open[0] : quantity),
    }));
  return {
    index,
    path,
    name,
    circuit: circuitOf(t),
    entry: t,
    length: sheetFile.lengthTie(file, index) ?? field('L'),
    width,
    setBy,
  };
}

/** The width that a transistor takes from another one, with the field of a factor that is typed or
 *  opened. */
function widthOf(
  file: FileSheet,
  fields: Fields,
  { of, times }: sheetFile.WidthTie,
  path: Path,
  name: string,
  canScale: boolean,
  places: Opened['places'],
): WidthView {
  if (times === undefined && !places?.has(idOf(path))) return { of, canScale };
  const labelHtml = `width ratio of ${escapeHtml(name)} to ${escapeHtml(of)}`;
  const definition = entryOf(file, 'value', times);
  if (definition?.[0] === 'params')
    return { of, canScale, factor: fields.add([...definition, 'value'], labelHtml) };
  const text = times ?? '1';
  const factor: FieldView = {
    path,
    id: idOf(path),
    labelHtml,
    state: 'typed',
    text,
    unit: '',
    units: {},
    isLeft: false,
  };
  fields.show(path, factor);
  return { of, canScale, factor };
}

function outsideRows(
  file: FileSheet,
  lines: sheetFile.LinedSheet,
  fields: Fields,
  missing: readonly Place[],
  places: Opened['places'],
): OutsideRow[] {
  const words = sheetFile.outsideWords(file, lines);
  const untied = sheetFile.untiedInputs(file, lines);
  /** `nodes` are those that a voltage holds. A component has a name and its two ends. */
  const row = (
    path: Path,
    use: sheetFile.OutsideWord,
    { nodes, part, ends }: { nodes?: readonly string[]; part?: string; ends?: readonly string[] },
  ): OutsideRow => {
    const said = at(file, path);
    const definition = entryOf(file, 'value', said);
    const entry = definition && at(file, definition);
    const label = at(entry, ['label']);
    const nameHtml =
      definition && readsOf(file, String(said)) > (nodes?.length ?? 1)
        ? qLabel(String(said))
        : undefined;
    const says = typeof label === 'string' && label.trim() ? label : use;
    const labelHtml = nodes ? voltageHtml(nodes[0]) : escapeHtml(says);
    const field = fields.add(path, nameHtml ? `${labelHtml} ${nameHtml}` : labelHtml);
    for (const node of nodes ?? []) fields.show(['imposed', node], field);
    // Only a number that is given from outside can have a range that the design must work over. A bias
    // current that the tool can find is given again once it has such a range.
    const isGiven = at(entry, ['owner']) === 'spec' || path[0] === 'elements';
    const isRanged = at(entry, ['operatingRange']) !== undefined;
    const isNumber = typeof at(entry, ['value']) === 'number';
    const canRange = isRanged || (isGiven && isNumber);
    const rangePath = canRange ? [...definition!, 'operatingRange'] : undefined;
    const isRange = rangePath && (isRanged || places?.has(idOf(rangePath)));
    return {
      path,
      word: says,
      use,
      wordPath: definition && [...definition, 'label'],
      nameHtml,
      part,
      nodes,
      tieTo: nodes?.map((node) => untied.get(node)).find((node) => node !== undefined),
      between: nodes ? toGround(nodes) : between(ends!),
      field,
      param: isNumber ? String(said) : undefined,
      rangePath,
      range: isRange
        ? {
            min: fields.add([...rangePath, 'min'], `Lowest ${field.labelHtml}`),
            max: fields.add([...rangePath, 'max'], `Highest ${field.labelHtml}`),
          }
        : undefined,
    };
  };
  const nodes = nodesInside(file);
  const imposed = new Set([
    ...Object.keys(file.imposed ?? {}),
    ...missing.flatMap((p) => (!p.sheet && p.list === 'imposed' ? [p.name] : [])),
    ...nodes.filter((node) => places?.has(idOf(['imposed', node]))),
  ]);
  // In the order of the nodes, so a row stays where it is when its field is emptied.
  const inOrder = [...new Set([...nodes, ...imposed])].filter((node) => imposed.has(node));
  const tied = sheetFile.tiedInputs(file, lines);
  const heldWith = (node: string): string[] =>
    inOrder.filter((n) => n === node || tied.some((t) => t.includes(node) && t.includes(n)));
  return [
    ...inOrder
      .filter((node) => heldWith(node)[0] === node)
      .map((node) => row(['imposed', node], words.ofVoltage(node), { nodes: heldWith(node) })),
    ...(listOf(file, 'elements') as AnyElement[]).flatMap((e, i) =>
      e.testbench && isPart(e)
        ? [
            row(['elements', i, 'value'], words.ofElement(e), {
              part: String(e.name),
              ends: e.between,
            }),
          ]
        : [],
    ),
  ];
}

function nodeRows(
  file: FileSheet,
  lines: sheetFile.LinedSheet,
  fields: Fields,
  outside: readonly OutsideRow[],
  isShown: (path: Path) => boolean,
): NodeRow[] {
  const places = sheetFile.voltagePlaces(lines);
  const rows = nodesInside(file).map((name): NodeRow => {
    const from = outside.find(({ nodes }) => nodes?.includes(name));
    if (from) return { name, outside: from };
    const place = { sheet: '', list: 'required', name: nodeVoltageName(name) } as const;
    const path = pathOf(file, place)!;
    if (isShown(path)) return { name, path, field: fields.add(path, voltageHtml(name)) };
    return places.get(name)?.list === 'required' ? { name, path } : { name };
  });
  return [...rows.filter((r) => r.outside), ...rows.filter((r) => !r.outside)];
}

/** What stands at the value of a line: what the calculation gives for it, else also the names that the
 *  line waits for before that. A name that nothing defines yet waits for its own equation. */
export function lineValue(
  name: string,
  names: readonly string[],
  calculated: ShownValue | undefined,
): ShownValue | undefined {
  if (!names.length || (calculated && 'html' in calculated)) return calculated;
  const own = names.map((n) => (n === name ? 'its equation' : qLabel(n)));
  const others = calculated && 'waitsFor' in calculated ? calculated.waitsFor : [];
  return { waitsFor: [...new Set([...own, ...others])] };
}

/** The sign of a requirement as the screen writes it. */
export const SIGNS: Readonly<Record<string, string>> = { '>=': '≥', '<=': '≤', '==': '=' };

/** What a requirement limits, by its name or as the expression that it is. */
const limitedHtml = (lhs: string): string =>
  /^[\w.]+$/.test(lhs) ? qLabel(sheetFile.withJoinedNames(lhs)) : escapeHtml(lhs);

/** The name of a requirement: its label, or else what it limits. */
export const requirementHtml = ({ label, lhs }: Partial<sheetFile.FileCheck>): string =>
  escapeHtml(String(label ?? '')) || limitedHtml(String(lhs));

/** The equations of the sheet, and an empty line for each name that something reads and nothing
 *  defines. */
function equationRows(file: FileSheet, reader: sheetFile.LineReader): EquationRow[] {
  const equations = listOf(file, 'equations');
  // An equation with the name of a field stands in that field, as with the value of a component.
  const inFields = new Set<unknown>(
    fieldsOf(file).map(({ path, field }) => ownName(file, path, field)),
  );
  const rowOf = (entry: Partial<sheetFile.FileEquation>, i: number): EquationRow[] => {
    if (inFields.has(entry.name)) return [];
    const [name, expr] = [String(entry.name), String(entry.expr ?? '')];
    const path = ['equations', i];
    const line = `${name} = ${expr}`;
    const isFirst = equations.findIndex((e) => e.name === entry.name) === i;
    const mistake = reader.mistakeIn(line, 'equation');
    return [
      {
        id: idOf(path),
        key: isFirst ? name : `${name} ${i}`,
        name,
        equation: { path, expr },
        line,
        isWrong: mistake !== undefined,
        isInLoop: mistake?.kind === 'loop' && !mistake.word,
        waitsFor: reader.waitsFor(expr),
      },
    ];
  };
  const emptyAt = (i: number): EquationRow[] =>
    reader.missing.flatMap(({ name, index, near }) => {
      const id = idOf(['equations', name]);
      const row = { id, key: name, name, line: `${name} = `, isWrong: false, near };
      return index === i ? [{ ...row, waitsFor: [name] }] : [];
    });
  return [
    ...equations.flatMap((entry, i) => [...emptyAt(i), ...rowOf(entry, i)]),
    ...emptyAt(equations.length),
  ];
}

/** A limit as a line states it: a number with its unit, a name or an expression. */
function limitText(file: FileSheet, fields: Fields, path: Path): string {
  const said = at(file, path);
  const field = fieldAt(file, path);
  const isOwn = field !== undefined && ownName(file, path, field) !== undefined;
  const definition = isOwn ? entryOf(file, 'value', said) : undefined;
  const entry = definition && at(file, definition);
  const limit = entry ? (at(entry, ['value']) ?? at(entry, ['expr'])) : said;
  return typeof limit === 'number'
    ? numberText(limit, fields.unitsAt(path, entry), unitText)
    : String(limit ?? '');
}

/** The requirements of the sheet. The headroom of the transistors comes last. */
function requirementRows(
  file: FileSheet,
  fields: Fields,
  reader: sheetFile.LineReader,
  equations: readonly EquationRow[],
): RequirementRow[] {
  const resultOf = (lhs: string): Pick<RequirementRow, 'of' | 'givenBy' | 'waitsFor'> => {
    const definition = entryOf(file, 'value', lhs);
    // A value without a field elsewhere has one under the equations.
    const value = definition?.[0] === 'params' ? [...definition, 'value'] : undefined;
    return {
      of: lhs,
      givenBy:
        equations.find((row) => row.name === lhs)?.id ??
        (value && (fields.at(value)?.id ?? idOf(value))),
      waitsFor: reader.waitsFor(lhs),
    };
  };
  const stated = (lhs: string, op: string, limit: Path): { line: string; isWrong: boolean } => {
    const line = `${lhs} ${op} ${limitText(file, fields, limit)}`.trimEnd();
    return { line, isWrong: reader.mistakeIn(line, 'requirement') !== undefined };
  };
  const headroom = (path: Path, name: string, nameHtml: string): RequirementRow[] =>
    at(file, path) === undefined
      ? []
      : [
          {
            path,
            nameHtml,
            op: '≥',
            field: fields.add([...path, 'min'], nameHtml),
            of: name,
            ...stated(name, '>=', [...path, 'min']),
            waitsFor: [],
            kind: kindOf(file, path),
          },
        ];
  return [
    ...Object.keys(file.required ?? {}).flatMap((lhs): RequirementRow[] =>
      sheetFile.nodeOfVoltage(lhs)
        ? []
        : [
            {
              path: ['required', lhs],
              nameHtml: limitedHtml(lhs),
              op: '=',
              field: fields.add(['required', lhs], limitedHtml(lhs)),
              ...resultOf(lhs),
              isWrong: false,
            },
          ],
    ),
    ...listOf(file, 'checks').map((check, i): RequirementRow => {
      const path = ['checks', i];
      const [lhs, op] = [String(check.lhs), String(check.op)];
      const nameHtml = requirementHtml(check);
      return {
        path,
        nameHtml,
        op: SIGNS[op] ?? op,
        field: fields.add([...path, 'rhs'], nameHtml),
        ...resultOf(lhs),
        ...stated(lhs, op, [...path, 'rhs']),
        kind: kindOf(file, path),
      };
    }),
    ...headroom(['headroom'], 'headroom', 'headroom'),
    ...listOf(file, 'transistors').flatMap(({ name }, i) =>
      headroom(
        ['transistors', i, 'headroom'],
        `${String(name)}.headroom`,
        `headroom of ${escapeHtml(String(name))}`,
      ),
    ),
  ];
}

const kindOf = (file: FileSheet, path: Path): RequirementRow['kind'] => ({
  path: [...path, 'kind'],
  isCritical: at(file, [...path, 'kind']) !== 'advisory',
});

// ---------------------------------------------------------------------------------------------
// What is left to set and to correct
// ---------------------------------------------------------------------------------------------

/** Where the file has a value of the top sheet, by the name that the calculation has for it: `L_in`, or
 *  `M1.L` for one that stands in a transistor or that is set for a block. */
function pathOfValue(file: FileSheet, name: string): Path | undefined {
  const [of, key] = name.split('.');
  const list = entryOf(file, 'part', of)?.[0];
  return pathOf(
    file,
    key !== undefined && (list === 'transistors' || list === 'blocks')
      ? { sheet: '', list, name: of, key }
      : { sheet: '', list: 'params', name, key: 'value' },
  );
}

/** Whether the file still has the value of the top sheet that the calculation found outside a table. One
 *  that is typed again waits for the next calculation. */
export const isTypedStill = (file: FileSheet, { param, value }: TypedOutside): boolean => {
  const path = pathOfValue(file, param);
  return path !== undefined && at(file, path) === value;
};

/** The item that leads to `to`, with the name that the core has for the place. */
function itemNamed(place: Place, to: string): Item {
  const { sheet, list, name, key } = place;
  if (key === undefined && ['transistors', 'elements', 'blocks'].includes(list))
    return { nameHtml: escapeHtml(name ? sheet + name : `an entry of ${list}`), to };
  const { what, of } = placeWords(place);
  if (of !== undefined) return { quantityHtml: qLabel(what), nameHtml: escapeHtml(of), to };
  const node = sheetFile.nodeOfVoltage(what);
  return { nameHtml: node === undefined ? qLabel(what) : voltageHtml(node), to };
}

/** The item for a field. The screen shows the values of a transistor and of a block in its row, and each
 *  other field has a name of its own there. */
function itemFor(file: FileSheet, { path, id, labelHtml }: FieldView): Item {
  const place = ['transistors', 'blocks'].includes(String(path[0])) && placeAt(file, path);
  return place ? itemNamed(place, id) : { nameHtml: labelHtml, to: id };
}

/** The item for a place of the file. A place without a field leads to its row. One field can show several
 *  places, and a row can show another quantity than the count names. */
function itemOf(file: FileSheet, fields: Fields, place: Place): Item {
  const { sheet } = place;
  // The sheet of a block has no rows here, so the item leads to the block.
  const block = sheet && { sheet: '', list: 'blocks', name: sheet.split('.')[0] };
  const path = pathOf(file, block ? (block as Place) : place);
  const field = block ? undefined : fields.at(path);
  return field ? itemFor(file, field) : itemNamed(place, idOf(path?.slice(0, 2) ?? []));
}

/** An item in words, such as "gm/ID of M1". */
export const inWords = ({ quantityHtml, nameHtml }: Item): string =>
  quantityHtml ? `${quantityHtml} of ${nameHtml}` : nameHtml;

/** What is wrong with the sheet: an item for each place, and the message that stands there. */
function corrections(
  file: FileSheet,
  fields: Fields,
  findings: readonly sheetFile.FileFinding[],
  { tooMany }: StatementCount,
  mistakeAt: (view: FieldView) => Mistake | undefined,
  outside: readonly TypedOutside[],
): Pick<FileRows, 'toCorrect' | 'messages'> {
  const messages = new Map<string, Message>();
  const toCorrect: Item[] = [];
  const add = (item: Item, message: Message): void => {
    if (!toCorrect.some(({ to }) => to === item.to)) toCorrect.push(item);
    const said = messages.get(item.to);
    messages.set(
      item.to,
      said
        ? { html: `${said.html} ${message.html}`, fixes: [...said.fixes, ...message.fixes] }
        : message,
    );
  };
  const mistakes = findings.filter(({ severity }) => severity === 'error');
  for (const { path, message } of [...mistakes, ...sheetFile.rangeFaults(file)]) {
    const field = fields.at(path);
    const [list, index] = path;
    const name = at(file, [list, index, 'name']) ?? at(file, [list, index, 'id']) ?? index ?? list;
    const to = field?.id ?? idOf(path.slice(0, 2));
    add(
      { nameHtml: field?.labelHtml ?? escapeHtml(String(name)), to },
      {
        html: escapeHtml(message),
        fixes: [],
      },
    );
  }
  for (const view of fields.all()) {
    const mistake = mistakeAt(view);
    if (!mistake) continue;
    const { text, fixes } = mistakeWords(mistake, true);
    if (!text) {
      // The message stands at another equation of the loop.
      messages.set(view.id, { html: '', fixes: [] });
      continue;
    }
    add(itemFor(file, view), {
      html: escapeHtml(text),
      fixes: fixes.map(({ say, line }) => ({
        html: escapeHtml(say),
        change: () => sheetFile.typeValue(file, view.path, line),
      })),
    });
  }
  for (const { statements, balances, find } of tooMany) {
    const items = distinct(statements.map((place) => itemOf(file, fields, place)));
    const [first, ...others] = items;
    const path = pathOf(file, statements[0]);
    const toFind = find && !find.sheet ? pathOf(file, find) : undefined;
    const found = toFind && sheetFile.typeValue(file, toFind, 'find');
    add(first, {
      html: givenBy(inWords(first), balances, others.map(inWords)),
      fixes: [
        ...(path && !statements[0].sheet
          ? [{ html: 'clear', change: () => sheetFile.typeValue(file, path, '') }]
          : []),
        ...(found && 'file' in found
          ? [{ html: `find ${inWords(itemOf(file, fields, find!))}`, change: () => found }]
          : []),
      ],
    });
  }
  for (const o of outside) {
    const path = o.path.length ? undefined : pathOfValue(file, o.param);
    const view = fields.at(path);
    if (!path || !view || !isTypedStill(file, o)) continue;
    const { meant } = o;
    const isOwn = path[0] === 'transistors';
    add(itemFor(file, view), {
      html: outsideText(o, fields.unitsAt(path, isOwn ? undefined : at(file, path.slice(0, -1)))),
      fixes: meant
        ? [
            {
              html: `use ${escapeHtml(meant.text)}`,
              change: () => ({ file: sheetFile.withEntry(file, path, meant.value), path }),
            },
          ]
        : [],
    });
  }
  return { toCorrect, messages };
}

/** The note at each length that a table doesn't store, with the nearest stored ones as buttons where the
 *  length is typed. A length that a block holds itself has no field here, so its note stands at the
 *  block. */
function lengthNotes(
  file: FileSheet,
  fields: Fields,
  read: LengthsRead | undefined,
): Map<string, Message> {
  const notes = new Map<string, Message>();
  if (!read) return notes;
  const rowOf = (part: string): Path | undefined => entryOf(file, 'part', part);
  const lengthField = (device: string): FieldView | undefined => {
    const row = rowOf(device);
    return row && fields.at([...row, 'L']);
  };
  const inBlocks = new Map<string, LengthBetween[]>();
  for (const l of read.lengths) {
    if (l.path.length) {
      inBlocks.set(l.path[0], [...(inBlocks.get(l.path[0]) ?? []), l]);
      continue;
    }
    // A length that an equation gives stands at the first transistor that reads it.
    const view =
      fields.at(pathOfValue(file, l.param)) ??
      l.reads.map(({ device }) => lengthField(device)).find((field) => field);
    if (!view) continue;
    const says = lengthNote(l, read) + (l.isTyped ? '' : storedNote(l));
    notes.set(view.id, {
      html: escapeHtml(says),
      fixes: (l.isTyped ? storedLengths(l) : []).map((stored) => ({
        html: `use ${escapeHtml(lengthText(stored))}`,
        change: () => sheetFile.typeValue(file, view.path, String(stored)),
      })),
    });
  }
  for (const [block, lengths] of inBlocks) {
    const row = rowOf(block);
    if (row) notes.set(idOf(row), { html: escapeHtml(blockNote(lengths, read)), fixes: [] });
  }
  return notes;
}

/** Why a statement is one too many. The current balance of a node gives the value, or the other
 *  statements do. */
function givenBy(what: string, balances: readonly string[], others: readonly string[]): string {
  if (balances.length === 1)
    return `KCL at ${escapeHtml(nodeName(balances[0]))} already gives ${what}.`;
  if (balances.length || !others.length) return `KCL already gives ${what}.`;
  const by = others.length > 3 ? [...others.slice(0, 2), `${others.length - 2} more`] : others;
  return `${andList(by)} already ${by.length > 1 ? 'give' : 'gives'} ${what}.`;
}

// ---------------------------------------------------------------------------------------------
// Values that the tool finds
// ---------------------------------------------------------------------------------------------

/** What is left to set, where a field that the designer chose from the list of another one stands in for
 *  it. The count can name either of the two, because one statement does. */
function withTurns(
  file: FileSheet,
  left: StatementCount['left'],
  turns: readonly Turn[] = [],
): StatementCount['left'] {
  return left.map((l) => {
    const isFrom = ({ from }: Turn): boolean =>
      [from, valueOf(file, from)].some((path) => path && idOf(path) === idAt(file, l.at));
    const to = turns.find(isFrom)?.to;
    const at = to && l.instead.find((place) => idAt(file, place) === idOf(to));
    return at ? { at, instead: [] } : l;
  });
}

/** The item for a place that the count misses. A value to find lacks its range, so the item leads to the
 *  first end of it that is empty. */
function itemToSet(file: FileSheet, fields: Fields, place: Place): Item {
  const item = itemOf(file, fields, place);
  const range = fields.byId(item.to)?.range;
  if (!range) return item;
  const { id } = range.min.state === 'empty' ? range.min : range.max;
  return { nameHtml: `range of ${inWords(item)}`, to: id };
}

function notesOf(
  file: FileSheet,
  fields: Fields,
  { found }: StatementCount,
  outside: readonly OutsideRow[],
  places: Opened['places'],
): Map<string, Note> {
  const notes = new Map<string, Note>();
  for (const { path, field } of outside)
    if (path[0] === 'imposed' && field.state === 'empty' && !field.isLeft && !places?.has(field.id))
      notes.set(field.id, { says: 'no result needs it' });
  for (const { at: place, setBy } of found) {
    const { to } = itemOf(file, fields, place);
    if (setBy) notes.set(to, { by: itemOf(file, fields, setBy), says: 'sets it' });
  }
  return notes;
}

/** The list under an empty field: one voltage and one current that can be typed instead, and `find`. The
 *  size of another transistor is there only without both. There is no list where the tool can't find the
 *  value, as with the limit of a requirement, but one that must work over a range says so. */
function offersFor(
  file: FileSheet,
  lines: sheetFile.LinedSheet,
  fields: Fields,
  { path, labelHtml }: FieldView,
  { at: own, instead, givenBy: givers }: LeftToSet,
): FieldOffers | undefined {
  const found = sheetFile.typeValue(file, path, 'find');
  if ('refused' in found) {
    const definition = entryOf(file, 'value', at(file, path));
    const isRanged = definition && at(file, [...definition, 'operatingRange']) !== undefined;
    return isRanged ? { headingHtml: escapeHtml(found.refused), offers: [] } : undefined;
  }
  const bias = own.list === 'imposed' ? biasOffers(file, lines, own.name) : [];
  if (givers) {
    const by = distinct(givers.map((place) => itemOf(file, fields, place))).map(inWords);
    const missing =
      by.length || path[0] !== 'imposed' ? undefined : blockWithoutSheet(file, String(path[1]));
    return {
      headingHtml:
        missing === undefined
          ? `${by.length ? andList(by) : 'The circuit'} ${by.length > 1 ? 'set' : 'sets'} ${labelHtml}.`
          : `${escapeHtml(missing)} can set ${labelHtml}, but its sheet is not in this file.`,
      offers: [...bias, { nameHtml: 'find' }],
    };
  }
  const others = instead.filter((place) => !place.sheet && place.list !== 'blocks');
  const isCurrent = ({ list, key }: Place): boolean => list === 'transistors' && key === 'id';
  const nearest = [
    others.find(({ list }) => list === 'required' || list === 'imposed'),
    others.find((place) => isCurrent(place) || fields.at(pathOf(file, place))?.unit === 'A'),
  ].filter((place) => place !== undefined);
  const size = others.find(({ list, name }) => list === 'transistors' && name !== own.name);
  const shown = nearest.length || !size ? nearest : [size];
  return {
    headingHtml: `Nothing sets ${labelHtml}. Type it, or ${shown.length + bias.length ? 'one of these' : 'let the tool find it'}:`,
    offers: [
      ...shown.map((place) => ({
        nameHtml: inWords(itemOf(file, fields, place)),
        instead: pathOf(file, place),
      })),
      ...bias,
      { nameHtml: 'find', meaningHtml: 'let the requirements set it' },
    ],
  };
}

/** The block on a node whose sheet the file doesn't have, so what it does at the node is not known. */
const blockWithoutSheet = (file: FileSheet, node: string): string | undefined =>
  (listOf(file, 'blocks') as Partial<sheetFile.FileBlock>[]).find(
    ({ ref, ports }) =>
      ref !== undefined &&
      Object.values(ports ?? {}).includes(node) &&
      !listOf(file, 'sheets').some(({ name }) => name === ref),
  )?.name;

/** The entry for a port that waits for a bias current. A designer brings a current to it, and the voltage
 *  follows. */
const biasOffers = (file: FileSheet, lines: sheetFile.LinedSheet, node: string): FieldOffer[] =>
  sheetFile.biasSources(file, lines).flatMap((source) => {
    const [from, to] = source.between;
    if (from !== node && to !== node) return [];
    const way = to === node ? 'into' : 'out of';
    return [{ nameHtml: `a current ${way} ${escapeHtml(node)}`, source }];
  });

// ---------------------------------------------------------------------------------------------
// The line under the title
// ---------------------------------------------------------------------------------------------

/** Items of one quantity, which the line names once. */
export interface ItemGroup {
  readonly quantityHtml?: string;
  readonly items: readonly Item[];
}

/** The items as the line under the title shows them: in groups, and how many it leaves out. */
export function itemLine(
  items: readonly Item[],
  isOpen = false,
): { groups: readonly ItemGroup[]; more: number } {
  const { shown, more } = isOpen ? { shown: items, more: 0 } : shortList(items);
  const groups: { quantityHtml?: string; items: Item[] }[] = [];
  for (const item of shown) {
    const same = item.quantityHtml && groups.find((g) => g.quantityHtml === item.quantityHtml);
    if (same) same.items.push(item);
    else groups.push({ quantityHtml: item.quantityHtml, items: [item] });
  }
  return { groups, more };
}

// ---------------------------------------------------------------------------------------------
// What can set a transistor
// ---------------------------------------------------------------------------------------------

/** The quantities that a designer sets a transistor by, beside its length. */
const SET_BY = ['gm_id', 'vstar', 'ft', 'gm', 'W', 'id'] as const;

export interface SetByOption {
  readonly quantity: string;
  /** Why the quantity can't be stated, because the sheet gives it already. */
  readonly givenHtml?: string;
}

/** The statements that a number for the quantity `q` of a transistor would disagree with, because they give
 *  it already. */
function conflictWith(
  file: FileSheet,
  { path, name }: Pick<TransistorRow, 'path' | 'name'>,
  q: string,
): StatementCount['tooMany'][number] | undefined {
  const last = { sheet: '', list: 'transistors', name, key: q } as const;
  const { lines } = sheetFile.readSheet(sheetFile.withEntry(file, [...path, q], 1));
  return (
    lines &&
    sheetFile
      .countStatements(lines, { last })
      .tooMany.find(({ statements: [first] }) => first.name === name && first.key === q)
  );
}

/** The nodes whose current balance gives the drain current of a transistor that states none. */
export const balancesOfCurrent = (file: FileSheet, row: TransistorRow): readonly string[] =>
  conflictWith(file, row, 'id')?.balances ?? [];

/** The quantities that can take the place of `quantity` in the row of a transistor, with the reason for
 *  each one that the sheet gives already. */
export function setByOptions(
  file: FileSheet,
  { path, name }: TransistorRow,
  quantity: string,
): SetByOption[] {
  const without = sheetFile.withEntry(file, [...path, quantity], undefined);
  const others = SET_BY.filter((q) => q !== quantity && at(without, [...path, q]) === undefined);
  const options = [quantity, ...others].map((q): SetByOption => {
    const conflict = q === quantity ? undefined : conflictWith(without, { path, name }, q);
    if (!conflict) return { quantity: q };
    const fields = new Fields(file);
    const others = distinct(conflict.statements.slice(1).map((p) => itemOf(file, fields, p)));
    return {
      quantity: q,
      givenHtml: givenBy(qLabel(q), conflict.balances, others.map(inWords)),
    };
  });
  const order = (q: string): number => [...SET_BY, q].indexOf(q);
  return options.sort((a, b) => order(a.quantity) - order(b.quantity));
}

/** The place of a statement at `path`, as the count names it. */
export function placeAt(file: FileSheet, path: Path): Place | undefined {
  const [list, index, key, param] = path;
  if (list === 'imposed' || list === 'required') return { sheet: '', list, name: String(index) };
  const name = at(file, [list, index, 'name']);
  if (typeof name !== 'string') return undefined;
  if (list === 'blocks')
    return { sheet: '', list, name, key: param === undefined ? param : String(param) };
  if (list === 'transistors')
    return { sheet: '', list, name, key: key === undefined ? key : String(key) };
  if (list !== 'elements' && list !== 'params') return undefined;
  const said = at(file, path);
  const isNamed = list === 'elements' && entryOf(file, 'value', said)?.[0] === 'params';
  return isNamed
    ? { sheet: '', list: 'params', name: String(said), key: 'value' }
    : { sheet: '', list, name, key: 'value' };
}
