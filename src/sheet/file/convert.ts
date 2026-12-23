// From a sheet of an earlier format to the sheet file.
//
// An earlier sheet types what its circuit already gives: the voltages of each transistor, the currents
// that Kirchhoff's current law fixes, and the relations that a search needs. The new file states each
// decision once, so the converter leaves those out. What it leaves out stands in the report with its
// expression, so that its value can be compared with the one that the circuit gives. A statement that
// fits no rule here is listed as still to set, and nothing is guessed for it.
//
// Which statements the circuit gives is found by counting unknowns and statements. The caller hands the
// result over (Given), because that count belongs to the structure of the sheet.
//
// The converter evaluates nothing and reads no table. Pure; zero DOM.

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
  type LinedBlock,
  type LinedSheet,
  type TransistorLine,
} from '../lines';
import { statesWiring } from '../flat';
import { sanitizeSheet, sheetRefusal } from '../load';
import { resolveSheetRefs, type SheetRefIndex } from '../resolve';
import { treeOf, type SheetTree } from '../structure';
import {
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
  type SheetCheck,
  type SheetDoc,
  type SheetSimplification,
  type SheetVar,
} from '../types';
import {
  FILE_VERSION,
  QUANTITIES,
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
import { GENERIC, MISMATCH, withMismatch, type Sized } from './mismatch';
import { nodeOfVoltage, nodeVoltage, reads, withDots, withNames } from './names';
import { hasOneCurrent, heldBySource, nodeValues } from './nodevoltages';

// ---------------------------------------------------------------------------------------------
// What goes in and what comes out
// ---------------------------------------------------------------------------------------------

/** What the circuit of a sheet gives without a statement of the sheet, and what it leaves open. */
export interface Given {
  /** Each statement that repeats the circuit, by the unknown that it is about: `d:in.vds` and `d:in.id`
   *  for a transistor, `d:id` for the sheet's own one, and `p:V_tail` for a value that is searched. */
  readonly repeated: ReadonlySet<string>;
  /** The nodes whose typed voltage is one statement too many, where the converter can't tell which
   *  of the statements is wrong. */
  readonly tooMany?: readonly string[];
  /** The nodes whose voltage nothing sets. */
  readonly notSet?: readonly string[];
}

export interface ConvertOptions {
  readonly given: (sheet: SheetDoc) => Given;
  /** The sheets that a block can name in `ref`. */
  readonly library?: SheetRefIndex;
  /** The version of a sheet of the library, which a copy taken from there keeps. */
  readonly versionOf?: (ref: string) => string | undefined;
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

/** Why something is still to set: one statement too many, a node that nothing sets, a sheet that the
 *  library doesn't have, mismatch coefficients that no table states, a part of the old sheet that
 *  can't be read, or a statement that has no form in the new file. */
export type ToSetWhy = 'too many' | 'not set' | 'no sheet' | 'coefficient' | 'damaged' | 'no form';

/** Something that the designer still has to decide. */
export interface ToSet {
  readonly sheet?: string;
  readonly what: string;
  /** What the old sheet said of it. */
  readonly is?: Expression;
  readonly why: ToSetWhy;
}

/** The ends of a slider of a choice, which the designer can accept as its range. */
export interface Sweep {
  readonly sheet?: string;
  readonly choice: string;
  readonly min: number;
  readonly max: number;
}

export interface ConversionReport {
  readonly removed: readonly Removed[];
  readonly toSet: readonly ToSet[];
  readonly sweeps: readonly Sweep[];
}

export interface Converted {
  /** Absent for a file that can't be read as a sheet, with the reason in `refused`. */
  readonly file?: FileSheet;
  readonly refused?: string;
  readonly report: ConversionReport;
}

/**
 * The sheet file of a sheet in an earlier format. Each sheet that its blocks use comes with it, each
 * converted as if it were used alone. A file of this format comes back as it is.
 */
export function convertSheet(raw: unknown, options: ConvertOptions): Converted {
  const report = { removed: [], toSet: [], sweeps: [] };
  if (isObject(raw) && raw.formatVersion === FILE_VERSION)
    return { file: raw as unknown as FileSheet, report };
  const refused = sheetRefusal(raw);
  if (refused !== undefined) return { refused, report };
  const lost: string[] = [];
  const doc = sanitizeSheet(raw, 0, lost);
  if (!doc) return { refused: 'The file is not a sheet. Load a sheet file.', report };
  const { library } = options;
  const run: Run = { ...options, report };
  run.report.toSet.push(...lost.map((what): ToSet => ({ what, why: 'damaged' })));
  const whole = library ? resolveSheetRefs(doc, library).doc : doc;
  return { file: new Conversion(whole, doc, run, options.path).file, report };
}

/** What the conversions of a sheet and of its blocks share. */
interface Run extends ConvertOptions {
  readonly report: { removed: Removed[]; toSet: ToSet[]; sweeps: Sweep[] };
}

/** The names of the sheets' own transistors in the library. Any other sheet's own is `M1`. */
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

/** An entry without the keys that it has no value for. */
const only = <T extends object>(entry: T): T =>
  Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined)) as T;

