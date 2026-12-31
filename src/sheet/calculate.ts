// One calculation of a circuit: every quantity of a sheet, of its blocks and of their transistors,
// each one time, after all that it reads. The order comes from the graph of the circuit and from
// nothing else, so neither the order of the entries in the file nor the blocks they lie in changes a
// result. A value that the engine searches for is given to the calculation, which searches nothing.
//
// A quantity with no number gives none to what reads it. What stood in the way is read afterwards,
// from the same order (report.ts). Pure; zero DOM.

import { namesOf, nodeCapacitanceName, nodeVoltageName } from '../expr';
import { compileExpr, DERIVED_FORMS, widthInvariant } from '../derive';
import type { CompiledExpr, Scope } from '../types';
import type { Circuit, CircuitLevel } from './circuit';
import { flatCircuit, nodesIn } from './flat';
import { isLine, namesProvided, type Member } from './lines';
import { NUMERIC_LITERAL } from './scalar';
import { idOf, type NameMeaning } from './meaning';
import { blockPath } from './types';
import {
  tarjan,
  type CircuitGraph,
  type RelationKind,
  type StructureRelation,
  type Summand,
} from './graph';
import { type SheetTree } from './structure';
import {
  asExchanged,
  onLoop,
  operatingPoint,
  placement,
  sizeTransistor,
  type Sized,
  type Stated,
  type TransistorInput,
} from './transistor';
import {
  SIZING_QUANTITIES,
  engineSolved,
  gateId,
  isConstantName,
  joinProvide,
  type CurrentPath,
  type SheetVar,
} from './types';
import { refusalAt } from './units';
import { nodeId } from './voltages';

// ---------------------------------------------------------------------------------------------
// The order
// ---------------------------------------------------------------------------------------------

/** An expression with where the value of each name in it comes from. */
export interface Reading {
  readonly src: string;
  /** The level that writes it. */
  readonly level: string;
  /** Every name in it, in the order it reads them. */
  readonly names: readonly string[];
  /** Each name that stands for a quantity of the circuit, with its place in the calculation, in the
   *  order the expression reads them. */
  readonly cells: ReadonlyMap<string, number>;
  /** Each name that is a scalar of a level's table. */
  readonly scalars: ReadonlyMap<string, { readonly level: string; readonly name: string }>;
  /** The names it reads that stand for nothing. One is enough for it to give no number. */
  readonly unplaced: readonly string[];
  readonly literal?: number;
  /** Absent for a bare number, for an expression that does not parse, and for one that the
   *  engine refuses (refusalAt). */
  readonly compiled?: CompiledExpr;
}

/** One step of the calculation. */
export type Step =
  /** A param that nothing calculates: a typed value, or one the engine searches for. */
  | {
      readonly kind: 'param';
      /** The unknown of the graph that it gives. */
      readonly id: string;
      readonly cell: number;
      readonly level: string;
      readonly name: string;
    }
  /** A param that an expression gives (what the parent sets, or a solved relation that is an
   *  assignment), an equation, the voltage of a node, or the current of a component. */
  | {
      readonly kind: 'expression';
      readonly id: string;
      readonly cell: number;
      readonly level: string;
      readonly name: string;
      readonly reading: Reading;
    }
  /** What a transistor's line states about one quantity. `also` is the quantity itself, where the
   *  transistor reads it back through a loop. */
  | {
      readonly kind: 'statement';
      readonly cell: number;
      readonly level: string;
      readonly name: string;
      readonly reading: Reading;
      readonly also?: number;
    }
  /** A transistor: its operating point and its size in one step. Where something between the two
   *  reads the point, they are two steps. */
  | {
      readonly kind: 'transistor';
      readonly part: 'whole' | 'point' | 'size';
      readonly level: string;
      readonly states: ReadonlyMap<string, number>;
      readonly gives: ReadonlyMap<string, number>;
    };

/** The order in which a circuit is calculated. */
export interface Order {
  /** The place of each quantity, by its id in the graph. */
  readonly cell: ReadonlyMap<string, number>;
  /** The level that each place belongs to, as a path prefix. */
  readonly levels: readonly string[];
  readonly steps: readonly Step[];
  /** The step that gives each place its value. */
  readonly givenBy: ReadonlyMap<number, Step>;
  /** The two sides of the relation of each solved param, by the path of the param. One that its
   *  relation gives is `calculated`, and nothing searches for it. */
  readonly sides: ReadonlyMap<
    string,
    { readonly lhs: Reading; readonly rhs: Reading; readonly calculated: boolean }
  >;
  /** What adds up to each capacitance of a node, by its id in the graph. */
  readonly sums: ReadonlyMap<string, readonly Term[]>;
}

