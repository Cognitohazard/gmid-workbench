// The laws of a circuit and the statements of its sheet as relations between the same unknowns: the
// node voltages, the currents, the sizes and the values. The count of the statements (count.ts) matches
// them. They hold the wiring and the names in each expression, and no table and no value. An unknown has
// the name that the graph of the sheet gives it (structure.ts). Pure; zero DOM.

import { isSupply } from '@gmid/circuit-drawing';
import { nodeOfName } from '../expr';
import type { NetlistAbout } from '../types';
import { eitherWay, nodeRules, type NodeCurrent } from './balances';
import { componentId } from './currents';
import {
  flatCircuit,
  nodesIn,
  statesWiring,
  wireAt,
  type FlatCircuit,
  type FlatDevice,
  type FlatElement,
} from './flat';
import { signsOf } from './forms';
import { add, atomPoly, normalizeSrc, type Poly } from './linear';
import {
  inNameOrder,
  isLine,
  passedTo,
  solvedRelation,
  type LineEntry,
  type LinedSheet,
  type LinedVar,
  type TransistorLine,
} from './lines';
import {
  COORDINATES,
  partsOf,
  reach,
  treeOf,
  widthInvariant,
  type Level,
  type SheetTree,
} from './structure';
import { expressionSites } from './sites';
import { GROUND, PATH_SEP, type DeviceNodes } from './types';
import { nodeId } from './voltages';

/** A place in a sheet where a statement stands, or where one can stand. */
export interface StatementPlace extends LineEntry {
  readonly list: 'params' | 'transistors' | 'elements' | 'blocks' | 'imposed' | 'required';
}

/** An expression, with the unknown that each name in it stands for. */
export interface Said {
  readonly expr: string;
  readonly binds: Readonly<Record<string, string>>;
  /** The path of the level that it is read at, and whether after the sizing there (SheetTree.meaning). */
  readonly at: string;
  readonly post: boolean;
}

export interface Relation {
  readonly id: string;
  readonly reads: readonly string[];
  /** The relation as a sum that is zero. Absent where it is no such sum, as for the table of a
   *  transistor. */
  readonly form?: Poly;
  /** The expressions in it. */
  readonly said?: readonly Said[];
  /** The voltage over a resistor, which is its current times the value that `said` gives. */
  readonly across?: Poly;
  /** The unknowns outside its expressions that follow from it when all the others are known. */
  readonly gives?: readonly string[];
  /** Where the designer can clear the statement, or fill it in. */
  readonly at?: StatementPlace;
  /** The node whose currents it balances. */
  readonly node?: string;
}

/** What gives the voltage of a node: the balance of its currents, or something outside the sheet, which
 *  feeds it or drives the gates on it. */
export type NodeKind = 'balanced' | 'fed' | 'gates';

/** A node of the circuit, with the sheet that names it and its name there. */
export interface CircuitNode {
  readonly kind: NodeKind;
  readonly sheet: string;
  readonly name: string;
}

/** The two terminals that each voltage of a transistor lies between. */
export const ENDS = { vgs: ['g', 's'], vds: ['d', 's'], vsb: ['b', 's'] } as const;
const VOLTAGES = Object.keys(ENDS) as (keyof typeof ENDS)[];

/** Whether a quantity of a transistor belongs to its operating point, whatever its width is. */
export const isOfPoint = (quantity: string): boolean =>
  quantity === 'L' || widthInvariant(quantity);

/** The path of the sheet that a transistor or a value of a level stands in. */
export const sheetPath = (lv: Level): string =>
  isLine(lv.at) && lv.parent ? lv.parent.path : lv.path;

/** Where a value gets a number. The sheet around a block sets the values of the block. */
export const placeOfValue = (
  { at, path, member, parent }: Level,
  { name }: LinedVar,
): StatementPlace =>
  parent && member && !isLine(at)
    ? { sheet: parent.path, list: 'blocks', name: member.name, key: name }
    : { sheet: path, list: 'params', name, key: 'value' };

