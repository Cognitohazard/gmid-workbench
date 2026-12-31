// The sheet file, format version 3: what each entry holds, and the one table per entry that says
// which keys it may have, in the order in which they are written. The reader checks a file against
// these tables, and the writer takes the order of the keys from them.
//
// A sheet states a circuit, the decisions of the designer and the equations. The voltages and the
// currents of a transistor follow from its nodes, so a transistor states only what is decided for it.
// An expression reads a quantity of a transistor with a dot, `M1.gds`, and one of a transistor in a
// block as `bias.ref.W`.
//
// Zero DOM.

import { LOGIC_WORDS } from '../../expr';
import { BASE_QUANTITIES, DERIVED_QUANTITIES, FINGERS } from '../../namespace';
import {
  CHECK_OPS,
  ELEMENT_KINDS,
  FILE_VERSION,
  REGIONS,
  TERMINALS,
  isObject,
  type CheckOp,
  type Region,
  type SheetElement,
  joinedNames,
  withDots,
} from '../types';
import { legalName, reads, type NameKind } from './names';

export { FILE_VERSION };

// ---------------------------------------------------------------------------------------------
// The entries
// ---------------------------------------------------------------------------------------------

/** A number, or an expression in the names of the sheet. */
export type Expression = number | string;

/** The word that stands in place of a number which the tool finds. A choice can have it as its value, and
 *  a node that is fed from outside as its voltage. */
export const FIND = 'find';

/** What every entry may carry for the reader of the sheet. No result reads it. */
export interface Described {
  /** The entry in the words of the designer, such as "load capacitance". */
  label?: string;
  note?: string;
}

/** A simplification by its name, or with the drain voltage it reads each transistor at. */
export type FileSimplification = string | { name: string; vds?: Expression };

/** The two ends of a range. An end that is left out sets no limit there. */
export interface FileRange<End> {
  min?: End;
  max?: End;
}

/** A value that is given from outside, such as a supply or a target. */
export interface FileSpec extends Described {
  name: string;
  owner: 'spec';
  /** A number. An expression reads parts that are only in the test bench, and a sheet that uses this
   *  one as a block then sets the value. */
  value?: Expression;
  unit?: string;
  displayUnit?: string;
  /** The design is sized at `value`, and must also work at both ends. An end that is left out is
   *  `value` itself. */
  operatingRange?: FileRange<Expression>;
}

/** A value that the designer decides. Without `value` it is still to set. */
export interface FileChoice extends Described {
  name: string;
  owner: 'choice';
  value?: number | typeof FIND;
  unit?: string;
  displayUnit?: string;
  /** The values that the designer accepts, all of them. */
  range?: FileRange<number>;
}

export type FileParam = FileSpec | FileChoice;

/** How much more than V_DSAT every transistor in saturation needs across it. */
export interface FileHeadroom {
  min: Expression;
  kind: FileCheckKind;
}

/**
 * The key that marks a transistor whose current may flow both ways, such as a switch. Without it,
 * V_DS (V_SD of a p-channel transistor) is never negative.
 */
export const BOTH_WAYS = 'bidirectional';

/** The keys that every transistor may have: its place in the circuit. */
interface Placement extends Described {
  name: string;
  type: 'n' | 'p';
  /** The nodes of the drain, the gate, the source and the body. A sheet that is not a circuit has
   *  none, and its transistors state `vds`, `vsb` and `vgs` or `diode`. */
  d?: string;
  g?: string;
  s?: string;
  b?: string;
  [BOTH_WAYS]?: boolean;
  testbench?: boolean;
}

/**
 * One transistor. Beside the keys here, it states quantities under their own names (QUANTITIES), such
 * as `"L": "L_in"` and `"gm_id": 12`.
 */
export interface FileSized extends Placement {
  device?: string;
  /** The width of one finger [m], in place of the one that the sheet states: a number, a choice or the
   *  finger width of another transistor, `M1.Wf`. It selects the table. */
  Wf?: Expression;
  /** Saturation where it is left out. */
  region?: Region | 'none';
  diode?: boolean;
  headroom?: FileHeadroom;
  simplifications?: FileSimplification[];
  [quantity: string]: unknown;
}

