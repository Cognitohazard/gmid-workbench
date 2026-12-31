// The laws of a circuit and the statements of its sheet as relations between the same unknowns: the
// node voltages, the currents, the sizes and the values. The count of the statements (count.ts) matches
// them. They hold the wiring and the names in each expression, and no table and no value. An unknown has
// the name that the graph of the sheet gives it (structure.ts). Pure; zero DOM.

import { quantitiesIn, widthInvariant } from '../derive';
import { FINGERS } from '../namespace';
import { nodeOfName } from '../expr';
import { capacitanceOn } from '../smallsignal/terms';
import type { NetlistAbout } from '../types';
import { eitherWay, nodeRules, type NodeCurrent } from './balances';
import { capacitancesIn, partsOn, type NodePart } from './capacitance';
import { componentId } from './currents';
import {
  blocksWithoutSheet,
  flatCircuit,
  nodesIn,
  portsOf,
  statedAt,
  statesWiring,
  supplyTest,
  transistorsOf,
  voltagesJoined,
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
  needsCurrent,
  passedTo,
  type LineEntry,
  type LinedSheet,
  type PartEntry,
  type TransistorLine,
} from './lines';
import { COORDINATES, partsOf, SheetNames, type Level, type TableNames } from './meaning';
import { decomposeGraph, reach, type StructureGraph } from './graph';
import { expressionSites } from './sites';
import { nodesOn, SIZING_QUANTITIES, type SheetVar, GROUND, type DeviceNodes } from './types';
import { problemAt, type ExpressionProblem } from './units';
import { capacitanceId, nodeId } from './voltages';

/** A place in a sheet where a statement stands, or where one can stand. */
export interface StatementPlace extends LineEntry {
  readonly list: 'params' | 'transistors' | 'elements' | 'blocks' | 'imposed' | 'required';
}

/** An expression, with the unknown that each name in it stands for. */
export interface Said {
  readonly expr: string;
  readonly binds: Readonly<Record<string, string>>;
  /** The path of the level that it is read at, and whether after the sizing there (SheetNames.meaning). */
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
  /** What adds up to the capacitance of a node, which the engine adds up by itself. */
  readonly parts?: readonly NodePart[];
  /** Whether a transistor on its nodes states it beside its width. */
  readonly isOfSized?: true;
}

/** Whether a statement is what a circuit has to give, so that the circuit is there without it: an entry in `required`,
 *  or a quantity of a transistor that also states its width. */
export const isRequired = ({ at, isOfSized }: Relation): boolean =>
  at?.list === 'required' || isOfSized === true;

/** What gives the voltage of a node: the balance of its currents, something outside the sheet, which
 *  feeds it or drives the gates on it, another node that parts without a current join it to, or a part
 *  that is not supported. */
export type NodeKind = 'balanced' | 'fed' | 'gates' | 'idle' | 'part';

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

/** The law that joins the gm/ID of a transistor and its V_GS, by its id. */
const POINT_LAW = /^t:(d:.*)gm_id$/;

/** The path of the sheet that a transistor or a value of a level stands in. */
export const sheetPath = (lv: Level): string =>
  isLine(lv.at) && lv.parent ? lv.parent.path : lv.path;

/** Where a value gets a number. The sheet around a block sets the values of the block. */
export const placeOfValue = (
  { at, path, member, parent }: Level,
  { name }: SheetVar,
): StatementPlace =>
  parent && member && !isLine(at)
    ? { sheet: parent.path, list: 'blocks', name: member.name, key: name }
    : { sheet: path, list: 'params', name, key: 'value' };

/** What the unknowns of a transistor start with. */
const unknownsOf = ({ at }: FlatDevice): string => `d:${at.path}`;

/** The unknown that stands for a current at a node. */
export const currentId = (c: NodeCurrent): string =>
  'device' in c ? `${unknownsOf(c.device)}id` : componentId(c.element);

/** The voltage of a node as a form. */
const voltage = (wire: string): Poly => (wire === GROUND ? new Map() : atomPoly(nodeId(wire)));
/** The voltages between two nodes, as the unknowns that they read. */
const ends = (a: string, b: string): string[] =>
  a === b ? [] : [a, b].filter((w) => w !== GROUND).map((w) => nodeId(w));

/** The law of a part without a current, which has one voltage at both of its ends. */
const sameVoltage = (id: string, a: string, b: string): Relation => {
  const form = add(voltage(a), voltage(b), -1);
  return { id, reads: ends(a, b), form };
};

