// What differs between two designs, as rows for the screen. The core lists the entries that differ
// (`differencesOf`), and here each of them reads as the Design tab shows it: a typed number stands under
// the name of its field, such as "gm/ID of M1", and a tie says "as M1".
//
// It is data, as the rows of the Design tab are (`filerows.ts`), so a test reads it without a browser.
// Every entry that differs has a row. So there is no row only where the two have the same sheet and numbers.

import { SIGNS, formatDisplay, sheetFile, toleranceText } from '@gmid/mostab-core';
import { differenceText } from './eng';
import { describeBinding } from './families';
import { numberText, type Item } from './filefields';
import { escapeHtml, nodeName, qLabel, quantityWords, voltageHtml } from './labels';
import { requirementHtml } from './requirementrows';

const { QUANTITIES, at, entryOf, fieldAt, fieldsOf, listOf, ownName, placeInSheet, unitsIn } =
  sheetFile;

type FileSheet = sheetFile.FileSheet;
type Pair = sheetFile.Pair;
type Path = sheetFile.EntryPath;
type Difference = sheetFile.Difference;
type Part = Difference['part'];
type Units = ReturnType<typeof unitsIn>;

/** What a row is about, by which a list puts its rows in groups. */
export type DifferenceKind =
  | 'equation'
  | 'connection'
  | 'block'
  | 'requirement'
  | 'transistor'
  | 'outside'
  | 'component'
  | 'value';

/** What one sheet has at the place of a row: an expression to typeset, or safe HTML. */
export type Form =
  | { readonly expr: string }
  | {
      readonly html: string;
      readonly number?: number;
      readonly units?: Units;
      /** The sign of a limit. */
      readonly side?: string;
    };

export interface DifferenceRow extends Omit<Item, 'to'> {
  readonly kind: DifferenceKind;
  /** Absent where that sheet doesn't have it. */
  readonly one?: Form;
  readonly other?: Form;
  /** How far the second number is from the first. Absent where one of them is no number. */
  readonly difference?: string;
  /** What differs inside a block of which both sheets have a version. */
  readonly inside?: readonly DifferenceRow[];
}

/** Rows that stand under one heading. */
export interface DifferenceGroup {
  readonly title: string;
  readonly rows: readonly DifferenceRow[];
}

/** Whether the calculation differs by this row, and not only what the designer chose for it. */
export const isEvaluatedDifferently = ({ kind }: DifferenceRow): boolean =>
  kind === 'equation' || kind === 'connection' || kind === 'block';

/** A place that both sheets can have: an entry by its name, and the way to a key in it. */
interface Place {
  readonly part: Part;
  readonly name: string;
  readonly key: Path;
}

const KINDS: readonly DifferenceKind[] = [
  'equation',
  'connection',
  'block',
  'requirement',
  'transistor',
  'outside',
  'component',
  'value',
];

/** The kind of a row for a key that has no row of its own form. */
const KIND_OF_PART: Readonly<Record<Part, DifferenceKind>> = {
  params: 'value',
  blocks: 'block',
  transistors: 'transistor',
  elements: 'component',
  equations: 'equation',
  checks: 'requirement',
  sheets: 'block',
  ports: 'connection',
  supplies: 'outside',
  imposed: 'outside',
  required: 'requirement',
  feedback: 'equation',
  Wf: 'transistor',
  headroom: 'requirement',
  sigmas: 'requirement',
  goal: 'value',
  provides: 'value',
  simplifications: 'equation',
};

/** The keys that the file names in another way than a designer does. */
const KEY_WORDS: Readonly<Record<string, string>> = {
  between: 'nodes',
  bidirectional: 'conducts both ways',
  device: 'table',
  diode: 'gate to drain',
  max: 'largest',
  measures: 'meaning',
  min: 'smallest',
  owner: 'kind',
  placed: 'size',
  ports: 'port',
  provides: 'result for other sheets',
  ref: 'sheet',
  supplies: 'supply',
  testbench: 'test bench',
  tolPct: 'tolerance, %',
};
const TERMINALS: Readonly<Record<string, string>> = {
  d: 'drain',
  g: 'gate',
  s: 'source',
  b: 'body',
};
const TYPES: Readonly<Record<string, string>> = { n: 'n-channel', p: 'p-channel' };