/** A second placement of a transistor: the same W and L on other nodes. */
export interface FilePlaced extends Placement {
  /** The name of the transistor that states the sizes. */
  placed: string;
}

export type FileTransistor = FileSized | FilePlaced;

export interface FileElement extends Described {
  name: string;
  kind: SheetElement['kind'];
  between: [string, string];
  /** Without it, the number is still to set, or the design gives it. */
  value?: Expression;
  testbench?: boolean;
}

/** A part of an imported circuit that has no table and no law here, such as a bipolar transistor. */
export interface FileUnsupported extends Described {
  name: string;
  kind: 'unsupported';
  /** Each terminal and its node. */
  nodes: Record<string, string>;
  model?: string;
  testbench?: boolean;
}

/** Another sheet used as a part of this one. */
export interface FileBlock extends Described {
  name: string;
  /** The name of the sheet that it is, which the file carries in `sheets`. */
  ref?: string;
  /** The block that this one is a second copy of: the same sizes at its own voltages. A second copy has
   *  only its name, its ports, `testbench`, a label and a note of its own. */
  placed?: string;
  /** Whether the block is left out where this sheet is itself a block. */
  testbench?: boolean;
  /** Each port of the block and the node it is joined to, or null for one that is left open. */
  ports?: Record<string, string | null>;
  params?: Record<string, Expression>;
  simplifications?: FileSimplification[];
}

/** What the result of an equation is, so that the tool can check it against the circuit. */
export type FileMeasure =
  | { what: 'gain'; from: Expression; to: Expression }
  | { what: 'unity-gain frequency' | 'phase margin'; of: string }
  | { what: 'resistance'; at: Expression };

export interface FileEquation extends Described {
  name: string;
  expr: Expression;
  unit?: string;
  measures?: FileMeasure;
}

/** A critical requirement decides the verdict. An advisory one is shown and decides nothing. */
export type FileCheckKind = 'critical' | 'advisory';

export interface FileCheck extends Described {
  id: string;
  kind: FileCheckKind;
  lhs: Expression;
  op: CheckOp;
  /** The limit. Without it, the number is still to set, or the design gives it. */
  rhs?: Expression;
  /** The tolerance of `==`, in percent of the limit, for each design that states none. */
  tolPct?: number;
  /** The number of sigmas of the mismatch at which it must hold, in place of the one of the sheet. */
  sigmas?: number;
  displayUnit?: string;
  justification?: string;
}

/** What the open choices of a sheet are found for. `none` leaves every design that passes equal. */
export type FileGoal = 'none' | { min: Expression } | { max: Expression };

/** What the tool found for the values and the nodes that are marked with `find`, all in one search. */
export interface FileFound {
  /** The inputs that they were found for. The values count only while the sheet still has these, so no
   *  change has to remove them. */
  for: string;
  /** Each value by its name, and the voltage of a node as `V(vinn)`. */
  values: Record<string, number>;
}

export interface FileSheet {
  formatVersion: typeof FILE_VERSION;
  title: string;
  description?: string;
  params?: FileParam[];
  /** The nodes that a sheet may join when it uses this one as a block. */
  ports?: string[];
  /** The nodes that supply the circuit. An empty list says that it has no supply. */
  supplies?: string[];
  /** The voltage of each node that a source holds, or `find`. A null is a number that the design gives. */
  imposed?: Record<string, Expression | null>;
  /** What the design must reach, exactly: the two sides are equal. `V(out)` is the voltage of a node. A
   *  null is a number that the design gives, and without one it states nothing. */
  required?: Record<string, Expression | null>;
  /** The nodes that a loop outside the sheet keeps at their required voltage, each with the node that
   *  the loop drives. */
  feedback?: Record<string, string>;
  blocks?: FileBlock[];
  transistors?: FileTransistor[];
  elements?: (FileElement | FileUnsupported)[];
  equations?: FileEquation[];
  /** The finger width of every transistor in the sheet and in its blocks that states none. */
  Wf?: Expression;
  headroom?: FileHeadroom;
  /** The number of sigmas of the mismatch at which each critical requirement must hold. Without it, the
   *  sheet is calculated without mismatch. One that is used as a block takes that of the sheet around
   *  it. */
  sigmas?: number;
  checks?: FileCheck[];
  goal?: FileGoal;
  found?: FileFound;
  /** The names that a sheet may read when it uses this one as a block, such as `Rout` and `M1.W`. */
  provides?: string[];
  simplifications?: FileSimplification[];
  /** A copy of each sheet that the blocks of this one use, so that the file holds the whole design. */
  sheets?: FileCopy[];
  /** Whatever a program keeps with the sheet, such as headings and places on a canvas. No result reads
   *  it, and a key that is not known here is kept. */
  metadata?: Record<string, unknown>;
}

