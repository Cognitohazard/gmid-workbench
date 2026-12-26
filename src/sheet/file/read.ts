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

import { readsNode } from '../../expr';
import { fingerFaults, type FingerFault } from '../fingers';
import { andList } from '../../units';
import { FINGERS } from '../../namespace';
import type { QAWarning } from '../../types';
import { countStatements } from '../count';
import { setBy } from '../setters';
import { statesWiring, wireOk } from '../flat';
import { differenceText } from '../sources';
import {
  isDrainOnSource,
  wiredDiode,
  type LeftOut,
  type LineEntry,
  type LinedBlock,
  type LinedSheet,
  type LinedVar,
  type Statement,
  type TransistorLine,
  type UnsupportedPart,
  FINGER,
} from '../lines';
import {
  FORMAT_VERSION,
  GIVENS_KEYS,
  GROUND,
  MAX_BLOCK_DEPTH,
  PATH_SEP,
  SOURCE_CHECK_ID,
  TERMINALS,
  childPath,
  isObject,
  joinProvide,
  sameStructure,
  type DeviceNodes,
  type SheetAxis,
  type SheetCheck,
  type SheetElement,
  type SheetEquation,
} from '../types';
import {
  BOTH_WAYS,
  FILE_VERSION,
  FIND,
  QUANTITIES,
  SHEET,
  type EntryKind,
  type Expression,
  type FileBlock,
  type FileCheck,
  type FileCheckKind,
  type FileElement,
  type FileEquation,
  type FileHeadroom,
  type FileParam,
  type FilePlaced,
  type FileSheet,
  type FileSimplification,
  type FileSized,
  type FileTransistor,
  type Named,
  type Shape,
} from './form';
import { sizesOf, withCopies } from './copies';
import { LISTS_OF, at as valueAt, listOf, refOf, type Lists } from './entries';
import { fieldWords } from './fields';
import { withJoinedNames, withReads } from './names';
import { parseText, type EntryPath, type TextPlace } from './text';

/** One thing that is wrong with a file. `location` is the name of the entry. */
export interface FileFinding extends QAWarning {
  readonly location: string;
  /** The way to the entry, or to the key of it, that is wrong. */
  readonly path: EntryPath;
}

/** An entry of a file, or a key of one. */
type Place = Pick<FileFinding, 'location' | 'path'>;

/** Something that the file states and that the calculation doesn't read yet, with a message that says
 *  so. A sheet with one of them can't be calculated. */
export type NotYet = Pick<FileFinding, 'location' | 'path' | 'message'>;

export interface FileRead {
  /** The file as it is written, with everything that it holds. Absent for a text that can't be read
   *  and for a file that is not a sheet of this format. */
  readonly file?: FileSheet;
  /** What the calculation reads, with the lines of each block whose sheet is in the file. A part that a
   *  finding names is left out. One that `notYet` names is there only where the count of the statements
   *  reads it. So with one of the two, the lines are not yet the design of the file. The lines are not to be
   *  changed. For another design, change the file and read it again. */
  readonly lines?: LinedSheet;
  readonly findings: readonly FileFinding[];
  readonly notYet: readonly NotYet[];
  /** The `ref` of each block whose sheet is not in the file, so that it can be filled in. */
  readonly notInFile: readonly Place[];
}

// ---------------------------------------------------------------------------------------------
// The check of each key
// ---------------------------------------------------------------------------------------------

/** Where a value stands: the way to it, the name of its entry, and its own name in a sentence. */
interface Where extends Place {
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
  readonly entries: Map<object, Entry>;
  readonly report: (at: Place, message: string) => void;
}

const WRONG = Symbol('wrong');

const isSheet = (kind: EntryKind): boolean => kind === SHEET;

/** The place of a key of an entry. A key of a sheet is an entry of its own. */
const keyOf = ({ path, location, kind }: Omit<Entry, 'written'>, ...keys: string[]): Place => ({
  path: [...path, ...keys],
  location: isSheet(kind) ? childPath(location, String(keys.at(-1))) : location,
});

const inWords = (x: unknown): string =>
  Array.isArray(x) ? 'a list' : isObject(x) ? 'an object' : x === '' ? 'empty' : String(x);