/** The word for a key of the file, or none. The file can have any key, such as `constructor`. */
const wordIn = (words: Readonly<Record<string, string>>, key: unknown): string | undefined =>
  Object.hasOwn(words, String(key)) ? words[String(key)] : undefined;
const keyWords = (key: string | number): string => wordIn(KEY_WORDS, key) ?? String(key);
const listed = (part: Part): boolean =>
  ['params', 'blocks', 'transistors', 'elements', 'equations', 'checks', 'sheets'].includes(part);

/** The name of an entry, as the core lists it. */
const nameIn = (entry: unknown): string => String(at(entry, ['name']) ?? at(entry, ['id']) ?? '');

/** The path of an entry in one of the two sheets, or undefined where that one doesn't have it. */
function entryIn(file: FileSheet, { part, name }: Pick<Place, 'part' | 'name'>): Path | undefined {
  if (!listed(part)) {
    const path = ['imposed', 'required'].includes(part) ? [part, name] : [part];
    return at(file, path) === undefined ? undefined : path;
  }
  const index = listOf(file, part as 'params').findIndex((entry) => nameIn(entry) === name);
  return index < 0 ? undefined : [part, index];
}

/** The transistors and the parts that take a named value in their field, each as a place. */
const readersOf = (file: FileSheet, name: string): Place[] =>
  fieldsOf(file).flatMap(({ path }) => {
    const [part, i, ...key] = path as [Part, string | number, ...Path];
    const tie = part === 'transistors' && key[0] === 'W' && sheetFile.widthTie(file, Number(i));
    if ((tie ? tie.times : at(file, path)) !== name) return [];
    return [{ part, name: listed(part) ? nameIn(at(file, [part, i])) : String(i), key }];
  });

// ---------------------------------------------------------------------------------------------
// What one sheet has at a place
// ---------------------------------------------------------------------------------------------

/** A text of the file. A damaged file can have anything in its place. */
const plain = (text: unknown): Form => ({ html: escapeHtml(textOf(text)) });
const typeset = (expr: unknown): Form => ({ expr: sheetFile.withJoinedNames(String(expr)) });
const numbered = (number: number, units: Units): Form => ({
  html: escapeHtml(
    numberText(number, units, (v, unit, display) => formatDisplay(v, unit, display, true, true)),
  ),
  number,
  units,
});

/** A typed value: a number, an expression, `find`, or nothing yet. */
function valueForm(value: unknown, units: Units): Form {
  if (typeof value === 'number') return numbered(value, units);
  if (value === undefined) return plain('left to set');
  return value === 'find' ? plain('find') : typeset(value);
}

/** What stands in the field at `path`, as the Design tab shows it. */
function formAt(file: FileSheet, path: Path): Form | undefined {
  const [part, i, key] = path;
  if (part === 'transistors') {
    const [length, width] = [sheetFile.lengthTie, sheetFile.widthTie].map((tie) =>
      tie(file, Number(i)),
    );
    if (key === 'L' && typeof length === 'string') return plain(`as ${length}`);
    if (key === 'W' && typeof width === 'object') {
      const { of, times } = width;
      const factor = at(file, [...(entryOf(file, 'value', times) ?? []), 'value']) ?? times;
      return plain(factor === undefined ? `as ${of}` : `${String(factor)} × ${of}`);
    }
  }
  const said = at(file, path);
  if (said === undefined) return undefined;
  const [, first] = key === 'Wf' ? (/^(\w+)\.Wf$/.exec(String(said)) ?? []) : [];
  if (first) return plain(`as ${first}`);
  // The finger width of the whole sheet has no field of its own there.
  const field = part === 'Wf' ? { unit: 'm' } : fieldAt(file, path);
  const definition = entryOf(file, 'value', said);
  const entry = definition && at(file, definition);
  const units = { ...unitsIn(field), ...(entry ? unitsIn(entry) : {}) };
  if (definition?.[0] === 'params')
    return valueForm(at(entry, ['value']), units.unit === undefined ? unitsIn(field) : units);
  const isOwn = field !== undefined && 'name' in field && ownName(file, path, field) !== undefined;
  return valueForm(definition && isOwn ? at(entry, ['expr']) : said, unitsIn(field));
}