const NUMBER = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/;

/** An expression that is a number, as a number. */
const numeric = (text: string): Expression => (NUMBER.test(text) ? Number(text) : text);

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
  /** The old sheet as text. Two blocks with one text use one copy. */
  readonly text: string;
  readonly sheet: Conversion;
  readonly libraryVersion?: string;
}

class Conversion {
  readonly file: FileSheet;
  /** What the new sheet calls each name that the old one provides. */
  readonly provided = new Map<string, string>();
  /** The params that the new sheet doesn't have, so that a parent can't set them. */
  readonly gone = new Map<string, RemovedWhy>();
  /** The params that are only the voltage of a port, or the current that comes in there. `id` is the
   *  transistor current that it is. */
  readonly atPort = new Map<string, { readonly port: string; readonly id?: string }>();

  private readonly lines: LinedSheet;
  private readonly tree: SheetTree;
  private readonly given: Given;
  /** Whether the sheet is a circuit, so that nodes give the voltages of its transistors. */
  private readonly wired: boolean;
  private readonly own: string;
  /** The sheets that the blocks use, by their names in this file. */
  private readonly copies = new Map<string, Copy>();
  /** The sheet of each block. */
  private readonly blocks = new Map<string, Copy>();
  /** What an expression reads in place of a param that the new sheet doesn't have. */
  private readonly values = new Map<string, string>();
  /** The node voltage that each held param is. The old sheet types its value and holds the gate, and
   *  the new one requires the node to have that value. */
  private readonly held = new Map<string, string>();
  /** The searched params that the circuit gives and that an equation can say. */
  private readonly equations: FileEquation[] = [];
  /** The repeated statements that find an open choice, and so are not removed. */
  private readonly used = new Set<string>();
  private readonly imposed = new Map<string, Expression>();
  private readonly required = new Map<string, Expression>();
  private readonly reading = new Set<string>();
  private readonly sources: Source[] = [];
  /** The transistors that state their sizes. */
  private sized: readonly FileSized[] = [];

