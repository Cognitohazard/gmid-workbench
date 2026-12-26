// From a sheet of an earlier format to the sheet file.
//
// An earlier sheet types what its circuit already gives: the voltages of each transistor, the currents
// that Kirchhoff's current law fixes, and the relations that a search needs. The new file states each
// decision once, so the converter leaves those out. What it leaves out stands in the report with its
// expression, so that its value can be compared with the one that the circuit gives. A statement that
// fits no rule here is listed as still to set, and nothing is guessed for it.
//
// The count of the statements (count.ts) finds which of them the circuit gives. It also counts the new
// file, and names what is one too many or missing there.
//
// The converter evaluates nothing and reads no table. Pure; zero DOM.

import { syntaxAt } from '../../expr';
import { withLogicalOr, withWords } from '../../expr/signs';
import { countStatements, type StatementPlace } from '../count';
import { formsOf } from '../forms';
import { canon, parseExpr, selectorRoot } from '../linear';
import {
  assignments,
  balancedBy,
  isDiodePlacement,
  isSelector,
  linesOf,
  ownLine,
  placementsOf,
  solvedRelation,
  type LineEntry,
  type LinedBlock,
  type LinedSheet,
  type TransistorLine,
} from '../lines';
import { flatCircuit, statesWiring } from '../flat';
import { equalNodes } from '../halves';
import { sanitizeSheet, sheetRefusal } from '../load';
import {
  buildSheetRefIndex,
  resolveSheetRefs,
  type SheetRefHit,
  type SheetRefIndex,
} from '../resolve';
import { treeOf, type SheetTree } from '../structure';
import {
  DESCRIPTIVE_KEYS,
  DEVICE_NAMES,
  GROUND,
  IDENTIFIER,
  PATH_SEP,
  PROVIDE_SEP,
  finds,
  holds,
  isObject,
  splitProvide,
  type DeviceNodes,
  type SheetBlock,
  type SheetCheck,
  type SheetDoc,
  type SheetGivens,
  type SheetSimplification,
  type SheetVar,
  withDots,
} from '../types';
import { asBlock, type BlockSheet } from './asblock';
import { withCopies } from './copies';
import { isSheetFile } from './entries';
import {
  FILE_VERSION,
  FIND,
  type Expression,
  type FileBlock,
  type FileCheck,
  type FileChoice,
  type FileCopy,
  type FileElement,
  type FileEquation,
  type FileGoal,
  type FileParam,
  type FilePlaced,
  type FileRange,
  type FileSheet,
  type FileSimplification,
  type FileSized,
  type FileTransistor,
} from './form';
import { copyOf, type Library } from './library';
import { meanVoltage, nodeVoltage, withJoinedNames, withNames, withSizes } from './names';
import { currentCount, heldBySource, heldOutside, loopPorts, nodeValues } from './nodevoltages';
import { addRequired, asFileLines, isBias, type OldLines } from './oldlines';
import { withNewNames, type OldNames, type Renamed } from './oldnames';
import { readSheet } from './read';

// ---------------------------------------------------------------------------------------------
// What goes in and what comes out
// ---------------------------------------------------------------------------------------------

export interface ConvertOptions {
  /** The sheets that a block can name in `ref`. One that is a file of this format holds the sheets of
   *  its blocks. */
  readonly library?: Library;
  /** The name of the sheet in the library, where it is from there. */
  readonly path?: string;
}

/** Why the new sheet doesn't have something: the nodes of a transistor give the voltage, Kirchhoff's
 *  current law gives the current, the circuit gives the value of a search, the table of the transistor
 *  has the value, a transistor beyond the limit isn't sized, no result reads it, or the block has a
 *  sheet of its own that differs from the one of that name. */
export type RemovedWhy =
  'nodes' | 'current' | 'circuit' | 'table' | 'limit' | 'unread' | 'other sheet';

/** Something that the new sheet doesn't have. */
export interface Removed {
  /** The copy in `sheets` that it was in. Absent for the sheet itself. */
  readonly sheet?: string;
  /** What it was about, in the names of the new sheet, such as `in.vds` or `V(tail)`. */
  readonly what: string;
  /** What the old sheet said that it is, in the names of the new one. Its value and that of `what`
   *  agree, unless the old sheet said something that the circuit doesn't give. */
  readonly is?: Expression;
  /** The range of a search that is not needed any more. */
  readonly range?: FileRange<number>;
  readonly why: RemovedWhy;
}

/** Why something is still to set: one statement too many, something that nothing sets, a search without
 *  a range, a sheet that the library doesn't have, a part of the old sheet that can't be read, a
 *  statement that has no form in the new file, or an end of the operating range that moved several values
 *  together. The new sheet isn't checked at such an end. */
export type ToSetWhy =
  'too many' | 'not set' | 'no range' | 'no sheet' | 'damaged' | 'no form' | 'not checked';

/** Something that the designer still has to decide. */
export interface ToSet {
  readonly sheet?: string;
  readonly what: string;
  /** What the old sheet said of it. */
  readonly is?: Expression;
  readonly why: ToSetWhy;
}

export interface ConversionReport {
  readonly removed: readonly Removed[];
  readonly toSet: readonly ToSet[];
  /** What has a new name, because the new file can't have the old one. */
  readonly renamed: readonly (Renamed & { readonly sheet?: string })[];
}

export interface Converted {
  /** Absent for data that can't be read as a sheet, with the reason in `refused`. */
  readonly file?: FileSheet;
  readonly refused?: string;
  readonly report: ConversionReport;
}

/**
 * The sheet file of a sheet in an earlier format. Each sheet that its blocks use comes with it, each
 * converted as if it were used alone.
 */
export function convertSheet(raw: unknown, options: ConvertOptions = {}): Converted {
  const report: Run['report'] = { removed: [], toSet: [], renamed: [] };
  const refused = sheetRefusal(raw);
  if (refused !== undefined) return { refused, report };
  const lost: string[] = [];
  const doc = sanitizeSheet(raw, 0, lost);
  if (!doc) return { refused: 'The file is not a sheet. Load a sheet file.', report };
  const library = buildSheetRefIndex(
    [...(options.library ?? [])].flatMap(([path, sheet]) => {
      const usable = isSheetFile(sheet) ? (sheet as unknown as SheetDoc) : undamaged(sheet);
      return usable ? [{ path, doc: usable }] : [];
    }),
  );
  const run: Run = { library, report };
  run.report.toSet.push(
    ...lost.map((path): ToSet => ({ what: lostName(raw, path), why: 'damaged' })),
  );
  // A sheet in the library that is a file of this format needs no conversion (readBlock).
  const old = new Map([...library].filter(([, hit]) => !isSheetFile(sheetOf(hit))));
  const whole = resolveSheetRefs(doc, old).doc;
  return { file: new Conversion(whole, doc, run, options.path).file, report };
}