/**
 * A copy of a sheet inside the file of another one. It is the same as the file that it came from, with
 * the copies that its own blocks use. So two blocks can hold two versions of one sheet.
 */
export interface FileCopy {
  /** The name that a block gives in `ref`. */
  name: string;
  /** The version of the library's sheet that the designer last took, or last decided not to take. */
  libraryVersion?: string;
  sheet: FileSheet;
}

/**
 * What a design holds for one address of its sheet. An address is the name of a value, `V(out)` for a
 * node, `M1.gm_id` for a quantity of a transistor, `CL.value` for a component, and `bias.` before any of
 * them for one in a block. A plain number, or `find`, is short for one with only a `value`.
 */
export interface DesignValue {
  value?: FileChoice['value'];
  /** The values that the designer accepts, all of them. */
  range?: FileRange<number>;
  /** The design is sized at `value`, and must also work at both ends. */
  operatingRange?: FileRange<number>;
  /** Whether a search for a better design leaves this number as it is. */
  held?: boolean;
  note?: string;
}

/** What a design says of a requirement in place of its sheet. `none` takes the requirement out. A plain
 *  number is short for one with only a `limit`, and a word for one with only a `kind`. */
export interface DesignRequirement {
  limit?: number;
  /** The tolerance of a `==`, in percent of the limit. */
  tolPct?: number;
  kind?: FileCheckKind | 'none';
  sigmas?: number;
}

/** Something for the whole design, or for the parts at several addresses. An empty address is the whole
 *  design. */
export type ByAddress<T> = T | Record<string, T>;

/** The numbers of a designer for one sheet. The sheet holds the circuit, the equations and the ties. */
export interface FileDesign {
  formatVersion: typeof FILE_VERSION;
  title: string;
  /** The name of the sheet that it is for. */
  sheet: string;
  values?: Record<string, number | typeof FIND | DesignValue>;
  /** By the id of the requirement, `bias.sat` for one in a block. */
  requirements?: Record<string, number | FileCheckKind | 'none' | DesignRequirement>;
  /** The device whose table each transistor reads. */
  tables?: Record<string, string>;
  /** The finger width of every transistor that states none. */
  Wf?: FileChoice['value'];
  headroom?: ByAddress<FileHeadroom>;
  simplifications?: ByAddress<FileSimplification[]>;
  sigmas?: number;
  goal?: FileGoal;
  found?: FileFound;
  /** Whatever a program keeps with the design. No result reads it. */
  metadata?: Record<string, unknown>;
}

/** Sheets and the designs for them. Each design names one of the sheets. */
export interface FileProject {
  formatVersion: typeof FILE_VERSION;
  sheets: FileCopy[];
  designs: FileDesign[];
}

// ---------------------------------------------------------------------------------------------
// The tables
// ---------------------------------------------------------------------------------------------

/** What a text in the file is: a name of one kind, or an expression, which can hold names of each. */
export type Naming = NameKind | 'expression';

/** One value: what it takes, in words, and whether a value is one. */
interface Single {
  readonly takes: string;
  readonly is: (value: unknown) => boolean;
  readonly names?: Naming;
  /** The names that it holds, where the check takes it as it is. */
  readonly within?: EntryShape;
  /** What to write in place of a value that is refused for its form. */
  readonly fix?: (value: unknown) => string | undefined;
}