/** One term of a sum that the engine adds up by itself, with where its values come from. */
export interface Term extends Summand {
  readonly reading: Reading;
}

const ORDERS = new WeakMap<CircuitGraph, Order>();

/** The order in which `circuit` is calculated, read once for its graph. */
export function orderOf(circuit: Circuit): Order {
  let order = ORDERS.get(circuit.graph);
  if (!order) ORDERS.set(circuit.graph, (order = makeOrder(circuit)));
  return order;
}

/** How a quantity of a transistor is reached: as part of the whole, or of one of its two steps. */
const partOf = (name: string): 'point' | 'size' => (widthInvariant(name) ? 'point' : 'size');

/** The statements of a transistor's line that a part of it reads, of the quantities that `stated`
 *  names. The point reads none about its scale, except on a line that states nothing else to place it:
 *  the ratio of the two that it does bind then does. */
function statedFor(part: 'whole' | 'point' | 'size', stated: readonly string[]): readonly string[] {
  const binds = (n: string): boolean => SIZING_QUANTITIES.includes(n);
  const places = (n: string): boolean => n === 'id_w' || (binds(n) && widthInvariant(n));
  return part === 'point' && stated.some(places)
    ? stated.filter((n) => !binds(n) || widthInvariant(n))
    : stated;
}