/** A damaged description or note by the name of its entry, as `M1.note`. Any other damaged part keeps its
 *  path, because the designer has to find it in the file. */
function lostName(raw: unknown, path: string): string {
  const [, list, index, key] = /^(\w+)\[(\d+)\]\.(\w+)$/.exec(path) ?? [];
  if (!DESCRIPTIVE_KEYS.has(key)) return path;
  const name = (raw as Record<string, readonly { name?: unknown }[]>)[list][Number(index)].name;
  return typeof name === 'string' ? `${name}.${key}` : path;
}

/** A sheet in an earlier format, or undefined for one that loses something when it is read. Its blocks
 *  are then listed as ones without a sheet. */
function undamaged(sheet: unknown): SheetDoc | undefined {
  if (sheetRefusal(sheet) !== undefined) return undefined;
  const lost: string[] = [];
  const doc = sanitizeSheet(sheet, 0, lost);
  return lost.length ? undefined : doc;
}

const sheetOf = (hit: SheetRefHit | undefined): unknown =>
  hit && 'doc' in hit ? hit.doc : undefined;

/** What the conversions of a sheet and of its blocks share. */
interface Run {
  readonly library: SheetRefIndex;
  readonly report: { -readonly [K in keyof ConversionReport]: ConversionReport[K][number][] };
}

/** What an object holds under a name that the author of a sheet chose. */
const heldIn = <V>(values: Readonly<Record<string, V>> | undefined, name: string): V | undefined =>
  values && Object.hasOwn(values, name) ? values[name] : undefined;

/** The names of the sheets' own transistors in the library. Any other sheet's own is OWN_NAME. */
export const OWN_NAMES: Readonly<Record<string, string>> = {
  'applications/gm-c-filter-pole': 'in',
  'applications/ldo-pass-device-error-amp': 'pass',
  'applications/preamp-latch-comparator': 'in',
  'applications/strongarm-comparator': 'in',
  'applications/track-and-hold-budget': 'sw',
  'mirrors-bias/beta-multiplier-bias': 'm2',
  'mirrors-bias/cascode-current-mirror': 'out_casc',
  'mirrors-bias/degenerated-current-mirror': 'out',
  'mirrors-bias/matched-mirror-bank': 'out',
  'mirrors-bias/nmos-bias-reference': 'ref',
  'mirrors-bias/nmos-cascode-bias': 'casc',
  'mirrors-bias/nmos-mirror-output': 'out',
  'mirrors-bias/pmos-bias-diode': 'ref',
  'mirrors-bias/pmos-bias-reference': 'ref',
  'mirrors-bias/pmos-cascode-bias': 'casc',
  'mirrors-bias/simple-mirror': 'out',
  'mirrors-bias/wide-swing-cascode-mirror': 'out_casc',
  'mirrors-bias/widlar-current-source': 'out',
  'multistage/stage2-current-source-load': 'load',
  'stages/cascode-cs-amp': 'casc',
  'stages/common-gate': 'in',
  'stages/cs-amp-resistive-load': 'in',
  'stages/sampling-switch': 'sw',
  'stages/source-degenerated-cs-amp': 'in',
  'stages/source-follower': 'in',
};
const OWN_NAME = 'M1';
const ownName = (path = ''): string => heldIn(OWN_NAMES, path) ?? OWN_NAME;

// ---------------------------------------------------------------------------------------------
// One sheet
// ---------------------------------------------------------------------------------------------

/** The voltages of a transistor, each with its two terminals: the first is the higher one in an
 *  n-channel transistor, and the lower one in a p-channel transistor. */
const TERMINAL_VOLTAGES: Readonly<Record<string, readonly ['g' | 'd' | 's', 's' | 'b']>> = {
  vgs: ['g', 's'],
  vds: ['d', 's'],
  vsb: ['s', 'b'],
};

/** The units of a value that the designer has to give a range for, because no table limits it, are all
 *  but these: a length, a voltage and gm/ID. */
const LIMITED_BY_TABLE: ReadonlySet<string | undefined> = new Set(['m', 'V', '1/V', 'S/A']);

/** The keys of an old sheet whose value is an object with names that the designer chose. */
const NAMED: ReadonlySet<string> = new Set(['params', 'levels', 'ports', 'set']);

/** An entry without the keys that it has no value for. */
const only = <T extends object>(entry: T): T =>
  Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined)) as T;

const NUMBER = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/;

/** An expression that is a number, as a number. */
const numeric = (text: string): Expression => (NUMBER.test(text) ? Number(text) : text);

/** An expression in the words of the new format. A `||` between values means in parallel in both, and
 *  one between conditions, which the engine refuses, is the logical or of an older sheet. */
const inWords = (expr: string): string => {
  const words = withWords(expr);
  return syntaxAt(words)?.refused === 'or' ? withLogicalOr(words) : words;
};

/** The size of a voltage whose sign the sheet leaves to the table of the transistor. */
const magnitude = (x: Expression): Expression =>
  typeof x === 'number' ? Math.abs(x) : `abs(${x})`;

/** A typed current that comes in at a port from outside. */
interface Source {
  readonly port: string;
  readonly value: Expression;
  /** The transistor current that it is, and the channel type of that transistor. */
  readonly id: string;
  readonly type?: 'n' | 'p';
}

/** A sheet that blocks use. */
interface Copy {
  readonly name: string;
  /** The sheet as it came. Two blocks with one text use one copy. */
  readonly text: string;
  /** Whether the library has it, and not the old sheet itself. */
  readonly isLibrary: boolean;
  readonly file: FileSheet;
  readonly as: BlockSheet;
  readonly gatePorts?: readonly string[];
  /** The names of the sheet as it came. Absent for one that was in the new format already. */
  readonly names?: OldNames;
}

class Conversion {
  readonly file: FileSheet;
  /** The names of the old sheet, and the ones that they have in the new file. */
  readonly names: OldNames;
  /** The name of the sheet's own transistor. */
  readonly own: string;
  /** The ports that the old sheet doesn't have. It types the voltage of each one, which the circuit
   *  gives. Only gates connect to such a node, so something outside the sheet drives it. */
  readonly gatePorts: string[] = [];

