// What the Design tab shows of a sheet with its design: the transistors with their fields, what stands outside
// the circuit, the nodes, the components, and what is left to set or to correct.
//
// It is data, so a test reads it without a browser. A field carries its place in the sheet, and a change
// of it goes through the functions of the core (`sheetFile`), which also has the count of what is
// missing. A text whose name ends in `Html` is safe for {@html}, and every other one is plain.

import {
  GROUND,
  andList,
  lengthText,
  nodeVoltageName,
  placeWords,
  sheetFile,
  shortList,
  structureMessage,
  type FingerAsked,
  type LengthBetween,
  type Mistake,
  type SheetResult,
  type TypedOutside,
} from '@gmid/mostab-core';
import { outsideText } from './correct';
import { unitText } from './eng';
import type { CheckMarks, ErrorMark } from './errorHost.svelte';
import {
  Fields,
  idAt,
  idOf,
  numberText,
  valueOf,
  type FieldView,
  type Message,
} from './filefields';
import {
  fingerFaults,
  fingerOffers,
  followed,
  hasFingers,
  isFinger,
  isFingerOpen,
  type FingerView,
} from './fingerrows';
import { escapeHtml, htmlPlain, qLabel } from './labels';
import { blockNote, lengthNote, storedLengths, storedNote, type LengthsRead } from './lengthnote';
import {
  authorNotesOf,
  typedRangesOf,
  valuesInRows,
  type AuthorNote,
  type TypedRange,
} from './rownotes';
import { heldPathOf, statedPlaces, type CoveredPlace } from './simplifications';
import { mistakeWords } from './typingwords';
import { NEAR_MISS, type CheckMark } from './verdict';

const {
  FINGER,
  QUANTITIES,
  at,
  entryOf,
  fieldAt,
  fieldsOf,
  listOf,
  ownName,
  pathOf,
  readsOf,
  statedAt,
} = sheetFile;

type FileSheet = sheetFile.FileSheet;
type Pair = sheetFile.Pair;
type Path = sheetFile.EntryPath;
type Place = sheetFile.StatementPlace;
type StatementCount = sheetFile.StatementCount;
type LeftToSet = StatementCount['left'][number];
type AnyTransistor = Partial<sheetFile.FileSized & sheetFile.FilePlaced>;
type AnyElement = Partial<
  Omit<sheetFile.FileElement, 'kind'> & Omit<sheetFile.FileUnsupported, 'kind'>
> & { readonly kind?: unknown };

/** What a component of each kind is. */
export const ELEMENT_WORDS = [
  ['R', 'resistor'],
  ['C', 'capacitor'],
  ['I', 'current source'],
  ['V', 'voltage source'],
] as const;

/** The name of a node as the screen writes it. The file has the reference node in lower case. */
export const nodeName = (node: string): string => (node === GROUND ? 'GND' : node);
export const voltageHtml = (node: string): string => `V(${escapeHtml(nodeName(node))})`;
const between = ([a, b]: readonly string[]): string => `${nodeName(a)} to ${nodeName(b)}`;
const toGround = (nodes: readonly string[]): string =>
  between([andList(nodes.map(nodeName)), GROUND]);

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
  /** Its finger width. Absent where the screen has none, and where the transistor has the one of the transistor
   *  that it takes the width from. */
  readonly finger?: FingerView;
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
  /** Whether the designer can type another word. An expression has no name that could hold it. */
  readonly canRename: boolean;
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
  /** The name that the calculation has for its number. Absent where the row holds no number of its own. */
  readonly param?: string;
  /** Where the sheet has the range that the design must work over. Absent where it can have none. */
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
  /** The transistors in it that have sizes of their own, each with its table. */
  readonly tables: readonly BlockTable[];
}