/** The finger width of a transistor that states none of its own: that of the one that it matches, or that of the
 *  sheet. */
function followedFinger(file: FileSheet, name: string): Form | undefined {
  const { lines } = sheetFile.readSheet(file);
  const by = lines && sheetFile.fingersFrom(lines).get(name);
  return by ? plain(`as ${by}`) : by === undefined ? undefined : formAt(file, ['Wf']);
}

/** The values between which the tool looks for one, or over which the design must work. */
function rangeForm(range: unknown, units: Units): Form | undefined {
  if (range === undefined) return undefined;
  const [min, max] = ['min', 'max'].map((end) => {
    const said = at(range, [end]);
    if (said === undefined) return undefined;
    return typeof said === 'number'
      ? (numbered(said, units) as { html: string }).html
      : escapeHtml(String(said));
  });
  if (min === undefined || max === undefined)
    return { html: min === undefined ? `to ${max}` : `from ${min}` };
  return { html: `${min} to ${max}` };
}

const isEqual = (check: unknown): boolean => at(check, ['op']) === '==';

/** The limit of a requirement with its sign: "≥ 45 dB" or "= 1.13 V ± 1 %". `isWhole` puts what it limits before it. */
function limitForm(file: FileSheet, path: Path, isWhole: boolean): Form {
  const isCheck = path[0] === 'checks';
  const { lhs, op, tolPct } = ((isCheck && at(file, path)) || {}) as Partial<sheetFile.FileCheck>;
  const limit = isCheck
    ? formAt(file, [...path, 'rhs'])
    : path[0] === 'headroom' || path[2] === 'headroom'
      ? valueForm(at(file, [...path, 'min']), { unit: 'V' })
      : formAt(file, path);
  const sign = isCheck ? (wordIn(SIGNS, op) ?? String(op)) : path[0] === 'required' ? '=' : '≥';
  const html = !limit
    ? 'left to set'
    : 'html' in limit
      ? limit.html
      : /^\w+$/.test(limit.expr)
        ? qLabel(limit.expr)
        : escapeHtml(sheetFile.withDots(limit.expr));
  const within = isEqual({ op }) && tolPct !== undefined ? ` ± ${toleranceText(tolPct)}` : '';
  const said = `${isWhole ? `${requirementHtml({ lhs })} ` : ''}${sign} ${html}${within}`;
  // The numbers of two limits on one side are apart by a number. Any other pair has none.
  return limit && 'html' in limit && !isWhole
    ? { ...limit, html: said, side: sign }
    : { html: said };
}

/** The limit of the requirement at `path` with its sign, as "≥ 45 dB". */
export const limitHtml = (file: FileSheet, path: Path): string =>
  (limitForm(file, path, false) as { html: string }).html;

/** What a key without a form of its own holds, in plain text. */
function textOf(value: unknown): string {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  if (value === null) return 'open';
  if (Array.isArray(value) && !value.length) return 'none';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return value.map(textOf).join(', ');
  return Object.entries(value)
    .map(([key, held]) => `${keyWords(key)} ${textOf(held)}`)
    .join(', ');
}

// ---------------------------------------------------------------------------------------------
// The rows
// ---------------------------------------------------------------------------------------------

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** How far the numbers of a row are apart, where both sheets write them in one unit. */
function apart(one: Form | undefined, other: Form | undefined, isHeadroom: boolean) {
  if (!one || !other || 'expr' in one || 'expr' in other) return undefined;
  if (one.number === undefined || other.number === undefined) return undefined;
  if (!same([one.units, one.side], [other.units, other.side])) return undefined;
  // Two limits with one number can have different tolerances.
  if (one.number === other.number) return undefined;
  return differenceText(one.number, other.number, one.units ?? {}, isHeadroom) || undefined;
}

/** The rows of two sheets. The first one stands in the first column. */
class Rows {
  constructor(
    private readonly one: FileSheet,
    private readonly other: FileSheet,
  ) {}