/** A statement that is not read. */
export interface Undefined {
  readonly at: StatementPlace;
  /** The names in it that nothing defines. */
  readonly names: readonly string[];
  /** The first expression of it that has a syntax error or that the engine refuses, with the reason. */
  readonly wrong?: WrongExpression;
  /** It states something that only a current gives, and the circuit gives the transistor none. */
  readonly needsCurrent?: true;
}

export interface WrongExpression extends ExpressionProblem {
  /** Whether it is the left side of a requirement. */
  readonly isLeft?: true;
}

/** The words of an expression that can be names, for one that does not parse. */
const WORDS = /V\([^()]*\)|[A-Za-z_][\w.]*/g;

/** Relations as a graph of the unknowns that they read. */
export const graphOf = (relations: readonly Relation[]): StructureGraph => ({
  unknowns: [...new Set(relations.flatMap((r) => r.reads))],
  relations,
});

/** The relations of a sheet with those of its blocks. */
export class Relations {
  /** What holds in each circuit: the tables, the wiring and Kirchhoff's current law. */
  readonly laws: Relation[] = [];
  /** The equations, each value with a number or an expression, and each capacitance of a node that an
   *  expression reads. */
  readonly algebra: Relation[] = [];
  readonly statements: Relation[] = [];
  /** What is known without a statement, or is reported in another way. Each counts only where nothing
   *  else gives the unknown. */
  readonly known: Relation[] = [];
  /** The balance of each node with a part that is not supported. It holds with the current of the part,
   *  which is not known, so it gives no other current either. */
  readonly unbalanced: Relation[] = [];
  /** The parts that are not supported or that are left out for a mistake. */
  unsupported: FlatCircuit['unsupported'] = [];
  /** The nodes whose voltage can follow from a part that is left out for a mistake. Such a voltage is not
   *  missing, because the part can give it once the mistake is corrected. */
  readonly byMistake = new Set<string>();
  /** The open choices, each with the level of its sheet. */
  readonly open: { readonly id: string; readonly p: SheetVar; readonly lv: Level }[] = [];
  /** What is still to set in any case: each spec without a value, and each node that is fed from outside
   *  and that no statement names. Each one is by the id of the relation that stands in for it. */
  readonly absent = new Map<string, StatementPlace>();
  /** The relations of the requirements and the imposed voltages that read a name which nothing defines, or
   *  that hold an expression which is not read, by their ids. A transistor names such a name itself, and so
   *  does a value or an equation. */
  readonly unread = new Map<string, Undefined>();
  /** Those of `absent` where the currents of the node all flow one way, so that a part is missing there and
   *  no statement. */
  readonly oneWay = new Map<string, NetlistAbout>();
  /** What a part would give that is missing at a node, where a diode-connected transistor has a current
   *  that nothing brings. */
  private readonly missing: Relation[] = [];
  /** The nodes whose currents all flow one way. Where one of them is that of a diode-connected
   *  transistor, with the names of the currents. */
  private readonly stuck = new Map<string, { about: NetlistAbout; currents?: readonly string[] }>();
  /** The nodes that are fed from outside, or that only gates connect to, and that need a voltage and have
   *  none yet. */
  readonly empty = new Map<string, StatementPlace>();
  /** The nodes whose voltage the tool finds. */
  readonly toFind = new Map<string, StatementPlace>();
  /** The value that a source has as its voltage, by the node that it holds. */
  private readonly heldBy = new Map<string, string>();
  /** The nodes of second copies of blocks where no statement can stand, because a second copy has none of
   *  its own. One that is fed from outside has the voltage of the same node of the first copy. */
  readonly ofCopies = new Set<string>();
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
  /** The transistors that carry no current because of how the circuit is connected. */
  readonly idle = new Set<Level>();
  /** The nodes at the two ends of each part without a current, as the unknowns of their voltages. */
  private readonly sameVoltages: (readonly string[])[] = [];
  readonly tree: SheetNames;
  /** Whether a part of the sheet or of its blocks is left out for a mistake. */
  private readonly hasMistake: boolean;
  readonly quantities = new Map<Level, Set<string>>();

