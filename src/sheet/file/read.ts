// From the sheet file to the lines that the calculation reads.
//
// The check here looks at one key at a time: a key that the entry can't have, a value of the wrong
// type, and a key that is missing. Whatever takes a second entry or the inside of an expression is
// found by validation. A key that is wrong is left out of the lines, and an entry that says nothing
// without it goes with it, so the rest of the sheet can still be shown.
//
// The file itself is never changed: what is wrong, or not supported yet, stays in it as written.
//
// Pure; zero DOM.

import type { QAWarning } from '../../types';
import {
  wiredDiode,
  type LinedBlock,
  type LinedSheet,
  type Statement,
  type TransistorLine,
} from '../lines';
import {
  FORMAT_VERSION,
  GIVENS_KEYS,
  MAX_BLOCK_DEPTH,
  TERMINALS,
  childPath,
  isObject,
  type DeviceNodes,
  type SheetAxis,
  type SheetCheck,
  type SheetElement,
  type SheetEquation,
  type SheetVar,
} from '../types';
import {
  BOTH_WAYS,
  FILE_VERSION,
  QUANTITIES,
  SHEET,
  type EntryKind,
  type Expression,
  type FileBlock,
  type FileCheck,
  type FileElement,
  type FileEquation,
  type FileParam,
  type FilePlaced,
  type FileSheet,
  type FileSimplification,
  type FileSized,
  type FileTransistor,
  type Named,
  type Shape,
} from './form';
import { nodeOfVoltage, readsNodeVoltage, withJoinedNames } from './names';
import { parseText, type EntryPath, type TextPlace } from './text';

/** One thing that is wrong with a file. `location` is the name of the entry. */
export interface FileFinding extends QAWarning {
  readonly location: string;
  /** The way to the entry, or to the key of it, that is wrong. */
  readonly path: EntryPath;
}

/** Something that the file states and that the calculation doesn't read yet. */
export type NotYet = Pick<FileFinding, 'location' | 'path'>;

export interface FileRead {
  /** The file as it is written, with everything that it holds. Absent for a text that can't be read
   *  and for a file that is not a sheet of this format. */
  readonly file?: FileSheet;
  /** What the calculation reads, with the lines of each block whose sheet is in the file. Each part
   *  of the file that a finding or `notYet` names is left out, so with one of them it is not yet the
   *  design of the file. */
  readonly lines?: LinedSheet;
  readonly findings: readonly FileFinding[];
  readonly notYet: readonly NotYet[];
  /** The `ref` of each block whose sheet is not in the file, so that it can be filled in. */
  readonly notInFile: readonly NotYet[];
}

// ---------------------------------------------------------------------------------------------
// The check of each key
// ---------------------------------------------------------------------------------------------

/** Where a value stands: the way to it, the name of its entry, and its own name in a sentence. */
interface Where extends NotYet {
  readonly says: string;
}

/** An entry as the check has read it: where it stands, its kind, and the entry as written. */
interface Entry extends Where {
  readonly kind: EntryKind;
  readonly written: Readonly<Record<string, unknown>>;
}

interface Checked {
  readonly sheet: FileSheet;
  readonly findings: readonly FileFinding[];
  readonly entries: ReadonlyMap<object, Entry>;
  readonly report: (at: NotYet, message: string) => void;
}

const WRONG = Symbol('wrong');

const isSheet = (kind: EntryKind): boolean => kind === SHEET;

/** The place of a key of an entry. A key of a sheet is an entry of its own. */
const keyOf = ({ path, location, kind }: Omit<Entry, 'written'>, ...keys: string[]): NotYet => ({
  path: [...path, ...keys],
  location: isSheet(kind) ? childPath(location, String(keys.at(-1))) : location,
});

const inWords = (x: unknown): string =>
  Array.isArray(x) ? 'a list' : isObject(x) ? 'an object' : x === '' ? 'empty' : String(x);