  /** A row with what each sheet has. None where the two read the same. */
  private row(
    kind: DifferenceKind,
    name: Omit<Item, 'to'>,
    form: (file: FileSheet) => Form | undefined,
    isHeadroom = false,
  ): DifferenceRow[] {
    const [one, other] = [form(this.one), form(this.other)];
    if (same(one, other)) return [];
    const difference = apart(one, other, isHeadroom);
    return [
      {
        ...name,
        kind,
        ...(one && { one }),
        ...(other && { other }),
        ...(difference && { difference }),
      },
    ];
  }

  /** The entry of a place in the first of the two sheets that has it. */
  private entryOf(place: Pick<Place, 'part' | 'name'>): unknown {
    const [one, other] = [this.one, this.other].map((file) =>
      at(file, entryIn(file, place) ?? ['']),
    );
    return one ?? other;
  }

  /** The row of a field that both sheets can have. */
  private field(place: Place): DifferenceRow[] {
    const { part, name, key } = place;
    if (part === 'checks' || part === 'headroom') return this.requirement({ part, name, key: [] });
    if (part === 'required' && !sheetFile.nodeOfVoltage(name)) return this.requirement(place);
    const form = (file: FileSheet): Form | undefined => {
      const path = entryIn(file, place);
      return path && formAt(file, [...path, ...key]);
    };
    const named = this.named(place);
    if (part !== 'transistors' || key[0] !== 'Wf') return this.row(...named, form);
    const has = (file: FileSheet): Form | undefined =>
      form(file) ?? (entryIn(file, place) && followedFinger(file, name));
    const rows = this.row(...named, has);
    // Where both have one finger width, the row says which of them states it.
    return rows.length ? rows : this.row(...named, form);
  }

  /** The kind and the name of a field. */
  private named({ part, name, key }: Place): [DifferenceKind, Omit<Item, 'to'>] {
    const nameHtml = escapeHtml(name);
    if (part === 'transistors')
      return ['transistor', { quantityHtml: quantityWords(String(key[0])), nameHtml }];
    if (part === 'Wf') return ['transistor', { nameHtml: quantityWords(part) }];
    if (part === 'blocks') return ['value', { quantityHtml: qLabel(String(key[1])), nameHtml }];
    if (part === 'imposed') return ['outside', { nameHtml: voltageHtml(name) }];
    if (part === 'required')
      return ['value', { nameHtml: voltageHtml(sheetFile.nodeOfVoltage(name) ?? name) }];
    const isOutside = at(this.entryOf({ part, name }), ['testbench']) === true;
    return [isOutside ? 'outside' : 'component', { nameHtml }];
  }

  /** The row of a requirement with its limit. It says what is limited where that differs. */
  private requirement(place: Place): DifferenceRow[] {
    const { part, name, key } = place;
    const entry = this.entryOf(place);
    const path = (file: FileSheet): Path | undefined => {
      const found = entryIn(file, place);
      return found && at(file, [...found, ...key]) !== undefined ? [...found, ...key] : undefined;
    };
    const limited = [this.one, this.other].map((file) =>
      part === 'checks' ? at(file, [...(path(file) ?? []), 'lhs']) : undefined,
    );
    const isWhole = limited.every((lhs) => lhs !== undefined) && limited[0] !== limited[1];
    const isHeadroom = key[0] === 'headroom' || part === 'headroom';
    const nameHtml =
      part === 'checks'
        ? requirementHtml(entry as sheetFile.FileCheck)
        : isHeadroom
          ? `headroom${name ? ` of ${escapeHtml(name)}` : ''}`
          : requirementHtml({ lhs: name });
    return [
      ...this.row(
        'requirement',
        { nameHtml },
        (file) => {
          const found = path(file);
          return found && limitForm(file, found, isWhole);
        },
        isHeadroom,
      ),
      ...(this.entriesOfBoth(place) ? this.key(place, 'kind', 'requirement', nameHtml) : []),
    ];
  }