  /** The old sheet with names that the new file can have. */
  private readonly old: SheetDoc;
  /** The old sheet, with the names that its blocks have in the new format, and without their sheets. */
  private readonly doc: SheetDoc;
  private readonly lines: LinedSheet;
  /** The old sheet as a file says it, for what the calculation knows of its circuit. */
  private readonly asFile: OldLines;
  private readonly tree: SheetTree;
  /** Each statement that the circuit gives, by the unknown that it is about: `d:in.vds` and `d:in.id`
   *  for a transistor, `d:id` for the sheet's own one, and `p:V_tail` for a value that is searched. */
  private readonly repeated: ReadonlySet<string>;
  /** Whether the sheet is a circuit, so that nodes give the voltages of its transistors. */
  private readonly wired: boolean;
  /** Why the new sheet doesn't have a param. */
  private readonly gone = new Map<string, RemovedWhy>();
  /** The sheets that the blocks use, by their names in this file. */
  private readonly copies = new Map<string, Copy>();
  /** The sheet of each block. */
  private readonly blocks = new Map<string, Copy>();
  /** What an expression reads in place of a param that the new sheet doesn't have. */
  private readonly values = new Map<string, string>();
  /** The node voltage that each held param is. The old sheet types its value and holds the gate, and
   *  the new one requires the node to have that value. */
  private readonly held = new Map<string, string>();
  /** What the circuit has for each held param: the voltage of its node, or the current that it types. */
  private readonly results = new Map<string, string>();
  /** The searched params that the circuit gives and that an equation can say. */
  private readonly equations: FileEquation[] = [];
  /** The currents that find an open choice, which the new file requires. */
  private readonly used = new Set<string>();
  private readonly imposed = new Map<string, Expression>();
  private readonly required = new Map<string, Expression>();
  /** The nodes that keep a typed voltage at each condition. */
  private readonly kept = new Set<string>();
  /** The pairs of outputs that keep their mean. */
  private readonly means: (readonly string[])[] = [];
  /** The nodes of each typed voltage of a transistor that stays at each condition. */
  private readonly between: (readonly [string, string])[] = [];
  /** The typed gate-source voltages that don't stay, each with the nodes of its source. */
  private readonly atDesign: { what: string; is: Expression; sources: string[] }[] = [];
  private readonly sources: Source[] = [];

  constructor(
    old: SheetDoc,
    /** The sheet as it is stored, where a block with a `ref` alone holds no sheet. */
    private readonly stored: SheetDoc,
    private readonly run: Run,
    /** The name in the library, or in `sheets`. */
    path: string | undefined,
    /** The name of the copy in the report. */
    private readonly copy?: string,
  ) {
    this.names = withNewNames(old);
    this.old = this.names.doc;
    this.run.report.renamed.push(...this.names.renamed.map((x) => only({ sheet: copy, ...x })));
    const { blocks } = linesOf(this.old);
    for (const block of blocks) this.readBlock(block);
    this.doc = this.withNewBlocks(blocks.map((b) => b.at));
    const lines = linesOf(this.doc);
    this.lines = {
      ...lines,
      blocks: lines.blocks.map((b) => only({ ...b, doc: this.linesInside(b) })),
    };
    this.asFile = asFileLines(this.lines);
    this.tree = treeOf(this.asFile.lines);
    this.wired = statesWiring(this.lines);
    this.own = this.free(ownName(path), this.members());
    this.readValues();
    this.repeated = this.findRepeated();
    this.file = this.write();
    this.countFile();
  }

  /** The lines of the sheet of a block, with each voltage that this sheet sets at one of its ports. */
  private linesInside({ name, params = {} }: LinedBlock): LinedSheet | undefined {
    const { lines, atPort = [] } = this.blocks.get(name)?.as ?? {};
    const set = [...atPort].flatMap(([key, { port, current }]) =>
      current === undefined && heldIn(params, key) !== undefined ? [[port, key]] : [],
    );
    return lines && { ...lines, levels: { ...lines.levels, ...Object.fromEntries(set) } };
  }

  /** The old sheet as it would be with each block in the new format: it reads `bias__ref__W` where it
   *  read `bias__W`. The blocks at the indexes `at` have a sheet of their own, which goes. */
  private withNewBlocks(at: readonly number[]): SheetDoc {
    const { blocks } = this.old;
    const bare = blocks?.map((b, i) =>
      at.includes(i) ? only({ ...this.toNewSheet(b), doc: undefined }) : b,
    );
    // A param of a block or a node can have the name of a key that holds text (`chosen`).
    const renamed = (x: unknown, chosen = false): unknown => {
      if (typeof x === 'string') return this.newNames(x);
      if (Array.isArray(x)) return x.map((item) => renamed(item));
      if (!isObject(x)) return x;
      return Object.fromEntries(
        Object.entries(x).map(([k, v]) =>
          !chosen && DESCRIPTIVE_KEYS.has(k) ? [k, v] : [k, renamed(v, !chosen && NAMED.has(k))],
        ),
      );
    };
    return renamed(only({ ...this.old, blocks: bare })) as SheetDoc;
  }

  /** A block with the names that its new sheet has for the values and the ports. */
  private toNewSheet(block: SheetBlock): SheetBlock {
    const { names } = this.blocks.get(block.name) ?? {};
    if (!names) return block;
    const under = <V>(held: Record<string, V> | undefined, to: (name: string) => string) =>
      held && Object.fromEntries(Object.entries(held).map(([k, v]) => [to(k), v]));
    return only({
      ...block,
      params: under(block.params, names.read),
      ports: under(block.ports, names.node),
    });
  }

  /** An expression with each quantity of a block under the name that the new sheet of the block has. */
  private newNames(expr: string): string {
    return withNames(expr, (name) => {
      const [block, inside] = splitProvide(name) ?? [];
      const copy = block === undefined ? undefined : this.blocks.get(block);
      const as = inside && copy?.as.newName(copy.names?.read(inside) ?? inside);
      return as ? withJoinedNames(`${block}.${as}`) : name;
    });
  }

  /** `name`, or with a number behind it where the sheet has something of that name. */
  private free(name: string, taken: readonly string[]): string {
    const others = [...this.lines.params, ...this.lines.equations].map((x) => x.name);
    const all = new Set([...taken, ...others]);
    let out = name;
    for (let i = 2; all.has(out); i++) out = `${name}${i}`;
    return out;
  }

  private removed(entry: Removed): void {
    this.run.report.removed.push(only({ sheet: this.copy, ...entry }));
  }

  private toSet(entry: ToSet): void {
    this.run.report.toSet.push(only({ sheet: this.copy, ...entry }));
  }