function check(raw: Readonly<Record<string, unknown>>): Checked {
  const findings: FileFinding[] = [];
  const entries = new Map<object, Entry>();

  const report = ({ path, location }: Place, message: string): void =>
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
    if (isSheet(kind)) leaveOutSecond(out, where);
    // The rest of a sheet can be shown without a title. Any other entry says nothing any more.
    return missing.length && !isSheet(kind) ? WRONG : out;
  };

  /** Leaves out each part of a sheet that has the name of an earlier one, because an expression can't
   *  tell the two apart. */
  const leaveOutSecond = (sheet: Record<string, unknown>, { says }: Where): void => {
    const first = new Map<string, string>();
    for (const list of LISTS_OF.part) {
      const parts = sheet[list] as readonly { readonly name: string }[] | undefined;
      if (!parts) continue;
      sheet[list] = parts.filter((part) => {
        const at = entries.get(part) as Entry;
        const place = `${Number(at.path.at(-1)) + 1} of ${list}`;
        const earlier = first.get(part.name);
        if (earlier === undefined) {
          first.set(part.name, place);
          return true;
        }
        const both = `Entry ${earlier} and entry ${place}${says && ` in ${says}`}`;
        report(at, `${both} both have the name ${part.name}. Rename one.`);
        return false;
      });
    }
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

/** An expression as the lines write it. */
const said = (e: Expression): string => withJoinedNames(String(e));

const lineKind = (kind: FileCheckKind): Pick<SheetCheck, 'kind'> => ({
  kind: kind === 'critical' ? 'spec' : kind,
});

const inText =
  <K extends string>(key: K) =>
  (value: Expression): object => ({ [key]: said(value) });

const headroom = ({ min, kind }: FileHeadroom): object => ({
  headroom: { min: said(min), ...lineKind(kind) },
});

const fingerWidth = (width: Expression): object => ({
  [FINGER]: typeof width === 'number' ? width : said(width),
});

/** The quantities of a transistor that the calculation can start from. */
const STATED: ReadonlySet<string> = new Set(['L', FINGERS, ...GIVENS_KEYS]);

const DESCRIBED = { label: APART, note: APART } as const;

/** A simplification that types no drain voltage is its name alone. */
const simplifications = (list: readonly FileSimplification[]): object => ({
  simplifications: list.map((s) =>
    typeof s === 'string' ? s : s.vds === undefined ? s.name : { ...s, vds: said(s.vds) },
  ),
});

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
    value: (value) => {
      if (value === FIND) return {};
      return typeof value === 'string' ? { expr: said(value) } : { value };
    },
    // A sweep runs between `min` and `max`. The search and the feasible range read `range`.
    range: (range) => ({ range, ...range }),
    operatingRange: APART,
  },
  transistor: {
    ...DESCRIBED,
    ...Object.fromEntries(QUANTITIES.map((q) => [q, APART])),
    ...{ d: APART, g: APART, s: APART, b: APART, placed: APART },
    type: 'polarity',
    Wf: fingerWidth,
    headroom,
    testbench: APART,
    [BOTH_WAYS]: LATER,
    simplifications,
  },
  element: {
    ...DESCRIBED,
    value: (value) => (typeof value === 'number' ? { value } : inText('value')(value)),
    testbench: APART,
  },
  block: {
    ...DESCRIBED,
    params: APART,
    testbench: APART,
    devices: APART,
    simplifications,
  },
  equation: { label: APART, expr: inText('expr'), measures: LATER },
  check: {
    kind: lineKind,
    lhs: inText('lhs'),
    rhs: inText('rhs'),
    sigmas: LATER,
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
    Wf: fingerWidth,
    headroom,
    sigmas: LATER,
    goal: APART,
    found: APART,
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

/** Whether an expression reads the voltages of nodes in `ports` and nothing else. */
function isAtPorts(expr: string, ports: readonly string[]): boolean {
  const inside: boolean[] = [];
  withReads(expr, (name, of) => {
    inside.push(of !== 'node' || !(name === GROUND || ports.includes(name)));
    return name;
  });
  return inside.length > 0 && !inside.includes(true);
}

/**
 * A sheet as a part of the sheet that uses it as a block. The marked parts of its test bench are not
 * there, and neither is an equation or a requirement that reads them. A value that reads them is open,
 * so that the sheet around it can set it. That sheet also states the voltages of the ports, and what
 * holds for the design as a whole. A port keeps the mark `find`, for where that sheet leaves it open.
 */
export function inParent(file: FileSheet): FileSheet {
  const { feedback: _, goal: __, sigmas: ___, found: ____, ...rest } = file;
  const { ports = [], imposed = {}, required = {}, elements, transistors, blocks } = rest;
  const parts = [...(elements ?? []), ...(transistors ?? []), ...(blocks ?? [])];
  const bench = new Set(parts.filter((part) => part.testbench).map((part) => part.name));
  const stays = (part: { testbench?: boolean }): boolean => !part.testbench;

  let equations = rest.equations ?? [];
  /** The equations that aren't there. Another one can read them. */
  const without = new Set<string>();
  /** Whether each of the expressions says the same without the test bench. */
  const isInside = (...expressions: (Expression | undefined)[]): boolean => {
    let isOutside = false;
    for (const e of expressions)
      withReads(String(e ?? ''), (name, of) => {
        isOutside ||= of === 'part' ? bench.has(name) : of === 'value' && without.has(name);
        return name;
      });
    return !isOutside;
  };
  for (let before = -1; before !== equations.length;) {
    before = equations.length;
    equations = equations.filter((e) => isInside(e.expr) || !without.add(e.name));
  }
  const only = (all: Readonly<Record<string, Expression>>, isIn: (left: string) => boolean) =>
    Object.fromEntries(
      Object.entries(all).filter(([left, value]) => isIn(left) && isInside(left, value)),
    );
  return {
    ...rest,
    params: rest.params?.map((p) => {
      if (isInside(p.value)) return p;
      const { value: _value, ...open } = p;
      return open;
    }),
    imposed: only(imposed, (node) => !ports.includes(node) || imposed[node] === FIND),
    required: only(required, (left) => !isAtPorts(left, ports)),
    equations,
    checks: rest.checks?.filter((c) => isInside(c.lhs, c.rhs)),
    elements: elements?.filter(stays) ?? [],
    transistors: transistors?.filter(stays) ?? [],
    blocks: blocks?.filter(stays) ?? [],
  };
}

/** What every ideal current source needs: at least 0 V from the node that its current leaves to the node
 *  where the current arrives. */
function sourceCheck({ name, between: [from, to] }: SheetElement): SheetCheck {
  const lhs = differenceText(from, to);
  const id = SOURCE_CHECK_ID + name;
  return { id, kind: 'physical', lhs, op: '>=', rhs: '0', unit: 'V', currentSource: name };
}

type PartList = (typeof LISTS_OF.part)[number];

/** A part whose entry has a mistake, on the nodes that the entry names. `where` stands in for the name of
 *  one that has none. */
function partLeftOut(
  list: PartList,
  where: string,
  entry: unknown,
  name?: string,
): UnsupportedPart {
  const written = isObject(entry) ? entry : {};
  const on =
    list === 'transistors'
      ? Object.fromEntries(TERMINALS.map((k) => [k, written[k]]))
      : list === 'blocks'
        ? (written.ports ?? {})
        : (written.between ?? written.nodes);
  const ends = Object.entries(isObject(on) || Array.isArray(on) ? on : { '': on });
  const isNode = (at: [string, unknown]): at is [string, string] => wireOk(at[1]);
  const nodes = Object.fromEntries(ends.filter(isNode));
  // A port of a block can be on no node.
  const isWhole =
    isObject(entry) &&
    ends.every((at) => isNode(at) || (list === 'blocks' && at[1] === null)) &&
    (list !== 'elements' || ends.length > 1);
  const component = written.kind === 'C' ? 'capacitor' : 'component';
  const kinds = { transistors: 'transistor', elements: component, blocks: 'block' } as const;
  return {
    ...{ name: name ?? where, nodes, leftOut: kinds[list] },
    ...(name === undefined ? { unnamed: true } : {}),
    ...(isWhole ? {} : { anywhere: true }),
  };
}

function linesOfFile(
  { sheet: file, entries, report }: Checked,
  isBlock = false,
): Required<Pick<FileRead, 'lines' | 'notYet' | 'notInFile'>> {
  const notYet: NotYet[] = [];
  const notInFile: Place[] = [];
  const at = (entry: object): Entry => entries.get(entry) as Entry;
  const later = (entry: object, ...keys: string[]): void => {
    const of = at(entry).says;
    const message = `The tool does not calculate with ${keys.join(' ')}${of && ` of ${of}`} yet.`;
    notYet.push({ ...keyOf(at(entry), ...keys), message });
  };

  /** One entry in the keys of the lines, or none where a key that it needs can't be in them. */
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

  /** A requirement. One whose tolerance is wrong has no outcome. */
  const checkLine = (c: FileCheck): SheetCheck[] => {
    const isWrong = c.tolPct === undefined && Object.hasOwn(at(c).written, 'tolPct');
    return line<SheetCheck, FileCheck>(c, IN_LINES.check).map((x) =>
      isWrong ? { ...x, tolPct: NaN } : x,
    );
  };

  /** The expressions of a key that holds several by name. */
  const expressions = (held: object = {}): [string, string][] =>
    Object.entries(held).map(([name, value]: [string, Expression]) => [name, said(value)]);

  /** What stands in place of a value. One that is there and wrong is a finding, and not open. */
  const openAs = (p: FileParam): LinedVar['open'] => {
    if (p.value === FIND) return 'find';
    return Object.hasOwn(at(p).written, 'value') ? undefined : 'empty';
  };
  const valueLine = (p: FileParam, words: string | undefined): LinedVar => {
    const [stated] = line<Partial<LinedVar>, FileParam>(p, IN_LINES.param);
    const open = openAs(p);
    return {
      value: NaN,
      ...(words === undefined ? {} : { label: words }),
      ...stated,
      ...(open ? { open } : {}),
    } as LinedVar;
  };

  const axisOf = (p: FileParam): SheetAxis[] => {
    if (p.owner !== 'spec' || !p.operatingRange) return [];
    const { min = p.value, max = p.value } = p.operatingRange;
    if (min === undefined || max === undefined) return [];
    return [{ param: p.name, lo: said(min), hi: said(max) }];
  };

  /** The transistor that states the sizes of a second placement, or undefined with a finding. */
  const firstOf = (t: FilePlaced, all: readonly FileTransistor[]): FileSized | undefined => {
    const first = all.find((x): x is FileSized => !isPlaced(x) && x.name === t.placed);
    if (!first)
      report(
        keyOf(at(t), 'placed'),
        `${at(t).says} takes the sizes of ${t.placed}, which is not a transistor with sizes.`,
      );
    else if (first.type !== t.type)
      report(
        keyOf(at(t), 'type'),
        `${at(t).says} is of type ${t.type}, and ${t.placed} of type ${first.type}. Give both one type.`,
      );
    else return first;
    return undefined;
  };

  /** The blocks of a sheet without a second copy of something that is no block with a sheet. */
  const blocksOf = (all: readonly FileBlock[]): FileBlock[] =>
    all.filter((b) => {
      const isThere =
        b.placed === undefined ||
        all.some(({ name, placed }) => name === b.placed && placed === undefined);
      if (!isThere)
        report(
          keyOf(at(b), 'placed'),
          `${at(b).says} takes the sizes of ${b.placed}, which is not a block with a sheet.`,
        );
      return isThere;
    });

  /** The lines of the transistors of a sheet, each second placement with a line of its own. */
  const transistorLines = (all: readonly FileTransistor[], start: number): TransistorLine[] => {
    const sized = new Map(all.flatMap((t) => (isPlaced(t) ? [] : [[t, sizedLine(t)] as const])));
    return all.flatMap((t, i): TransistorLine[] => {
      if (!isPlaced(t)) return [onNodes(t, t, sized.get(t)!, start + i)];
      line(t, IN_LINES.transistor);
      const first = firstOf(t, all);
      if (!first) return [];
      return [onNodes(t, first, { ...sized.get(first)!, ...sizesOf(first.name) }, start + i)];
    });
  };

  /** What a transistor with sizes says about itself, wherever it stands. */
  const sizedLine = (t: FileSized): TransistorLine => {
    const states = QUANTITIES.filter((q) => t[q] !== undefined).map((q): [string, Statement] => {
      const value = t[q] as Expression;
      if (!STATED.has(q)) later(t, q);
      return [q, { expr: said(value), written: said(value) }];
    });
    const [rest] = line<TransistorLine, FileTransistor>(t, IN_LINES.transistor);
    return { ...rest, states: withWidth(t.name, Object.fromEntries(states)), entries: [] };
  };

  /** The statements of a transistor with its width in place of its number of fingers, which gives the
   *  width (fingersIn). One that states both has one statement too many, so it keeps both. */
  const withWidth = (name: string, all: Record<string, Statement>): Record<string, Statement> => {
    const { [FINGERS]: fingers, ...states } = all;
    if (!fingers || states.W) return all;
    const width = `(${fingers.written})*${joinProvide(name, FINGER)}`;
    return { ...states, W: { expr: width, written: width, key: FINGERS } };
  };

  /** A line at the nodes of `t`, which has the sizes of `first`. */
  const onNodes = (
    t: FileTransistor,
    { region, W }: FileSized,
    says: TransistorLine,
    index: number,
  ): TransistorLine => {
    const nodes = nodesOf(t);
    // The current of such a transistor is zero, and only its nodes give the voltage at its gate.
    const isCapacitor = region === 'none' && W !== undefined && isDrainOnSource(nodes);
    return {
      ...says,
      name: t.name,
      at: index,
      ...(nodes ? { nodes } : {}),
      ...(wiredDiode(nodes) ? { diode: true } : {}),
      ...(isCapacitor ? { capacitor: true } : {}),
    };
  };

  /** The sheet of a block with the tables that the block gives in it. Its entry takes the place of what a
   *  block further in names. */
  const withDevices = (b: FileBlock, doc: LinedSheet): LinedSheet =>
    Object.entries(b.devices ?? {}).reduce((sheet, [way, device]) => {
      const place = keyOf(at(b), 'devices', way);
      const first = firstPlaced(sheet, way.split(PATH_SEP));
      if (first?.join(PATH_SEP) === way) return onDevice(sheet, first, device);
      const has = first && `has the table of ${first.join(PATH_SEP)}. Give it there.`;
      const { says } = at(b);
      report(place, has ? `${way} of ${says} ${has}` : `${says} has no transistor ${way}.`);
      return sheet;
    }, doc);

  /** The parts of a sheet that are not in its lines because their entries have a mistake. `held` has the
   *  entries that are there. The sheet around a block does not see its test bench. */
  const partsLeftOut = (
    whole: FileSheet,
    held: Readonly<Record<PartList, readonly { readonly name: string }[]>>,
    isBlock: boolean,
  ): UnsupportedPart[] =>
    LISTS_OF.part.flatMap((list) => {
      const written = at(whole).written[list];
      const isHeld = new Set(held[list].map((part) => at(part).path.at(-1)));
      const names = new Set(held[list].map(({ name }) => name));
      if (written !== undefined && !Array.isArray(written))
        return [partLeftOut(list, list, written)];
      return (written ?? []).flatMap((entry: unknown, i) => {
        const { name, testbench } = isObject(entry) ? entry : {};
        if (isHeld.has(i) || (isBlock && testbench === true)) return [];
        const isOwn = typeof name === 'string' && name.trim() !== '' && !names.has(name);
        return [partLeftOut(list, `entry ${i + 1} of ${list}`, entry, isOwn ? name : undefined)];
      });
    });

  /** What the design must reach, as the lines write both sides. */
  const requiredOf = (sheet: FileSheet): [string, string][] =>
    Object.entries(sheet.required ?? {}).map(([left, right]) => [said(left), said(right)]);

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
      else copies.set(name, sheetLines(copy.sheet, true));
    }
    return copies;
  };

  const sheetLines = (whole: FileSheet, isBlock = false): LinedSheet => {
    const sheet = isBlock ? inParent(whole) : whole;
    entries.set(sheet, at(whole));
    sheet.params?.forEach((p, i) => {
      const of = at(whole.params![i]);
      entries.set(p, p === whole.params![i] ? of : { ...of, written: { ...p } });
    });
    const { params = [], equations = [], checks = [], elements = [] } = sheet;
    const blocks = blocksOf(sheet.blocks ?? []);
    const [rest] = line<LinedSheet, FileSheet>(sheet, IN_LINES.sheet);
    const [toFind, held] = [true, false].map((isMarked) =>
      Object.entries(sheet.imposed ?? {}).filter(([, value]) => (value === FIND) === isMarked),
    );
    const levels = expressions(Object.fromEntries(held));
    const required = requiredOf(sheet);
    const axes = params.flatMap(axisOf);
    const parts = elements.flatMap((e): SheetElement[] =>
      e.kind === 'unsupported' ? [] : line(e, IN_LINES.element),
    );
    const testbench = elements.flatMap((e) => (e.testbench ? [e.name] : []));
    const words = fieldWords(sheet);
    const copies = copiesOf(sheet);
    for (const b of whole.blocks ?? [])
      if (b.ref !== undefined && !copies.has(b.ref)) notInFile.push(keyOf(at(b), 'ref'));
    const lined = blocks.map((b, i): LinedBlock => {
      const [rest] = line<LinedBlock, FileBlock>(b, IN_LINES.block);
      const passed = b.params && Object.fromEntries(expressions(b.params));
      const own = b.ref === undefined ? undefined : copies.get(b.ref);
      const doc = own && withDevices(b, own);
      return {
        ...rest,
        at: i,
        ...(passed ? { params: passed } : {}),
        // A circuit without ports needs no entry for them.
        ...(doc && !rest.ports && statesWiring(doc) ? { ports: {} } : {}),
        ...(doc ? { doc } : {}),
      };
    });
    const transistors = transistorLines(sheet.transistors ?? [], blocks.length);
    const lines = new Set(transistors.map(({ name }) => name));
    const inLines = {
      ...{ elements, blocks },
      transistors: (sheet.transistors ?? []).filter(({ name }) => lines.has(name)),
    };
    const unsupported = [
      ...elements.flatMap((e): UnsupportedPart[] =>
        e.kind === 'unsupported' ? [{ name: e.name, nodes: e.nodes, model: e.model }] : [],
      ),
      ...partsLeftOut(whole, inLines, isBlock),
    ];
    const circuit =
      toFind.length +
        levels.length +
        required.flat().filter(readsNode).length +
        elements.length +
        (sheet.ports ?? []).length >
        0 ||
      unsupported.some(({ nodes }) => Object.keys(nodes).length) ||
      transistors.some((t) => t.nodes) ||
      lined.some((b) => b.ports);
    const sizes = isBlock ? sizesIn({ transistors, blocks: lined }) : [];
    return {
      ...rest,
      fromFile: true,
      title: sheet.title ?? '',
      ...(sizes.length ? { provides: [...new Set([...(rest.provides ?? []), ...sizes])] } : {}),
      ...(circuit ? {} : { nodes: 'none' }),
      params: params.map((p) => valueLine(p, words.get(p.name))),
      equations: equations.flatMap((e) => line<SheetEquation, FileEquation>(e, IN_LINES.equation)),
      checks: [
        ...checks.flatMap(checkLine),
        ...parts.flatMap((e) => (e.kind === 'I' ? [sourceCheck(e)] : [])),
      ],
      ...(levels.length ? { levels: Object.fromEntries(levels) } : {}),
      ...(toFind.length ? { toFind: toFind.map(([node]) => node) } : {}),
      ...(required.length ? { required: Object.fromEntries(required) } : {}),
      ...(parts.length ? { elements: parts } : {}),
      ...(unsupported.length ? { unsupported } : {}),
      ...(testbench.length ? { testbench } : {}),
      ...(axes.length ? { operatingAxes: axes } : {}),
      transistors,
      blocks: lined,
    };
  };

  const lines = sheetLines(file, isBlock);
  if (isBlock) return { lines, notYet, notInFile };
  // Before the count, which would plan the sheet by itself.
  const whole = withSharedPlan(withCopies(lines));
  // Two blocks can have one sheet, and the finger widths of a loop have one fault.
  const told = new Set<string>();
  const { written } = at(file);
  for (const fault of fingerFaults(whole)) {
    const path = pathOf(written as unknown as FileSheet, fault.at);
    const id = fault.loop ? [...fault.loop].sort().join() : String(path);
    // The count names a choice without a value, and the structure a name that is declared twice.
    if (fault.why === 'open' || fault.why === 'twice' || !path || told.has(id)) continue;
    told.add(id);
    const entry = [...entries.values()].find((e) => String(e.path) === String(path.slice(0, -1)));
    const place = keyOf(entry ?? at(file), String(path.at(-1)));
    const message = fingerMessage(fault, String(valueAt(written, path)));
    if (fault.why === 'find') notYet.push({ ...place, message });
    else report(place, message);
  }
  const goal = file.goal as { min?: Expression; max?: Expression } | undefined;
  const searched = searchedLength(whole);
  if (goal && !isFollowed(whole, goal.min ?? goal.max, searched)) later(file, 'goal');
  if (searched === undefined) return { lines: whole, notYet, notInFile };
  const { for: inputs = '', values = {} } = file.found ?? {};
  const found = Object.hasOwn(values, searched) && { value: values[searched], for: inputs };
  const params = whole.params.map((p): LinedVar => {
    if (p.name !== searched) return p;
    const { open: _, ...rest } = p;
    const prefer = goal?.max === searched ? 'max' : 'min';
    return { ...rest, prefer, ...(found ? { found } : {}) };
  });
  return { lines: { ...whole, params }, notYet, notInFile };
}