/** What a key holds: one value, a list (`sorted` where it is written in the order of the names in it),
 *  names that the author chooses with a value each (`by` where the file says what they name), an entry
 *  with keys of its own, or one of several of these, which the value itself tells (`choose`). */
export type Shape =
  | Single
  | { readonly list: Shape; readonly sorted?: true }
  | { readonly names: Shape; readonly by?: Single }
  | EntryShape
  | { readonly choose: (value: unknown) => Shape };

/** An entry with the table of its keys, which can depend on what it holds. */
export interface EntryShape {
  readonly entry: (value: Readonly<Record<string, unknown>>) => EntryKind;
}

/** A kind of entry: its name in a message, and its keys in the order in which they are written. */
export interface EntryKind {
  readonly noun: string;
  readonly keys: Readonly<Record<string, KeyShape>>;
}

/** What a key holds, and whether an entry says nothing without it. `where written` is for a number that the
 *  design gives: the key can be left out, and an entry with a wrong one says nothing. */
export type KeyShape = Shape & { readonly needed?: true | 'where written' };

/** The keys that a type names one by one. */
export type Named<T> = keyof { [K in keyof T as string extends K ? never : K]: T[K] };
/** A table with every key of `T`. A key that `T` must have is marked as needed. */
type Table<T> = {
  readonly [K in Named<T>]-?: undefined extends T[K]
    ? Shape & { readonly needed?: 'where written' }
    : Shape & { readonly needed: true };
};

const kind = <T>(noun: string, keys: Table<T>): EntryKind => ({ noun, keys });
const entry = <T>(noun: string, keys: Table<T>): EntryShape => {
  const it = kind<T>(noun, keys);
  return { entry: () => it };
};
const needed = <S extends Shape>(shape: S): S & { readonly needed: true } => ({
  ...shape,
  needed: true,
});
/** A number that the design can give, so the sheet can leave it out. */
const leftOpen = <S extends Shape>(shape: S): S & { readonly needed: 'where written' } => ({
  ...shape,
  needed: 'where written',
});
/** One value, or an entry with keys. */
const orEntry = (single: Single, or: Shape): Shape => ({
  choose: (value) => (isObject(value) ? or : single),
});

const isNumber = (x: unknown): boolean => typeof x === 'number' && Number.isFinite(x);
const isText = (x: unknown): boolean => typeof x === 'string';
const isName = (x: unknown): boolean => typeof x === 'string' && x.trim() !== '';

/** Why a value can't have the name of a logical operator, or the word for a value that the tool finds. */
export const reservedName = (name: string): string =>
  name === FIND
    ? `${name} marks a value that the tool finds, so it can't be a name.`
    : `${name} is a logical operator, so it can't be a name.`;

/** Why an expression can't read a name, with one that it can read. An example is `x-y`, which is x minus
 *  y in an expression. Undefined for a name that it can read. */
export function unreadableName(name: string): string | undefined {
  if (LOGIC_WORDS.has(name)) return reservedName(name);
  const wrong = /^\d|__|[^A-Za-z0-9_]/.exec(name)?.[0];
  if (wrong === undefined) return undefined;
  return refusedName(name, wrong, legalName(name, 'x'));
}

/** The message for a name that has `wrong` in it, with one that works in its place. */
export function refusedName(name: string, wrong: string, other: string): string {
  const word = /\s/.test(wrong) ? 'a space' : { '-': 'a dash', '.': 'a dot' }[wrong];
  const why = /\d/.test(wrong)
    ? 'it starts with a digit'
    : `${word ?? wrong} is not allowed in one`;
  return `${name} can't be a name, because ${why}. Write ${other}, for example.`;
}

const FIND_ELSEWHERE = `${FIND} stands only as the value of a choice or as the voltage of a node.`;

/** Whether an expression reads the word `find` as a name. */
const readsFind = (x: unknown): boolean =>
  typeof x === 'string' && x.includes(FIND) && reads(x, FIND);

/** The first name of an expression that is written as the calculation writes it, `M1__gds`. */
const joinedIn = (x: unknown): string | undefined =>
  typeof x === 'string' ? joinedNames(x)[0] : undefined;