  // --- expressions -----------------------------------------------------------------------------

  /**
   * An expression of the old sheet in the names of the new one. `post` says whether it reads the
   * sheet's own transistor after its sizing. The other two are as in `result`.
   */
  private say(expr: Expression, post = true, isResult = false, equation?: string): Expression {
    // A component of a damaged sheet can lack its value, and the reader names it.
    if (typeof expr !== 'string') return expr;
    const signs = this.lines.params.flatMap((p) =>
      isSelector(this.lines, p) && IDENTIFIER.test(p.name) ? [p.name] : [],
    );
    const plain = signs.length
      ? expr.replace(new RegExp(`(^|[(,])(\\s*)(?:${signs.join('|')})\\s*\\*\\s*`, 'g'), '$1$2')
      : expr;
    const to = (name: string): string => this.nameOf(name, post, isResult, equation);
    return numeric(withNames(inWords(plain), to));
  }

  /**
   * The expression of an equation or a requirement. It reads the bias that the circuit has, and not the
   * one that the designer typed for the design point. At another condition the two differ, and the old
   * sheet has the bias of the circuit under the name of the typed one. `equation` is the equation that
   * the expression belongs to.
   */
  private result(expr: Expression, equation?: string): Expression {
    return this.say(expr, true, true, equation);
  }

  private nameOf(name: string, post: boolean, isResult: boolean, equation?: string): string {
    const inside = this.asFile.inside.get(name);
    if (inside !== undefined) return String(this.say(inside, false, isResult));
    const { kind, at } = this.tree.meaning(name, '', post);
    const split = at.path === '' ? undefined : splitProvide(name);
    if (split) return this.memberName(...split);
    const ownQuantity =
      kind === 'device' ||
      (!!ownLine(this.lines) &&
        (kind === 'param'
          ? isResult && isBias(name)
          : name === equation && DEVICE_NAMES.has(name)));
    if (ownQuantity) return `${this.own}.${withSizes(name)}`;
    if (kind !== 'param') return kind === 'nothing' ? withDots(name) : name;
    return (isResult ? this.results.get(name) : undefined) ?? this.values.get(name) ?? name;
  }

  /** What the new sheet calls the scalar `name` of one of its transistors or blocks. */
  private memberName(member: string, name: string): string {
    const { kind, at } = this.tree.meaning(name, `${member}${PATH_SEP}`);
    const isQuantity = kind === 'device' || at.line !== undefined;
    return `${member}.${isQuantity ? withSizes(withDots(name)) : withDots(name)}`;
  }

  /** The block of the old sheet that holds a transistor in a small sheet. The sheet's own transistor
   *  has none. */
  private smallSheet(
    line: TransistorLine | undefined,
  ): (SheetBlock & { doc: SheetDoc }) | undefined {
    const block = line?.at === undefined ? undefined : this.doc.blocks?.[line.at];
    return block?.doc && { ...block, doc: block.doc };
  }

  /** Whether an expression reads the param `name`, also through the equations of the sheet. */
  private reads(expr: Expression, name: string, post = true, seen = new Set<string>()): boolean {
    return [...this.tree.meanings(expr, '', post)].some(([, m]) => {
      if (m.at.path !== '' || seen.has(`${m.kind} ${m.name}`)) return false;
      if (m.kind === 'param') return m.name === name;
      seen.add(`${m.kind} ${m.name}`);
      return m.kind === 'equation' && this.reads(this.equation(m.name), name, true, seen);
    });
  }

  /** Whether an expression reads typed values only, also through the equations of the sheet. */
  private typed(expr: Expression, seen = new Set<string>()): boolean {
    return [...this.tree.meanings(expr, '')].every(([, { kind, name, at }]) => {
      if (kind === 'param') return at.path === '' && this.gone.get(name) !== 'circuit';
      if (kind !== 'equation' || seen.has(name)) return kind === 'value';
      seen.add(name);
      return at.path === '' && this.typed(this.equation(name), seen);
    });
  }

  private equation(name: string): Expression {
    return this.lines.equations.find((e) => e.name === name)?.expr ?? 0;
  }

  // --- the count -------------------------------------------------------------------------------

  /** The typed voltages of the nodes that a source holds in the new file, and of the others. The two
   *  outputs of equal halves have one statement for their mean, because one voltage gives the other. */
  private typedNodes(): { imposed: [string, string][]; required: [string[], string][] } {
    const levels = this.wired ? Object.entries(this.lines.levels ?? {}) : [];
    const nodes = levels.map(([node]) => node);
    const bySource = heldBySource(this.tree, nodes);
    const fromOutside = heldOutside(this.tree, nodes, bySource);
    const isImposed = ([node, expr]: [string, string]): boolean =>
      (bySource.has(node) || fromOutside.has(node)) && this.typed(expr);
    const others = levels.filter((level) => !isImposed(level));
    const typed = new Map(others);
    const equal = equalNodes(flatCircuit(this.tree.levels.values()));
    const done = new Set<string>();
    return {
      imposed: levels.filter(isImposed),
      required: others.flatMap(([node, expr]): [string[], string][] => {
        if (done.has(node)) return [];
        const other = equal.get(node);
        if (other === undefined || typed.get(other) !== expr) return [[[node], expr]];
        done.add(other);
        return [[[node, other], expr]];
      }),
    };
  }