  private entriesOfBoth({ part, name, key }: Place): boolean {
    return [this.one, this.other].every((file) => {
      const found = entryIn(file, { part, name });
      return found && at(file, [...found, ...key]) !== undefined;
    });
  }

  /** The row of one key with its value in plain text. */
  private key(
    place: Place,
    key: string | number,
    kind: DifferenceKind,
    nameHtml: string,
    words: (value: unknown) => string = textOf,
  ): DifferenceRow[] {
    return this.row(kind, { quantityHtml: escapeHtml(keyWords(key)), nameHtml }, (file) => {
      const path = entryIn(file, place);
      const value = path && at(file, [...path, ...place.key, key]);
      return value === undefined ? undefined : plain(words(value));
    });
  }

  /** The rows of a named value: one for each field that has it, or one with its own name. */
  private value({ name, keys }: Difference): DifferenceRow[] {
    const isWhole = keys.some((way) => !way.length);
    const readers = [this.one, this.other].flatMap((file) => readersOf(file, name));
    const place: Place = { part: 'params', name, key: [] };
    const isOf = (...firsts: string[]): boolean =>
      keys.some(([first]) => firsts.includes(String(first)));
    const own = (key: string, kind: DifferenceKind = 'value'): DifferenceRow[] =>
      this.row(kind, { nameHtml: qLabel(name) }, (file) => {
        const path = entryIn(file, place);
        const entry = path && at(file, path);
        return entry === undefined ? undefined : valueForm(at(entry, [key]), unitsIn(entry));
      });
    const values = readers.flatMap((reader) => this.field(reader));
    const shown = isWhole || isOf('value', 'unit') ? (values.length ? values : own('value')) : [];

    const [first] = readers.filter(({ part }) => part !== 'checks');
    const [kind, words] = first
      ? this.named(first)
      : (['value', { nameHtml: qLabel(name) }] as const);
    const ranges = ['range', 'operatingRange'].flatMap((key) =>
      isOf(key)
        ? this.row(
            kind,
            {
              ...words,
              quantityHtml: ['range', words.quantityHtml].filter(Boolean).join(' of '),
            },
            (file) => {
              const path = entryIn(file, place);
              const entry = path && at(file, path);
              return entry === undefined ? undefined : rangeForm(at(entry, [key]), unitsIn(entry));
            },
          )
        : [],
    );
    return [...shown, ...ranges];
  }

  private transistor({ name, keys }: Difference): DifferenceRow[] {
    const place = (key: Path): Place => ({ part: 'transistors', name, key });
    const nameHtml = escapeHtml(name);
    const isWhole = keys.some((way) => !way.length);
    const entry = this.entryOf(place([])) as object;
    const type = this.row('transistor', { nameHtml }, (file) => {
      const path = entryIn(file, place([]));
      return path && plain(wordIn(TYPES, at(file, [...path, 'type'])) ?? 'transistor');
    });
    const changed = isWhole ? Object.keys(entry) : [...new Set(keys.map(([key]) => String(key)))];
    // A second placement has the sizes of the first one.
    const sizes = changed.includes('placed') ? ['L', 'W'] : [];
    const quantities = [
      ...new Set([...changed.filter((key) => key === 'Wf' || QUANTITIES.includes(key)), ...sizes]),
    ];
    return [
      ...(isWhole ? type : []),
      ...quantities.flatMap((key) => this.field(place([key]))),
      ...(changed.includes('headroom') ? this.requirement(place(['headroom'])) : []),
      ...(isWhole
        ? []
        : changed.flatMap((key) => {
            const terminal = wordIn(TERMINALS, key);
            if (terminal)
              return this.row('connection', { quantityHtml: terminal, nameHtml }, (file) => {
                const path = entryIn(file, place([]));
                const node = path && at(file, [...path, key]);
                return node === undefined ? undefined : plain(nodeName(String(node)));
              });
            if (key === 'type')
              return this.key(
                place([]),
                key,
                'connection',
                nameHtml,
                (t) => wordIn(TYPES, t) ?? textOf(t),
              );
            if (key === 'device')
              return this.key(place([]), key, 'transistor', nameHtml, (d) =>
                describeBinding(String(d)),
              );
            const isShown = [...quantities, 'headroom', 'placed'].includes(key);
            const kind = key === 'simplifications' ? 'equation' : 'transistor';
            return isShown ? [] : this.key(place([]), key, kind, nameHtml);
          })),
    ];
  }