  /** `columns` gives the names that the table of a transistor has. While its table is not known, a name
   *  that nothing else defines can be a column of it. */
  constructor(written: LinedSheet, columns: NonNullable<TableNames['columns']> = () => undefined) {
    // Where several statements are equally right, the count names the same one for every order of the file.
    const sheet = inNameOrder(written);
    this.tree = new SheetNames(sheet, { columns });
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
    this.hasMistake = levels.some(
      ({ at }) => !isLine(at) && at.unsupported?.some((x) => x.leftOut),
    );
    for (const lv of levels) this.values(lv);
    for (const lv of levels) if (!isLine(lv.at)) this.required(lv, lv.at);
    const isCircuit = statesWiring(sheet) && sheet.nodes !== 'none';
    if (isCircuit) this.circuit(levels);
    if (isCircuit) this.capacitances(levels);
    for (const lv of levels) if (lv.line) this.transistor(lv, lv.line, isCircuit);
    this.sources(levels);
    for (const [lv, all] of this.quantities) this.table(lv, all);
    this.pointsAround(levels);
    this.missingParts();
  }

  // --- what follows from what ------------------------------------------------------------------

  /** The unknowns that some values and equations follow from, with these. A walk goes no further than an
   *  unknown that `isEnd` says is one. */
  behind(ids: Iterable<string>, isEnd: (id: string) => boolean = () => false): Set<string> {
    return reach(ids, (id) => (isEnd(id) ? undefined : this.given.get(id)?.reads));
  }

  /** The value or the equation that an expression is a name of, through the sheets around it. Undefined
   *  for an expression that is more than a name, and for names that lead back to themselves. */
  namedBy({ expr, binds }: Pick<Said, 'expr' | 'binds'>): string | undefined {
    const passed = new Set<string>();
    let id: string | undefined;
    let next: string | undefined = binds[expr.trim()];
    while (next !== undefined && this.given.has(next)) {
      if (passed.has(next)) return undefined;
      passed.add(next);
      id = next;
      const [said]: readonly Said[] = this.given.get(id)?.said ?? [];
      next = said?.binds[said.expr.trim()];
    }
    return id;
  }

  /** The value to find that an expression is a name of, through the sheets around it. */
  openBy(said: Pick<Said, 'expr' | 'binds'>): string | undefined {
    const id = this.namedBy(said);
    const last = id === undefined ? said : this.given.get(id)?.said?.[0];
    const by = [id, last?.binds[last.expr.trim()]];
    return this.open.find((one) => by.includes(one.id))?.id;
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

  /** Whether an unknown is the gate or the drain voltage of a transistor that conducts only as it is drawn. The size
   *  of such a voltage is that voltage, because it is never negative. */
  private isPositive(id: string): boolean {
    const { kind, path, name } = partsOf(id);
    const isGateOrDrain = kind === 'device' && (name === 'vgs' || name === 'vds');
    return isGateOrDrain && !this.tree.levels.get(path)?.line?.bothWays;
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
      (name) => (Object.hasOwn(binds, name) && this.isPositive(binds[name]) ? 1 : undefined),
    );
    return { reads: ids, form, said: { expr, binds, at: path, post } };
  }

  /** The relation that an unknown is what an expression says. */
  private is(id: string, expr: string, path: string, post = true): Omit<Relation, 'id'> {
    const { reads, form, said } = this.read(expr, path, post);
    const sum = add(atomPoly(id), form, -1);
    return { reads: [id, ...reads], form: sum, said: [said], gives: [id] };
  }

  /** The laws of the circuit where each transistor of `drains`, by its path, is read at a V_DS that is not that of its
   *  nodes: at the typed one, or else at its V_GS. */
  lawsAt(drains: ReadonlyMap<string, Pick<Said, 'expr' | 'at'> | undefined>): readonly Relation[] {
    if (!drains.size) return this.laws;
    return this.laws.map((law): Relation => {
      const [, path] = /^w:d:(.*?)vds$/.exec(law.id) ?? [];
      if (path === undefined || !drains.has(path)) return law;
      const [vds, vgs] = ['vds', 'vgs'].map((q) => `d:${path}${q}`);
      const typed = drains.get(path);
      return typed
        ? { id: law.id, ...this.is(vds, typed.expr, typed.at) }
        : { id: law.id, reads: [vds, vgs], form: add(atomPoly(vds), atomPoly(vgs), -1) };
    });
  }

  /** The relation that two expressions are equal. */
  private equal(left: string, right: string, path: string): Omit<Relation, 'id'> {
    const [a, b] = [left, right].map((x) => this.read(x, path));
    const reads = [...a.reads, ...b.reads];
    return { reads, form: add(a.form, b.form, -1), said: [a.said, b.said] };
  }