function makeOrder({ graph, levels, tree }: Circuit): Order {
  const cell = new Map<string, number>();
  const at: string[] = [];
  const add = (id: string, level: string): number => {
    let i = cell.get(id);
    if (i === undefined) {
      cell.set(id, (i = cell.size));
      at.push(level);
    }
    return i;
  };
  for (const u of graph.unknowns) add(u.id, u.level);
  const place = (id: string): number => cell.get(id) as number;
  const kind = new Map(graph.unknowns.map((u) => [u.id, u]));
  /** A line's statement about a quantity, apart from the quantity as the sizing gives it back. */
  const statement = (level: string, name: string): string => `s:${level}${name}`;

  const reading = (
    src: string,
    x: Pick<StructureRelation, 'level' | 'at' | 'binds' | 'scalars'> & { kind?: RelationKind },
  ): Reading => {
    const cells = new Map<string, number>();
    const scalars = new Map<string, { level: string; name: string }>();
    const unplaced: string[] = [];
    // The name of a constant stands for the quantity of the sheet that has that name, where one has.
    const names = namesOf(src);
    const from = { src, level: x.at ?? x.level, names, cells, scalars, unplaced };
    if (NUMERIC_LITERAL.test(src) && Number.isFinite(Number(src)))
      return { ...from, literal: Number(src) };
    let compiled: CompiledExpr;
    try {
      compiled = compileExpr(src);
    } catch {
      return from;
    }
    if (refusalAt(tree, src, from.level, x.kind !== 'given')) return from;
    const lv = levels.get(from.level);
    for (const n of names) {
      const id = x.binds?.[n];
      const below = x.scalars?.[n];
      if (id !== undefined) cells.set(n, place(id));
      else if (below) scalars.set(n, below);
      else if (lv && Object.hasOwn(lv.scalars, n)) scalars.set(n, { level: lv.path, name: n });
      else if (!isConstantName(n)) unplaced.push(n);
    }
    return { ...from, compiled };
  };

  const termOf = (summand: Summand): Term => {
    const { charge, said } = summand;
    if (!charge) return { ...summand, reading: reading(said.expr, { ...said, level: said.at }) };
    const names = charge.columns;
    const cells = new Map(names.map((q) => [q, place(said.binds[q])]));
    const from = { src: said.expr, level: said.at, names, cells, scalars: new Map(), unplaced: [] };
    const value = ({ resolve }: Scope): number =>
      charge.of(Object.fromEntries(names.map((q) => [q, resolve(q) as number]))) ?? NaN;
    const compiled = { src: said.expr, names, calls: new Map(), eval: value };
    return { ...summand, reading: { ...from, compiled } };
  };

  // What each step reads, before any order.
  const steps = new Map<string, Step>();
  const reads = new Map<string, string[]>();
  const ids = (x: StructureRelation): string[] => Object.values(x.binds ?? {});
  const states = new Map<string, Map<string, number>>();
  const gives = new Map<string, Map<string, number>>();
  const sums = new Map<string, readonly Term[]>();
  for (const u of graph.unknowns)
    if (u.kind === 'device') {
      let of = gives.get(u.level);
      if (!of) gives.set(u.level, (of = new Map()));
      of.set(u.name.slice(u.level.length), place(u.id));
    }
  const param = (id: string): void => {
    const u = kind.get(id)!;
    const name = u.name.slice(u.level.length);
    steps.set(id, { kind: 'param', id, cell: place(id), level: u.level, name });
    reads.set(id, []);
  };
  for (const x of graph.relations) {
    const id = x.determines;
    if (id === null || (x.kind === 'value' && x.expr === undefined && kind.has(id)))
      param(id ?? `p:${x.about}`);
    else if (x.kind === 'given') {
      const name = x.about.slice(x.level.length);
      const s = statement(x.level, name);
      add(s, x.level);
      let of = states.get(x.level);
      if (!of) states.set(x.level, (of = new Map()));
      of.set(name, place(s));
      const r = reading(x.expr as string, x);
      steps.set(s, { kind: 'statement', cell: place(s), level: x.level, name, reading: r });
      reads.set(s, ids(x));
    } else if (x.expr !== undefined || x.sum) {
      const u = kind.get(id)!;
      const terms = x.sum?.map(termOf);
      if (terms) sums.set(id, terms);
      steps.set(id, {
        kind: 'expression',
        id,
        cell: place(id),
        level: u.level,
        name: u.name.slice(u.level.length),
        reading: terms ? sumOf(u.name, terms) : reading(x.expr as string, x),
      });
      reads.set(id, x.sum ? x.reads.slice(1) : ids(x));
    }
  }
  const transistor = (level: string, part: 'whole' | 'point' | 'size'): string => {
    const id = `${part}:${level}`;
    if (!steps.has(id)) {
      const of = states.get(level) ?? new Map<string, number>();
      // A current that the sheet gives beside the two quantities that set a transistor has a step of its own.
      const given = [...(gives.get(level) ?? [])].filter(([n]) => !steps.has(`d:${level}${n}`));
      steps.set(id, {
        kind: 'transistor',
        part,
        level,
        states: of,
        gives: new Map(
          part === 'whole' ? given : given.filter(([n]) => !of.has(n) && partOf(n) === part),
        ),
      });
      reads.set(
        id,
        statedFor(part, [...of.keys()]).map((n) => statement(level, n)),
      );
    }
    return id;
  };
  for (const level of states.keys()) transistor(level, 'whole');

  /** The step that gives a quantity, with the transistors of `split` in two steps. */
  const giver = (id: string, split: ReadonlySet<string>): string => {
    const u = kind.get(id);
    if (u?.kind !== 'device' || steps.has(id)) return id;
    const name = u.name.slice(u.level.length);
    if (!split.has(u.level)) return `whole:${u.level}`;
    return states.get(u.level)?.has(name)
      ? statement(u.level, name)
      : transistor(u.level, partOf(name));
  };
  const sort = (nodes: readonly string[], split: ReadonlySet<string>): string[][] => {
    const own = new Set(nodes);
    return tarjan(
      nodes,
      new Map(
        nodes.map((n) => [
          n,
          [...new Set((reads.get(n) ?? []).map((id) => giver(id, split)))].filter((v) =>
            own.has(v),
          ),
        ]),
      ),
    );
  };

  const order: Step[] = [];
  const NONE: ReadonlySet<string> = new Set();
  /** The levels whose transistor is calculated in two steps. */
  const inParts = new Set<string>();
  for (const loop of sort([...steps.keys()], NONE)) {
    if (loop.length === 1) {
      order.push(steps.get(loop[0])!);
      continue;
    }
    // Values that read each other through a transistor as a whole. Where they read its point, or
    // what its line states, they need not wait on its size.
    const split = new Set(
      loop.flatMap((id) => {
        const s = steps.get(id)!;
        return s.kind === 'transistor' ? [s.level] : [];
      }),
    );
    const parts = loop.flatMap((id) => {
      const s = steps.get(id)!;
      return s.kind !== 'transistor'
        ? [id]
        : [transistor(s.level, 'point'), transistor(s.level, 'size')];
    });
    for (const l of split) inParts.add(l);
    // What still reads itself has no value: the first of it to be calculated reads one that has
    // none yet.
    for (const part of sort(parts, split)) order.push(...part.map((id) => steps.get(id)!));
  }
  // What a line states about a transistor in two steps is read back as soon as it is stated.
  for (const [i, step] of order.entries()) {
    if (step.kind !== 'statement' || !inParts.has(step.level)) continue;
    const also = gives.get(step.level)?.get(step.name);
    if (also !== undefined) order[i] = { ...step, also };
  }

  const sides = new Map<string, { lhs: Reading; rhs: Reading; calculated: boolean }>();
  for (const x of graph.relations) {
    if (x.kind !== 'constraint') continue;
    const lv = levels.get(x.level);
    const p = lv?.place.params.find((q) => `${x.level}${q.name}` === x.about);
    const rel = p?.relation;
    if (!rel) continue;
    const id = x.determines;
    const both = id === null ? x : { ...x, binds: { ...x.binds, [p.name]: id } };
    sides.set(x.about, {
      lhs: reading(rel.lhs, both),
      rhs: reading(rel.rhs, both),
      calculated: id !== null,
    });
  }
  const givenBy = new Map<number, Step>();
  for (const step of order) {
    if (step.kind === 'transistor') for (const c of step.gives.values()) givenBy.set(c, step);
    else givenBy.set(step.cell, step);
    if (step.kind === 'statement' && step.also !== undefined) givenBy.set(step.also, step);
  }
  return { cell, levels: at, steps: order, givenBy, sides, sums };
}