const NUMBER: Single = { takes: 'a number', is: isNumber };
/** A number of sigmas. A sheet without one has no key for it, so that zero is not a second way to say
 *  the same. */
const SIGMAS: Single = {
  takes: 'a number above zero',
  is: (x) => isNumber(x) && (x as number) > 0,
};
/** A tolerance in percent. */
const TOLERANCE: Single = {
  takes: 'a number of 0 or more',
  is: (x) => isNumber(x) && (x as number) >= 0,
};
const TEXT: Single = { takes: 'text', is: isText };
const NAME: Single = { takes: 'a name', is: isName };
/** A name that an expression reads. */
const readable = (
  names: Single['names'],
  problem: (name: string) => string | undefined,
): Single => ({
  takes: 'a name',
  names,
  is: (x) => isName(x) && problem(x as string) === undefined,
  fix: (x) => (isName(x) ? problem(x as string) : undefined),
});
const VALUE_NAME = readable('value', (x) => (x === FIND ? reservedName(x) : unreadableName(x)));
const PART = readable('part', unreadableName);
const NODE = readable('node', unreadableName);
/** A value that can name a quantity of a transistor. It does so with a dot. */
const withQuantities = (takes: string, is: (x: unknown) => boolean): Single => ({
  takes,
  names: 'expression',
  is: (x) => is(x) && !joinedIn(x) && !readsFind(x),
  fix: (x) => {
    const joined = joinedIn(x);
    if (joined) return `Write ${withDots(joined)} in place of ${joined}.`;
    return readsFind(x) ? FIND_ELSEWHERE : undefined;
  },
});
/** A value that takes the word `find` too. */
const orFind = ({ is, ...value }: Single): Single => ({
  ...value,
  takes: value.takes.replace(' or ', ', ') + ` or ${FIND}`,
  is: (x) => x === FIND || is(x),
});
/** A value that can be null, where the design gives the number. */
const orNull = ({ is, ...value }: Single): Single => ({ ...value, is: (x) => x === null || is(x) });
const EXPRESSION = withQuantities('a number or an expression', (x) => isNumber(x) || isName(x));
/** The reader says which expressions can be one (fingerFaults), and that the tool can't find one yet. */
const FINGER_WIDTH = orFind(EXPRESSION);
const PROVIDED = withQuantities('a name', isName);
const MARK: Single = { takes: 'true or false', is: (x) => typeof x === 'boolean' };
const PORT: Single = {
  takes: 'a node or null',
  names: 'node',
  is: (x) => x === null || isName(x),
};
const PAIR: Single = {
  names: 'node',
  takes: 'a list of two nodes',
  is: (x) => Array.isArray(x) && x.length === 2 && x.every(isName),
};
const ANYTHING: Single = { takes: 'an object', is: isObject };

/** The names in `metadata`: the ends of a sweep of a value, and the places on a canvas. */
const METADATA: EntryShape = {
  entry: () => ({
    noun: 'metadata',
    keys: {
      sweeps: { names: ANYTHING, by: VALUE_NAME },
      canvas: {
        entry: () => ({
          noun: 'canvas',
          keys: { parts: { names: ANYTHING, by: PART }, ports: { names: ANYTHING, by: NODE } },
        }),
      },
    },
  }),
};
const word = (...words: readonly string[]): Single => ({
  takes: `${words.slice(0, -1).join(', ')}${words.length > 1 ? ' or ' : ''}${words.at(-1)}`,
  is: (x) => words.includes(x as string),
});

const VERSION: Single = { takes: String(FILE_VERSION), is: (x) => x === FILE_VERSION };
const KIND = word('critical', 'advisory');

const range = <End>(end: Single): Shape => entry<FileRange<End>>('range', { min: end, max: end });

/** The headroom that every transistor keeps, and the simplifications, with values of one kind in them. A
 *  design has numbers there, because it has no names. */
const headroomIn = (value: Single): Shape =>
  entry<FileHeadroom>('headroom', { min: needed(value), kind: needed(KIND) });