function check(raw: Readonly<Record<string, unknown>>): Checked {
  const findings: FileFinding[] = [];
  const entries = new Map<object, Entry>();

  const report = ({ path, location }: NotYet, message: string): void =>
    void findings.push({ rule: 'sheet-file', severity: 'error', message, location, path });

  /** The value without the parts that are wrong, or WRONG where nothing is left of it. `sheet` is
   *  the sheet that holds it. */
  const read = (value: unknown, shape: Shape, at: Where, sheet: Where): unknown => {
    if ('single' in shape) return read(value, isObject(value) ? shape.or : shape.single, at, sheet);
    const wrong = (takes: string, fix?: string): typeof WRONG => {
      report(at, fix ?? `${at.says} is ${inWords(value)}. It takes ${takes}.`);
      return WRONG;
    };
    if ('is' in shape) return shape.is(value) ? value : wrong(shape.takes, shape.fix?.(value));
    if ('list' in shape) {
      if (!Array.isArray(value)) return wrong('a list');
      return value
        .map((item: unknown, i) => {
          const says = `entry ${i + 1} of ${at.says}`;
          return read(item, shape.list, { ...at, path: [...at.path, i], says }, sheet);
        })
        .filter((item) => item !== WRONG);
    }
    if (!isObject(value)) return wrong('an object');
    if ('entry' in shape) return readEntry(value, shape.entry(value), at, sheet);
    // The names in a key of the sheet are entries of their own, such as a node in `imposed`.
    const own = at.path.length === sheet.path.length + 1;
    return Object.fromEntries(
      Object.entries(value).flatMap(([name, item]) => {
        const location = own ? childPath(sheet.location, name) : at.location;
        const here = { path: [...at.path, name], location, says: `${name} in ${at.says}` };
        if (shape.by && read(name, shape.by, here, sheet) === WRONG) return [];
        const right = read(item, shape.names, here, sheet);
        return right === WRONG ? [] : [[name, right]];
      }),
    );
  };

  /** The keys of an entry that are right, or WRONG where one that it needs is not. */
  const readEntry = (
    value: Record<string, unknown>,
    kind: EntryKind,
    at: Where,
    sheet: Where,
  ): unknown => {
    const { noun, keys } = kind;
    // Each copy of a sheet stands three steps further down: `sheets`, its index and `sheet`.
    if (isSheet(kind) && at.path.length / 3 > MAX_BLOCK_DEPTH) {
      report(at, `${at.says} is more than ${MAX_BLOCK_DEPTH} blocks deep. Remove it.`);
      return WRONG;
    }
    // An entry in a list of the sheet has a name of its own. Any other is a part of its entry.
    const i = at.path.length === sheet.path.length + 2 ? at.path.at(-1) : undefined;
    // The nearest sheet is enough to name an entry. The location has the whole way.
    const of = sheet.says && noun !== SHEET.noun ? ` of ${sheet.says}` : '';
    const name = [value.name, value.id].find((x) => typeof x === 'string' && x.trim() !== '');
    const where: Where =
      typeof i !== 'number'
        ? at
        : {
            path: at.path,
            location: childPath(sheet.location, String(name ?? at.path.at(-2))),
            says: `${noun} ${String(name ?? i + 1)}${of}`,
          };
    const right: [string, unknown][] = [];
    for (const [key, item] of Object.entries(value)) {
      // The sheet in a copy has the name of the copy.
      const says = key === 'sheet' ? where.says : `${key}${where.says && ` of ${where.says}`}`;
      const here = { ...keyOf({ ...where, kind }, key), says };
      if (!Object.hasOwn(keys, key)) {
        report(here, `${key} is not a key of ${where.says || 'a sheet'}.`);
        continue;
      }
      const left = read(item, keys[key], here, isSheet(kind) ? where : sheet);
      if (left !== WRONG) right.push([key, left]);
    }
    const out = Object.fromEntries(right);
    const missing = Object.keys(keys).filter((k) => keys[k].needed && !Object.hasOwn(out, k));
    for (const key of missing)
      if (!Object.hasOwn(value, key))
        report(where, `${where.says || 'The sheet'} needs the key ${key}.`);
    entries.set(out, { ...where, kind, written: value });
    // The rest of a sheet can be shown without a title. Any other entry says nothing any more.
    return missing.length && !isSheet(kind) ? WRONG : out;
  };

  const top: Where = { path: [], location: '', says: '' };
  return { sheet: readEntry(raw, SHEET, top, top) as FileSheet, findings, entries, report };
}

// ---------------------------------------------------------------------------------------------
// The lines
// ---------------------------------------------------------------------------------------------

/** A key that the calculation doesn't read yet. */
const LATER = Symbol('later');
/** A key that no calculation reads, or that is read together with other entries (`linesOfFile`). */
const APART = Symbol('apart');

