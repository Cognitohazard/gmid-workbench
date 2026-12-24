// What the Design tab shows of a sheet file: the transistors with their fields, what stands outside the
// circuit, the nodes, the components, and what is left to set or to correct.
//
// It is data, so a test reads it without a browser. A field carries its place in the file, and a change
// of it goes through the functions of the core (`sheetFile`), which also has the count of what is
// missing. A text whose name ends in `Html` is safe for {@html}, and every other one is plain.

import { GROUND, andList, nodeVoltageName, sheetFile, shownUnit } from '@gmid/mostab-core';
import { fieldText, valueText } from './eng';
import { escapeHtml, qLabel } from './labels';

const { QUANTITIES, at, entryOf, fieldAt, listOf, ownName, pathOf, readsOf, unitsIn } = sheetFile;

type FileSheet = sheetFile.FileSheet;
type Path = sheetFile.EntryPath;
type Place = sheetFile.StatementPlace;
type Change = sheetFile.Change;
type StatementCount = sheetFile.StatementCount;
type LeftToSet = StatementCount['left'][number];
type AnyTransistor = Partial<sheetFile.FileSized & sheetFile.FilePlaced>;
type AnyElement = Partial<
  Omit<sheetFile.FileElement, 'kind'> & Omit<sheetFile.FileUnsupported, 'kind'>
> & { readonly kind?: unknown };

/** A path of the file as one text. The element of a field or a row has it, so a link can go there. */
export const idOf = (path: Path): string => path.join('.');

/** The name of a node as the screen writes it. The file has the reference node in lower case. */
export const nodeName = (node: string): string => (node === GROUND ? 'GND' : node);
const voltageHtml = (node: string): string => `V(${escapeHtml(nodeName(node))})`;
const between = ([a, b]: readonly string[]): string => `${nodeName(a)} to ${nodeName(b)}`;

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
  readonly unit: string;
  /** The number with its unit, as a sentence has it. Absent for an expression. */
  readonly number?: string;
  /** Whether the count misses it. An empty field that the designer opened is not left to set, and
   *  neither is one that nothing needs. */
  readonly isLeft: boolean;
  /** Between which values the tool looks for one that it finds. */
  readonly range?: { readonly min: FieldView; readonly max: FieldView };
}

/** A message at a field, and the buttons that correct it. */
export interface Message {
  readonly html: string;
  readonly fixes: readonly { readonly html: string; readonly change: () => Change }[];
}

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

  constructor(
    private readonly file: FileSheet,
    missing: readonly Place[] = [],
  ) {
    this.missing = new Set(missing.map((place) => idAt(file, place)));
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
    const units = isNumber
      ? unitsIn(at(file, definition!))
      : (field ?? sheetFile.unitsOfNumber(file, path) ?? {});
    const text =
      typeof held === 'number'
        ? fieldText(held, units.unit, units.displayUnit)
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
      number: typeof held === 'number' ? valueText(held, units.unit, units.displayUnit) : undefined,
      isLeft: isMissing && state === 'empty',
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
  /** Where the file keeps a word that the designer types. Absent while the value has no name. */
  readonly wordPath?: Path;
  /** Its name, where something else in the sheet reads it. */
  readonly nameHtml?: string;
  /** Its name in the circuit. A voltage has none. */
  readonly part?: string;
  readonly between: string;
  readonly field: FieldView;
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
  /** Absent for what the design must reach exactly, which is never advisory. */
  readonly kind?: { readonly path: Path; readonly isCritical: boolean };
}

export interface EquationRow {
  readonly path: Path;
  readonly name: string;
  readonly expr: string;
}

/** What stands at the place of a number: the number with its unit, or the names of what it waits for. */
export type ShownValue = { readonly html: string } | { readonly waitsFor: readonly string[] };

/** A field that is left to set or to correct. Items of one quantity stand together in the line under
 *  the title, such as "gm/ID of M0, M1". */
export interface Item {
  readonly quantityHtml?: string;
  readonly nameHtml: string;
  /** The id of the field or the row that it leads to. */
  readonly to: string;
}