/** The sum of some terms as one expression. Two terms can read the same name in two places of the circuit,
 *  so each name there has the number of its term before it. */
function sumOf(src: string, terms: readonly Term[]): Reading {
  const cells = new Map<string, number>();
  const scalars = new Map<string, { level: string; name: string }>();
  const own = (i: number, name: string): string => `${i}:${name}`;
  terms.forEach(({ reading }, i) => {
    for (const [n, cell] of reading.cells) cells.set(own(i, n), cell);
    for (const [n, scalar] of reading.scalars) scalars.set(own(i, n), scalar);
  });
  const names = terms.flatMap(({ reading }, i) => reading.names.map((n) => own(i, n)));
  const unplaced = terms.flatMap(({ reading }) => reading.unplaced);
  const from = { src, level: '', names, cells, scalars, unplaced };
  if (terms.some(({ reading }) => reading.literal === undefined && !reading.compiled)) return from;
  const value = ({ resolve }: Scope): number =>
    terms.reduce((sum, { reading: { literal, compiled } }, i) => {
      const of = literal ?? compiled!.eval({ resolve: (n) => resolve(own(i, n)) });
      return sum + (typeof of === 'number' ? of : NaN);
    }, 0);
  return { ...from, compiled: { src, names, calls: new Map(), eval: value } };
}

// ---------------------------------------------------------------------------------------------
// The calculation
// ---------------------------------------------------------------------------------------------

/** What holds for every calculation of one evaluation. */
export interface Held {
  /** Params held at given values, by path, whatever gives them otherwise. */
  readonly imposed?: Readonly<Record<string, number>>;
  /** The gate voltage that a transistor is taken near, by its path (gateId), where several have what its line states.
   *  One of `imposed` counts too. */
  readonly gates?: Readonly<Record<string, number>>;
  /** Quantities that are not calculated, by their ids: the check before the calculation withholds
   *  them. A transistor is withheld with its width, and its operating point with its gate voltage. */
  readonly withheld?: ReadonlySet<string>;
  /** Each withheld transistor that waits on itself, by its level, with the quantities on the loop. */
  readonly loops?: ReadonlyMap<string, readonly string[]>;
  /** Each withheld transistor whose current flows against its line, by its level (SizingReport.exchanged). */
  readonly exchanged?: ReadonlyMap<string, CurrentPath>;
  /** Why there is no table of the sheet's own transistor, where the caller said. */
  readonly unresolved?: Sized['report']['unresolved'];
}

/** The values that the engine searches for, by path: each at the point a search tries, or where one
 *  landed. A param that is not found has none. */
export type Trial = Readonly<Record<string, number>>;

/** Another number for one small-signal property of one transistor, at the same operating point and size.
 *  `level` is the level of the transistor, as a path prefix. */
export interface ChangedProperty {
  readonly level: string;
  readonly key: string;
  readonly value: number;
}

/** One calculation. */
export interface Pass {
  readonly of: Calculation;
  readonly trial: Trial;
  readonly property: ChangedProperty | undefined;
  readonly values: readonly (number | undefined)[];
  /** Each transistor as sized, or why it is not, by its level. One that the check before the
   *  calculation withholds is not here. */
  readonly sized: ReadonlyMap<string, Sized>;
  /** Each operating point that was read apart from the size, by the level of the transistor: one that
   *  something between the two steps reads, or that of a transistor with no size. */
  readonly points: ReadonlyMap<string, Sized>;
}

/** The value of `reading`, or undefined where it reads a quantity that has none, or gives none. An
 *  infinite result is returned as it is. */