  constructor(
    private readonly doc: SheetDoc,
    /** The sheet as it is stored, where a block with a `ref` alone holds no sheet. */
    private readonly stored: SheetDoc,
    private readonly run: Run,
    /** The name in the library, or in `sheets`. */
    path: string | undefined,
    /** The name of the copy in the report. */
    private readonly copy?: string,
  ) {
    this.lines = linesOf(doc);
    this.tree = treeOf(this.lines);
    this.given = run.given(doc);
    this.wired = statesWiring(this.lines);
    const names = [...this.lines.transistors, ...this.lines.blocks].map((x) => x.name);
    this.own = this.free((path && OWN_NAMES[path]) || 'M1', names);
    for (const block of this.lines.blocks) this.readBlock(block);
    this.readValues();
    this.file = this.write();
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
   * sheet's own transistor after its sizing. `equation` is the equation that it belongs to.
   */
  private say(expr: Expression, post = true, equation?: string): Expression {
    // A component of a damaged sheet can lack its value, and the reader names it.
    if (typeof expr !== 'string') return expr;
    const signs = this.lines.params.flatMap((p) =>
      isSelector(this.lines, p) && IDENTIFIER.test(p.name) ? [p.name] : [],
    );
    const plain = signs.length
      ? expr.replace(new RegExp(`(^|[(,])(\\s*)(?:${signs.join('|')})\\s*\\*\\s*`, 'g'), '$1$2')
      : expr;
    return numeric(withNames(plain, (name) => this.nameOf(name, post, equation)));
  }

  private nameOf(name: string, post: boolean, equation?: string): string {
    const { kind, at } = this.tree.meaning(name, '', post);
    const split = at.path === '' ? undefined : splitProvide(name);
    if (split) return this.memberName(split[0], split[1]);
    const ownQuantity =
      kind === 'device' || (name === equation && !!ownLine(this.lines) && DEVICE_NAMES.has(name));
    if (ownQuantity) return `${this.own}.${name}`;
    if (kind === 'param') return this.values.get(name) ?? name;
    return kind === 'nothing' ? withDots(name) : name;
  }

  /** What the new sheet calls the scalar `name` of one of its transistors or blocks. */
  private memberName(member: string, name: string): string {
    const plain = `${member}.${withDots(name)}`;
    const line = this.lines.transistors.find((t) => t.name === member);
    if (!line) {
      const provided = this.blocks.get(member)?.sheet.provided.get(name);
      return provided === undefined ? plain : `${member}.${provided}`;
    }
    const entry = line.entries.find((p) => p.name === name);
    const value = this.tree.meaning(name, `${member}${PATH_SEP}`).kind === 'param' && entry;
    if (!value || this.reading.has(plain)) return plain;
    this.reading.add(plain);
    const said = this.say(line.params?.[name] ?? value.value, false);
    this.reading.delete(plain);
    return String(said);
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
      } else if (holds(p) && node) this.held.set(p.name, node);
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
    const axis = (this.doc.operatingAxes ?? []).find((a) => a.param === name);
    if (p.role !== 'spec' && !axis)
      return only<FileChoice>({
        ...about,
        owner: 'choice',
        value: finds(p) ? undefined : p.value,
        range: p.range,
        found: p.found,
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
    const repeated = this.given.repeated.has(`p:${name}`);
    if (node) {
      this.removed({ what: node, range, why: 'circuit' });
      if (repeated) this.removed({ what: String(left), is: right, why: 'circuit' });
      else this.require(left, right);
      return undefined;
    }
    if (repeated && !this.readByKept(name)) {
      const is = assignments(p).find((x) => !this.reads(x, name));
      if (is !== undefined) {
        this.equations.push(only({ name, label: p.label, expr: this.say(is), unit, note }));
        this.removed({ what: name, range, why: 'circuit' });
        return undefined;
      }
      const by = this.statements().find(
        (s) => this.repeats(s) && !this.used.has(s.id) && this.reads(s.expr, name, false),
      );
      if (by) {
        this.used.add(by.id);
        this.require(by.what, this.say(by.expr, false));
      } else this.toSet({ what: name, is: p.value, why: 'not set' });
    } else this.require(left, right);
    const limited = LIMITED_BY_TABLE.has(unit);
    if (limited) this.removed({ what: name, range, why: 'table' });
    return only<FileChoice>({
      ...about,
      owner: 'choice',
      range: limited ? undefined : range,
      note,
    });
  }

  /** A typed value under a gate whose voltage stays when the conditions change. */
  private hold(p: SheetVar & { hold: string }): void {
    const said = this.say(p.hold);
    const node = this.held.get(p.name);
    if (this.wired && balancedBy(this.lines, p).length)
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
    return this.wired && byCircuit && this.given.repeated.has(id);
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
    const levels = Object.entries(this.lines.levels ?? {});
    if (!this.wired) {
      for (const [node, expr] of levels)
        this.toSet({ what: nodeVoltage(node), is: this.say(expr), why: 'no form' });
      return;
    }
    const forms = formsOf(this.tree);
    const formOf = (expr: string): string => canon(forms.srcIn(expr, this.tree.top));
    const gates = new Set(
      this.lines.params.flatMap((p) => (holds(p) && this.held.has(p.name) ? [formOf(p.hold)] : [])),
    );
    const bySource = heldBySource(
      this.tree,
      levels.map(([node]) => node),
    );
    for (const [node, expr] of levels) {
      const said = this.say(expr);
      if (gates.has(formOf(String(expr))))
        this.removed({ what: nodeVoltage(node), is: said, why: 'circuit' });
      else if (bySource.has(node) && this.typed(expr)) this.imposed.set(node, said);
      else this.require(nodeVoltage(node), said);
    }
  }

  /** A typed voltage of a transistor that nothing else gives, as a voltage of its nodes. */
  private voltage(line: TransistorLine, on: DeviceNodes, quantity: string, expr: string): void {
    const [x, y] = TERMINAL_VOLTAGES[quantity];
    const [high, low] = line.polarity === 'p' ? [on[y], on[x]] : [on[x], on[y]];
    const said = this.say(expr, false);
    const bySource = low === GROUND && heldBySource(this.tree, [high]).has(high);
    if (bySource && this.typed(expr) && !this.imposed.has(high)) this.imposed.set(high, said);
    else if (high === GROUND) this.require(nodeVoltage(low), `-(${said})`);
    else this.require(nodeVoltage(high, low === GROUND ? undefined : low), said);
  }

  /** Whether a typed voltage of a transistor is positive in the direction that its current flows. The
   *  sign of one of a p-channel transistor is that of its table, unless the sheet says otherwise. */
  private hasKnownSign({ polarity }: TransistorLine, expr: string): boolean {
    if (polarity !== 'p' || /^\s*abs\s*\(/.test(expr)) return true;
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
    const doc = line.block?.doc;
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
      if (this.repeats(s) && (placements.length || !isVoltage)) {
        if (!this.used.has(s.id))
          this.removed({ what, is: this.say(expr, false), why: isVoltage ? 'nodes' : 'current' });
      } else if (quantity === 'id' && placements.length === 1 && this.isFed(placements[0].d))
        this.sources.push({
          port: placements[0].d,
          value: this.say(expr, false),
          id: what,
          type: line.polarity,
        });
      else if (!isVoltage || !placements.length) {
        states[quantity] = this.say(expr, false);
        const entry = line.entries.find((p) => p.name === line.states[quantity]?.written.trim());
        if (entry?.note) notes.push(`${quantity}: ${entry.note}`);
      } else if (this.hasKnownSign(line, expr))
        for (const on of placements) this.voltage(line, on, quantity, expr);
      else this.toSet({ what, is: this.say(expr, false), why: 'no form' });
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
    const { ports, levels = {} } = this.lines;
    return !!ports?.includes(node) && !(node in levels) && hasOneCurrent(this.tree, node);
  }

  private members(): string[] {
    return [...this.lines.transistors, ...this.lines.blocks].map((x) => x.name);
  }

  private simplifications(
    list: readonly SheetSimplification[] | undefined,
  ): FileSimplification[] | undefined {
    return list?.map((s) => (typeof s === 'string' ? s : { ...s, vds: this.say(s.vds, false) }));
  }

  /** The current from outside at a port, as a part that is there where the sheet is used alone. */
  private sourceAt({ port, value, type }: Source): FileElement {
    const names = [...this.members(), ...(this.doc.elements ?? []).map((e) => e.name)];
    return {
      name: this.free(`i_${port}`, names),
      kind: 'I',
      between: type === 'p' ? [port, GROUND] : [GROUND, port],
      value,
      testbench: true,
    };
  }

  // --- the blocks ------------------------------------------------------------------------------

  /** Converts the sheet of a block, once for each sheet, and gives it a name in this file. */
  private readBlock({ name: block, ref, at }: LinedBlock): void {
    const doc = this.doc.blocks?.[at]?.doc;
    if (!doc || this.blocks.has(block)) return;
    const text = JSON.stringify(doc);
    const base = ref ?? block;
    let name = base;
    for (let i = 2; (this.copies.get(name)?.text ?? text) !== text; i++) name = `${base}-${i}`;
    if (name !== base) this.removed({ what: `${block}.ref`, is: base, why: 'other sheet' });
    let copy = this.copies.get(name);
    if (!copy) {
      const own = this.stored.blocks?.[at]?.doc;
      const hit = own || ref === undefined ? undefined : this.run.library?.get(ref);
      const stored = own ?? (hit && 'doc' in hit ? hit.doc : doc);
      const path = this.copy === undefined ? name : `${this.copy}, ${name}`;
      const sheet = new Conversion(doc, stored, this.run, ref, path);
      const libraryVersion = own || ref === undefined ? undefined : this.run.versionOf?.(ref);
      copy = { name, text, sheet, libraryVersion };
      this.copies.set(name, copy);
    }
    this.blocks.set(block, copy);
  }

  private block(block: LinedBlock): FileBlock {
    const { name, ref, device, ports, nodes } = block;
    const copy = this.blocks.get(name);
    const sheet = copy?.sheet;
    if (!copy) this.toSet({ what: name, is: ref, why: 'no sheet' });
    if (nodes !== undefined) this.toSet({ what: name, is: JSON.stringify(nodes), why: 'no form' });
    const params: [string, Expression][] = [];
    for (const [key, expr] of Object.entries(block.params ?? {})) {
      const said = this.say(expr, false);
      const why = sheet?.gone.get(key);
      const outside = sheet?.atPort.get(key);
      const node = outside && ports?.[outside.port];
      if (outside && !node)
        this.toSet({ what: `${name}.${outside.port}`, is: said, why: 'not set' });
      else if (outside?.id)
        this.removed({ what: `${name}.${outside.id}`, is: said, why: 'current' });
      else if (node) this.removed({ what: nodeVoltage(node), is: said, why: 'nodes' });
      else if (why === undefined) params.push([key, said]);
      else if (key in GENERIC && said !== GENERIC[key] && !(said === key && this.isGeneric(key)))
        this.toSet({ what: `${name}.${key}`, is: said, why: 'coefficient' });
      else this.removed({ what: `${name}.${key}`, is: said, why });
    }
    return only({
      name,
      ref: copy?.name ?? ref,
      device,
      ports,
      params: params.length ? Object.fromEntries(params) : undefined,
      simplifications: this.simplifications(block.simplifications),
    });
  }

  /** The params that only the voltage or the current from outside at a port reads. Those count where
   *  the sheet is used alone, so a parent has no value to pass. */
  private portValues(file: FileSheet): void {
    const { params = [], ports, imposed = {}, required = {} } = file;
    const outside = [
      ...Object.entries(imposed).map(([port, value]) => ({ port, value, id: undefined })),
      ...Object.entries(required).map(([left, value]) => ({
        port: nodeOfVoltage(left) ?? '',
        value,
        id: undefined,
      })),
      ...this.sources,
    ];
    const others = [
      ...expressionsOf({ ...file, elements: file.elements?.filter((e) => !e.testbench) }),
      ...Object.keys(required),
    ];
    for (const { name } of params) {
      const [first, ...more] = outside.filter(({ value }) => reads(String(value), name));
      if (!first || more.length || first.value !== name || !ports?.includes(first.port)) continue;
      if (!others.some((x) => reads(String(x), name)))
        this.atPort.set(name, only({ port: first.port, id: first.id }));
    }
  }

  // --- the results -----------------------------------------------------------------------------

  /** The transistors of this sheet as an equation of `parent` reads them, where `passed` gives what
   *  the parent sets for each param. */
  private sizedIn(block: string, passed: ReadonlyMap<string, Expression>): Sized[] {
    const inParent = (x: unknown): Expression | undefined => passed.get(String(x));
    return this.sized.map((t) => ({
      name: `${block}.${t.name}`,
      W: inParent(t.W),
      L: inParent(t.L),
      gm_id: inParent(t.gm_id),
    }));
  }

  /** Whether a mismatch coefficient of this sheet has the value that a table without one gets. */
  private isGeneric(name: string): boolean {
    const p = this.lines.params.find((x) => x.name === name);
    return !!p && p.value === GENERIC[name] && !solvedRelation(p);
  }

  private check(c: SheetCheck): FileCheck {
    const { id, label, op, tolPct, displayUnit, justification, note } = c;
    const kind = c.kind === 'advisory' ? 'advisory' : 'critical';
    const [lhs, rhs] = [this.say(c.lhs), this.say(c.rhs)];
    return only({ id, label, kind, lhs, op, rhs, tolPct, displayUnit, justification, note });
  }

  /**
   * The name of each scalar that this sheet provides. One that is not a name of the new sheet gets an
   * equation of its old name, so that a parent can read it. An old parent works out the mismatch of a
   * transistor from the W and the gm/ID that this sheet provides, so with those two it provides the
   * mismatch as well.
   */
  private provides(): string[] | undefined {
    const names = this.doc.provides?.map((name) => {
      const said = String(this.say(name));
      let as = said;
      if (!/^\w+(\.\w+)*$/.test(said) || NUMBER.test(said)) {
        as = name.replaceAll(PROVIDE_SEP, '_');
        this.equations.push({ name: as, expr: numeric(said) });
      }
      this.provided.set(name, as);
      return as;
    });
    const mismatch = this.sized
      .filter((t) => ['W', 'gm_id'].every((q) => names?.includes(`${t.name}.${q}`)))
      .flatMap((t) => MISMATCH.map((q) => `${t.name}.${q}`));
    return names && [...names, ...mismatch];
  }

  private goal(): FileGoal | undefined {
    const open = this.lines.params.filter(finds);
    const longest = open.filter((p) => p.prefer === 'max').map((p) => p.name);
    if (open.length === 1 && longest.length) return { max: longest[0] };
    for (const what of longest) this.toSet({ what, is: 'max', why: 'no form' });
    return undefined;
  }

  /** The ends of each slider. No result reads them. */
  private sweeps(): Record<string, FileRange<number>> | undefined {
    const out: [string, FileRange<number>][] = [];
    for (const { name, min, max, role, range } of this.lines.params) {
      if (this.gone.has(name) || (min === undefined && max === undefined)) continue;
      out.push([name, only({ min, max })]);
      if (role !== 'spec' && !range && min !== undefined && max !== undefined)
        this.run.report.sweeps.push(only({ sheet: this.copy, choice: name, min, max }));
    }
    return out.length ? Object.fromEntries(out) : undefined;
  }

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
    this.sized = transistors.filter((t): t is FileSized => !('placed' in t));
    const provides = this.provides();
    const sized = [
      ...this.sized,
      ...blocks.flatMap(({ name, params = {} }) => {
        const passed = new Map(Object.entries(params));
        return this.blocks.get(name)?.sheet.sizedIn(name, passed) ?? [];
      }),
    ];
    const generic = Object.keys(GENERIC).every((k) => this.isGeneric(k));
    const mismatch = (x: Expression): Expression =>
      generic && typeof x === 'string' ? withMismatch(x, sized) : x;
    const equations = [
      ...doc.equations.map((e) => only({ ...e, expr: this.say(e.expr, true, e.name) })),
      ...this.equations,
    ].map((e) => ({ ...e, expr: mismatch(e.expr) }));
    const checks = doc.checks
      .map((c) => this.check(c))
      .map((c) => ({ ...c, lhs: mismatch(c.lhs), rhs: mismatch(c.rhs) }));
    for (const end of doc.operatingRange ?? [])
      this.toSet({ what: end.name, is: JSON.stringify(end.set), why: 'no form' });
    for (const { name } of doc.analyses ?? []) this.removed({ what: name, why: 'unread' });
    for (const node of this.given.tooMany ?? [])
      this.toSet({ what: nodeVoltage(node), why: 'too many' });
    for (const node of this.given.notSet ?? [])
      this.toSet({ what: nodeVoltage(node), why: 'not set' });
    const sheets = [...this.copies.values()].map(({ name, libraryVersion, sheet }): FileCopy =>
      only({ name, libraryVersion, sheet: sheet.file }),
    );
    const some = <T>(list: readonly T[]): T[] | undefined => (list.length ? [...list] : undefined);
    const names = <T>(map: ReadonlyMap<string, T>): Record<string, T> | undefined =>
      map.size ? Object.fromEntries(map) : undefined;
    const sweeps = this.sweeps();
    const file: FileSheet = only({
      formatVersion: FILE_VERSION,
      title: doc.title,
      description: doc.description,
      params: some(params),
      ports: doc.ports,
      imposed: names(this.imposed),
      required: names(this.required),
      feedback: doc.feedback,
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
    this.portValues(file);
    return this.withoutCoefficients(file, generic);
  }

  /** Leaves out each mismatch coefficient that nothing reads any more. One that is still read stays a
   *  typed value of the designer, because no table states it. */
  private withoutCoefficients(file: FileSheet, generic: boolean): FileSheet {
    const { params, imposed = {}, required = {} } = file;
    const all = [
      ...expressionsOf(file),
      ...Object.values(imposed),
      ...Object.entries(required).flat(),
    ];
    const kept = params?.filter(({ name, value }) => {
      if (!(name in GENERIC)) return true;
      if (!generic || all.some((x) => reads(String(x), name))) {
        this.toSet({ what: name, is: value, why: 'coefficient' });
        return true;
      }
      this.gone.set(name, 'table');
      this.removed({ what: name, is: value, why: 'table' });
      return false;
    });
    return only({ ...file, params: kept });
  }
}

/** Every expression of a sheet, without those of its node voltages. */
function expressionsOf(file: FileSheet): Expression[] {
  const { params = [], blocks = [], transistors = [], elements = [] } = file;
  const { equations = [], checks = [], provides = [] } = file;
  const simplified = [file, ...blocks, ...transistors].flatMap(
    (x) => (x as Pick<FileSheet, 'simplifications'>).simplifications ?? [],
  );
  return [
    ...params.flatMap((p) => Object.values(('operatingRange' in p && p.operatingRange) || {})),
    ...blocks.flatMap((b) => Object.values(b.params ?? {})),
    ...transistors.flatMap((t) =>
      Object.entries(t).flatMap(([k, v]) => (QUANTITIES.includes(k) ? [v as Expression] : [])),
    ),
    ...elements.flatMap((e) => ('value' in e ? [e.value] : [])),
    ...equations.map((e) => e.expr),
    ...checks.flatMap((c) => [c.lhs, c.rhs]),
    ...simplified.flatMap((s) => (typeof s !== 'string' && s.vds !== undefined ? [s.vds] : [])),
    ...provides,
  ];
}