export interface FileRows {
  readonly groups: readonly TransistorGroup[];
  readonly outside: readonly OutsideRow[];
  readonly nodes: readonly NodeRow[];
  readonly components: readonly ComponentRow[];
  readonly blocks: readonly BlockRow[];
  readonly requirements: readonly RequirementRow[];
  readonly equations: readonly EquationRow[];
  /** The values that only equations read. */
  readonly values: readonly FieldView[];
  readonly left: readonly Item[];
  readonly toCorrect: readonly Item[];
  /** The message at each field or row, by its id. */
  readonly messages: ReadonlyMap<string, Message>;
  /** What stands in grey under a field, by its id. */
  readonly notes: ReadonlyMap<string, Note>;
  /** What can be done about an empty field. */
  readonly offersAt: (view: FieldView) => FieldOffers | undefined;
  /** The field that is left to set after the field `id`, or else the first one. */
  readonly nextLeft: (id: string) => string | undefined;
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

/** The rows of a sheet file. */
export function fileRows(
  { file, lines, findings, count }: CountedFile,
  { quantities, places, turns }: Opened = {},
): FileRows {
  const left = withTurns(file, count.left, turns);
  const missing = left.map((l) => l.at);
  const allMissing = [...missing, ...count.noRange];
  const fields = new Fields(file, allMissing);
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

  const requirements = requirementRows(file, fields);
  const values = listOf(file, 'params').flatMap(({ name }, i) =>
    fields.at(['params', i, 'value'])
      ? []
      : [fields.add(['params', i, 'value'], qLabel(String(name)))],
  );
  const equations = listOf(file, 'equations').flatMap(({ name, expr }, i): EquationRow[] =>
    // The equation of a component stands in its field.
    listOf(file, 'elements').some((e) => 'value' in e && e.value === name && e.name === name)
      ? []
      : [{ path: ['equations', i], name: String(name), expr: String(expr ?? '') }],
  );

  const toSet = fields.inOrder(distinct(allMissing.map((place) => itemToSet(file, fields, place))));
  return {
    groups,
    outside,
    nodes,
    components,
    blocks,
    requirements,
    equations,
    values,
    left: toSet,
    notes: notesOf(file, fields, count, outside, places),
    ...corrections(file, fields, findings, count),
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
  return {
    of,
    canScale,
    factor: { path, id: idOf(path), labelHtml, state: 'typed', text, unit: '', isLeft: false },
  };
}

function outsideRows(
  file: FileSheet,
  lines: sheetFile.LinedSheet,
  fields: Fields,
  missing: readonly Place[],
  places: Opened['places'],
): OutsideRow[] {
  const words = sheetFile.outsideWords(file, lines);
  const row = (path: Path, word: string, ends: readonly string[], part?: string): OutsideRow => {
    const said = at(file, path);
    const definition = entryOf(file, 'value', said);
    const entry = definition && at(file, definition);
    const label = at(entry, ['label']);
    const nameHtml =
      definition && readsOf(file, String(said)) > 1 ? qLabel(String(said)) : undefined;
    const says = typeof label === 'string' && label.trim() ? label : word;
    const labelHtml = part === undefined ? voltageHtml(ends[0]) : escapeHtml(says);
    const field = fields.add(path, nameHtml ? `${labelHtml} ${nameHtml}` : labelHtml);
    // Only a number that is given from outside can have a range that the design must work over. A bias
    // current that the tool can find is given again once it has such a range.
    const isGiven = at(entry, ['owner']) === 'spec' || path[0] === 'elements';
    const isRanged = at(entry, ['operatingRange']) !== undefined;
    const canRange = isRanged || (isGiven && typeof at(entry, ['value']) === 'number');
    const rangePath = canRange ? [...definition!, 'operatingRange'] : undefined;
    const isRange = rangePath && (isRanged || places?.has(idOf(rangePath)));
    return {
      path,
      word: says,
      wordPath: definition && [...definition, 'label'],
      nameHtml,
      part,
      between: between(ends),
      field,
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
  return [
    ...inOrder.map((node) => row(['imposed', node], words.ofVoltage(node), [node, GROUND])),
    ...(listOf(file, 'elements') as AnyElement[]).flatMap((e, i) =>
      e.testbench && isPart(e)
        ? [row(['elements', i, 'value'], words.ofElement(e), e.between, String(e.name))]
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
    const from = outside.find(({ path }) => path[0] === 'imposed' && path[1] === name);
    if (from) return { name, outside: from };
    const place = { sheet: '', list: 'required', name: nodeVoltageName(name) } as const;
    const path = pathOf(file, place)!;
    if (isShown(path)) return { name, path, field: fields.add(path, voltageHtml(name)) };
    return places.get(name)?.list === 'required' ? { name, path } : { name };
  });
  return [...rows.filter((r) => r.outside), ...rows.filter((r) => !r.outside)];
}

const SIGNS: Readonly<Record<string, string>> = { '>=': '≥', '<=': '≤', '==': '=' };

/** The requirements of the sheet. The headroom of the transistors comes last. */
function requirementRows(file: FileSheet, fields: Fields): RequirementRow[] {
  const nameOf = (lhs: string): string =>
    /^[\w.]+$/.test(lhs) ? qLabel(sheetFile.withJoinedNames(lhs)) : escapeHtml(lhs);
  const headroom = (path: Path, nameHtml: string): RequirementRow[] =>
    at(file, path) === undefined
      ? []
      : [
          {
            path,
            nameHtml,
            op: '≥',
            field: fields.add([...path, 'min'], nameHtml),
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
              nameHtml: nameOf(lhs),
              op: '=',
              field: fields.add(['required', lhs], nameOf(lhs)),
            },
          ],
    ),
    ...listOf(file, 'checks').map((check, i): RequirementRow => {
      const path = ['checks', i];
      const nameHtml = escapeHtml(String(check.label ?? '')) || nameOf(String(check.lhs));
      return {
        path,
        nameHtml,
        op: SIGNS[String(check.op)] ?? String(check.op),
        field: fields.add([...path, 'rhs'], nameHtml),
        kind: kindOf(file, path),
      };
    }),
    ...headroom(['headroom'], 'headroom'),
    ...listOf(file, 'transistors').flatMap(({ name }, i) =>
      headroom(['transistors', i, 'headroom'], `headroom of ${escapeHtml(String(name))}`),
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

/** The item for a place of the file. A place without a field leads to its row. */
function itemOf(file: FileSheet, fields: Fields, place: Place): Item {
  const { sheet, list, name, key } = place;
  if (sheet) {
    // The sheet of a block has no rows here, so the item leads to the block.
    const block = pathOf(file, { sheet: '', list: 'blocks', name: sheet.split('.')[0] });
    return {
      quantityHtml: list === 'transistors' && key ? qLabel(key) : undefined,
      nameHtml: escapeHtml(`${sheet}${name}`),
      to: idOf(block ?? []),
    };
  }
  const path = pathOf(file, place);
  const field = fields.at(path);
  const to = field?.id ?? idOf(path?.slice(0, 2) ?? []);
  // A row can show another quantity than the count names, and one field can show several places.
  const [shownIn, index, shownKey] = field?.path ?? [list, -1, key ?? ''];
  if (shownIn === 'transistors' || shownIn === 'blocks') {
    const owner = field ? String((at(file, [shownIn, index]) as { name?: unknown }).name) : name;
    const quantity = String(shownIn === 'blocks' ? (field?.path[3] ?? key) : shownKey);
    return { quantityHtml: qLabel(quantity), nameHtml: escapeHtml(owner), to };
  }
  return { nameHtml: field?.labelHtml ?? qLabel(name), to };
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
): Pick<FileRows, 'toCorrect' | 'messages'> {
  const messages = new Map<string, Message>();
  const toCorrect: Item[] = [];
  const add = (item: Item, message: Message): void => {
    toCorrect.push(item);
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
  return { toCorrect, messages };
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

/** Most items that the line names. With more, it names the first five and counts the rest. */
const MOST_ITEMS = 7;
const FIRST_ITEMS = 5;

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
  const shown = isOpen || items.length <= MOST_ITEMS ? items : items.slice(0, FIRST_ITEMS);
  const groups: { quantityHtml?: string; items: Item[] }[] = [];
  for (const item of shown) {
    const same = item.quantityHtml && groups.find((g) => g.quantityHtml === item.quantityHtml);
    if (same) same.items.push(item);
    else groups.push({ quantityHtml: item.quantityHtml, items: [item] });
  }
  return { groups, more: items.length - shown.length };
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
    if (q === quantity) return { quantity: q };
    const place = { sheet: '', list: 'transistors', name, key: q } as const;
    const { lines } = sheetFile.readSheet(sheetFile.withEntry(without, [...path, q], 1));
    const conflict =
      lines &&
      sheetFile
        .countStatements(lines, { last: place })
        .tooMany.find(({ statements: [first] }) => first.name === name && first.key === q);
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