  private component({ name, keys }: Difference): DifferenceRow[] {
    const place = (key: Path): Place => ({ part: 'elements', name, key });
    const nameHtml = escapeHtml(name);
    const isAt = (key: string): boolean => keys.some(([first]) => first === key);
    const isWhole = keys.some((way) => !way.length);
    return [
      ...(isWhole || isAt('value') ? this.field(place(['value'])) : []),
      ...(isAt('between')
        ? this.row('connection', { nameHtml }, (file) => {
            const path = entryIn(file, place([]));
            const ends = path && at(file, [...path, 'between']);
            return Array.isArray(ends)
              ? plain(ends.map((node) => nodeName(String(node))).join(' to '))
              : undefined;
          })
        : []),
      ...['kind', 'nodes', 'model', 'testbench'].flatMap((key) =>
        isAt(key) ? this.key(place([]), key, 'component', nameHtml) : [],
      ),
    ];
  }

  private block({ name, keys }: Difference): DifferenceRow[] {
    const place: Place = { part: 'blocks', name, key: [] };
    const nameHtml = escapeHtml(name);
    const sheet = this.row('block', { nameHtml }, (file) => {
      const path = entryIn(file, place);
      const { ref, placed } = (path ? at(file, path) : {}) as Partial<sheetFile.FileBlock>;
      if (!path) return undefined;
      return plain(ref ?? (placed === undefined ? 'block' : `as ${placed}`));
    });
    if (keys.some((way) => !way.length)) return sheet;
    const param = [...new Set(keys.flatMap(([key, of]) => (key === 'params' && of ? [of] : [])))];
    const ports = keys.flatMap(([key, port]) =>
      key === 'ports' && port !== undefined ? [port] : [],
    );
    return [
      ...sheet,
      ...param.flatMap((of) => this.field({ ...place, key: ['params', of] })),
      ...ports.flatMap((port) =>
        this.key({ ...place, key: ['ports'] }, port, 'connection', nameHtml, (node) =>
          node === null ? 'open' : nodeName(String(node)),
        ),
      ),
    ];
  }

  private equation({ name }: Difference): DifferenceRow[] {
    // An equation with the name of a field stands in that field.
    const inFields = [this.one, this.other].flatMap((file) =>
      fieldsOf(file).some(({ path, field }) => ownName(file, path, field) === name)
        ? readersOf(file, name)
        : [],
    );
    if (inFields.length) return inFields.flatMap((reader) => this.field(reader));
    return this.row('equation', { nameHtml: qLabel(name) }, (file) => {
      const path = entryIn(file, { part: 'equations', name });
      return path && typeset(at(file, [...path, 'expr']));
    });
  }

  /** The row of a block whose sheet has another version, with what differs inside it. */
  private version({ name }: Difference, inside: readonly Difference[]): DifferenceRow[] {
    const [one, other] = [this.one, this.other].map(
      (file) => listOf(file, 'sheets').find((copy) => copy.name === name)?.sheet,
    );
    const users = [this.other, this.one].map((file) =>
      listOf(file, 'blocks').flatMap((b) => (b.ref === name ? [escapeHtml(String(b.name))] : [])),
    );
    const of = `another version of ${escapeHtml(name)}`;
    const [used = []] = users.filter((names) => names.length);
    return [
      {
        kind: 'block',
        nameHtml: [used.join(', '), of].filter(Boolean).join(', '),
        inside: one && other && inside.length ? sheetRows(one, other) : [],
      },
    ];
  }

  /** The rows of a difference as the Design tab shows its places. A damaged entry has no place. */
  of(difference: Difference): DifferenceRow[] {
    const { part, name, inside } = difference;
    if (listed(part) && typeof (this.entryOf({ part, name }) ?? '') !== 'object') return [];
    if (part === 'params') return this.value(difference);
    if (part === 'transistors') return this.transistor(difference);
    if (part === 'elements') return this.component(difference);
    if (part === 'blocks') return this.block(difference);
    if (part === 'equations') return this.equation(difference);
    if (part === 'sheets' && inside) return this.version(difference, inside);
    if (
      part === 'Wf' ||
      part === 'imposed' ||
      part === 'headroom' ||
      part === 'required' ||
      part === 'checks'
    )
      return this.field({ part, name, key: [] });
    return [];
  }