const simplificationsIn = (value: Single): Shape => ({
  list: orEntry(
    NAME,
    entry<Exclude<FileSimplification, string>>('simplification', {
      name: needed(NAME),
      vds: value,
    }),
  ),
});
const HEADROOM = headroomIn(EXPRESSION);
const SIMPLIFICATIONS = simplificationsIn(EXPRESSION);

const SPEC = kind<FileSpec>('spec', {
  name: needed(VALUE_NAME),
  label: TEXT,
  owner: needed(word('spec', 'choice')),
  value: EXPRESSION,
  unit: TEXT,
  displayUnit: TEXT,
  operatingRange: range<Expression>(EXPRESSION),
  note: TEXT,
});

const CHOICE = kind<FileChoice>('choice', {
  name: needed(VALUE_NAME),
  label: TEXT,
  owner: needed(word('spec', 'choice')),
  value: orFind(NUMBER),
  unit: TEXT,
  displayUnit: TEXT,
  range: range<number>(NUMBER),
  note: TEXT,
});

/** The keys of a value whose owner is not one of the two: those of either. */
const VALUE: EntryKind = {
  noun: 'value',
  keys: { ...SPEC.keys, range: CHOICE.keys.range },
};

/**
 * The quantities that a transistor may state, in the order in which they are written: first those
 * that most sheets state, then every other quantity of the namespace. `L` and `W` are the length and
 * the width of the transistor, and `l` and `w` are those of its table.
 */
export const QUANTITIES: readonly string[] = [
  ...new Set([
    'L',
    'W',
    FINGERS,
    'gm_id',
    'id',
    'gm',
    ...[...BASE_QUANTITIES, ...DERIVED_QUANTITIES]
      .map((q) => q.key)
      .filter((k) => k !== 'l' && k !== 'w'),
  ]),
];

const PLACED_ON = Object.fromEntries(TERMINALS.map((k) => [k, NODE])) as Record<
  (typeof TERMINALS)[number],
  Single
>;

const SECOND = kind<FilePlaced>('second placement', {
  name: needed(PART),
  label: TEXT,
  type: needed(word('n', 'p')),
  ...PLACED_ON,
  placed: needed(PART),
  [BOTH_WAYS]: MARK,
  testbench: MARK,
  note: TEXT,
});

/** The keys of a transistor that are not quantities. */
export const TRANSISTOR_KEYS: Table<FileSized> = {
  name: needed(PART),
  label: TEXT,
  type: needed(word('n', 'p')),
  ...PLACED_ON,
  device: NAME,
  region: word(...REGIONS),
  diode: MARK,
  [BOTH_WAYS]: MARK,
  testbench: MARK,
  Wf: FINGER_WIDTH,
  headroom: HEADROOM,
  simplifications: SIMPLIFICATIONS,
  note: TEXT,
};

const SIZED: EntryKind = (() => {
  const { Wf, headroom, simplifications, note, ...first } = TRANSISTOR_KEYS;
  const states = Object.fromEntries(QUANTITIES.map((q) => [q, EXPRESSION]));
  const { L, ...others } = states;
  const keys = { ...first, L, Wf, ...others, headroom, simplifications, note };
  return { noun: 'transistor', keys };
})();

const ELEMENT = kind<FileElement>('component', {
  name: needed(PART),
  label: TEXT,
  kind: needed(word(...ELEMENT_KINDS, 'unsupported')),
  between: needed(PAIR),
  value: leftOpen(EXPRESSION),
  testbench: MARK,
  note: TEXT,
});

const UNSUPPORTED = kind<FileUnsupported>('part', {
  name: needed(PART),
  label: TEXT,
  kind: needed(word('unsupported')),
  nodes: needed({ names: NODE }),
  model: TEXT,
  testbench: MARK,
  note: TEXT,
});

const SECOND_BLOCK = kind<
  Pick<FileBlock, 'name' | 'label' | 'placed' | 'testbench' | 'ports' | 'note'>
>('second copy', {
  name: needed(PART),
  label: TEXT,
  placed: PART,
  testbench: MARK,
  ports: { names: PORT },
  note: TEXT,
});