export function valueOf(
  reading: Reading,
  { of, values }: Pick<Pass, 'of' | 'values'>,
): number | undefined {
  if (reading.literal !== undefined) return reading.literal;
  if (reading.unplaced.length || !reading.compiled) return undefined;
  for (const c of reading.cells.values()) if (values[c] === undefined) return undefined;
  const scalar = (n: string): number | undefined => {
    const s = reading.scalars.get(n);
    return s && of.circuit.levels.get(s.level)?.scalars[s.name];
  };
  for (const n of reading.scalars.keys())
    if (scalar(n) === undefined && !isConstantName(n)) return undefined;
  try {
    const v = reading.compiled.eval({
      resolve: (n) => {
        const c = reading.cells.get(n);
        return c === undefined ? scalar(n) : values[c];
      },
    });
    return typeof v === 'number' ? v : undefined;
  } catch {
    return undefined;
  }
}

/** What leaves expressions without a number in a calculation. */
export interface Missing {
  /** The quantities with no number that they wait on, directly or through others, by their places. */
  readonly cells: ReadonlySet<number>;
  /** The transistors among them that give no number though everything they read has one, by level. */
  readonly unsized: ReadonlySet<string>;
}

/** What leaves `readings` without a number in a calculation. */
export function missingBehind(pass: Pass, readings: readonly Reading[]): Missing {
  const { order } = pass.of;
  const cells = new Set<number>();
  const unsized = new Set<string>();
  /** Whether one of the places read has no number. */
  const visit = (read: Iterable<number>): boolean => {
    let any = false;
    for (const c of read) {
      if (pass.values[c] !== undefined) continue;
      any = true;
      if (cells.has(c)) continue;
      cells.add(c);
      const step = order.givenBy.get(c);
      if (step?.kind === 'expression' || step?.kind === 'statement')
        visit(step.reading.cells.values());
      else if (step?.kind === 'transistor') {
        const [name] = [...step.gives].find(([, cell]) => cell === c) as [string, number];
        const stated = statedFor(partOf(name), [...step.states.keys()]);
        if (!visit(stated.map((n) => step.states.get(n) as number))) unsized.add(step.level);
      }
    }
    return any;
  };
  for (const r of readings) visit(r.cells.values());
  return { cells, unsized };
}

/** The columns that the engine has no meaning for, of the table of a transistor of a sheet file, by the names
 *  that the sheet around it reads them by. */
const columnsProvided = ({ at, member, names }: CircuitLevel): string[] =>
  member && isLine(at)
    ? [...(names?.columns.values() ?? [])].flatMap((k) => (k ? [joinProvide(member.name, k)] : []))
    : [];

/** The names that a level reads, each with what it stands for: the scalars of its table, its params,
 *  what its blocks provide, the quantities of its transistor and its equations. */
function scopeOf({ tree }: Circuit, level: CircuitLevel): ReadonlyMap<string, NameMeaning> {
  let known = SCOPES.get(tree);
  if (!known) SCOPES.set(tree, (known = new Map()));
  let scope = known.get(level.path);
  if (!scope) {
    const names = [
      ...Object.keys(level.scalars),
      ...level.place.params.map((p) => p.name),
      ...level.below.flatMap((b) => namesProvided(b.member as Member)),
      ...level.below.flatMap(columnsProvided),
      ...(level.names?.gives ?? []),
      ...[...(level.names?.columns.values() ?? [])].flatMap((n) => n ?? []),
      ...level.place.equations.map((e) => e.name),
      ...(isLine(level.at)
        ? []
        : [...nodesIn(level.at)].flatMap((n) => [nodeVoltageName(n), nodeCapacitanceName(n)])),
    ];
    scope = new Map(names.map((n) => [n, tree.meaning(n, level.path)]));
    known.set(level.path, scope);
  }
  return scope;
}
const SCOPES = new WeakMap<SheetTree, Map<string, ReadonlyMap<string, NameMeaning>>>();

const VALUES = new WeakMap<Pass, Map<string, Readonly<Record<string, number>>>>();

/** The numbers of one level by the names its sheet reads them by. A name whose meaning has no number
 *  is not here. */
export function valuesAt(pass: Pass, path: string): Readonly<Record<string, number>> {
  let known = VALUES.get(pass);
  if (!known) VALUES.set(pass, (known = new Map()));
  let out = known.get(path);
  if (out) return out;
  const level = pass.of.circuit.levels.get(path);
  const entries = [...(level ? scopeOf(pass.of.circuit, level) : [])].flatMap(([name, m]) => {
    const v = meant(pass, m);
    return v === undefined || (m.at.path !== path && !Number.isFinite(v)) ? [] : [[name, v]];
  });
  known.set(path, (out = Object.fromEntries(entries) as Record<string, number>));
  return out;
}