export interface BlockTable {
  /** The way to the transistor in the block, such as `ref`, or `bias.ref` for one in its block `bias`. */
  readonly way: string;
  readonly type?: 'n' | 'p';
  /** The table that it names, or an empty text. */
  readonly device: string;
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
  readonly status: Exclude<CheckMark, 'na'>;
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
  borderline: ['near', NEAR_MISS, 'not met, by less than the table error'],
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
  /** The finger width of the sheet. Absent while there is none to choose (hasFingers). */
  readonly finger?: FieldView;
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
  readonly simplified: readonly SimplifiedRow[];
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
  /** The id of the field or of the row that shows a value or a part, such as `Av`, `V(tail)`, `M1.L` or
   *  `M1`. A quantity without a field, such as `M1.gm`, has the row of its part. */
  readonly rowOf: (name: string) => string | undefined;
  /** The words that a sentence has for a value that the tool finds, as HTML, where its row doesn't show the
   *  name in the file: V(in) for `V_b`. A value of a transistor always has them: gm/ID of M1 for `gm_id_M1`. */
  readonly wordsFor: (name: string) => string | undefined;
  /** The field that holds a value, by the name of the value. */
  readonly fieldFor: (name: string) => FieldView | undefined;
  /** What stands in grey under a field, by its id. */
  readonly notes: ReadonlyMap<string, Note>;
  /** Why the voltage of a node that holds its charge is left to set, by the id of its field. */
  readonly heldNotes: ReadonlyMap<string, string>;
  /** What the author of the sheet wrote about a row, by the id of the row. */
  readonly authorNotes: ReadonlyMap<string, readonly AuthorNote[]>;
  /** The ranges of the choices that are typed. A row has one field for each value and shows no range, so
   *  the two ends stand where the row is open. */
  readonly typedRanges: readonly TypedRange[];
  /** What can be done about an empty field. */
  readonly offersAt: (view: FieldView) => FieldOffers | undefined;
  /** The field that is left to set after the field `id`, or else the first one. */
  readonly nextLeft: (id: string) => string | undefined;
}

/** A place in which drain effects are ignored. */
export interface SimplifiedRow {
  readonly place: CoveredPlace;
  /** The V_DS that the file types there. It is empty where V_DS is held at V_GS. */
  readonly held: FieldView;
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

/** What is left open in a few words, such as "2 left to set". */
export const countText = ({ kind, items, count = items.length }: OpenEntries): string =>
  `${count} ${kind === 'choice open' && count > 1 ? 'choices open' : kind}`;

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
  /** What the entry types into the field. */
  readonly typed?: string;
}
type BiasSource = ReturnType<typeof sheetFile.biasSources>[number];