  /** Finds the statements that the circuit gives. Where the sheet says one thing in several ways, a size
   *  stays before a node voltage, that before a search, and that before a current. The voltages of the
   *  transistors come last, because the nodes give them. Of two alike, the first in the sheet stays. */
  private findRepeated(): Set<string> {
    const { imposed, required } = this.typedNodes();
    const { lines, searched } = this.asFile;
    const { params, transistors } = this.lines;
    const names = [...params, ...transistors].map(({ name }) => name);
    const places = new Map(names.map((name, i) => [name, i / names.length]));
    const order = ({ sheet, list, name, key = '' }: StatementPlace): number => {
      if (sheet !== '') return 0;
      const by = list === 'required' ? searched.get(name) : undefined;
      const place = places.get(by ?? name) ?? 0;
      if (list === 'transistors')
        return place + (key === 'id' ? 4 : key in TERMINAL_VOLTAGES ? 5 : 1);
      return place + (by !== undefined || list === 'params' ? 3 : 2);
    };
    const all = new Map(Object.entries(lines.required ?? {}));
    for (const [nodes, expr] of required) addRequired(all, meanVoltage(nodes), expr);
    const { tooMany } = countStatements(
      withCopies({
        ...lines,
        // A searched value that is the voltage of a node is no statement. The new file reads the node.
        params: lines.params.map(({ open, ...p }) => {
          const expr = this.gone.get(p.name) === 'circuit' ? this.values.get(p.name) : undefined;
          return expr === undefined ? only({ ...p, open }) : { ...p, expr };
        }),
        // A second placement has the voltages of its own nodes.
        transistors: lines.transistors.map((t) =>
          t.placed === undefined ? t : { ...t, states: only({ L: t.states.L, W: t.states.W }) },
        ),
        // The voltages that this sheet sets at the ports of a block go in any case (linesInside).
        blocks: this.lines.blocks.map((b) =>
          only({ ...b, doc: this.blocks.get(b.name)?.as.lines }),
        ),
        levels: Object.fromEntries(imposed),
        required: Object.fromEntries(all),
      }),
      { order },
    );
    return new Set(
      tooMany.flatMap(({ extra }) => {
        if (extra?.sheet !== '') return [];
        const by = extra.list === 'required' && searched.get(extra.name);
        if (by) return [`p:${by}`];
        const of = extra.name && `${extra.name}${PATH_SEP}`;
        return extra.list === 'transistors' ? [`d:${of}${extra.key}`] : [];
      }),
    );
  }

  // --- the values ------------------------------------------------------------------------------

  /** Finds what stands for each param that the new sheet doesn't have. */
  private readValues(): void {
    const searched = this.lines.params.filter((p) => solvedRelation(p) || holds(p));
    const nodes = this.wired
      ? nodeValues(
          this.tree,
          searched.map((p) => p.name),
        )
      : new Map<string, string>();
    for (const p of this.lines.params) {
      const node = nodes.get(p.name);
      if (isSelector(this.lines, p)) {
        this.values.set(p.name, '1');
        this.gone.set(p.name, 'table');
      } else if (solvedRelation(p)) {
        if (node) this.values.set(p.name, node);
        this.gone.set(p.name, 'circuit');
      } else if (holds(p)) {
        if (node) this.held.set(p.name, node);
        const current = this.statements().find((s) => s.quantity === 'id' && s.expr === p.name);
        const result = node ?? current?.what;
        if (result) this.results.set(p.name, result);
      }
    }
  }

  /** States that two expressions are equal. A second statement on the same expression stands under it
   *  in brackets. */
  private require(left: Expression, right: Expression): void {
    let key = String(left);
    while (this.required.has(key)) key = `(${key})`;
    this.required.set(key, right);
  }

  private param(p: SheetVar): FileParam | undefined {
    if (isSelector(this.lines, p)) {
      this.removed({ what: p.name, is: p.value, why: 'table' });
      return undefined;
    }
    const { name, label, unit, displayUnit, note } = p;
    const about = { name, label, unit, displayUnit };
    if (solvedRelation(p)) return this.searched(p, about);
    if (holds(p)) this.hold(p);
    if (p.found) this.removed({ what: name, is: p.found.value, why: 'unread' });
    const axis = (this.doc.operatingAxes ?? []).find((a) => a.param === name);
    if (p.role !== 'spec' && !axis)
      return only<FileChoice>({
        ...about,
        owner: 'choice',
        value: finds(p) ? FIND : p.value,
        range: p.range,
        note,
      });
    return only<FileParam>({
      ...about,
      owner: 'spec',
      value: p.value,
      operatingRange: axis && { min: this.say(axis.lo), max: this.say(axis.hi) },
      note: [note, axis?.note].filter(Boolean).join(' ') || undefined,
    });
  }

  /** A param that the old sheet searches for: nothing, where the circuit gives it, or an open choice
   *  with the statement that settles it. */
  private searched(p: SheetVar, about: Pick<FileChoice, 'name' | 'label'>): FileChoice | undefined {
    const { lhs, rhs } = solvedRelation(p)!;
    const { name, unit, note } = p;
    const range = only({ min: p.min, max: p.max });
    const [left, right] = [this.say(lhs), this.say(rhs)];
    const node = this.values.get(name);
    const repeated = this.repeated.has(`p:${name}`);
    if (node) {
      this.removed({ what: node, range, why: 'circuit' });
      if (repeated) this.removed({ what: String(left), is: right, why: 'circuit' });
      else this.require(left, right);
      return undefined;
    }
    if (!this.readByKept(name)) {
      const is = assignments(p).find((x) => !this.reads(x, name));
      if (is !== undefined) {
        this.equations.push(only({ name, label: p.label, expr: this.result(is), unit, note }));
        this.removed({ what: name, range, why: 'circuit' });
        return undefined;
      }
    }
    if (repeated) {
      this.removed({ what: String(left), is: right, why: 'circuit' });
      // The current of a transistor settles the choice in its place.
      const by = this.statements().find(
        (s) => s.quantity === 'id' && !this.repeats(s) && this.reads(s.expr, name, false),
      );
      if (by && !this.used.has(by.id)) {
        this.used.add(by.id);
        this.require(by.what, this.say(by.expr, false));
      }
    } else this.require(left, right);
    const limited = LIMITED_BY_TABLE.has(unit);
    if (limited) this.removed({ what: name, range, why: 'table' });
    return only<FileChoice>({
      ...about,
      owner: 'choice',
      value: FIND,
      range: limited ? undefined : range,
      note,
    });
  }

  /** A typed value under a gate whose voltage stays when the conditions change. */
  private hold(p: SheetVar & { hold: string }): void {
    const said = this.say(p.hold);
    const node = this.held.get(p.name);
    if (this.wired && this.results.has(p.name) && balancedBy(this.lines, p).length)
      this.removed({ what: String(said), is: 0, why: 'current' });
    else if (node) this.require(node, p.name);
    else this.toSet({ what: p.name, is: said, why: 'no form' });
  }

  // --- the circuit -----------------------------------------------------------------------------

  /** Each statement of a transistor. */
  private statements(): { id: string; what: string; quantity: string; expr: string }[] {
    return this.lines.transistors.flatMap(({ name, states }) =>
      Object.entries(states).flatMap(([quantity, said]) =>
        said
          ? [
              {
                id: `d:${name && `${name}${PATH_SEP}`}${quantity}`,
                what: `${name || this.own}.${quantity}`,
                quantity,
                expr: said.expr,
              },
            ]
          : [],
      ),
    );
  }

  /** Whether the circuit gives what a statement says. */
  private repeats({ id, quantity }: { id: string; quantity: string }): boolean {
    const byCircuit = quantity === 'id' || quantity in TERMINAL_VOLTAGES;
    return this.wired && byCircuit && this.repeated.has(id);
  }