/** The numbers that an expression of a transistor's line reads. A name there is a value of the sheet
 *  before it is a quantity of the transistor, as where the transistor is sized. */
export function statedAt(pass: Pass, path: string, src: string): Record<string, number> {
  const names = pass.of.circuit.tree.meanings(src, path, false);
  return Object.fromEntries(
    [...names].flatMap(([n, m]) => {
      const v = meant(pass, m);
      return v === undefined ? [] : [[n, v]];
    }),
  );
}

/** The number that a name stands for. */
function meant({ of, values, sized, points }: Pass, m: NameMeaning): number | undefined {
  const { kind, name } = m;
  const { path } = m.at;
  const at = (id: string): number | undefined => values[of.order.cell.get(id) as number];
  if (kind === 'node') return at(nodeId(name));
  if (kind === 'capacitance') return at(idOf(m));
  if (kind === 'param' || kind === 'equation') return at(`${kind[0]}:${path}${name}`);
  const level = of.circuit.levels.get(path);
  const size = sized.get(path)?.quantities;
  return (
    own(size, name) ??
    own(points.get(path)?.quantities, name) ??
    (level &&
      (size ? own(level.scalars, name) : unsized(name, level, (k) => at(`s:${path}${k}`), of.held)))
  );
}

/** What a name of a transistor that is not sized still stands for: the param of that name that its
 *  line states the quantity by, or the scalar of the table. A transistor of a sheet file that waits on a
 *  missing statement still has each quantity that its line states. */
function unsized(
  name: string,
  level: CircuitLevel,
  stated: Stated,
  { withheld }: Held,
): number | undefined {
  const { line, path } = level;
  if (line && line.states[name] && withheld?.has(`d:${path}W`))
    return withheld.has(`d:${path}${name}`) ? undefined : stated(name);
  const from = line?.states[name]?.expr.trim();
  return from === name && level.place.params.some((p) => p.name === name)
    ? stated(name)
    : own(level.scalars, name);
}

const finite = (v: number | undefined): number | undefined =>
  v !== undefined && Number.isFinite(v) ? v : undefined;

/** Whether a quantity that a line states moves with a property of the same transistor. */
const movesWith = (name: string, key: string): boolean =>
  name === key ||
  [...(DERIVED_FORMS.get(name) ?? [])].some((f) =>
    f.compiled.names.some((n) => n !== name && movesWith(n, key)),
  );

/** A circuit ready to be calculated, with what holds for each calculation of it. */
export class Calculation {
  readonly order: Order;
  private readonly inputs: readonly (readonly number[])[];
  private readonly typed: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** Each transistor whose size is calculated before its operating point. */
  private readonly sizedFirst: ReadonlySet<string>;
  /** Each transistor that the circuit gives no current. */
  private readonly idle: ReadonlySet<string>;

  constructor(
    readonly circuit: Circuit,
    readonly held: Held = {},
  ) {
    this.order = orderOf(circuit);
    this.inputs = this.order.steps.map((s) =>
      s.kind === 'param'
        ? []
        : s.kind === 'transistor'
          ? [...s.states.values()]
          : [...s.reading.cells.values()],
    );
    const read = new Set<string>();
    const sizedFirst = new Set<string>();
    for (const s of this.order.steps)
      if (s.kind === 'transistor' && s.part === 'point') read.add(s.level);
      else if (s.kind === 'transistor' && !read.has(s.level)) sizedFirst.add(s.level);
    this.sizedFirst = sizedFirst;
    const { devices } = flatCircuit(circuit.tree.levels.values());
    this.idle = new Set(devices.flatMap(({ idle, at }) => (idle ? [at.path] : [])));
    this.typed = new Map(
      [...circuit.levels].map(([path, lv]) => [path, new Map(typedIn(lv))] as const),
    );
  }