export interface FieldOffers {
  readonly headingHtml?: string;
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

/** What the rows come from: a sheet and its design, with the lines, the findings and the count of the two. */
export interface CountedFile {
  readonly pair: Pair;
  /** The sheet with each number of the design in its field. The paths are those of the sheet. */
  readonly file: FileSheet;
  readonly lines: sheetFile.LinedSheet;
  readonly findings: readonly sheetFile.FileFinding[];
  /** What the file states and the tool doesn't calculate with. */
  readonly notYet: sheetFile.FileRead['notYet'];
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
  /** The nodes that only switches which are off reach. */
  readonly held?: readonly HeldNode[];
  /** The finger width of each transistor, beside those that are loaded for it. */
  readonly fingers?: readonly FingerAsked[];
}

/** A node that holds its charge, so the designer types its voltage. */
export interface HeldNode {
  readonly at: Place;
  /** Which switches are off, and what to do. */
  readonly says: string;
}

/** The nodes of a result that only switches which are off reach. */
export const heldNodes = ({ structure = [] }: Pick<SheetResult, 'structure'>): HeldNode[] =>
  structure.flatMap((f) =>
    f.off ? (f.statements ?? []).map((at) => ({ at, says: structureMessage([f]) })) : [],
  );

const FINGER_WORDS = 'finger width';
/** The place of the finger width of the sheet. The count of the statements doesn't name it, because only the
 *  loaded tables tell whether a sheet needs one. */
const SHEET_FINGER: sheetFile.LineEntry = { sheet: '', list: FINGER, name: '' };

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

/** Reads a sheet with its design, and counts its statements. `last` is the place that the designer changed
 *  last. */
export function countedOf(pair: Pair, last?: Place): CountedFile {
  const { lines, findings, notYet } = sheetFile.readSheet(pair.sheet, pair.design);
  const file = sheetFile.filled(pair);
  const count = sheetFile.countStatements(lines, { last });
  return { pair, file, lines, findings, notYet, count };
}

/** The rows of a sheet and its design. */
export function fileRows(
  { pair, file, lines, findings, notYet, count }: CountedFile,
  { quantities, places, turns }: Opened = {},
  { columnsOf, outside: outsideTable = [], lengths, held = [], fingers = [] }: Known = {},
): FileRows {
  const isTyped = ({ at: place }: HeldNode): boolean =>
    at(file, pathOf(file, place)!) !== undefined;
  const heldToSet = held.filter((node) => !isTyped(node));
  const left = [
    ...withTurns(file, count.left, turns),
    ...heldToSet.map(({ at }): LeftToSet => ({ at, instead: [] })),
  ];
  const missing = left.map((l) => l.at);
  const allMissing = [...missing, ...count.noRange];
  const reader = sheetFile.lineReader(file, lines, columnsOf);
  const withoutPrefix = outsideTable.flatMap((o) =>
    o.meant && !o.path.length && isTypedStill(file, o) ? [idOf(pathOfValue(file, o.param)!)] : [],
  );
  const isFingerLeft = fingers.some(isFingerOpen) && at(file, [FINGER]) === undefined;
  const fields = new Fields(
    pair,
    [...allMissing, ...(isFingerLeft ? [SHEET_FINGER] : [])],
    reader.unitOf,
    new Set(withoutPrefix),
  );
  const isShown = (path: Path): boolean =>
    at(file, path) !== undefined ||
    !!places?.has(idOf(path)) ||
    missing.some((p) => idAt(file, p) === idOf(path));

  const inSheet = <F extends sheetFile.FileRead['notYet'][number]>(f: F): F => ({
    ...f,
    path: (f.inDesign && sheetFile.placeInSheet(pair.sheet, f.path)) || f.path,
  });
  const wrong = [
    ...findings.filter(({ severity }) => severity === 'error').map(inSheet),
    // The other ones have no field here.
    ...notYet.map(inSheet).filter(({ path }) => isFinger(path)),
  ];
  const isWrong = wrong.some(({ path }) => isFinger(path));
  const asked = hasFingers(fingers) || isWrong ? fingers : undefined;
  const finger = asked && fields.add([FINGER], FINGER_WORDS);
  const groups = sheetFile.tiedGroups(file).map(({ members, kind }): TransistorGroup => ({
    kind,
    rows: members.map((i) =>
      transistorRow({ pair, file }, fields, missing, i, { quantities, places }, asked),
    ),
  }));
  const outside = outsideRows({ pair, file, lines }, fields, missing, places);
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
      // A value has one field, so one that stands in another row, such as the supply, isn't here.
      ...Object.keys(block.params ?? {}).filter(
        (param) => !fields.at(valueOf(file, [...path, 'params', param])),
      ),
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
        fields.add(
          [...path, 'params', param],
          inWords(itemNamed({ sheet: '', list: 'blocks', name, key: param }, '')),
        ),
      ),
      tables: tablesIn(lines.blocks.find((line) => line.name === name)),
    };
  });

  const equations = equationRows(file, reader);
  const requirements = requirementRows(file, fields, reader, equations);
  const values = listOf(file, 'params').flatMap(({ name }, i) =>
    fields.at(['params', i, 'value'])
      ? []
      : [fields.add(['params', i, 'value'], qLabel(String(name)))],
  );
  const inRows = valuesInRows({ pair, file }, fields, {
    finger,
    groups,
    outside,
    nodes,
    components,
    blocks,
    requirements,
    equations,
    values,
  });
  const simplified = statedPlaces(file).map((place) => simplifiedRow(file, fields, place));
  const fieldFor = (name: string): FieldView | undefined =>
    fields.at(pathOf(file, { sheet: '', list: 'params', name, key: 'value' }));
  const itemOfName = (name: string): Item => {
    if (finger && name === FINGER) return itemFor(file, finger);
    const node = sheetFile.nodeOfVoltage(name);
    // What is typed in the row of a transistor, such as `M1.id`.
    const [part, key] = name.split('.');
    const typed = fields.at(pathOf(file, { sheet: '', list: 'transistors', name: part, key }));
    if (typed) return itemFor(file, typed);
    return node === undefined
      ? itemOf(file, fields, { sheet: '', list: 'params', name, key: 'value' })
      : { nameHtml: voltageHtml(node), to: idOf(['node', node]) };
  };
  const rowOf = (name: string): string | undefined => {
    const part = sheetFile.entryOf(file, 'part', name.split('.')[0]);
    return itemOfName(name).to || (part && idOf(part));
  };
  const lineItem = ({ id, name }: EquationRow): Item => ({ nameHtml: qLabel(name), to: id });
  // The line of a requirement has the message for its limit.
  const limits = requirements.flatMap((row) => (row.line === undefined ? [] : [row.field.id]));
  const { toCorrect, messages } = corrections(
    pair,
    file,
    fields,
    wrong,
    count,
    (view) => (limits.includes(view.id) ? undefined : reader.mistakeAt(view.path)),
    outsideTable,
    fingers,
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
      ...(finger?.isLeft ? [itemFor(file, finger)] : []),
      ...allMissing.map((place) => itemToSet(file, fields, place)),
      ...equations.filter((row) => !row.equation).map(lineItem),
    ]),
  );
  return {
    reader,
    finger,
    groups,
    outside,
    nodes,
    components,
    unsupported: unsupportedIn(file, lines),
    blocks,
    requirements,
    equations,
    values,
    simplified,
    left: toSet,
    notes: notesOf(file, fields, count, outside, places),
    heldNotes: new Map(heldToSet.map(({ at, says }) => [itemOf(file, fields, at).to, says])),
    authorNotes: authorNotesOf(file, inRows),
    typedRanges: typedRangesOf({ pair, lines }, inRows),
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
      [...lengthNotes(pair, file, fields, lengths)].filter(([id]) => !messages.has(id)),
    ),
    choices: {
      count: count.choices,
      items: distinct(
        count.found.filter(({ setBy }) => !setBy).map((x) => itemOf(file, fields, x.at)),
      ),
    },
    nameOf: (place) => inWords(itemOf(file, fields, place)),
    fieldFor,
    itemFor: itemOfName,
    rowOf,
    wordsFor(name) {
      const item = itemOfName(name);
      if (item.quantityHtml) return inWords(item);
      const own = qLabel(name);
      const isShown = item.nameHtml === own || item.nameHtml.endsWith(` ${own}`);
      return isShown || fieldFor(name)?.state !== 'find' ? undefined : item.nameHtml;
    },
    offersAt(view) {
      if (isFinger(view.path)) {
        const [list, i] = view.path;
        return fingerOffers(fingers, list === FINGER ? undefined : at(file, [list, i, 'name']));
      }
      const open = left.find((l) => itemOf(file, fields, l.at).to === view.id);
      return open && offersFor({ pair, file, lines }, fields, view, open);
    },
    nextLeft(id) {
      const place = fields.placeOf(id);
      return (toSet.find(({ to }) => fields.placeOf(to) > place) ?? toSet[0])?.to;
    },
  };
}