/** What the lines say for a key: its name there, or what they hold for its value. */
type Row<V> = string | typeof LATER | typeof APART | ((value: V) => object | typeof LATER);
type KeyIn<T> = T extends unknown ? Named<T> : never;
type HeldIn<T, K> = T extends unknown ? (K extends keyof T ? T[K] : never) : never;
/** The rows for an entry, or for each form that it can take. */
type Rows<T> = { readonly [K in KeyIn<T>]?: Row<NonNullable<HeldIn<T, K>>> };

/** An expression as the calculation reads it, or LATER where it reads the voltage of a node. */
const said = (e: Expression): string | typeof LATER =>
  readsNodeVoltage(String(e)) ? LATER : withJoinedNames(String(e));

const inText =
  <K extends string>(key: K) =>
  (value: Expression): object | typeof LATER => {
    const expr = said(value);
    return expr === LATER ? LATER : { [key]: expr };
  };

/** The quantities of a transistor that the calculation can start from. */
const STATED: ReadonlySet<string> = new Set(['L', ...GIVENS_KEYS]);

const DESCRIBED = { label: APART, note: APART } as const;

const simplifications = (list: readonly FileSimplification[]): object | typeof LATER => {
  const lined = list.map((s) => {
    if (typeof s === 'string' || s.vds === undefined) return s;
    const vds = said(s.vds);
    return vds === LATER ? LATER : { ...s, vds };
  });
  return lined.includes(LATER) ? LATER : { simplifications: lined };
};

/**
 * How the lines write each key that they don't write as the file does. A key that is not here has the
 * same name and value in both. The table gets shorter as the calculation reads the keys of the file.
 */
const IN_LINES: {
  readonly param: Rows<FileParam>;
  readonly transistor: Rows<FileTransistor>;
  readonly element: Rows<FileElement>;
  readonly block: Rows<FileBlock>;
  readonly equation: Rows<FileEquation>;
  readonly check: Rows<FileCheck>;
  readonly sheet: Rows<FileSheet>;
} = {
  param: {
    // The designer states every value of the file, so none of them is assumed.
    owner: (role) => ({ role, class: 'independent' }),
    value: (value) => (typeof value === 'string' ? LATER : { value }),
    operatingRange: APART,
  },
  transistor: {
    ...DESCRIBED,
    ...Object.fromEntries(QUANTITIES.map((q) => [q, STATED.has(q) ? APART : LATER])),
    ...{ d: APART, g: APART, s: APART, b: APART, placed: APART },
    type: 'polarity',
    headroom: LATER,
    testbench: LATER,
    [BOTH_WAYS]: LATER,
    simplifications,
  },
  element: {
    ...DESCRIBED,
    value: (value) => (typeof value === 'number' ? { value } : inText('value')(value)),
    testbench: LATER,
  },
  block: {
    ...DESCRIBED,
    params: APART,
    placed: LATER,
    testbench: LATER,
    devices: LATER,
    simplifications,
  },
  equation: { label: APART, expr: inText('expr'), measures: LATER },
  check: {
    kind: (kind) => ({ kind: kind === 'critical' ? 'spec' : kind }),
    lhs: inText('lhs'),
    rhs: inText('rhs'),
  },
  sheet: {
    formatVersion: () => ({ formatVersion: FORMAT_VERSION }),
    params: APART,
    imposed: APART,
    required: APART,
    blocks: APART,
    transistors: APART,
    elements: APART,
    equations: APART,
    checks: APART,
    sheets: APART,
    metadata: APART,
    headroom: LATER,
    goal: LATER,
    provides: (names) => ({ provides: names.map(withJoinedNames) }),
    simplifications,
  },
};

/** The nodes of one placement, as far as the file names them. Undefined where it names none. */
function nodesOf(t: FileTransistor): DeviceNodes | undefined {
  const named = TERMINALS.filter((k) => t[k] !== undefined).map((k) => [k, t[k]]);
  return named.length ? (Object.fromEntries(named) as unknown as DeviceNodes) : undefined;
}

const isPlaced = (t: FileTransistor): t is FilePlaced => t.placed !== undefined;