  /** Every quantity with the searched values at `trial`. Only what depends on a value that differs
   *  from the ones of `from` is calculated again. `typed` has other numbers in place of typed ones.
   *  With `property`, every value that the engine finds stays as it is in `from`. */
  run(trial: Trial, from?: Pass, typed: Trial = {}, property?: ChangedProperty): Pass {
    const { steps, levels } = this.order;
    const values: (number | undefined)[] = from ? [...from.values] : new Array(levels.length);
    const moved = new Uint8Array(levels.length);
    const sized = new Map(from?.sized);
    const points = new Map(from?.points);
    const pass = { of: this, trial, property, values, sized, points };
    /** Whether a transistor has a changed property, here or in `from`. */
    const isChanged = (level: string): boolean =>
      level === property?.level || level === from?.property?.level;
    const put = (cell: number, v: number | undefined): void => {
      if (from && Object.is(values[cell], v)) return;
      values[cell] = v;
      moved[cell] = 1;
    };
    steps.forEach((step, i) => {
      const isKept = !isChanged(step.level) && !this.inputs[i].some((c) => moved[c]);
      if (from && step.kind !== 'param' && isKept) return;
      const level = this.circuit.levels.get(step.level);
      if (!level) return;
      switch (step.kind) {
        case 'param':
          return put(
            step.cell,
            this.param(
              step,
              trial,
              own(typed, `${step.level}${step.name}`) ?? this.typed.get(step.level)?.get(step.name),
            ),
          );
        case 'expression': {
          const isFound = (p: SheetVar): boolean => p.name === step.name && engineSolved(p);
          const isParam = step.id.startsWith('p:');
          if (from && property && isParam && level.place.params.some(isFound)) return;
          return put(step.cell, this.givenBy(step, pass));
        }
        case 'statement': {
          const v = this.givenBy(step, pass);
          put(step.cell, v);
          if (step.also !== undefined) put(step.also, this.readBack(step, v, property));
          return;
        }
        case 'transistor':
          return this.transistor(step, level, pass, put);
      }
    });
    return pass;
  }

  /** The numbers of a calculation by the ids of the quantities. A transistor that is not sized yet still has each
   *  quantity that its line states, and so has everything that follows from such quantities alone. */
  numbersIn(pass: Pass): (id: string) => number | undefined {
    const { steps, cell } = this.order;
    const values = [...pass.values];
    for (const step of steps) {
      if (step.kind !== 'expression' && step.kind !== 'statement') continue;
      const v = values[step.cell] ?? this.givenBy(step, { ...pass, values });
      values[step.cell] = v;
      const own = cell.get(`d:${step.level}${step.name}`);
      if (step.kind === 'statement' && own !== undefined) values[own] ??= v;
    }
    return (id) => values[cell.get(id) ?? -1];
  }

  /** What the expression of a step gives. */
  private givenBy(
    step: Extract<Step, { readonly kind: 'expression' | 'statement' }>,
    pass: Pass,
  ): number | undefined {
    if (step.kind === 'expression' && this.held.withheld?.has(step.id)) return undefined;
    const v = finite(valueOf(step.reading, pass));
    const isParam = step.kind === 'expression' && step.id.startsWith('p:');
    return isParam ? this.param(step, pass.trial, v) : v;
  }

  /** The value of a param: what the table of its transistors sets, what the run holds it at, what the
   *  search gives it, and `given`, the value that the sheet gives it, in that order. */
  private param(
    { level, name }: { readonly level: string; readonly name: string },
    trial: Trial,
    given: number | undefined,
  ): number | undefined {
    const id = `${level}${name}`;
    if (this.held.withheld?.has(`p:${id}`)) return undefined;
    const imposed = own(this.held.imposed, id);
    if (imposed === undefined && this.order.sides.get(id)?.calculated === false)
      return finite(own(trial, id));
    return finite(imposed ?? given);
  }

  /** What a loop reads of a quantity that a transistor's line states: the stated number. A changed
   *  property moves some of them, by a ratio that only the sizing gives. */
  private readBack(
    { level, name }: { readonly level: string; readonly name: string },
    v: number | undefined,
    property: ChangedProperty | undefined,
  ): number | undefined {
    // A quantity that the sizing does not give back, such as V_DS, is no name to read.
    if (!this.circuit.levels.get(level)?.names?.gives.has(name)) return undefined;
    if (v === undefined || property?.level !== level) return v;
    if (name === property.key) return property.value;
    return movesWith(name, property.key) ? undefined : v;
  }

  /** What a transistor of the circuit is calculated from, with what its line states in `states`. */
  private inputOf(
    { path, table, names, bySimplification }: CircuitLevel,
    states: TransistorInput['states'],
    stated: Stated,
    property?: ChangedProperty,
  ): TransistorInput {
    const { unresolved, gates, imposed } = this.held;
    const near = own(gates, gateId(path)) ?? own(imposed, gateId(path));
    return {
      device: blockPath(path),
      table,
      states,
      stated,
      bySimplification,
      isUnwired: this.circuit.tree.refused,
      isIdle: this.idle.has(path),
      ...(near === undefined ? {} : { near }),
      ...(names ? { columns: names.columns } : {}),
      ...(property?.level === path ? { property } : {}),
      ...(!table && unresolved ? { unresolved } : {}),
    };
  }