/** The transistors in a block that have sizes of their own. A second copy takes the tables of the first. */
function tablesIn(block: sheetFile.LinedSheet['blocks'][number] | undefined): BlockTable[] {
  if (!block?.doc || block.placed !== undefined) return [];
  const { transistors, blocks } = block.doc;
  return [
    ...transistors
      .filter((t) => t.placed === undefined)
      .map(({ name, polarity: type, device = '' }) => ({ way: name, type, device })),
    ...blocks.flatMap((inner) =>
      tablesIn(inner).map((table) => ({ ...table, way: `${inner.name}.${table.way}` })),
    ),
  ];
}

/** V_DS is a size here, so the field shows a number without its sign. */
function simplifiedRow(file: FileSheet, fields: Fields, place: CoveredPlace): SimplifiedRow {
  const path = heldPathOf(place);
  const held = fields.add(path, `${qLabel('vds')} held in ${escapeHtml(place.name)}`);
  const isNegative = Number(at(file, path)) < 0;
  return { place, held: isNegative ? { ...held, text: held.text.slice(1) } : held };
}

const distinct = (items: readonly Item[]): Item[] => [
  ...new Map(items.map((item) => [`${item.quantityHtml} ${item.nameHtml}`, item])).values(),
];

function transistorRow(
  { pair, file }: Pick<CountedFile, 'pair' | 'file'>,
  fields: Fields,
  missing: readonly Place[],
  index: number,
  { quantities, places }: Opened,
  fingers: readonly FingerAsked[] | undefined,
): TransistorRow {
  const t = listOf(file, 'transistors')[index] as AnyTransistor;
  const [path, name] = [['transistors', index], String(t.name)];
  const tie = sheetFile.widthTie(pair.sheet, index);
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
  const own = [...path, FINGER];
  const isOwn = t.Wf !== undefined || !!places?.has(idOf(own));
  const finger = (): FingerView => ({
    follows: followed(fingers!, name),
    ...(isOwn ? { field: fields.add(own, `${FINGER_WORDS} of ${escapeHtml(name)}`) } : {}),
  });
  return {
    index,
    path,
    name,
    circuit: circuitOf(t),
    entry: t,
    length: sheetFile.lengthTie(pair.sheet, index) ?? field('L'),
    ...(fingers && (t.Wf !== undefined || !width) ? { finger: finger() } : {}),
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
  { pair, file, lines }: Pick<CountedFile, 'pair' | 'file' | 'lines'>,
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
    // The value of a component without a name of its own is read by that of the component.
    const own = definition ? String(said) : part;
    const here = definition
      ? (nodes ?? ['']).filter((node) => !node || at(file, ['imposed', node]) === said).length
      : 0;
    const nameHtml = own !== undefined && readsOf(file, own) > here ? qLabel(own) : undefined;
    const says = typeof label === 'string' && label.trim() ? label : use;
    const labelHtml = nodes ? voltageHtml(nodes[0]) : escapeHtml(says);
    const field = fields.add(path, nameHtml ? `${labelHtml} ${nameHtml}` : labelHtml);
    for (const node of nodes ?? []) fields.show(['imposed', node], field);
    // Only a number that is given from outside can have a range that the design must work over. A bias
    // current that the tool can find is given again once it has such a range.
    const { by, param, paramAt, value, operatingRange, name } = statedAt(pair, path);
    const isGiven = param?.owner !== 'choice' || path[0] === 'elements';
    const isRanged = operatingRange !== undefined;
    const isNumber = typeof value === 'number';
    const canRange = isRanged || (isGiven && isNumber);
    const rangePath = canRange ? [...(paramAt ?? path), 'operatingRange'] : undefined;
    const isRange = rangePath && (isRanged || places?.has(idOf(rangePath)));
    return {
      path,
      word: says,
      use,
      canRename: paramAt !== undefined || by === undefined,
      nameHtml,
      part,
      nodes,
      tieTo: nodes?.map((node) => untied.get(node)).find((node) => node !== undefined),
      between: nodes ? toGround(nodes) : between(ends!),
      field,
      param: isNumber ? name : undefined,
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
  if (of !== undefined)
    return {
      quantityHtml: what === FINGER ? FINGER_WORDS : qLabel(what),
      nameHtml: escapeHtml(of),
      to,
    };
  const node = sheetFile.nodeOfVoltage(what);
  return { nameHtml: node === undefined ? qLabel(what) : voltageHtml(node), to };
}

/** The item for a field. The screen shows the values of a transistor and of a block in its row, and each
 *  other field has a name of its own there. */
function itemFor(file: FileSheet, { path, id, labelHtml }: FieldView): Item {
  const isInRow =
    ['transistors', 'blocks'].includes(String(path[0])) && path[2] !== 'simplifications';
  const place = isInRow && placeInRow(file, path);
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

/** The name of a value that a block passes to its sheet, such as "gm/ID of ref". */
export const passedHtml = (param: string): string =>
  inWords(itemNamed({ sheet: '', list: 'params', name: param }, ''));

/** What is wrong with the sheet: an item for each place, and the message that stands there. */
function corrections(
  pair: Pair,
  file: FileSheet,
  fields: Fields,
  wrong: readonly Pick<sheetFile.FileFinding, 'path' | 'message'>[],
  { tooMany, unread }: StatementCount,
  mistakeAt: (view: FieldView) => Mistake | undefined,
  outside: readonly TypedOutside[],
  fingers: readonly FingerAsked[],
): Pick<FileRows, 'toCorrect' | 'messages'> {
  const messages = new Map<string, Message>();
  const toCorrect: Item[] = [];
  const isNamed = (item: Item | undefined): boolean => toCorrect.some(({ to }) => to === item?.to);
  const add = (item: Item, message: Message, isKnown = isNamed(item)): void => {
    if (!isKnown) toCorrect.push(item);
    const said = messages.get(item.to);
    messages.set(
      item.to,
      said
        ? {
            html: `${said.html} ${message.html}`,
            fixes: [...said.fixes, ...message.fixes],
            isOfRange: said.isOfRange && message.isOfRange,
            lead: said.lead ?? message.lead,
          }
        : message,
    );
  };
  for (const { path, message, isOfRange } of [
    ...wrong.map((finding) => ({ ...finding, isOfRange: false })),
    ...sheetFile
      .rangeFaults(pair)
      .map((fault) => ({ ...fault, isOfRange: fault.path.at(-2) === 'range' })),
  ]) {
    const field = fields.at(path);
    const [list, index] = path;
    const name = at(file, [list, index, 'name']) ?? at(file, [list, index, 'id']) ?? index ?? list;
    const to = field?.id ?? idOf(path.slice(0, 2));
    add(
      { nameHtml: field?.labelHtml ?? escapeHtml(String(name)), to },
      {
        html: escapeHtml(message),
        fixes: [],
        isOfRange,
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
        change: () => sheetFile.typeValue(pair, view.path, line),
      })),
    });
  }
  for (const { at: place, needsCurrent } of unread) {
    if (!needsCurrent) continue;
    const { sheet, name, key = '' } = place;
    add(itemOf(file, fields, place), {
      html: `${escapeHtml(sheet + name)} carries no current, so ${qLabel(key)} can't set W. Type W.`,
      fixes: [],
    });
  }
  for (const { transistors, field, block, text } of fingerFaults(fingers, file, fields)) {
    const lead = field && itemFor(file, field);
    // A block has no field for it, so its message leads to the field that gives the finger width.
    const inBlock = block && {
      quantityHtml: FINGER_WORDS,
      nameHtml: escapeHtml(andList(transistors)),
      to: block,
    };
    const item = inBlock ?? lead;
    const message = { html: escapeHtml(text), fixes: [], ...(inBlock ? { lead } : {}) };
    // One correction of the field that gives the finger width is one for the block too.
    if (item) add(item, message, isNamed(item) || isNamed(lead));
  }
  for (const { statements, balances, find } of tooMany) {
    const items = distinct(statements.map((place) => itemOf(file, fields, place)));
    const [first, ...others] = items;
    const path = pathOf(file, statements[0]);
    const toFind = find && !find.sheet ? pathOf(file, find) : undefined;
    const found = toFind && sheetFile.typeValue(pair, toFind, 'find');
    add(first, {
      html: givenBy(inWords(first), balances, others.map(inWords)),
      fixes: [
        ...(path && !statements[0].sheet
          ? [{ html: 'clear', change: () => sheetFile.typeValue(pair, path, '') }]
          : []),
        ...(found && 'pair' in found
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
    const param = path[0] === 'params' ? at(file, path.slice(0, -1)) : undefined;
    add(itemFor(file, view), {
      html: outsideText(o, fields.unitsAt(path, param)),
      fixes: meant
        ? [
            {
              html: `use ${escapeHtml(meant.text)}`,
              change: () =>
                sheetFile.setNumbers(pair, { [statedAt(pair, path).address]: meant.value }),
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
  pair: Pair,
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
        change: () => sheetFile.typeValue(pair, view.path, String(stored)),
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
  { pair, file, lines }: Pick<CountedFile, 'pair' | 'file' | 'lines'>,
  fields: Fields,
  { path, labelHtml }: FieldView,
  { at: own, instead, givenBy: givers }: LeftToSet,
): FieldOffers | undefined {
  const found = sheetFile.typeValue(pair, path, 'find');
  if ('refused' in found) {
    const isRanged = statedAt(pair, path).operatingRange !== undefined;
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
  { sheet, design }: Pair,
  { path, name }: Pick<TransistorRow, 'path' | 'name'>,
  q: string,
): StatementCount['tooMany'][number] | undefined {
  const { address } = statedAt({ sheet, design }, [...path, q]);
  const { lines } = sheetFile.readSheet(sheet, sheetFile.withHeld(design, address, { value: 1 }));
  const last = { sheet: '', list: 'transistors', name, key: q } as const;
  return (
    lines &&
    sheetFile
      .countStatements(lines, { last })
      .tooMany.find(({ statements: [first] }) => first.name === name && first.key === q)
  );
}

/** The nodes whose current balance gives the drain current of a transistor that states none. */
export const balancesOfCurrent = (pair: Pair, row: TransistorRow): readonly string[] =>
  conflictWith(pair, row, 'id')?.balances ?? [];

/** The quantities that can take the place of `quantity` in the row of a transistor, with the reason for
 *  each one that the sheet gives already. */
export function setByOptions(
  pair: Pair,
  { path, name }: TransistorRow,
  quantity: string,
): SetByOption[] {
  const field = [...path, quantity];
  const { param, address } = statedAt(pair, field);
  const without: Pair = {
    sheet: sheetFile.withEntry(pair.sheet, field, undefined),
    design: param ? pair.design : sheetFile.withHeld(pair.design, address, {}),
  };
  const file = sheetFile.filled(without);
  const others = SET_BY.filter((q) => q !== quantity && at(file, [...path, q]) === undefined);
  const options = [quantity, ...others].map((q): SetByOption => {
    const conflict = q === quantity ? undefined : conflictWith(without, { path, name }, q);
    if (!conflict) return { quantity: q };
    const fields = new Fields(pair);
    const others = distinct(
      conflict.statements.slice(1).map((p) => itemOf(sheetFile.filled(pair), fields, p)),
    );
    return {
      quantity: q,
      givenHtml: givenBy(qLabel(q), conflict.balances, others.map(inWords)),
    };
  });
  const order = (q: string): number => [...SET_BY, q].indexOf(q);
  return options.sort((a, b) => order(a.quantity) - order(b.quantity));
}

/** The place of a value in the row of a transistor or of a block. */
function placeInRow(sheet: FileSheet, [list, index, key, param]: Path): Place | undefined {
  const name = at(sheet, [list, index, 'name']);
  const own = list === 'blocks' ? param : key;
  if ((list !== 'transistors' && list !== 'blocks') || typeof name !== 'string') return undefined;
  return { sheet: '', list, name, key: own === undefined ? own : String(own) };
}

/** The place of a statement at `path`, as the count names it. */
export function placeAt(pair: Pair, path: Path): Place | undefined {
  const [list, index] = path;
  if (list === 'imposed' || list === 'required') return { sheet: '', list, name: String(index) };
  const name = at(pair.sheet, [list, index, 'name']);
  if (typeof name !== 'string') return undefined;
  if (list !== 'elements' && list !== 'params') return placeInRow(pair.sheet, path);
  const { param, held, name: own } = statedAt(pair, path);
  const isNamed = list === 'elements' && (param || held.value !== undefined);
  return isNamed
    ? { sheet: '', list: 'params', name: own, key: 'value' }
    : { sheet: '', list, name, key: 'value' };
}