/** Whether an unknown is a voltage of a transistor that is never negative while it conducts. */
const isPositive = (id: string): boolean => {
  const { kind, name } = partsOf(id);
  return kind === 'device' && (name === 'vgs' || name === 'vds');
};

/** What the unknowns of one placement of a transistor start with. */
const placementId = ({ at }: FlatDevice, i: number): string =>
  i ? `d:${at.path.slice(0, -PATH_SEP.length)}[${i}]${PATH_SEP}` : `d:${at.path}`;

/** The unknown that stands for a current at a node. */
const currentId = (c: NodeCurrent): string =>
  'device' in c
    ? `${placementId(c.device, c.device.wires.indexOf(c.on))}id`
    : componentId(c.element);

/** The voltage of a node as a form. */
const voltage = (wire: string): Poly => (wire === GROUND ? new Map() : atomPoly(nodeId(wire)));
/** The voltages between two nodes, as the unknowns that they read. */
const ends = (a: string, b: string): string[] =>
  a === b ? [] : [a, b].filter((w) => w !== GROUND).map((w) => nodeId(w));

/** The names in a statement that nothing defines. */
export interface Undefined {
  readonly at: StatementPlace;
  readonly names: readonly string[];
}

/** The relations of a sheet with those of its blocks. */
export class Relations {
  /** What holds in each circuit: the tables, the wiring and Kirchhoff's current law. */
  readonly laws: Relation[] = [];
  /** The equations, and each value with a number or an expression. */
  readonly algebra: Relation[] = [];
  readonly statements: Relation[] = [];
  /** What is known without a statement, or is reported in another way. Each counts only where nothing
   *  else gives the unknown. */
  readonly known: Relation[] = [];
  /** The open choices, each with the level of its sheet. */
  readonly open: { readonly id: string; readonly p: LinedVar; readonly lv: Level }[] = [];
  /** What is still to set in any case: each spec without a value, and each node that is fed from outside
   *  and that no statement names. */
  readonly missing: StatementPlace[] = [];
  /** The relations of the statements that read a name which nothing defines, by their ids. A transistor
   *  names such a name itself, and so does a value or an equation. */
  readonly unread = new Map<string, Undefined>();
  /** The nodes whose currents all flow one way, where no statement gives the voltage. */
  readonly oneWay: NetlistAbout[] = [];
  private readonly stuck = new Map<string, NetlistAbout>();
  /** The relations that stand in for the statements in `missing` and for the parts that the nodes in
   *  `oneWay` need, by their ids. */
  readonly absent = new Set<string>();
  /** The nodes that are fed from outside, or that only gates connect to, and that need a voltage and have
   *  none yet. */
  readonly empty = new Map<string, StatementPlace>();
  /** The nodes whose voltage the tool finds. */
  readonly toFind = new Map<string, StatementPlace>();
  /** The choices that are the values of resistors of this sheet. */
  readonly ofResistors = new Set<string>();
  /** The values that have an operating range. */
  readonly ranged: ReadonlySet<string>;
  /** The values with a number. */
  readonly fixed = new Map<string, number>();
  /** The values that are an operating point: a length, a gm/ID or a voltage. */
  readonly points = new Set<string>();
  /** The nodes of the circuit by their names there. Empty for a sheet that is no circuit. */
  readonly nodes = new Map<string, CircuitNode>();
  /** The nodes that a loop outside the sheet drives. */
  readonly driven: ReadonlySet<string>;
  /** The nodes that a capacitor joins to a signal. A gate there needs no source, and one would hold it
   *  still. An example is the summing node of a switched-capacitor amplifier. */
  private readonly coupled = new Set<string>();
  /** The left sides of `required` that such loops hold: each node that one reads has a loop or a source. */
  readonly regulated: ReadonlySet<string>;
  /** Each transistor on the nodes of its first placement. */
  readonly placed = new Map<Level, DeviceNodes>();
  readonly tree: SheetTree;
  private readonly quantities = new Map<Level, Set<string>>();