  /** The transistor of the level `path` as its table gives it where its line states `states` alone. */
  sizedBy(path: string, states: ReadonlyMap<string, number>): Sized | undefined {
    const level = this.circuit.levels.get(path);
    return (
      level?.line &&
      sizeTransistor(
        level.line,
        this.inputOf(level, states, (k) => states.get(k)),
      )
    );
  }

  private transistor(
    step: Extract<Step, { kind: 'transistor' }>,
    level: CircuitLevel,
    {
      values,
      property,
      sized,
      points,
    }: {
      values: (number | undefined)[];
      property: ChangedProperty | undefined;
      sized: Map<string, Sized>;
      points: Map<string, Sized>;
    },
    put: (cell: number, v: number | undefined) => void,
  ): void {
    const { line } = level;
    if (!line) return;
    const stated: Stated = (k) => {
      const c = step.states.get(k);
      return c === undefined ? undefined : values[c];
    };
    const { withheld, loops } = this.held;
    const exchanged = this.held.exchanged?.get(step.level);
    const input = this.inputOf(level, step.states, stated, property);
    const loop = loops?.get(step.level);
    const size =
      step.part === 'point'
        ? undefined
        : loop
          ? onLoop(loop)
          : exchanged
            ? asExchanged(exchanged)
            : withheld?.has(`d:${step.level}W`)
              ? undefined
              : sizeTransistor(line, input);
    // The point needs neither the width nor the current, so it is read also where one of the two is
    // missing or not positive and the transistor has no size.
    const isUnscaled = !size || size.report.given || size.report.notPositive;
    if (step.part === 'point' || (step.part === 'whole' && isUnscaled)) {
      const at = withheld?.has(`d:${step.level}vgs`) ? undefined : placement(input);
      if (at) points.set(step.level, operatingPoint(line, at, input));
      else points.delete(step.level);
    } else if (step.part === 'whole') points.delete(step.level);
    // Where the size comes first, the point here is the one of the calculation before.
    const isStale = step.part === 'size' && this.sizedFirst.has(step.level);
    const point = isStale ? undefined : points.get(step.level);
    if (size)
      // A statement that waits on a point that was not read says nothing about the transistor.
      sized.set(step.level, size.report.given && point && !point.report.ok ? point : size);
    const read = step.part === 'point' ? point : size;
    const given = read?.quantities ?? (step.part === 'whole' ? point?.quantities : undefined);
    for (const [name, cell] of step.gives)
      put(
        cell,
        own(given, name) ??
          (read?.quantities ? undefined : unsized(name, level, stated, this.held)),
      );
  }
}

const MOVED = new WeakMap<Pass['of'], ReadonlySet<number>>();

/** The place in the calculation of each quantity that moves with a searched value. */
function movedIn(calculation: Pass['of']): ReadonlySet<number> {
  const known = MOVED.get(calculation);
  if (known) return known;
  const moved = new Set<number>();
  MOVED.set(calculation, moved);
  const { order, held } = calculation;
  for (const step of order.steps) {
    const path = step.kind === 'transistor' ? '' : `${step.level}${step.name}`;
    // A value that the circuit takes as given stays where it is (Run.imposed).
    if (step.kind !== 'transistor' && Object.hasOwn(held.imposed ?? {}, path)) continue;
    const isMoved =
      step.kind === 'param'
        ? order.sides.get(path)?.calculated === false
        : [...(step.kind === 'transistor' ? step.states : step.reading.cells).values()].some((c) =>
            moved.has(c),
          );
    if (!isMoved) continue;
    for (const c of step.kind === 'transistor' ? step.gives.values() : [step.cell]) moved.add(c);
    if (step.kind === 'statement' && step.also !== undefined) moved.add(step.also);
  }
  return moved;
}

/** A quantity of the circuit, by its id, where no searched value moves it. */
export function stillValue(pass: Pass, id: string): number | undefined {
  const c = pass.of.order.cell.get(id);
  return c === undefined || movedIn(pass.of).has(c) ? undefined : pass.values[c];
}

/** The finite values typed for the params of a level, by name. */
const typedIn = ({ place }: CircuitLevel): [string, number][] =>
  place.params.flatMap(
    (p) => (Number.isFinite(p.value) ? [[p.name, p.value] as const] : []) as [string, number][],
  );

/** `rec[key]` where `rec` holds `key` itself, never what a plain object inherits: a param named
 *  `constructor` or `toString` is no member of a record of values. */
const own = (rec: Readonly<Record<string, number>> | undefined, key: string): number | undefined =>
  rec && Object.hasOwn(rec, key) ? rec[key] : undefined;