  /** Notes the names in the expressions of a statement that nothing defines. A part that is left out for a
   *  mistake defines its own names once it is corrected. */
  private checkNames(id: string, at: StatementPlace, exprs: unknown[], path: string): void {
    const all = [...new Set(exprs.flatMap((expr) => this.tree.undefinedIn(expr, path)))];
    const names = all.filter((name) => !this.tree.leftOutAt(path + name));
    if (all.length) this.unread.set(id, { at, names });
  }

  /** The entries with a mistake that a relation needs: those of the parts that its expressions read, and of
   *  the parts on the node whose capacitance it gives. */
  mistakesIn({ id, said = [], parts }: Relation): PartEntry[] {
    if (!this.hasMistake) return [];
    const read = said.flatMap(({ expr, at }) =>
      this.tree.undefinedIn(expr, at).flatMap((name) => this.tree.leftOutAt(at + name) ?? []),
    );
    const on = parts
      ? this.unsupported.filter(({ nodes }) => nodes.some((w) => capacitanceId(w) === id))
      : [];
    return [...read, ...on.flatMap(({ entry }) => entry ?? [])];
  }

  /** A quantity of a transistor, as an unknown. */
  private quantity(lv: Level, q: string): string {
    const all = this.quantities.get(lv);
    if (all) all.add(q);
    else this.quantities.set(lv, new Set([q]));
    return `d:${lv.path}${q}`;
  }

  // --- the operating point ---------------------------------------------------------------------

  /** The value that an expression is a name of, where it is that name and nothing else. */
  private valueNamed(expr: string, path: string, post = true): string | undefined {
    const { binds } = this.tree.reads(expr, path, post);
    const name = expr.trim();
    const id = Object.hasOwn(binds, name) ? binds[name] : undefined;
    return id !== undefined && partsOf(id).kind === 'param' ? id : undefined;
  }