function linesOfFile({
  sheet: file,
  entries,
  report,
}: Checked): Required<Pick<FileRead, 'lines' | 'notYet' | 'notInFile'>> {
  const notYet: NotYet[] = [];
  const notInFile: NotYet[] = [];
  const at = (entry: object): Entry => entries.get(entry) as Entry;
  const later = (entry: object, ...keys: string[]): void =>
    void notYet.push(keyOf(at(entry), ...keys));

  /** One entry in the keys of the lines, or none where a key that it needs is not read yet. */
  const line = <L, T extends object = object>(entry: T, rows: Rows<T>): L[] => {
    const out: Record<string, unknown> = {};
    let whole = true;
    for (const [key, value] of Object.entries(entry)) {
      const row = (rows as Readonly<Record<string, Row<unknown> | undefined>>)[key] ?? key;
      // A mark that is false says the same as no mark.
      if (row === APART || value === false) continue;
      const as = typeof row === 'function' ? row(value) : row;
      if (as === LATER) {
        later(entry, key);
        if (at(entry).kind.keys[key].needed) whole = false;
      } else Object.assign(out, typeof as === 'string' ? { [as]: value } : as);
    }
    return whole ? [out as L] : [];
  };

  /** The expressions of a key that holds several by name. */
  const expressions = (entry: object, key: string, held: object = {}): [string, string][] =>
    Object.entries(held).flatMap(([name, value]: [string, Expression]): [string, string][] => {
      const expr = said(value);
      if (expr !== LATER) return [[name, expr]];
      later(entry, key, name);
      return [];
    });

  const valueLine = (p: FileParam): SheetVar => {
    // A choice without a value is open, and a spec without one waits for the sheet around this one.
    // A value that is there and wrong is a finding.
    if (!Object.hasOwn(at(p).written, 'value')) later(p, 'value');
    const [stated] = line<Partial<SheetVar>, FileParam>(p, IN_LINES.param);
    return { value: NaN, ...stated } as SheetVar;
  };

  const axisOf = (p: FileParam): SheetAxis[] => {
    if (p.owner !== 'spec' || !p.operatingRange) return [];
    const { min = p.value, max = p.value } = p.operatingRange;
    if (min === undefined || max === undefined) return [];
    const lo = said(min);
    const hi = said(max);
    if (lo !== LATER && hi !== LATER) return [{ param: p.name, lo, hi }];
    later(p, 'operatingRange');
    return [];
  };

  /** Each transistor that states its sizes, with the second placements of it. */
  const sizedOf = (all: readonly FileTransistor[]): [FileSized, FilePlaced[]][] => {
    const sized = all.flatMap((t): [FileSized, FilePlaced[]][] => (isPlaced(t) ? [] : [[t, []]]));
    for (const t of all.filter(isPlaced)) {
      const first = sized.find(([{ name }]) => name === t.placed);
      if (!first)
        report(
          keyOf(at(t), 'placed'),
          `${at(t).says} takes the sizes of ${t.placed}, which is not a transistor with sizes.`,
        );
      else if (first[0].type !== t.type)
        report(
          keyOf(at(t), 'type'),
          `${at(t).says} is of type ${t.type}, and ${t.placed} of type ${first[0].type}. Give both one type.`,
        );
      else first[1].push(t);
    }
    return sized;
  };

  const transistorLine = (
    t: FileSized,
    seconds: readonly FilePlaced[],
    index: number,
  ): TransistorLine => {
    for (const second of seconds) line<unknown, FileTransistor>(second, IN_LINES.transistor);
    const placements = [t, ...seconds].map(nodesOf);
    const nodes = seconds.length ? placements.map((n) => n ?? ({} as DeviceNodes)) : placements[0];
    const stated = Object.fromEntries(Object.entries(t).filter(([k]) => STATED.has(k)));
    const states = Object.entries(stated).flatMap(([k, value]): [string, Statement][] => {
      const expr = said(value as Expression);
      if (expr !== LATER) return [[k, { expr, written: expr }]];
      later(t, k);
      return [];
    });
    const [rest] = line<TransistorLine, FileTransistor>(t, IN_LINES.transistor);
    return {
      ...rest,
      at: index,
      ...(nodes ? { nodes } : {}),
      ...(wiredDiode(nodes) ? { diode: true } : {}),
      states: Object.fromEntries(states),
      entries: [],
    };
  };

  /** The voltage of each node that the sheet states. The lines hold them in one list. */
  const levelsOf = (sheet: FileSheet): [string, string][] => {
    const levels = new Map(expressions(sheet, 'imposed', sheet.imposed));
    for (const [side, expr] of expressions(sheet, 'required', sheet.required)) {
      const node = nodeOfVoltage(side);
      if (node === undefined) later(sheet, 'required', side);
      else if (levels.has(node))
        report(
          keyOf(at(sheet), 'required', side),
          `The voltage of node ${node} is stated twice. Keep one of the two.`,
        );
      else levels.set(node, expr);
    }
    return [...levels];
  };

  /** The lines of each copy that a block of the sheet uses, by the name that the block gives. */
  const copiesOf = (sheet: FileSheet): Map<string, LinedSheet> => {
    const { written } = at(sheet);
    // A block that is left out for a mistake of its own still uses its sheet.
    const used = Array.isArray(written.blocks) ? written.blocks : [];
    const copies = new Map<string, LinedSheet>();
    for (const copy of sheet.sheets ?? []) {
      const { name } = copy;
      if (copies.has(name)) report(at(copy), `Sheet ${name} is there twice. Keep one of the two.`);
      else if (!used.some((b) => isObject(b) && b.ref === name))
        report(at(copy), `No block uses sheet ${name}. Remove it.`);
      else copies.set(name, sheetLines(copy.sheet));
    }
    return copies;
  };

  const sheetLines = (sheet: FileSheet): LinedSheet => {
    const { params = [], equations = [], checks = [], blocks = [], elements = [] } = sheet;
    const [rest] = line<LinedSheet, FileSheet>(sheet, IN_LINES.sheet);
    const levels = levelsOf(sheet);
    const axes = params.flatMap(axisOf);
    const parts = elements.flatMap((e): SheetElement[] => {
      if (e.kind !== 'unsupported') return line(e, IN_LINES.element);
      later(e, 'kind');
      return [];
    });
    const copies = copiesOf(sheet);
    const lined = blocks.map((b, i): LinedBlock => {
      const [rest] = line<LinedBlock, FileBlock>(b, IN_LINES.block);
      const passed = b.params && Object.fromEntries(expressions(b, 'params', b.params));
      const doc = b.ref === undefined ? undefined : copies.get(b.ref);
      if (b.ref !== undefined && !doc) notInFile.push(keyOf(at(b), 'ref'));
      return { ...rest, at: i, ...(passed ? { params: passed } : {}), ...(doc ? { doc } : {}) };
    });
    const transistors = sizedOf(sheet.transistors ?? []).map(([t, seconds], i) =>
      transistorLine(t, seconds, blocks.length + i),
    );
    const circuit =
      levels.length + elements.length + (sheet.ports ?? []).length > 0 ||
      transistors.some((t) => t.nodes) ||
      blocks.some((b) => b.ports);
    return {
      ...rest,
      title: sheet.title ?? '',
      ...(circuit ? {} : { nodes: 'none' }),
      params: params.map(valueLine),
      equations: equations.flatMap((e) => line<SheetEquation, FileEquation>(e, IN_LINES.equation)),
      checks: checks.flatMap((c) => line<SheetCheck, FileCheck>(c, IN_LINES.check)),
      ...(levels.length ? { levels: Object.fromEntries(levels) } : {}),
      ...(parts.length ? { elements: parts } : {}),
      ...(axes.length ? { operatingAxes: axes } : {}),
      transistors,
      blocks: lined,
    };
  };

  return { lines: sheetLines(file), notYet, notInFile };
}