  constructor(written: LinedSheet) {
    // Where several statements are equally right, the count names the same one for every order of the file.
    const sheet = inNameOrder(written);
    this.tree = treeOf(sheet);
    this.driven = new Set(Object.values(sheet.feedback ?? {}));
    this.ranged = new Set(sheet.operatingAxes?.map(({ param }) => `p:${param}`));
    const loops = Object.keys(sheet.feedback ?? {});
    const held = new Set([...loops, ...Object.keys(sheet.levels ?? {})]);
    this.regulated = new Set(
      Object.keys(sheet.required ?? {}).filter((left) => {
        const nodes = this.tree.nodesRead(left);
        return nodes.some((w) => loops.includes(w)) && nodes.every((w) => held.has(w));
      }),
    );
    const levels = [...this.tree.levels.values()];
    for (const lv of levels) this.values(lv);
    for (const lv of levels) if (!isLine(lv.at)) this.required(lv, lv.at);
    const isCircuit = statesWiring(sheet) && sheet.nodes !== 'none';
    if (isCircuit) this.circuit(levels);
    for (const lv of levels) if (lv.line) this.transistor(lv, lv.line, isCircuit);
    this.sources(levels);
    for (const [lv, all] of this.quantities) this.table(lv, all);
    this.pointsAround(levels);
  }

  // --- what follows from what ------------------------------------------------------------------

  /** The unknowns that some values and equations follow from, with these. A walk goes no further than an
   *  unknown that `isEnd` says is one. */
  behind(ids: Iterable<string>, isEnd: (id: string) => boolean = () => false): Set<string> {
    return reach(ids, (id) => (isEnd(id) ? undefined : this.given.get(id)?.reads));
  }

  /** The value or the equation that an expression is a name of, through the sheets around it. Undefined
   *  for an expression that is more than a name. */
  namedBy({ expr, binds }: Pick<Said, 'expr' | 'binds'>): string | undefined {
    let id: string | undefined;
    let next: string | undefined = binds[expr.trim()];
    while (next !== undefined && this.given.has(next)) {
      id = next;
      const [said]: readonly Said[] = this.given.get(id)?.said ?? [];
      next = said?.binds[said.expr.trim()];
    }
    return id;
  }

  /** Each value and equation with what gives it, by its id. */
  private get given(): ReadonlyMap<string, Relation> {
    return (this.givenBy ??= new Map(this.algebra.map((r) => [r.id, r])));
  }
  private givenBy?: ReadonlyMap<string, Relation>;

  // --- expressions -----------------------------------------------------------------------------

  /** Whether the sheet of a value reads it. A block is without its test bench, so the current of a source
   *  there has no reader, and the sheet around the block gives the current at the port. */
  private isRead(id: string, { at, path }: Level): boolean {
    if (isLine(at)) return true;
    return expressionSites(at).some(({ exprs }) =>
      exprs.some((expr) => this.tree.reads(String(expr), path).ids.includes(id)),
    );
  }

  /** What an expression reads, and its form. Each quantity of a transistor gets its table. */
  private read(expr: string, path: string, post = true) {
    const { ids, binds } = this.tree.reads(expr, path, post);
    for (const { kind, path: at, name } of ids.map(partsOf)) {
      const lv = this.tree.levels.get(at);
      if (kind === 'device' && lv) this.quantity(lv, name);
    }
    const form = normalizeSrc(
      expr,
      (name) => (Object.hasOwn(binds, name) ? atomPoly(binds[name]) : undefined),
      // The size of a gate or a drain voltage is that voltage, because the transistor conducts.
      (name) => (Object.hasOwn(binds, name) && isPositive(binds[name]) ? 1 : undefined),
    );
    return { reads: ids, form, said: { expr, binds, at: path, post } };
  }

  /** The relation that an unknown is what an expression says. */
  private is(id: string, expr: string, path: string, post = true): Omit<Relation, 'id'> {
    const { reads, form, said } = this.read(expr, path, post);
    const sum = add(atomPoly(id), form, -1);
    return { reads: [id, ...reads], form: sum, said: [said], gives: [id] };
  }

  /** The relation that two expressions are equal. */
  private equal(left: string, right: string, path: string): Omit<Relation, 'id'> {
    const [a, b] = [left, right].map((x) => this.read(x, path));
    const reads = [...a.reads, ...b.reads];
    return { reads, form: add(a.form, b.form, -1), said: [a.said, b.said] };
  }