/** Whether a goal on `expr` is one that the calculation follows. It is where it names the length that the
 *  search finds. On another length it is where nothing can move that length: it is typed, or no length is
 *  searched for. */
const isFollowed = (sheet: LinedSheet, expr: Expression | undefined, searched?: string): boolean =>
  setBy(sheet, 'L').has(String(expr)) &&
  sheet.params.some(
    ({ name, value }) =>
      name === expr && (searched === undefined || name === searched || Number.isFinite(value)),
  );

/** The length that the search from the requirements finds: the only value that is marked with `find` and
 *  that no statement gives, while nothing is missing or one too many. */
function searchedLength(sheet: LinedSheet): string | undefined {
  if (!sheet.params.some((p) => p.open === 'find')) return undefined;
  const { lengths, choices, left, oneTerminal, tooMany } = countStatements(sheet);
  const others = [...left, ...oneTerminal, ...tooMany];
  return choices === 1 && !others.length ? lengths[0] : undefined;
}

/** What is wrong with a finger width that has no number. `said` is what the file says for it. */
function fingerMessage({ of, why, loop = [] }: FingerFault, said: string): string {
  const width = `The finger width of ${of || 'the sheet'}`;
  switch (why) {
    case 'find':
      return `${width} can't be found yet. Type one.`;
    case 'unknown':
      return `${width} reads ${said}, and the sheet does not define it.`;
    case 'loop':
      return loop.length > 1
        ? `${andList(loop)} take their finger width from each other. Type one of them.`
        : `${width} is taken from itself. Type one.`;
    default:
      return (
        `${width} selects a table, so it can't depend on a ${why}. ` +
        `Type a number, or read a choice or the finger width of another transistor.`
      );
  }
}