  /** Whether something that the new sheet still states reads a param. */
  private readByKept(name: string): boolean {
    const { elements, levels, blocks } = this.lines;
    const values = [
      ...(elements ?? []).map((e) => e.value),
      ...Object.values(levels ?? {}),
      ...blocks.flatMap((b) => Object.values(b.params ?? {})),
    ];
    return (
      values.some((x) => this.reads(x, name)) ||
      this.statements().some((s) => !this.repeats(s) && this.reads(s.expr, name, false))
    );
  }

  /** The typed node voltages: `imposed` where a source has to hold the node, or else `required`. */
  private levels(): void {
    if (!this.wired)
      for (const [node, expr] of Object.entries(this.lines.levels ?? {}))
        this.toSet({ what: nodeVoltage(node), is: this.say(expr), why: 'no form' });
    const forms = formsOf(this.tree);
    const formOf = (expr: string): string => canon(forms.srcIn(expr, this.tree.top));
    const gates = new Set(
      this.lines.params.flatMap((p) => (holds(p) && this.held.has(p.name) ? [formOf(p.hold)] : [])),
    );
    const { imposed, required } = this.typedNodes();
    const isByGate = (node: string, expr: string): boolean => {
      if (!gates.has(formOf(String(expr)))) return false;
      this.removed({ what: nodeVoltage(node), is: this.say(expr), why: 'circuit' });
      if (!currentCount(this.tree, node) && !this.lines.ports?.includes(node))
        this.gatePorts.push(node);
      return true;
    };
    for (const [node, expr] of imposed)
      if (!isByGate(node, expr)) this.imposed.set(node, this.say(expr));
    for (const [nodes, expr] of required) {
      const others = nodes.filter((node) => !isByGate(node, expr));
      if (!others.length) continue;
      this.require(meanVoltage(others), this.say(expr));
      for (const node of others) this.keep(node);
      if (others.length > 1) this.means.push(others);
    }
  }

  /** Notes that a node keeps its required voltage at each condition, as in the old sheet, where the
   *  gates move. A node of gates alone keeps its own without a loop. */
  private keep(node: string): void {
    if (currentCount(this.tree, node)) this.kept.add(node);
  }

  /**
   * The port that a loop outside the sheet drives for each node that keeps its voltage. The voltage
   * between two nodes stays where both nodes stay, so where one of them does, the other one is kept
   * too. Where neither does, the designer has to say how it stays.
   */
  private feedback(): Record<string, string> | undefined {
    const { doc, imposed, kept } = this;
    const stay = new Set([GROUND, ...imposed.keys(), ...kept, ...Object.keys(doc.feedback ?? {})]);
    // The gate would stay with such a source, and the current of the old sheet would not.
    for (const { what, is, sources } of this.atDesign)
      if (sources.some((node) => node === GROUND || imposed.has(node)))
        this.toSet({ what, is, why: 'no form' });
    let open = this.between;
    for (let before = -1; before !== open.length;) {
      before = open.length;
      open = open.filter(([a, b]) => {
        if (stay.has(a) === stay.has(b)) return !stay.has(a);
        const other = stay.has(a) ? b : a;
        stay.add(other);
        this.keep(other);
        return false;
      });
    }
    for (const [a, b] of open) this.toSet({ what: nodeVoltage(a, b), why: 'not set' });
    const single = [...kept].filter((node) => !this.means.some((nodes) => nodes.includes(node)));
    const loops = [...this.means, ...single.map((node) => [node])];
    const ports = loopPorts(this.tree, loops, imposed, doc.feedback);
    for (const node of kept)
      if (heldIn(ports, node) === undefined)
        this.toSet({ what: `feedback.${node}`, why: 'not set' });
    return Object.keys(ports).length ? ports : undefined;
  }

  /** A typed voltage of a transistor that nothing else gives, as a voltage of its nodes. One of a
   *  p-channel transistor without a sign is positive there, because the transistor conducts. */
  private voltage(line: TransistorLine, on: DeviceNodes, quantity: string, expr: string): void {
    const [x, y] = TERMINAL_VOLTAGES[quantity];
    const [high, low] = line.polarity === 'p' ? [on[y], on[x]] : [on[x], on[y]];
    const typed = this.say(expr, false);
    const said = this.hasKnownSign(line, expr) ? typed : magnitude(typed);
    if (quantity !== 'vgs' || line.states.W) this.between.push([high, low]);
    const bySource = low === GROUND && heldBySource(this.tree, [high]).has(high);
    if (bySource && this.typed(expr) && !this.imposed.has(high)) this.imposed.set(high, said);
    else if (high === GROUND) this.require(nodeVoltage(low), `-(${said})`);
    else this.require(nodeVoltage(high, low === GROUND ? undefined : low), said);
  }