  /** Notes the names in the expressions of a statement that nothing defines. */
  private checkNames(id: string, at: StatementPlace, exprs: unknown[], path: string): void {
    const names = [...new Set(exprs.flatMap((expr) => this.tree.undefinedIn(expr, path)))];
    if (names.length) this.unread.set(id, { at, names });
  }

  /** A quantity of a transistor, as an unknown. */
  private quantity(lv: Level, q: string): string {
    const all = this.quantities.get(lv);
    if (all) all.add(q);
    else this.quantities.set(lv, new Set([q]));
    return `d:${lv.path}${q}`;
  }

  // --- the operating point ---------------------------------------------------------------------

  /** Notes that a value is an operating point, where `expr` is that value and nothing else. */
  private isPoint(expr: string, path: string, post = true): void {
    const { binds } = this.tree.reads(expr, path, post);
    const name = expr.trim();
    if (Object.hasOwn(binds, name) && partsOf(binds[name]).kind === 'param')
      this.points.add(binds[name]);
  }

  /** What is an operating point in a block is one in the sheet around it too. `levels` has each sheet
   *  after the one around it. */
  private pointsAround(levels: readonly Level[]): void {
    for (const { path, params, member, parent } of [...levels].reverse())
      for (const { name } of params) {
        const over = member && passedTo(member, name);
        if (over !== undefined && parent && this.points.has(`p:${path}${name}`))
          this.isPoint(over, parent.path, false);
      }
  }

  // --- the values and the equations ------------------------------------------------------------

  private values(lv: Level): void {
    const { path, member, parent } = lv;
    for (const p of lv.params as readonly LinedVar[]) {
      const id = `p:${path}${p.name}`;
      const own: StatementPlace = {
        sheet: sheetPath(lv),
        list: 'params',
        name: p.name,
        key: 'value',
      };
      const over = member && passedTo(member, p.name);
      const solved = solvedRelation(p);
      if (solved) {
        const equal = this.equal(solved.lhs, solved.rhs, path);
        this.statements.push({ id: `c:${path}${p.name}`, ...equal, at: own });
        if (p.expr === undefined) this.open.push({ id, p, lv });
        else this.algebra.push({ id, ...this.is(id, p.expr, path) });
      } else if (over !== undefined && parent)
        this.algebra.push({ id, ...this.is(id, over, parent.path, false) });
      else if (p.expr !== undefined) this.algebra.push({ id, ...this.is(id, p.expr, path) });
      else if (p.open && parent && !this.isRead(id, lv)) continue;
      else if (p.open && p.role !== 'spec') this.open.push({ id, p, lv });
      else {
        // The tool looks for no spec, so one without a value is still to set in any case.
        if (p.open) {
          this.missing.push(placeOfValue(lv, p));
          this.absent.add(id);
        } else this.fixed.set(id, p.value);
        // A choice can stay open in place of its number, and a spec can't.
        const at = p.role === 'spec' ? undefined : own;
        this.algebra.push({ id, reads: [id], form: atomPoly(id), gives: [id], at });
      }
    }
    for (const { name, expr } of lv.equations) {
      const id = `e:${path}${name}`;
      this.algebra.push({ id, ...this.is(id, expr, path) });
    }
  }

  /** What the design of a sheet must reach. */
  private required({ path }: Level, { required = {} }: LinedSheet): void {
    for (const [left, right] of Object.entries(required)) {
      const at: StatementPlace = { sheet: path, list: 'required', name: left };
      const id = `r:${path}${left}`;
      this.statements.push({ id, ...this.equal(left, right, path), at });
      this.checkNames(id, at, [left, right], path);
      if (nodeOfName(left.replace(/\s/g, '')) !== undefined) this.isPoint(right, path);
    }
  }

  // --- the circuit -----------------------------------------------------------------------------