  /** The rows of what a design holds beside the numbers in the fields: the ranges of the numbers without a
   *  name, and what it says of a requirement in a block. */
  held(one: Pair, other: Pair): DifferenceRow[] {
    const both = [one, other];
    const entries = (key: 'values' | 'requirements'): string[] => [
      ...new Set(both.flatMap(({ design }) => Object.keys(design[key] ?? {}))),
    ];
    const heldBy = <T>(what: ({ design }: Pair) => T): ((file: FileSheet) => T) => {
      const [a, b] = both.map(what);
      return (file) => (file === this.one ? a : b);
    };
    const ranges = entries('values').flatMap((address) => {
      const path = both.map(({ sheet }) => placeInSheet(sheet, ['values', address])).find(Boolean);
      // The value of a name has its range beside it in the sheet.
      if (!path || path[0] === 'params') return [];
      const [part, i, ...key] = path as [Part, string | number, ...Path];
      const name = listed(part) ? address.split('.')[0] : String(i);
      const [kind, words] = this.named({ part, name, key });
      const quantityHtml = ['range', words.quantityHtml].filter(Boolean).join(' of ');
      return (['range', 'operatingRange'] as const).flatMap((which) => {
        const held = heldBy(({ design }) => sheetFile.heldAt(design, address)[which]);
        return this.row(kind, { ...words, quantityHtml }, (file) =>
          rangeForm(held(file), unitsIn(fieldAt(file, path))),
        );
      });
    });
    const requirements = entries('requirements').flatMap((id) => {
      if (both.some(({ sheet }) => entryOf(sheet, 'requirement', id))) return [];
      const held = heldBy(({ design }) => design.requirements?.[id]);
      return this.row('requirement', { nameHtml: escapeHtml(id) }, (file) =>
        held(file) === undefined ? undefined : plain(held(file)),
      );
    });
    return [...ranges, ...requirements];
  }

  /** The rows of a difference as the file has it, for what no field shows. */
  asWritten({ part, name, one, other, keys }: Difference): DifferenceRow[] {
    const kind = KIND_OF_PART[part];
    const isEntry = !['', 'ports', 'supplies', 'provides'].includes(name && part);
    const nameHtml =
      part === 'checks'
        ? requirementHtml((one ?? other) as sheetFile.FileCheck)
        : isEntry
          ? qLabel(name)
          : [escapeHtml(keyWords(part)), ...(name ? [qLabel(name)] : [])].join(' ');
    return keys.map((way): DifferenceRow => {
      const [a, b] = [one, other].map((entry) => {
        const value = way.length ? at(entry, way) : entry;
        if (value === undefined) return undefined;
        return plain(!way.length && name ? 'yes' : textOf(value));
      });
      return {
        kind,
        ...(way.length && { quantityHtml: escapeHtml(way.map(keyWords).join(' ')) }),
        nameHtml,
        ...(a && { one: a }),
        ...(b && { other: b }),
      };
    });
  }
}

/** The keys that the rows of `Rows.of` show, for the parts of which they don't show every key. */
const SHOWN: Partial<Record<Part, readonly string[]>> = {
  params: ['value', 'unit', 'range', 'operatingRange'],
  blocks: ['ref', 'placed', 'params', 'ports'],
  equations: ['expr'],
  checks: ['lhs', 'op', 'rhs', 'kind'],
};
const isShown = (part: Part, key: string): boolean => SHOWN[part]?.includes(key) ?? true;

/** The kinds whose rows can stand for several parts. */
const JOINED: ReadonlySet<DifferenceKind> = new Set([
  'connection',
  'transistor',
  'outside',
  'component',
]);