  /** Whether a typed voltage of a transistor is zero, or positive in the direction that its current
   *  flows. The sign of one of a p-channel transistor is that of its table, unless the sheet says
   *  otherwise. */
  private hasKnownSign({ polarity }: TransistorLine, expr: string): boolean {
    if (polarity !== 'p' || /^\s*abs\s*\(/.test(expr) || numeric(expr) === 0) return true;
    const node = parseExpr(expr);
    const isSign = (name: string): boolean =>
      isSelector(
        this.lines,
        this.lines.params.find((p) => p.name === name),
      );
    return !!node && selectorRoot(node, isSign) !== undefined;
  }

  private transistor(line: TransistorLine): FileTransistor[] {
    const name = line.name || this.own;
    const doc = this.smallSheet(line)?.doc;
    const written = this.wired
      ? placementsOf(line.name ? line.nodes : this.doc.nodes)?.filter((n) =>
          [n.d, n.g, n.s, n.b].every((node) => typeof node === 'string'),
        )
      : undefined;
    const placements = written ?? [];
    const states: Record<string, Expression> = {};
    const notes = [doc?.description];
    for (const s of this.statements()) {
      if (s.id !== `d:${line.name && `${line.name}${PATH_SEP}`}${s.quantity}`) continue;
      const { quantity, what, expr } = s;
      const isVoltage = quantity in TERMINAL_VOLTAGES;
      if (this.used.has(s.id)) continue;
      if (this.repeats(s) && (placements.length || !isVoltage))
        this.removed({ what, is: this.say(expr, false), why: isVoltage ? 'nodes' : 'current' });
      else if (quantity === 'id' && placements.length === 1 && this.isFed(placements[0].d))
        this.sources.push({
          port: placements[0].d,
          value: this.say(expr, false),
          id: what,
          type: line.polarity,
        });
      else if (!isVoltage || !placements.length) {
        states[quantity] = this.say(expr, false);
        const by = String(doc?.givens?.[quantity as keyof SheetGivens]).trim();
        const note = doc?.params.find((p) => p.name === by)?.note;
        if (note) notes.push(`${quantity}: ${note}`);
      } else if (quantity !== 'vsb' || this.hasKnownSign(line, expr)) {
        for (const on of placements) this.voltage(line, on, quantity, expr);
        // Without a typed W, an old sheet keeps the current at a corner, and not this voltage.
        if (quantity === 'vgs' && !line.states.W)
          this.atDesign.push({
            what,
            is: this.say(expr, false),
            sources: placements.map((on) => on.s),
          });
      } else this.toSet({ what, is: this.say(expr, false), why: 'no form' });
    }
    if (doc?.checks.length) this.removed({ what: `${name}.gm_id`, why: 'limit' });
    if (line.polarity === undefined) this.toSet({ what: `${name}.type`, is: 'n', why: 'not set' });
    const type = line.polarity ?? 'n';
    const place = (on: DeviceNodes | undefined) => on && { d: on.d, g: on.g, s: on.s, b: on.b };
    const byNodes = placements.length > 0 && placements.every(isDiodePlacement);
    const [first, ...rest] = placements;
    return [
      only<FileSized>({
        name,
        label: doc?.title,
        type,
        ...place(first),
        device: line.device,
        region: line.region === 'saturation' ? undefined : line.region,
        diode: line.diode && byNodes ? undefined : line.diode,
        ...states,
        simplifications: this.simplifications(line.simplifications),
        note: notes.filter(Boolean).join('\n') || undefined,
      }),
      ...rest.map((on, i): FilePlaced => ({
        name: this.free(`${name}_${String.fromCharCode(98 + i)}`, this.members()),
        type,
        ...(place(on) as Required<Pick<FilePlaced, 'd' | 'g' | 's' | 'b'>>),
        placed: name,
      })),
    ];
  }

  /** Whether a node is a port where one transistor alone conducts. The typed current of that one is
   *  then the current from outside. */
  private isFed(node: string): boolean {
    const { ports, levels } = this.lines;
    const isOpen = !!ports?.includes(node) && heldIn(levels, node) === undefined;
    return isOpen && currentCount(this.tree, node) === 1;
  }

  /** The names of the parts of the circuit. */
  private members(): string[] {
    const { transistors, blocks } = this.lines;
    return [...transistors, ...blocks, ...(this.doc.elements ?? [])].map((x) => x.name);
  }

  private simplifications(
    list: readonly SheetSimplification[] | undefined,
  ): FileSimplification[] | undefined {
    return list?.map((s) => (typeof s === 'string' ? s : { ...s, vds: this.say(s.vds, false) }));
  }

  /** The current from outside at a port, as a part that is there where the sheet is used alone. */
  private sourceAt({ port, value, type }: Source): FileElement {
    return {
      name: this.free(`i_${port}`, this.members()),
      kind: 'I',
      between: type === 'p' ? [port, GROUND] : [GROUND, port],
      value,
      testbench: true,
    };
  }

  // --- the blocks ------------------------------------------------------------------------------

  /** Reads the sheet of a block, once for each sheet, and gives it a name in this file. A sheet of
   *  this format from the library stays as it is, and any other is converted. */
  private readBlock({ name: block, ref, at }: LinedBlock): void {
    const { library } = this.run;
    const hit = ref === undefined ? undefined : library.get(ref);
    const found = sheetOf(hit);
    const doc = this.old.blocks?.[at]?.doc ?? (isSheetFile(found) ? found : undefined);
    if (!doc || this.blocks.has(block)) return;
    // A file with a mistake in it is not used, and its block is listed as one without a sheet.
    if (isSheetFile(doc) && readSheet(doc).findings.length) return;
    // The library has a sheet under its whole path, and a `ref` can also give the last part alone.
    const path = (hit && [...library].find(([, sheet]) => sheet === hit)?.[0]) ?? ref;
    const text = JSON.stringify(doc);
    const base = path ?? block;
    let name = base;
    for (let i = 2; (this.copies.get(name)?.text ?? text) !== text; i++) name = `${base}-${i}`;
    if (name !== base) this.removed({ what: `${block}.ref`, is: base, why: 'other sheet' });
    let copy = this.copies.get(name);
    if (!copy) {
      const embedded = this.stored.blocks?.[at]?.doc;
      const inReport = this.copy === undefined ? name : `${this.copy}, ${name}`;
      let file: FileSheet;
      let own = ownName(path);
      let gatePorts: readonly string[] | undefined;
      let names: OldNames | undefined;
      if (isSheetFile(doc)) file = doc;
      else {
        const stored = embedded ?? (hit && 'doc' in hit ? hit.doc : doc);
        ({ file, own, gatePorts, names } = new Conversion(doc, stored, this.run, path, inReport));
      }
      const isLibrary = !embedded && path !== undefined;
      copy = { name, text, isLibrary, file, as: asBlock(file, own), gatePorts, names };
      this.copies.set(name, copy);
    }
    this.blocks.set(block, copy);
  }

  private block(block: LinedBlock): FileBlock {
    const { name, ref, device, ports, nodes } = block;
    const copy = this.blocks.get(name);
    if (!copy) this.toSet({ what: name, is: ref, why: 'no sheet' });
    if (nodes !== undefined) this.toSet({ what: `${name}.nodes`, why: 'no form' });
    const params: [string, Expression][] = [];
    for (const [key, expr] of Object.entries(block.params ?? {})) {
      const is = this.say(expr, false);
      const at = copy?.as.atPort.get(key);
      const node = at && heldIn(ports, at.port);
      if (at && !node) this.toSet({ what: `${name}.${at.port}`, is, why: 'not set' });
      else if (at?.current) this.removed({ what: `${name}.${at.current}`, is, why: 'current' });
      else if (node) this.removed({ what: nodeVoltage(node), is, why: 'nodes' });
      else if (!copy || copy.as.params.has(key)) params.push([key, is]);
      else this.removed({ what: `${name}.${key}`, is, why: 'unread' });
    }
    const open = this.wired ? (copy?.gatePorts ?? []).map((port) => [port, null] as const) : [];
    return only({
      name,
      ref: copy?.name ?? ref,
      device,
      ports: open.length ? { ...Object.fromEntries(open), ...ports } : ports,
      params: params.length ? Object.fromEntries(params) : undefined,
      simplifications: this.simplifications(block.simplifications),
    });
  }

  // --- the results -----------------------------------------------------------------------------

  private check(c: SheetCheck): FileCheck {
    const { id, label, op, tolPct, displayUnit, justification, note } = c;
    const kind = c.kind === 'advisory' ? 'advisory' : 'critical';
    const [lhs, rhs] = [this.result(c.lhs), this.result(c.rhs)];
    return only({ id, label, kind, lhs, op, rhs, tolPct, displayUnit, justification, note });
  }

  /** Whether a requirement says that a gm/ID is below the most that the table reaches. The tool says so
   *  by itself, because it sizes no transistor above that. */
  private isLimit({ lhs, op, rhs }: FileCheck, transistors: readonly FileTransistor[]): boolean {
    const of = transistors.find(({ name }) => rhs === `${name}.ceiling`);
    const stated = of && 'gm_id' in of ? of.gm_id : undefined;
    if (!of || op !== '<=' || (lhs !== `${of.name}.gm_id` && lhs !== stated)) return false;
    this.removed({ what: `${of.name}.gm_id`, why: 'limit' });
    return true;
  }

  /** The name of each scalar that this sheet provides. One that is not a name of the new sheet gets an
   *  equation of its old name, so that a parent can read it. */
  private provides(): string[] | undefined {
    return this.old.provides?.map((name) => {
      const said = String(this.result(this.newNames(name)));
      const own = `${this.own}.${name}`;
      if ([withDots(name), own].some((x) => said === x || said === withSizes(x))) return said;
      // The typed value has the name already, so what the circuit has can't be read under it.
      if (this.results.has(name)) {
        this.toSet({ what: name, is: said, why: 'no form' });
        return name;
      }
      const as = name.replaceAll(PROVIDE_SEP, '_');
      this.equations.push({ name: as, expr: numeric(said) });
      return as;
    });
  }

  private goal(): FileGoal | undefined {
    const open = this.lines.params.filter(finds);
    const longest = open.filter((p) => p.prefer === 'max').map((p) => p.name);
    if (open.length === 1 && longest.length) return { max: longest[0] };
    for (const what of longest) this.toSet({ what, is: 'max', why: 'no form' });
    return undefined;
  }

  /** The ends of each slider, which stay the ends of a sweep. No result reads them. */
  private sweeps(): Record<string, FileRange<number>> | undefined {
    const out = this.lines.params
      .filter((p) => !this.gone.has(p.name) && (p.min !== undefined || p.max !== undefined))
      .map(({ name, min, max }) => [name, only({ min, max })] as const);
    return out.length ? Object.fromEntries(out) : undefined;
  }

  /**
   * The new file. The steps stand in the order that they need:
   * - `param` takes a repeated statement for an open choice (`used`), and `transistor` then doesn't
   *   report it as removed.
   * - `transistor` finds the currents from outside (`sources`), which become elements.
   * - `param` and `provides` add equations.
   */
  private write(): FileSheet {
    const { doc, lines } = this;
    this.levels();
    const params = lines.params.flatMap((p) => this.param(p) ?? []);
    const transistors = [...lines.transistors]
      .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))
      .flatMap((t) => this.transistor(t));
    const blocks = lines.blocks.map((b) => this.block(b));
    const elements: FileElement[] = [
      ...(doc.elements ?? []).map((e) => only({ ...e, value: this.say(e.value) })),
      ...this.sources.map((source) => this.sourceAt(source)),
    ];
    const provides = this.provides();
    const equations = [
      ...doc.equations.map((e) => only({ ...e, expr: this.result(e.expr, e.name) })),
      ...this.equations,
    ];
    const checks = doc.checks
      .map((c) => this.check(c))
      .filter((c) => !this.isLimit(c, transistors));
    for (const { name } of doc.operatingRange ?? []) this.toSet({ what: name, why: 'not checked' });
    for (const { name } of doc.analyses ?? []) this.removed({ what: name, why: 'unread' });
    const sheets = [...this.copies.values()].map(({ name, isLibrary, file }): FileCopy =>
      isLibrary ? copyOf(name, file) : { name, sheet: file },
    );
    const some = <T>(list: readonly T[]): T[] | undefined => (list.length ? [...list] : undefined);
    const names = <T>(map: ReadonlyMap<string, T>): Record<string, T> | undefined =>
      map.size ? Object.fromEntries(map) : undefined;
    const sweeps = this.sweeps();
    return only({
      formatVersion: FILE_VERSION,
      title: doc.title,
      description: doc.description,
      params: some(params),
      ports: this.gatePorts.length ? [...(doc.ports ?? []), ...this.gatePorts] : doc.ports,
      imposed: names(this.imposed),
      required: names(this.required),
      feedback: this.feedback(),
      blocks: some(blocks),
      transistors: some(transistors),
      elements: some(elements),
      equations: some(equations),
      checks: some(checks),
      goal: this.goal(),
      provides,
      simplifications: this.simplifications(doc.simplifications),
      sheets: some(sheets),
      metadata: sweeps && { sweeps },
    });
  }

  /** Names what the new file states once too often, and what it doesn't state. An input whose voltage the
   *  circuit gives is one that the old sheet left open on purpose, so it is marked for the tool to find. */
  private countFile(): void {
    const { lines } = readSheet(this.file);
    if (!lines) return;
    const { tooMany, left, noRange, oneTerminal } = countStatements(lines);
    for (const { statements } of tooMany)
      this.toSet({ what: inFile(statements[0]), why: 'too many' });
    for (const { at, givenBy } of left)
      if (at.sheet === '' && at.list === 'imposed' && givenBy)
        this.file.imposed = { ...this.file.imposed, [at.name]: FIND };
      else this.toSet({ what: inFile(at), why: 'not set' });
    for (const at of noRange) this.toSet({ what: inFile(at), why: 'no range' });
    // A gate that nothing drives, or a supply that the old sheet has only in its expressions.
    for (const node of oneTerminal.flatMap(({ wires = [] }) => wires))
      this.toSet({ what: nodeVoltage(withDots(node)), why: 'not set' });
  }
}

/** What an expression of the file would read for the entry of a statement. */
function inFile({ sheet, list, name, key }: LineEntry): string {
  if (list === 'imposed') return `${sheet}${nodeVoltage(name)}`;
  const isPart = list === 'transistors' || list === 'blocks';
  return `${sheet}${withDots(name)}${isPart ? `.${key}` : ''}`;
}