  private circuit(levels: readonly Level[]): void {
    const flat = flatCircuit(levels);
    for (const { sheet, wire, written, expr } of flat.levels) {
      const { path } = sheet.at;
      const at: StatementPlace = { sheet: path, list: 'imposed', name: written };
      const is = this.is(nodeId(wire), String(expr), path);
      const id = `l:${path}${written}`;
      this.statements.push({ id, ...is, at });
      this.checkNames(id, at, [expr], path);
      this.isPoint(String(expr), path);
    }
    for (const e of flat.elements) this.component(e);
    this.couplings(flat);

    const names = new Map(
      [...flat.sheets]
        .reverse()
        .flatMap(({ at, doc, rename }) =>
          [...nodesIn(doc)].map((name) => [rename(name), { sheet: at.path, name }] as const),
        ),
    );
    const enter = (w: string, kind: NodeKind): void =>
      void this.nodes.set(w, { kind, ...(names.get(w) ?? { sheet: '', name: w }) });
    const unread = nodesOfUnreadBlocks(levels);
    const loose = new Set([...unread, ...nodesOfUnsupported(levels)]);
    for (const [w, { currents, rule }] of nodeRules(flat, () => 1)) {
      if (w === GROUND) continue;
      const isBalanced = rule === 'balanced' && !loose.has(w);
      enter(w, isBalanced ? 'balanced' : 'fed');
      const { sheet, name } = this.nodes.get(w)!;
      if (rule === 'stuck' && !loose.has(w) && !currents.some(isAgainst))
        this.stuck.set(w, oneWayAt(`${sheet}${name}`, currents));
      if (!isBalanced) continue;
      const reads = currents.map(currentId);
      const form = currents.reduce<Poly>(
        (sum, c, i) => add(sum, atomPoly(reads[i]), c.into),
        new Map(),
      );
      this.laws.push({ id: `k:${w}`, reads, form, gives: reads, node: w });
    }
    for (const w of unread) this.known.push({ id: `s:${w}`, reads: [nodeId(w)] });

    /** The V_GS of the first transistor of each type on a gate node and a source node. */
    const firsts = new Map<string, string>();
    for (const device of flat.devices) {
      this.placed.set(device.at, device.wires[0]);
      device.wires.forEach((on, i) => {
        for (const w of [on.d, on.g, on.s, on.b])
          if (w !== GROUND && !this.nodes.has(w)) enter(w, 'gates');
        const of = placementId(device, i);
        const { m, k } = signsOf(device.line.polarity, { axis: 1 });
        for (const q of VOLTAGES) {
          const [a, b] = ENDS[q].map((end) => on[end]);
          const id = `${of}${q}`;
          const pair = JSON.stringify([m, a, b]);
          const first = q === 'vgs' ? firsts.get(pair) : undefined;
          if (first) {
            const form = add(atomPoly(id), atomPoly(first), -1);
            this.laws.push({ id: `w:${id}`, reads: [id, first], form });
            continue;
          }
          if (q === 'vgs') firsts.set(pair, id);
          const across = add(voltage(a), voltage(b), -1);
          const form = add(atomPoly(id), across, q === 'vsb' ? -k : -m);
          this.laws.push({ id: `w:${id}`, reads: [id, ...ends(a, b)], form });
        }
        // A second placement has the same size, with voltages and a current of its own.
        if (i) this.current(device.at, device.line, of);
      });
    }
  }