/** The path to a transistor or a block of a sheet, with the first placement of each part in place of a
 *  second one. Undefined where the sheet has nothing there. */
function firstPlaced(
  { transistors, blocks }: LinedSheet,
  [name, ...rest]: readonly string[],
): string[] | undefined {
  const parts = rest.length ? blocks : [...transistors, ...blocks];
  const part = parts.find((p) => p.name === name);
  const first = part?.placed ?? part?.name;
  if (first === undefined || !rest.length) return first === undefined ? undefined : [first];
  const doc = blocks.find((b) => b.name === first)?.doc;
  const inside = doc && firstPlaced(doc, rest);
  return inside && [first, ...inside];
}

/** The sheet with a table for the transistor or the block at a path of first placements. A transistor in
 *  the block that names a table keeps it. */
function onDevice(
  sheet: LinedSheet,
  [name, ...rest]: readonly string[],
  device: string,
): LinedSheet {
  const { transistors, blocks } = sheet;
  return {
    ...sheet,
    transistors: transistors.map((t) =>
      !rest.length && (t.placed ?? t.name) === name ? { ...t, device } : t,
    ),
    blocks: blocks.map((b) => {
      if (b.name !== name) return b;
      return rest.length ? { ...b, doc: onDevice(b.doc!, rest, device) } : { ...b, device };
    }),
  };
}