/** A key that only an earlier file has on a block. `split` takes it out of such a file. */
const IN_DESIGN: Single = {
  takes: 'nothing',
  is: () => false,
  fix: () => 'Only a design names tables. Give each transistor of the block its table there.',
};

const BLOCK = kind<
  Omit<FileBlock, 'placed' | 'ref'> & { ref: string; device?: never; devices?: never }
>('block', {
  name: needed(PART),
  label: TEXT,
  ref: needed(TEXT),
  testbench: MARK,
  device: IN_DESIGN,
  ports: { names: PORT },
  params: { names: EXPRESSION },
  devices: IN_DESIGN,
  simplifications: SIMPLIFICATIONS,
  note: TEXT,
});

const WHAT = word('gain', 'unity-gain frequency', 'phase margin', 'resistance');
const MEASURED = {
  gain: kind<Extract<FileMeasure, { what: 'gain' }>>('gain', {
    what: needed(WHAT),
    from: needed(EXPRESSION),
    to: needed(EXPRESSION),
  }),
  resistance: kind<Extract<FileMeasure, { what: 'resistance' }>>('resistance', {
    what: needed(WHAT),
    at: needed(EXPRESSION),
  }),
  other: kind<Extract<FileMeasure, { of: string }>>('measure', {
    what: needed(WHAT),
    of: needed(VALUE_NAME),
  }),
};

const EQUATION = entry<FileEquation>('equation', {
  name: needed(VALUE_NAME),
  label: TEXT,
  expr: needed(EXPRESSION),
  unit: TEXT,
  measures: {
    entry: ({ what }) =>
      what === 'gain' || what === 'resistance' ? MEASURED[what] : MEASURED.other,
  },
  note: TEXT,
});

const CHECK = entry<FileCheck>('requirement', {
  id: needed(NAME),
  label: TEXT,
  kind: needed(KIND),
  lhs: needed(EXPRESSION),
  op: needed(word(...CHECK_OPS)),
  rhs: leftOpen(EXPRESSION),
  tolPct: TOLERANCE,
  sigmas: SIGMAS,
  displayUnit: TEXT,
  justification: TEXT,
  note: TEXT,
});

const LEAST = kind<Extract<FileGoal, { min: Expression }>>('goal', { min: needed(EXPRESSION) });
const MOST = kind<Extract<FileGoal, { max: Expression }>>('goal', { max: needed(EXPRESSION) });

const GOAL = orEntry(word('none'), {
  entry: ({ max }) => (max === undefined ? LEAST : MOST),
});

const FOUND = entry<FileFound>('found values', {
  for: needed(TEXT),
  values: needed({ names: NUMBER, by: EXPRESSION }),
});

const COPY = kind<FileCopy>('sheet', {
  name: needed(NAME),
  libraryVersion: TEXT,
  sheet: needed({ entry: () => SHEET }),
});

/** The keys of a sheet. */
export const SHEET: EntryKind = kind<FileSheet>('sheet', {
  formatVersion: needed(VERSION),
  title: needed(TEXT),
  description: TEXT,
  params: {
    list: {
      entry: ({ owner }) => (owner === 'spec' ? SPEC : owner === 'choice' ? CHOICE : VALUE),
    },
  },
  ports: { list: NODE },
  supplies: { list: NODE },
  imposed: { names: orNull(orFind(EXPRESSION)), by: NODE },
  required: { names: orNull(EXPRESSION), by: EXPRESSION },
  feedback: { names: NODE, by: NODE },
  blocks: { list: { entry: ({ placed }) => (placed === undefined ? BLOCK : SECOND_BLOCK) } },
  transistors: { list: { entry: ({ placed }) => (placed === undefined ? SIZED : SECOND) } },
  elements: {
    list: { entry: (e) => (e.kind === 'unsupported' ? UNSUPPORTED : ELEMENT) },
  },
  equations: { list: EQUATION },
  Wf: FINGER_WIDTH,
  headroom: HEADROOM,
  sigmas: SIGMAS,
  checks: { list: CHECK },
  goal: GOAL,
  found: FOUND,
  provides: { list: PROVIDED },
  simplifications: SIMPLIFICATIONS,
  sheets: { list: { entry: () => COPY }, sorted: true },
  metadata: { ...ANYTHING, within: METADATA },
});