  /** What each node that is fed from outside still needs. A sheet states its voltage, or says that the tool
   *  finds it. No law gives the voltage of a supply, so without a statement that names it, by itself or as
   *  an end of a transistor voltage, it is missing in any case. */
  private sources(levels: readonly Level[]): void {
    for (const { sheet, written, wire } of flatCircuit(levels).toFind)
      if (this.nodes.has(wire))
        this.toFind.set(wire, { sheet: sheet.at.path, list: 'imposed', name: written });
    /** The nodes that a statement gives as they are. */
    const stated = new Set([
      ...this.known.flatMap(({ reads }) => reads),
      ...this.statements.flatMap(({ at, reads, said = [] }) =>
        at?.list === 'imposed'
          ? [reads[0]]
          : at?.list === 'required'
            ? said.flatMap(({ expr, binds }) =>
                nodeOfName(expr.replace(/\s/g, '')) === undefined ? [] : Object.values(binds),
              )
            : [],
      ),
    ]);
    const read = new Set(this.laws.flatMap((law) => law.reads));
    const named = new Set([...this.statements, ...this.known].flatMap((r) => r.reads));
    // The law of a V_GS that equals an earlier one names that one, so the last law goes first.
    for (const { id, reads } of [...this.laws].reverse())
      if (id.startsWith('w:') && named.has(reads[0])) for (const end of reads) named.add(end);
    // The gm/ID of a diode-connected transistor gives the voltage of a bias port, but none gives a supply.
    const gated = new Set([...this.placed.values()].map((on) => on.g));
    for (const [w, { kind, sheet, name }] of this.nodes) {
      const id = nodeId(w);
      if (kind === 'balanced' || !read.has(id) || this.toFind.has(w)) continue;
      const at: StatementPlace = { sheet, list: 'imposed', name };
      const isCoupled = kind === 'gates' && this.coupled.has(w);
      if (kind === 'fed' && !named.has(id) && !gated.has(w)) {
        const about = this.stuck.get(w);
        if (about && about.devices!.length > 1) this.oneWay.push(about);
        else this.missing.push(at);
        this.laws.push({ id: `s:${w}`, reads: [id] });
        this.absent.add(`s:${w}`);
      } else if (!stated.has(id) && !this.driven.has(w) && !isCoupled) this.empty.set(w, at);
    }
  }

  /** Finds the nodes that a capacitor joins to a signal. One to ground or to a supply only keeps a bias
   *  voltage quiet, so its node still needs a source. */
  private couplings({ devices, elements }: FlatCircuit): void {
    const transistors = devices.flatMap(({ line: { polarity }, wires }) =>
      wires.map((nodes) => ({ polarity, nodes })),
    );
    for (const { element, from, to } of elements) {
      if (element.kind !== 'C') continue;
      if (!isSupply(to, transistors)) this.coupled.add(from);
      if (!isSupply(from, transistors)) this.coupled.add(to);
    }
  }

  /** The law of a component. A capacitor has none here, because it carries no direct current. */
  private component(e: FlatElement): void {
    const { element, sheet, from, to, idle } = e;
    const id = componentId(e);
    const value = String(element.value);
    const { reads, form, said } = this.read(value, sheet.at.path);
    const { path } = sheet.at;
    this.checkNames(id, { sheet: path, list: 'elements', name: element.name }, [value], path);
    const at: StatementPlace | undefined =
      typeof element.value === 'number'
        ? { sheet: path, list: 'elements', name: element.name, key: 'value' }
        : undefined;
    const across = add(voltage(from), voltage(to), -1);
    if (idle) this.laws.push({ id, reads: ends(from, to), form: across });
    else if (element.kind === 'R') {
      this.laws.push({
        id,
        reads: [id, ...ends(from, to), ...reads],
        said: [said],
        across,
        gives: [id],
        at,
      });
      const isChoice = sheet.at.params.some((p) => p.name === value && p.role !== 'spec');
      if (path === '' && isChoice) this.ofResistors.add(said.binds[value]);
    } else if (element.kind === 'V') {
      const sum = add(across, form, -1);
      this.laws.push({ id, reads: [...ends(from, to), ...reads], form: sum, said: [said], at });
    } else if (element.kind === 'I') this.laws.push({ id, ...this.is(id, value, path), at });
  }

  /** The table of a transistor, which gives its current at its size and its voltages. */
  private current({ path }: Level, line: TransistorLine, of: string): void {
    const id = `${of}id`;
    const point = [`d:${path}W`, `d:${path}L`, ...VOLTAGES.map((q) => `${of}${q}`)];
    this.laws.push({
      id: `t:${id}`,
      reads: [id, ...(line.capacitor ? [] : point)],
      gives: [id, `d:${path}W`],
    });
  }