/** The length and the width of each transistor in a block. The parent can read them, whatever the block
 *  provides. */
const sizesIn = ({ transistors, blocks }: Pick<LinedSheet, 'transistors' | 'blocks'>): string[] => [
  ...transistors.flatMap(({ name }) => ['L', 'W'].map((q) => joinProvide(name, q))),
  ...blocks.flatMap(({ name, doc }) =>
    doc ? sizesIn(doc).map((read) => joinProvide(name, read)) : [],
  ),
];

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
  const { lines: own, notYet, notInFile } = linesOfFile(checked);
  const file = raw as unknown as FileSheet;
  const lines = withSharedPlan(withLeftOut(own, [...findings, ...notYet]));
  return { file, lines, findings, notYet, notInFile };
}

/** The sheets that were read, by their text without the typed values. A sheet that nothing else uses leaves the
 *  memory, and its text with it. */
const READ = new Map<string, WeakRef<LinedSheet>>();
const FORGET = new FinalizationRegistry<string>((text) => {
  if (!READ.get(text)?.deref()) READ.delete(text);
});

/** Notes which sheet that was read before states the same except for its typed values (sameStructure). What the
 *  tool searches for and in which order depends on none of them, and finding it can take longer than the
 *  calculation. So an edit of a number doesn't choose it again. */