/** Rows that say the same of several parts, as one row: "L of M3, M4". */
function joined(rows: readonly DifferenceRow[]): DifferenceRow[] {
  const found = new Map<string, { row: DifferenceRow; names: Set<string> }>();
  for (const row of rows) {
    const key = JSON.stringify(JOINED.has(row.kind) ? { ...row, nameHtml: '' } : row);
    const { names } = found.get(key) ?? { names: new Set() };
    found.set(key, { row, names: names.add(row.nameHtml) });
  }
  return [...found.values()].map(({ row, names }) => ({ ...row, nameHtml: [...names].join(', ') }));
}

/** What differs between two sheets with their designs, in rows by their kind. Empty where nothing does. */
export function differenceRows(one: Pair, other: Pair): DifferenceRow[] {
  const files = [one, other].map(sheetFile.filled);
  const rows = [...sheetRows(files[0], files[1]), ...new Rows(files[0], files[1]).held(one, other)];
  return joined(rows).sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
}

/** Whether only a length or a width of a transistor differs. Two ways to write one tie, such as a shared name
 *  and `M3.L`, read the same on the screen. */
const isSize = ({ part, keys }: Difference): boolean =>
  part === 'transistors' && keys.every(([key]) => key === 'L' || key === 'W');

/** What differs between two sheets. Empty where the two have one version. A size that both sheets show with
 *  the same words has a row only where nothing else differs. */
function sheetRows(one: FileSheet, other: FileSheet): DifferenceRow[] {
  const differences = sheetFile.differencesOf(one, other);
  const rows = new Rows(one, other);
  // A block that only one sheet has says already that only this one has its sheet.
  const refs = differences.flatMap((d) =>
    d.part === 'blocks' ? [d.one?.ref, d.other?.ref].filter(Boolean) : [],
  );
  const rowsOf = (some: readonly Difference[]): DifferenceRow[] =>
    some.flatMap((d) => {
      const shown = rows.of(d);
      // The limit of a `=` has its tolerance beside it.
      const isInLimit = d.part === 'checks' && [d.one, d.other].some(isEqual);
      const rest = d.keys.filter(
        ([key]) =>
          key !== undefined &&
          !isShown(d.part, String(key)) &&
          !(isInLimit && String(key) === 'tolPct'),
      );
      return [...shown, ...rows.asWritten(shown.length ? { ...d, keys: rest } : d)];
    });
  const all = differences.filter(
    (d) => !(d.part === 'sheets' && !d.inside && refs.includes(d.name)),
  );
  const visible = all.filter((d) => !isSize(d) || rows.of(d).length);
  return joined(rowsOf(visible.length ? visible : all)).sort(
    (a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind),
  );
}

/** The most choices that a line of a list names. */
const MOST_CHOICES = 3;

/** How a design differs from the present one, as a list of designs says it. Every number differs from an
 *  empty design, so there is nothing to say while the present one is empty. */
export function differsHtml(pair: Pair, present: Pair): string | undefined {
  if (sheetFile.isEmpty(present.design)) return undefined;
  if (sheetFile.isEmpty(pair.design)) return 'empty';
  return choicesHtml(differenceRows(pair, present)) || 'no difference';
}

/** The choices of the first sheet that differ, in one line: "gm/ID of MP 10, of M1 15". Without one, it
 *  is what else differs. After `most` of them it says how many more there are. */
export function choicesHtml(rows: readonly DifferenceRow[], most = MOST_CHOICES): string {
  const choices = rows.filter((row) => !isEvaluatedDifferently(row));
  const named = choices.length ? choices : rows;
  const words = named.slice(0, most).map(({ quantityHtml, nameHtml, one }, i) => {
    const isRepeated =
      i > 0 && quantityHtml !== undefined && named[i - 1].quantityHtml === quantityHtml;
    const value = choices.length && one && 'html' in one ? ` ${one.html}` : '';
    const quantity = quantityHtml === undefined ? '' : isRepeated ? 'of ' : `${quantityHtml} of `;
    return `${quantity}${nameHtml}${value}`;
  });
  const more = named.length - words.length;
  return [words.join(', '), ...(more > 0 ? [`and ${more} more`] : [])].join(' ');
}