  /** What the line of a transistor states, and what stands in for its nodes where it has none. */
  private transistor(lv: Level, line: TransistorLine, isCircuit: boolean): void {
    for (const q of [...COORDINATES, 'gm_id']) this.quantity(lv, q);
    this.current(lv, line, `d:${lv.path}`);
    for (const [key, said] of Object.entries(line.states)) {
      if (!said) continue;
      const at: StatementPlace = {
        sheet: sheetPath(lv),
        list: 'transistors',
        name: line.name,
        key,
      };
      const is = this.is(this.quantity(lv, key), said.written, said.at ?? lv.path, false);
      this.statements.push({ id: `g:${lv.path}${key}`, ...is, at });
      if (isOfPoint(key)) this.isPoint(said.written, said.at ?? lv.path, false);
    }
    if (this.placed.has(lv)) return;
    const id = (q: string): string => `d:${lv.path}${q}`;
    if (line.diode) this.laws.push({ id: `w:${id('vds')}`, reads: [id('vds'), id('vgs')] });
    // The body is on the source where the line doesn't say otherwise. A transistor of a circuit that
    // isn't on its nodes yet is named for that, and the circuit then gives its current.
    for (const q of isCircuit ? ['vsb', 'vds', 'id'] : ['vsb'])
      this.known.push({ id: `s:${id(q)}`, reads: [id(q)] });
  }

  /** The table gives each other quantity at the size and the voltages. A gm/ID gives a V_GS or a length,
   *  and no voltage of the drain or the body, because it hardly changes with these. */
  private table({ path }: Level, all: ReadonlySet<string>): void {
    const [L, vgs, ...others] = ['L', ...VOLTAGES].map((q) => `d:${path}${q}`);
    for (const q of all) {
      if (COORDINATES.includes(q)) continue;
      const id = `d:${path}${q}`;
      const gives = [id, ...(widthInvariant(q) ? [] : [`d:${path}W`])];
      const point = q === 'gm_id' ? [L, vgs] : [L, vgs, ...others];
      this.laws.push({ id: `t:${id}`, reads: [...gives, ...point], gives });
    }
  }
}

/** Whether a source is stated to carry its current against the way that the sheet draws it. */
const isAgainst = (c: NodeCurrent): boolean =>
  'element' in c && c.element.element.kind === 'I' && Number(c.element.element.value) < 0;

/** A node whose currents all flow one way, with the transistors and the sources that carry them. */
function oneWayAt(wire: string, currents: readonly NodeCurrent[]): NetlistAbout {
  const flowing = currents.filter((c) => !eitherWay(c));
  return {
    problem: 'one-way',
    wires: [wire],
    devices: [...new Set(flowing.map((c) => ('device' in c ? c.device.name : c.terminal)))],
    way: flowing[0].into > 0 ? 'in' : 'out',
  };
}

/** The nodes of `partsIn` each sheet, by their names in the circuit. */
function nodesOfParts(
  levels: readonly Level[],
  partsIn: (sheet: LinedSheet) => readonly Readonly<Record<string, unknown>>[],
): Set<string> {
  const wires = levels.flatMap((lv) =>
    isLine(lv.at)
      ? []
      : partsIn(lv.at)
          .flatMap((nodes) => Object.values(nodes))
          .flatMap((w) => (typeof w === 'string' && w !== GROUND ? [wireAt(lv, w)] : [])),
  );
  return new Set(wires);
}

/** The nodes of a part that has no law here. Its currents are not known, so no balance holds there, and
 *  the voltage is still to set where nothing else gives it. */
const nodesOfUnsupported = (levels: readonly Level[]): Set<string> =>
  nodesOfParts(levels, ({ unsupported = [] }) => unsupported.map((part) => part.nodes));

/** The nodes of a block whose sheet is missing. No balance holds there, and the block can give the
 *  voltage. The missing sheet is a finding of its own. */
const nodesOfUnreadBlocks = (levels: readonly Level[]): Set<string> =>
  nodesOfParts(levels, ({ blocks }) => blocks.flatMap((b) => (b.doc ? [] : [b.ports ?? {}])));

/** Whether a value to find has a range to search. A range has both of its ends. */
export const hasRange = ({
  range,
}: {
  readonly range?: { readonly min?: unknown; readonly max?: unknown };
}): boolean => range?.min !== undefined && range.max !== undefined;