function withSharedPlan(lines: LinedSheet): LinedSheet {
  const untyped = (p: LinedVar): LinedVar => (Number.isFinite(p.value) ? { ...p, value: 0 } : p);
  const text = JSON.stringify(lines, (key, x: unknown) =>
    // The values that a sheet sets in a block stand under the same key, as an object.
    key === 'params' && Array.isArray(x) ? (x as LinedVar[]).map(untyped) : x,
  );
  const first = READ.get(text)?.deref();
  if (!first) {
    READ.set(text, new WeakRef(lines));
    FORGET.register(lines, text);
  } else if (first !== lines) sameStructure(lines, first);
  return lines;
}

const withLeftOut = (lines: LinedSheet, said: readonly NotYet[]): LinedSheet => {
  const leftOut = said.map(({ location, message, path: [list, , key] }): LeftOut => {
    const isValue = key === 'name' && (list === 'params' || list === 'equations');
    return { location, message, ...(isValue && { isValue }) };
  });
  return leftOut.length ? { ...lines, leftOut } : lines;
};

/** The lines of a sheet as a part of the sheet that uses it as a block. The second copies in it have no
 *  sheet yet (withCopies), because only the whole circuit says where the first ones stand. */
export const linesInParent = (file: FileSheet): LinedSheet =>
  linesOfFile(check(file as unknown as Record<string, unknown>), true).lines;