const DESIGN_VALUE = orEntry(
  orFind(NUMBER),
  entry<DesignValue>('value', {
    value: orFind(NUMBER),
    range: range<number>(NUMBER),
    operatingRange: range<number>(NUMBER),
    held: MARK,
    note: TEXT,
  }),
);

const DESIGN_KIND = word('critical', 'advisory', 'none');
const DESIGN_REQUIREMENT = orEntry(
  { takes: `a number, ${DESIGN_KIND.takes}`, is: (x) => isNumber(x) || DESIGN_KIND.is(x) },
  entry<DesignRequirement>('requirement', {
    limit: NUMBER,
    tolPct: TOLERANCE,
    kind: DESIGN_KIND,
    sigmas: SIGMAS,
  }),
);

/** Whether a key holds one thing for the whole design, or something for each of several addresses. */
export const isByAddress = <T>(held: ByAddress<T>): held is Record<string, T> =>
  isObject(held) && Object.values(held).every((x) => typeof x === 'object');
const byAddress = (one: Shape): Shape => ({
  choose: (value) => (isByAddress(value) ? { names: one } : one),
});

/** The keys of a design. Its values stand in the order of the sheet (writeDesign). */
export const DESIGN: EntryKind = kind<FileDesign>('design', {
  formatVersion: needed(VERSION),
  title: needed(TEXT),
  sheet: needed(NAME),
  values: { names: DESIGN_VALUE },
  requirements: { names: DESIGN_REQUIREMENT },
  tables: { names: NAME },
  Wf: orFind(NUMBER),
  headroom: byAddress(headroomIn(NUMBER)),
  simplifications: byAddress(simplificationsIn(NUMBER)),
  sigmas: SIGMAS,
  goal: GOAL,
  found: FOUND,
  metadata: ANYTHING,
});

/** The keys of a file that holds sheets and designs. */
export const PROJECT: EntryKind = kind<FileProject>('project', {
  formatVersion: needed(VERSION),
  sheets: needed({ list: { entry: () => COPY }, sorted: true }),
  designs: needed({ list: { entry: () => DESIGN } }),
});

/**
 * A sheet with each name and each expression in it replaced by what `change` gives for it. The sheets
 * of its blocks have names of their own, so they stay as they are.
 */
export function withTexts<S extends Partial<FileSheet>>(
  sheet: S,
  change: (text: string, names: Naming) => string,
): S {
  const walk = (value: unknown, shape: Shape): unknown => {
    if ('choose' in shape) return walk(value, shape.choose(value));
    if ('is' in shape) {
      if (shape.within) return walk(value, shape.within);
      // The word `find` stands in place of a number and reads nothing.
      if (!shape.names || (shape.names === 'expression' && value === FIND)) return value;
      if (Array.isArray(value)) return value.map((item) => walk(item, shape));
      return typeof value === 'string' ? change(value, shape.names) : value;
    }
    if ('list' in shape)
      return Array.isArray(value) ? value.map((item) => walk(item, shape.list)) : value;
    if (!isObject(value)) return value;
    const { by, names: held } = 'names' in shape ? shape : {};
    if (held)
      return Object.fromEntries(
        Object.entries(value).map(([name, item]) => [
          by ? (walk(name, by) as string) : name,
          walk(item, held),
        ]),
      );
    const { keys } = (shape as EntryShape).entry(value);
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        Object.hasOwn(keys, key) && key !== 'sheets' ? walk(item, keys[key]) : item,
      ]),
    );
  };
  return walk(sheet, { entry: () => SHEET }) as S;
}

/** Every expression of a sheet, and every name that it provides. The left side of a requirement is one
 *  too. The sheets of its blocks have names of their own, so theirs are not here. */
export function expressionsOf(sheet: Partial<FileSheet>): string[] {
  const found: string[] = [];
  withTexts(sheet, (text, names) => {
    if (names === 'expression') found.push(text);
    return text;
  });
  return found;
}