  /** Notes that a value is an operating point, where `expr` is that value and nothing else. */
  private isPoint(expr: string, path: string, post = true): void {
    const id = this.valueNamed(expr, path, post);
    if (id !== undefined) this.points.add(id);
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
    const { path: from } = statedAt(lv);
    for (const p of lv.params) {
      const id = `p:${path}${p.name}`;
      const own: StatementPlace = {
        sheet: sheetPath(lv),
        list: 'params',
        name: p.name,
        key: 'value',
      };
      const over = member && passedTo(member, p.name);
      if (over !== undefined && parent)
        this.algebra.push({ id, ...this.is(id, over, parent.path, false) });
      else if (p.expr !== undefined) this.algebra.push({ id, ...this.is(id, p.expr, from) });
      else if (p.open && parent && !this.isRead(id, lv)) continue;
      else if (p.open && p.role !== 'spec') this.open.push({ id, p, lv });
      else {
        // The tool looks for no spec, so one without a value is still to set in any case.
        if (p.open) this.absent.set(id, placeOfValue(lv, p));
        else this.fixed.set(id, p.value);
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
      // The value that a requirement names says itself why its right side is not read.
      const ofRight = this.valueNamed(left, path) ? undefined : problemAt(this.tree, right, path);
      const ofLeft = problemAt(this.tree, left, path);
      const wrong = ofLeft ? { ...ofLeft, isLeft: true as const } : ofRight;
      if (wrong) {
        const reads = [left, right].flatMap((expr) => this.wordsRead(expr, path));
        this.statements.push({ id, reads, at });
        this.unread.set(id, { at, names: [], wrong });
        continue;
      }
      this.statements.push({ id, ...this.equal(left, right, path), at });
      this.checkNames(id, at, [left, right], path);
      if (nodeOfName(left.replace(/\s/g, '')) !== undefined) this.isPoint(right, path);
    }
  }

  /** What the words of an expression read. An expression that does not parse has no other reads. */
  private wordsRead(expr: string, path: string): readonly string[] {
    return (expr.match(WORDS) ?? []).flatMap((word) => this.read(word, path).reads);
  }

  // --- the circuit -----------------------------------------------------------------------------

  private circuit(levels: readonly Level[]): void {
    const flat = flatCircuit(levels);
    for (const { sheet, wire, written, expr } of flat.levels) {
      if (sheet.statedAt !== sheet.at) continue;
      const { path } = sheet.at;
      const at: StatementPlace = { sheet: path, list: 'imposed', name: written };
      const id = `l:${path}${written}`;
      const wrong = problemAt(this.tree, String(expr), path);
      if (wrong) {
        const reads = [nodeId(wire), ...this.wordsRead(String(expr), path)];
        this.statements.push({ id, reads, at });
        this.unread.set(id, { at, names: [], wrong });
        continue;
      }
      this.statements.push({ id, ...this.is(nodeId(wire), String(expr), path), at });
      this.checkNames(id, at, [expr], path);
      const named = this.valueNamed(String(expr), path);
      if (named === undefined) continue;
      this.points.add(named);
      this.heldBy.set(wire, named);
    }
    for (const e of flat.elements) this.component(e);
    for (const { part, between } of voltagesJoined(flat)) {
      const law = sameVoltage('element' in part ? componentId(part) : `z:${part.name}`, ...between);
      this.laws.push(law);
      this.sameVoltages.push(law.reads);
    }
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
    // No balance holds at a node of a block whose sheet is missing, and the block can give its voltage.
    const loose = new Set(blocksWithoutSheet(levels).flatMap(({ nodes }) => nodes));
    const onPart = new Set(flat.unsupported.flatMap(({ currentAt }) => currentAt));
    this.unsupported = flat.unsupported;
    for (const { voltageAt } of flat.unsupported) for (const w of voltageAt) this.byMistake.add(w);
    const transistors = transistorsOf(flat);
    const isSupply = supplyTest(flat);
    /** Whether something outside gives the voltage of a node with a part: a source holds it, or it is a
     *  supply of the transistors or a port with no drain on it, and not the output of a source follower. A
     *  part that is left out can be the supply itself, so only a source gives the voltage there. */
    const isHeld = (w: string): boolean =>
      w === GROUND || flat.levels.some(({ wire }) => wire === w);
    const isFollowed = (w: string): boolean => {
      const on = transistors.filter(({ nodes }) => nodes.s === w && nodes.d !== w);
      return on.length > 0 && on.every(({ nodes }) => isHeld(nodes.d));
    };
    const isGiven = (w: string, currents: readonly NodeCurrent[]): boolean =>
      isHeld(w) ||
      (!isFollowed(w) &&
        !this.byMistake.has(w) &&
        (isSupply(w) ||
          (portsOf(flat.sheets[0]).includes(w) &&
            !currents.some((c) => 'device' in c && c.device.on.d === w))));
    for (const [w, { currents, rule, together = currents }] of nodeRules(flat, () => 1)) {
      if (w === GROUND) continue;
      if (rule === 'idle') {
        enter(w, rule);
        continue;
      }
      const isFed = rule === 'part' ? isGiven(w, currents) : rule !== 'balanced';
      const kind = isFed || loose.has(w) ? 'fed' : rule === 'part' ? 'part' : 'balanced';
      enter(w, kind);
      const { sheet, name } = this.nodes.get(w)!;
      if (rule === 'stuck' && !loose.has(w) && !together.some(isAgainst))
        this.stuck.set(w, {
          about: oneWayAt(`${sheet}${name}`, together),
          ...(currents.some((c) => 'device' in c && c.device.on.g === w) && {
            currents: currents.map(currentId),
          }),
        });
      if (kind === 'fed') continue;
      const reads = currents.map(currentId);
      const form = currents.reduce<Poly>(
        (sum, c, i) => add(sum, atomPoly(reads[i]), c.into),
        new Map(),
      );
      const balance: Relation = { id: `k:${w}`, reads, form, gives: reads, node: w };
      (kind === 'part' ? this.unbalanced : this.laws).push(balance);
    }
    for (const w of loose) this.known.push({ id: `s:${w}`, reads: [nodeId(w)] });

    /** The V_GS of the first transistor of each type on a gate node and a source node. */
    const firsts = new Map<string, string>();
    for (const device of flat.devices) {
      const { on } = device;
      this.placed.set(device.at, on);
      if (device.idle) this.idle.add(device.at);
      for (const w of nodesOn(on))
        if (w !== GROUND && !this.nodes.has(w))
          enter(w, onPart.has(w) && !loose.has(w) ? 'part' : 'gates');
      const { m, k } = signsOf(device.line.polarity, { axis: 1 });
      for (const q of VOLTAGES) {
        const [a, b] = ENDS[q].map((end) => on[end]);
        const id = `${unknownsOf(device)}${q}`;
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
    }
  }

  /** Whether a value to find has a range of its own that a search can run over. */
  isRanged({ id, p }: { readonly id: string; readonly p: SheetVar }): boolean {
    return this.points.has(id) ? hasEnd(p) : hasRange(p);
  }

  /** Each value and each node voltage that the tool finds, as a relation that gives it. A value needs a
   *  range or has to be an operating point. */
  finds(): Relation[] {
    const values = this.open.filter(
      ({ id, p }) => p.open !== 'empty' && (hasRange(p) || this.points.has(id)),
    );
    const nodes = [...this.toFind.keys()].filter((w) => this.nodes.get(w)!.kind !== 'balanced');
    return [...values.map(({ id }) => id), ...nodes.map(nodeId)].map((id) => ({
      id: `f:${id}`,
      reads: [id],
    }));
  }

  /** The unknowns that have no value before the designer sets something more. A V_GS from a gm/ID waits
   *  for the other two voltages of the transistor too. What only waits for a part that is not supported
   *  is none of them, so the balance at such a part counts. */
  waiting(): ReadonlySet<string> {
    const { laws, unbalanced, algebra, statements, known } = this;
    const all = [...laws, ...unbalanced, ...algebra, ...statements, ...known];
    const given = all.flatMap((r): Relation[] => {
      if (this.absent.has(r.id)) return [];
      const at = POINT_LAW.exec(r.id)?.[1];
      return [at === undefined ? r : { ...r, reads: [...r.reads, `${at}vds`, `${at}vsb`] }];
    });
    return new Set(decomposeGraph(graphOf([...given, ...this.finds()])).under);
  }

  /** For a node of a second copy, the same node of the first one, where each is a node of its block alone. */
  private firstOf(wire: string): string | undefined {
    const { sheet, name } = this.nodes.get(wire)!;
    const lv = this.tree.levels.get(sheet);
    const at = lv && statedAt(lv);
    const first = !at || at === lv ? undefined : wireAt(at, name);
    return first !== undefined && this.nodes.get(first)?.sheet === at?.path ? first : undefined;
  }

  /** What each node that is fed from outside still needs. A sheet states its voltage, or says that the tool
   *  finds it. No law gives the voltage of a supply, so without a statement that names it, by itself or as
   *  an end of a transistor voltage, it is missing in any case. */
  private sources(levels: readonly Level[]): void {
    // What feeds a node of a block feeds that node in each second copy of the block too.
    for (const [w, { kind }] of this.nodes) {
      const first = this.firstOf(w);
      if (first === undefined) continue;
      this.ofCopies.add(w);
      if (kind === 'balanced' || kind === 'idle' || kind === 'part') continue;
      this.laws.push(sameVoltage(`f:${w}`, w, first));
    }
    for (const { sheet, written, wire } of flatCircuit(levels).toFind)
      if (this.nodes.has(wire))
        this.toFind.set(wire, { sheet: sheet.at.path, list: 'imposed', name: written });
    /** Some unknowns, with each node that parts without a current join to one of them. */
    const withJoined = (ids: Iterable<string>): Set<string> =>
      reach(ids, (id) => this.sameVoltages.flatMap((both) => (both.includes(id) ? both : [])));
    /** The nodes that a statement gives as they are. */
    const stated = withJoined([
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
    const byName = new Set([...this.statements, ...this.known].flatMap((r) => r.reads));
    // The law of a V_GS that equals an earlier one names that one, so the last law goes first.
    for (const { id, reads } of [...this.laws].reverse())
      if (id.startsWith('w:') && byName.has(reads[0])) for (const end of reads) byName.add(end);
    const named = withJoined(byName);
    // The gm/ID of a diode-connected transistor gives the voltage of a bias port, but none gives a supply.
    const gated = withJoined([...this.placed.values()].map((on) => nodeId(on.g)));
    for (const [w, { kind, sheet, name }] of this.nodes) {
      const id = nodeId(w);
      if (kind === 'balanced' || kind === 'idle') continue;
      if (!read.has(id) || this.toFind.has(w) || this.ofCopies.has(w)) continue;
      // The voltage of a port that a feedback loop drives follows from the node that the loop holds.
      if (this.driven.has(w)) continue;
      const at: StatementPlace = { sheet, list: 'imposed', name };
      const isCoupled = kind === 'gates' && this.coupled.has(w);
      const stuck = this.stuck.get(w);
      if (kind === 'fed' && !named.has(id) && stuck?.currents) {
        this.oneWay.set(`s:${w}`, stuck.about);
        this.absent.set(`s:${w}`, at);
        this.missing.push({ id: `s:${w}`, reads: [id, ...stuck.currents] });
      } else if (kind === 'fed' && !named.has(id) && !gated.has(id)) {
        if (stuck && stuck.about.devices!.length > 1) this.oneWay.set(`s:${w}`, stuck.about);
        this.laws.push({ id: `s:${w}`, reads: [id] });
        this.absent.set(`s:${w}`, at);
      } else if (kind !== 'part' && !stated.has(id) && !isCoupled) this.empty.set(w, at);
    }
  }

  /** Adds what the missing part gives, at each node inside the circuit where nothing brings the current of
   *  a diode-connected transistor. */
  private missingParts(): void {
    // The part ties the voltage of the node to the current that it brings. So neither of them is
    // left to set, and where the sheet already gives both, the part gives nothing more.
    for (const part of this.missing) {
      const { laws, unbalanced, algebra, statements, known } = this;
      const all = [...laws, ...unbalanced, ...algebra, ...statements, ...known, ...this.finds()];
      const open = new Set(decomposeGraph(graphOf(all)).under);
      if (part.reads.some((u) => open.has(u))) this.laws.push(part);
    }
  }

  /** Finds the nodes that a capacitor joins to a signal. One to ground or to a supply only keeps a bias
   *  voltage quiet, so its node still needs a source. */
  private couplings(flat: FlatCircuit): void {
    const isSupply = supplyTest(flat);
    const capacitors = [
      ...flat.elements.flatMap(({ element, from, to }) =>
        element.kind === 'C' ? [[from, to]] : [],
      ),
      // A capacitor that is left out for a mistake.
      ...flat.unsupported.flatMap((x) => (x.leftOut === 'capacitor' ? [x.nodes] : [])),
    ];
    for (const [from, to] of capacitors) {
      if (!isSupply(to)) this.coupled.add(from);
      if (!isSupply(from)) this.coupled.add(to);
    }
  }

  /** The law of a component. A capacitor has none here, because it carries no direct current. */
  private component(e: FlatElement): void {
    const { element, sheet, from, to, idle } = e;
    const id = componentId(e);
    const value = String(element.value);
    const { reads, form, said } = this.read(value, sheet.statedAt.path);
    const { path } = sheet.at;
    // A second copy of a block has the statement of the first one.
    if (path === sheet.statedAt.path)
      this.checkNames(id, { sheet: path, list: 'elements', name: element.name }, [value], path);
    const at: StatementPlace | undefined =
      typeof element.value === 'number' && path === sheet.statedAt.path
        ? { sheet: path, list: 'elements', name: element.name, key: 'value' }
        : undefined;
    const across = add(voltage(from), voltage(to), -1);
    if (element.kind === 'R' && !idle) {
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
    } else if (element.kind === 'I')
      this.laws.push({ id, ...this.is(id, value, sheet.statedAt.path), at });
  }

  /** The capacitance of each node that an expression reads: the sum of what stands on the node. */
  private capacitances(levels: readonly Level[]): void {
    const flat = flatCircuit(levels);
    const nodes = new Set(levels.flatMap((lv) => [...capacitancesIn(this.tree, lv).values()]));
    for (const node of nodes) {
      const id = capacitanceId(node);
      const parts = partsOn(flat, node);
      const reads = parts.flatMap((part) =>
        part.kind === 'transistor'
          ? capacitanceOn(part.on, () => true).columns.map((q) =>
              this.quantity(this.tree.levels.get(part.at)!, q),
            )
          : this.read(part.value, part.at).reads,
      );
      this.algebra.push({ id, reads: [id, ...reads], gives: [id], parts });
    }
  }

  /** What the line of a transistor states, and what stands in for its nodes where it has none. */
  private transistor(lv: Level, line: TransistorLine, isCircuit: boolean): void {
    for (const q of [...COORDINATES, 'gm_id']) this.quantity(lv, q);
    // Without a current, only what the table gives at V_DS = 0 needs the width.
    if (this.idle.has(lv)) this.quantity(lv, 'gds');
    for (const [key, said] of Object.entries(line.states)) {
      if (!said) continue;
      const at: StatementPlace = {
        sheet: sheetPath(lv),
        list: 'transistors',
        name: line.name,
        key: said.key ?? key,
      };
      const { expr, at: from = lv.path } = said;
      const id = `g:${lv.path}${key}`;
      if (this.idle.has(lv) && needsCurrent(key)) {
        // It stands in the place of the width, which is still to state.
        this.statements.push({ id, reads: [`d:${lv.path}W`], at });
        this.unread.set(id, { at, names: [], needsCurrent: true });
        continue;
      }
      const is = this.is(this.quantity(lv, key), expr, from, false);
      // The designer states the size at the first placement, so a second one has nothing to clear.
      const isOfSized =
        this.placed.has(lv) && !!line.states.W && key !== 'W' && SIZING_QUANTITIES.includes(key);
      if (line.placed === undefined)
        this.statements.push({ id, ...is, at, ...(isOfSized && { isOfSized }) });
      else this.laws.push({ id, ...is });
      if (isOfPoint(key)) this.isPoint(expr, from, false);
    }
    if (this.placed.has(lv)) return;
    const id = (q: string): string => `d:${lv.path}${q}`;
    if (line.diode) this.laws.push({ id: `w:${id('vds')}`, reads: [id('vds'), id('vgs')] });
    // The body is on the source where the line doesn't say otherwise. A transistor of a circuit that
    // isn't on its nodes yet is named for that, and the circuit then gives its current.
    for (const q of isCircuit ? ['vsb', 'vds', 'id'] : ['vsb'])
      this.known.push({ id: `s:${id(q)}`, reads: [id(q)] });
  }

  /** Whether the sheet asks for this voltage of a transistor at a source: one of its two nodes is on `find`. */
  private isAsked(lv: Level, voltage: string): boolean {
    const on = this.placed.get(lv);
    const isOpen = (w: string): boolean =>
      this.toFind.has(w) || this.open.some(({ id }) => id === this.heldBy.get(w));
    return !!on && [voltage === 'vsb' ? on.b : on.d, on.s].some(isOpen);
  }

  /**
   * The table gives each quantity at the length and the voltages. What grows with the width comes as a ratio to the
   * I_D, which is an unknown of its own such as `d:M1.gds/id`, and that of gm is the gm/ID. The definitions of the
   * namespace join these. So two of gm, I_D and gm/ID give the third one at any drain voltage, and a gm/ID with an f_T
   * says nothing of the size. A transistor without a current has the ratio to its width instead.
   *
   * A gm/ID gives a V_GS or a length. It gives a voltage of the drain or the body only where the sheet asks for this
   * voltage at a source. Elsewhere, a second gm/ID at one V_GS would set a drain voltage in place of a missing current.
   */
  private table(lv: Level, all: ReadonlySet<string>): void {
    const of = (q: string): string => `d:${lv.path}${q}`;
    const size = this.idle.has(lv) ? 'W' : 'id';
    const point = ['L', ...VOLTAGES].map(of);
    const seen = new Set(['L', ...VOLTAGES]);
    const law = (gives: readonly string[], reads: readonly string[] = []): void =>
      void this.laws.push({ id: `t:${gives[0]}`, reads: [...gives, ...reads], gives });
    /** What the length and the voltages alone give of a quantity. */
    const ratio = (q: string): string =>
      widthInvariant(q) ? q : q === 'gm' && size === 'id' ? 'gm_id' : `${q}/${size}`;
    const add = (q: string): void => {
      if (seen.has(q)) return;
      seen.add(q);
      if (q === FINGERS) return law([of(q), of('W')]);
      if (q === 'gm_id')
        return law(
          [of(q)],
          point.filter((_, i) => i < 2 || this.isAsked(lv, VOLTAGES[i - 1])),
        );
      const parts = quantitiesIn(q);
      parts.forEach(add);
      // The definition of a resistance or of a noise power reads what the transistor has at its size.
      if (!widthInvariant(q) && parts.length) return law([of(q)], parts.map(of));
      if (q === size) return;
      // The circuit alone gives the current of a transistor that carries none.
      if (q === 'id') return law([of(q)]);
      if (!widthInvariant(q)) law([of(q), of(size)], [of(ratio(q))]);
      if (ratio(q) === 'gm_id') return add('gm_id');
      const ratios = parts.filter((part) => part !== size).map((part) => of(ratio(part)));
      law([of(ratio(q))], parts.length ? ratios : point);
    };
    all.forEach(add);
  }
}

/** The relations of a sheet, worked out once for each sheet. Nothing changes them. */
export function relationsIn(sheet: LinedSheet): Relations {
  let all = RELATIONS.get(sheet);
  if (!all) RELATIONS.set(sheet, (all = new Relations(sheet)));
  return all;
}
const RELATIONS = new WeakMap<LinedSheet, Relations>();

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

/** A value to find, with the range that its author gives. */
interface Ranged {
  readonly range?: { readonly min?: unknown; readonly max?: unknown };
}

/** Whether a value to find has a range to search. A range has both of its ends. */
export const hasRange = ({ range }: Ranged): boolean =>
  range?.min !== undefined && range.max !== undefined;

/** Whether the range of a value has an end. For an operating point, the circuit or the table gives the other
 *  one (searchRangeOf). */
export const hasEnd = ({ range }: Ranged): boolean =>
  range?.min !== undefined || range?.max !== undefined;