/** Reads the text of a sheet file. */
export function readText(source: string): FileRead {
  const parsed = parseText(source);
  if ('problem' in parsed)
    return refused(`${parsed.problem} See line ${parsed.at.line} of the file.`);
  const { findings, lines, ...sheet } = readSheet(parsed.value);
  const twice = parsed.twice.flatMap((path) => {
    const key = String(path.at(-1));
    return refused(`The key ${key} is written twice. Keep one of the two.`, path).findings;
  });
  const all = [...findings, ...twice];
  return {
    ...sheet,
    ...(lines ? { lines: withLeftOut(lines, [...all, ...sheet.notYet]) } : {}),
    findings: all,
  };
}

/** The index of the entry with a name in a list of a file, or -1. */
const indexIn = (file: FileSheet, list: keyof Lists, name: string | undefined): number =>
  listOf(file, list).findIndex((entry: { name?: unknown; id?: unknown }) => {
    const has = list === 'checks' ? entry.id : entry.name;
    return has !== undefined && has === name;
  });

/** The way to an entry of the lines in the file that they come from, also to a key that is not there
 *  yet. Undefined for an entry that the file doesn't have. */
export function pathOf(file: FileSheet, entry: LineEntry): EntryPath | undefined {
  const { sheet, list, name, key } = entry;
  const path: (string | number)[] = [];
  let within = file;
  for (const block of sheet.split(PATH_SEP).slice(0, -1)) {
    const ref = refOf(within, listOf(within, 'blocks')[indexIn(within, 'blocks', block)] ?? {});
    const copy = indexIn(within, 'sheets', ref);
    if (copy < 0) return undefined;
    path.push('sheets', copy, 'sheet');
    within = within.sheets![copy].sheet;
  }
  if (list === 'imposed' || list === 'required') {
    const written = Object.keys(within[list] ?? {}).find((left) => said(left) === name);
    return [...path, list, written ?? name];
  }
  if (list === 'headroom' || list === FINGER) return [...path, list];
  const index = indexIn(within, list, name);
  if (index < 0) return undefined;
  const keys = key === undefined ? [] : list === 'blocks' ? ['params', key] : [key];
  return [...path, list, index, ...keys];
}

/** The place in the text of a finding, or of an entry that is not calculated yet. */
export function placeOf(source: string, { path }: Place): TextPlace {
  const parsed = parseText(source);
  return 'problem' in parsed ? parsed.at : parsed.placeOf(path);
}