// ---------------------------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------------------------

const refused = (message: string, path: EntryPath = []): FileRead => ({
  findings: [
    { rule: 'sheet-file', severity: 'error', message, location: String(path[0] ?? ''), path },
  ],
  notYet: [],
  notInFile: [],
});

/** Reads a sheet that is already data, such as a file that a script has parsed. */
export function readSheet(raw: unknown): FileRead {
  if (!isObject(raw)) return refused('The file is not a sheet. Load a sheet file.');
  if (raw.formatVersion !== FILE_VERSION)
    return refused(`The sheet is not in format version ${FILE_VERSION}.`, ['formatVersion']);
  const checked = check(raw);
  const { findings } = checked;
  return { file: raw as unknown as FileSheet, ...linesOfFile(checked), findings };
}

/** Reads the text of a sheet file. */
export function readText(source: string): FileRead {
  const parsed = parseText(source);
  if ('problem' in parsed)
    return refused(`${parsed.problem} See line ${parsed.at.line} of the file.`);
  const { findings, ...sheet } = readSheet(parsed.value);
  const twice = parsed.twice.flatMap((path) => {
    const key = String(path.at(-1));
    return refused(`The key ${key} is written twice. Keep one of the two.`, path).findings;
  });
  return { ...sheet, findings: [...findings, ...twice] };
}

/** The place in the text of a finding, or of an entry that is not calculated yet. */
export function placeOf(source: string, { path }: NotYet): TextPlace {
  const parsed = parseText(source);
  return 'problem' in parsed ? parsed.at : parsed.placeOf(path);
}
