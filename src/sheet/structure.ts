// The builder of the graph of what depends on what in a sheet (graph.ts), and the tree of a sheet with
// that graph.
//
// A sheet evaluates forward. Every relation but a solved one determines one unknown from the unknowns it
// reads: the value of a param, an equation, the value that a parent gives a block, a statement about a
// transistor or a node, and one quantity of a table from the point where the transistor stands. A solved
// relation determines nothing. It is a residual, and the search of a value inverts on it so that it
// vanishes.
//
// The relations of a table are per quantity, not per transistor: a quantity that does not depend on the
// width, such as the gate voltage at a known gm/ID, reads the gm/ID and the bias, and never the current or
// the width. A parent that reads `in__vgs` therefore does not depend on `in__id`. That separates two
// unknowns that are solved one after the other from two that read each other.
//
// Nothing here evaluates. The engine reads the graph for the check before the calculation, for the
// order of the calculation and of the searches, and for a proof. A caller that has the tables says
// which names each table gives; without them the graph reads the sheet alone. Deterministic: every
// order is the sheet's. Pure; zero DOM.

import { nodeCapacitanceName, nodeOfName, nodeVoltageName } from '../expr';
import { BINDABLE, EXTENSIVE, OP_SELECTORS } from '../device';
import { FINGERS } from '../namespace';
import { GROUND, structureOrigin, type SheetVar, type StructureAssumption } from './types';
import { assignments, isOpenLine, passedTo, type LinedSheet, type TransistorLine } from './lines';
import { capacitanceOn } from '../smallsignal/terms';
import type { NodePart } from './capacitance';
import { componentId, currentLaws, type CurrentStatement, type SizedLine } from './currents';
import {
  REF,
  firstPlacementsFirst,
  flatCircuit,
  namesNodes,
  prefixAt,
  sizedAt,
  statesWiring,
  type FlatCircuit,
  type FlatElement,
} from './flat';
import { formsOf, givenPlace, signsOf, typedOf } from './forms';
import { withOneHalf, type Same } from './halves';
import { balanceLaws, lineLaw, quantityLaw } from './laws';
import { add, atomPoly, factorsOf, mul, picked, rankOf, scale, type Poly } from './linear';
import {
  chooseGivers,
  chooseWithSearches,
  inOrder,
  isOne,
  isVoltage,
  type EqualStatement,
  type Equality,
  type Known,
  type NodePlan,
  type Share,
  type Stated,
  waysOf,
} from './plan';
import { strongestPairs } from './pairs';
import { ranksOf } from './place';
import { productOf } from './products';
import { finest } from './ratios';
import { Relations } from './relations';
import type { Law } from './states';
import {
  STATEMENT_KINDS,
  capacitanceId,
  currentTerm,
  nameFor,
  namer,
  nodeId,
  plainVoltage,
  statementsOf,
  type TerminalSigns,
  type VoltageStatement,
  type Written,
} from './voltages';
import {
  type UnknownKind,
  widthInvariant,
  type Level,
  SIZED_META,
  COORDINATES,
  type NameMeaning,
  type TableNames,
  meaningOf,
  partsOf,
  boundAt,
  type Bound,
  SheetNames,
} from './meaning';
import {
  type RelationKind,
  type StructureUnknown,
  type StructureRelation,
  type Summand,
  type StructureGraph,
  type Decomposition,
  type CircuitGraph,
  decomposeGraph,
  tarjan,
  reach,
  searchGroups,
} from './graph';

/** What the graph of a sheet takes (circuitGraph). */
export interface StructureOptions extends TableNames {
  /** Simplifications to analyse under: a device quantity loses its drain-voltage edge under
   *  `no-channel-length-modulation` (or `fixed-vds-lookups`) and its body-bias edge under
   *  `no-body-effect`. */
  assume?: readonly StructureAssumption[];
  /** Which way the bias axes of the level's table run, by level path. Undefined where the level has no
   *  table: its axes are then read as magnitudes. */
  axes?: (path: string) => Parameters<typeof signsOf>[1] | undefined;
  /** Whether validation refuses the netlist. The voltages of each transistor are then the typed ones,
   *  and its nodes are only checked. */
  refused?: boolean;
  /** The line each device is read with, where it differs from the sheet's: a device that a declared
   *  simplification covers is read as that declaration says, so the graph of a simplified circuit
   *  follows each level's own coverage. `path` is the level path (`''`, `in.`). */
  lineAt?: (path: string, line: TransistorLine) => TransistorLine;
  /** Whether the lines are those of a simplified circuit. */
  isSimplified?: boolean;
}

const SELECTORS: ReadonlySet<string> = new Set(OP_SELECTORS);
const EXTENSIVES: ReadonlySet<string> = new Set(EXTENSIVE);

class Builder {
  readonly unknowns = new Map<string, StructureUnknown>();
  readonly relations: StructureRelation[] = [];
  readonly unresolved = new Set<string>();
  /** Per level, the device quantities something reads, so each gets a table relation. */
  readonly refs = new Map<Level, Set<string>>();
  readonly assume: ReadonlySet<StructureAssumption>;
  /** What gives each node of the netlist its voltage. */
  nodes?: NodePlan;
  /** The two nodes that give a voltage of a transistor, by the id of the voltage. */
  readonly fromNodes = new Map<string, readonly [string, string]>();
  /** What the lines state that the tables give already. */
  readonly unmet: Equality[] = [];
  /** The values that the choice searches for, by the path of the sheet that each belongs to. */
  readonly searches = new Map<string, SheetVar[]>();
  /** What each value that the choice finds has to meet, by its unknown. */
  readonly laws = new Map<string, Law>();
  /** The voltages that no statement of a simplified circuit reads, by their unknowns. */
  readonly unread: string[] = [];
  private readonly at: ReadonlyMap<string, Level>;

  constructor(
    readonly levels: readonly Level[],
    readonly opts: StructureOptions,
  ) {
    this.assume = new Set(opts.assume ?? []);
    this.at = new Map(levels.map((lv) => [lv.path, lv]));
  }

  levelAt(path: string): Level | undefined {
    return this.at.get(path);
  }

  unknown(id: string, kind: UnknownKind, level: string, name: string, solved = false): string {
    if (!this.unknowns.has(id)) this.unknowns.set(id, { id, kind, level, name, solved });
    else if (solved) (this.unknowns.get(id) as StructureUnknown).solved = true;
    return id;
  }

  /** A relation determining `determines` (`null`: a residual) from `reads`, which lists the
   *  determined unknown first. */
  relation(
    id: string,
    kind: RelationKind,
    level: string,
    about: string,
    determines: string | null,
    reads: string[] | Bound,
  ): void {
    this.relations.push(relationOf(id, kind, level, about, determines, reads));
  }

  param(lv: Level, name: string, solved = false): string {
    return this.unknown(`p:${lv.path}${name}`, 'param', lv.path, `${lv.path}${name}`, solved);
  }

  equation(lv: Level, name: string): string {
    return this.unknown(`e:${lv.path}${name}`, 'equation', lv.path, `${lv.path}${name}`);
  }

  device(lv: Level, q: string): string {
    let set = this.refs.get(lv);
    if (!set) this.refs.set(lv, (set = new Set()));
    set.add(q);
    return this.unknown(`d:${lv.path}${q}`, 'device', lv.path, `${lv.path}${q}`);
  }

  node(wire: string): string {
    return this.unknown(nodeId(wire), 'node', '', wire);
  }

  capacitance(wire: string): string {
    return this.unknown(capacitanceId(wire), 'capacitance', '', nodeCapacitanceName(wire));
  }

  /** The current of a component, by its id (componentId). */
  component(id: string): string {
    return this.unknown(id, 'component', '', id.slice('i:'.length));
  }

  meaning(name: string, path: string, post = true): NameMeaning {
    return meaningOf(this.at.get(path) as Level, name, { ...this.opts, post });
  }

  /** What `expr` reads at `lv` (boundAt), each of it an unknown of the graph. */
  bound(lv: Level, expr: unknown, post: boolean, equation?: string): Bound {
    const { columns, gives } = this.opts;
    const read = boundAt(lv, expr, { post, equation, columns, gives }, (m) =>
      m.kind === 'node' || m.kind === 'capacitance'
        ? this[m.kind](m.name)
        : this[m.kind as 'param' | 'equation' | 'device'](m.at, m.name),
    );
    for (const n of read.unplaced) this.unresolved.add(n);
    return read;
  }
}

/** A relation, with what it determines first in what it reads. */
function relationOf(
  id: string,
  kind: RelationKind,
  level: string,
  about: string,
  determines: string | null,
  reads: readonly string[] | Bound,
): StructureRelation {
  const how = 'ids' in reads ? reads : undefined;
  const ids = how?.ids ?? (reads as readonly string[]);
  return {
    id,
    kind,
    level,
    about,
    determines,
    reads: [...new Set(determines === null ? ids : [determines, ...ids])],
    ...(how ? written(how) : {}),
  };
}

/** What a relation keeps of the expression it evaluates. */
const written = (b: Bound): Pick<StructureRelation, 'expr' | 'at' | 'binds' | 'scalars'> => ({
  expr: b.expr,
  at: b.at,
  binds: b.binds,
  ...(Object.keys(b.scalars).length ? { scalars: b.scalars } : {}),
  ...(b.unplaced.length ? { unplaced: b.unplaced } : {}),
});

/** The relations of one level's params and equations. */
function algebra(b: Builder, lv: Level): void {
  const P = lv.path;
  for (const p of lv.params) {
    const rel = p.relation;
    const u = b.param(lv, p.name, rel !== undefined);
    if (rel) {
      b.relation(
        `c:${P}${p.name}`,
        'constraint',
        P,
        `${P}${p.name}`,
        null,
        b.bound(lv, `(${rel.lhs}) - (${rel.rhs})`, true),
      );
      continue;
    }
    const over = lv.member ? passedTo(lv.member, p.name) : undefined;
    if (over !== undefined && lv.parent) {
      b.relation(
        `o:${P}${p.name}`,
        'override',
        P,
        `${P}${p.name}`,
        u,
        b.bound(lv.parent, over, false),
      );
      continue;
    }
    b.relation(`v:${P}${p.name}`, 'value', P, `${P}${p.name}`, u, []);
  }
  for (const e of lv.equations) {
    const u = b.equation(lv, e.name);
    b.relation(
      `e:${P}${e.name}`,
      'equation',
      P,
      `${P}${e.name}`,
      u,
      b.bound(lv, e.expr, true, e.name),
    );
  }
}

/** The relations of the values and the equations of a sheet from a file. A value that is still empty has
 *  no number. What gives one that the tool finds is chosen with the node voltages (nodes). */
function algebraOf(b: Builder, { algebra, open }: Relations): void {
  for (const { id, said: [how] = [], parts } of algebra) {
    const { kind, path, name } = partsOf(id);
    if (parts) {
      const sum = parts.map((part) => summandOf(b, part));
      const read = sum.flatMap(({ said }) => said.ids);
      const about = nodeCapacitanceName(name);
      const relation = relationOf(id, 'capacitance', '', about, b.capacitance(name), read);
      b.relations.push({ ...relation, sum });
      continue;
    }
    const lv = b.levelAt(path);
    // The check of the sheet refuses a name with a dot in it, and no expression can read one.
    if (!lv) continue;
    const about = `${path}${name}`;
    const reads = how ? b.bound(b.levelAt(how.at)!, how.expr, how.post, name) : [];
    if (kind === 'equation') b.relation(id, 'equation', path, about, b.equation(lv, name), reads);
    else if (how && how.at !== path)
      b.relation(`o:${about}`, 'override', path, about, b.param(lv, name), reads);
    else b.relation(`v:${about}`, 'value', path, about, b.param(lv, name), reads);
  }
  for (const { p, lv } of open) b.param(lv, p.name);
}

/** What a part adds to the capacitance of a node. A transistor adds what its table gives for its terminals
 *  there, and a capacitor adds its value. */
function summandOf(b: Builder, part: NodePart): Summand {
  const { at } = part;
  const lv = b.levelAt(at)!;
  if (part.kind === 'capacitor') return { part, said: b.bound(lv, part.value, true) };
  const { columns, gives } = b.opts;
  // Where no table is known, none of its columns is known to be missing.
  const charge = capacitanceOn(part.on, (q) => !columns?.(at) || !!gives?.(at, q));
  const binds = Object.fromEntries(charge.columns.map((q) => [q, b.device(lv, q)]));
  const said = { ids: Object.values(binds), expr: charge.text, at, binds, scalars: {} };
  return { part, charge, said: { ...said, unplaced: [] } };
}

/** What a transistor is calculated from. */
interface Sizing {
  readonly lv: Level;
  /** The line, as a declared simplification reads it. */
  readonly line: TransistorLine;
  readonly wired?: Wired;
  /** The quantities that the line binds. */
  readonly bound: readonly string[];
  /** What places it on its table (SizedLine). */
  readonly placed: SizedLine['placed'];
}

/** What the line of a transistor states, as relations. Its other voltages come from its nodes. */
function stated(b: Builder, lv: Level, from: TransistorLine, wired?: Wired): Sizing {
  const P = lv.path;
  const line = b.opts.lineAt ? b.opts.lineAt(P, from) : from;
  const { states, diode } = line;
  /** What gives a quantity: the difference of two nodes for a voltage of a transistor that a netlist
   *  places, except where a simplification types it, and else what the line states. */
  const given = (k: string): Bound => {
    const ends = states[k]?.at === undefined ? wired?.ends[k] : undefined;
    if (!ends) return typedIn(b, lv, line, k);
    b.fromNodes.set(`d:${P}${k}`, ends);
    return between(b, ends);
  };
  const say = (k: string, how: Bound): void =>
    b.relation(`g:${P}${k}`, 'given', P, `${P}${k}`, b.device(lv, k), how);
  for (const q of COORDINATES) b.device(lv, q);

  const bound = (BINDABLE as readonly string[]).filter((k) => states[k] !== undefined);
  say('L', given('L'));
  // What gives the current of a transistor on the netlist is chosen with the node voltages (nodes).
  for (const k of bound) if (k !== 'id' || !wired) say(k, given(k));
  if (diode === true)
    b.relation(`g:${P}diode`, 'diode', P, `${P}vds`, b.device(lv, 'vds'), [b.device(lv, 'vgs')]);
  else if (states.vds !== undefined || wired) say('vds', given('vds'));
  if (states.vsb !== undefined || wired) say('vsb', given('vsb'));
  else b.relation(`g:${P}vsb`, 'default', P, `${P}vsb`, b.device(lv, 'vsb'), []);
  return {
    lv,
    line,
    bound,
    placed: wired ? placingOf(line) : 'point',
    ...(wired ? { wired } : {}),
  };
}

/** Whether a needed gm sets the current or the gm/ID of a transistor: nothing states its width, or the gm that
 *  gives its current already. */
export const isSetByGm = ({ states, placed }: TransistorLine): boolean =>
  !states.W && !states.gm && placed === undefined;

/** The level whose names the line of a transistor uses for a quantity. */
const levelOfGiven = (b: Builder, lv: Level, { states }: TransistorLine, k: string): Level =>
  b.levelAt(states[k]?.at ?? lv.path) ?? lv;

/** What the line of a transistor writes for a quantity. */
const typedIn = (b: Builder, lv: Level, line: TransistorLine, k: string): Bound =>
  b.bound(levelOfGiven(b, lv, line, k), typedOf(line, k, b.opts.axes?.(lv.path)?.axis), false);

/** What places a transistor on its table. A line that states its current and its width is placed by the
 *  two. One that leaves out what places it is placed by its nodes or, where it states its width, by that
 *  width and its current. */
function placingOf(line: TransistorLine): SizedLine['placed'] {
  const { states } = line;
  if (states.W === undefined || OP_SELECTORS.some((k) => states[k] !== undefined)) return 'point';
  return isOpenLine(line) ? 'open' : states.id !== undefined ? 'size' : 'point';
}

/**
 * The relations of a transistor's table: one for each quantity that something reads. Which quantities
 * a relation reads follows the sizing. What places the operating point gives the gate voltage at the
 * bias. The width reads the extensive given at that point. Every other quantity reads the gate voltage
 * and the bias, and the width too when it scales with the width.
 *
 * A quantity can have several of these on a line that leaves something out. The first one that can be
 * calculated then gives it.
 */
function tablesOf(b: Builder, { lv, line, wired, bound, placed }: Sizing): StructureRelation[] {
  const P = lv.path;
  const out: StructureRelation[] = [];
  const d = (q: string): string => `d:${P}${q}`;
  const say = (q: string, reads: readonly string[]): void =>
    void out.push(relationOf(`t:${P}${q}`, 'table', P, `${P}${q}`, d(q), reads));
  const typed = new Set(bound);
  const selector = bound.find((k) => SELECTORS.has(k));
  const placers =
    placed === 'size'
      ? ['id_w']
      : selector !== undefined
        ? [selector]
        : bound.filter((k) => EXTENSIVES.has(k));
  // A diode-connected device is read on the table's vds = vgs diagonal, folded before sizing:
  // its quantities read the gate voltage and the body bias, and the diode relation sets the
  // drain from the gate. Reading the drain too would draw a loop the fold does not have. Under
  // the assumptions, a quantity stops reading the drain voltage or the body bias.
  const noVds =
    line.diode === true ||
    b.assume.has('no-channel-length-modulation') ||
    b.assume.has('fixed-vds-lookups');
  const noVsb = b.assume.has('no-body-effect');
  const bias = [d('L'), ...(noVds ? [] : [d('vds')]), ...(noVsb ? [] : [d('vsb')])];
  const byCircuit = wired !== undefined && isOpenLine(line);
  if (byCircuit && selector === undefined ? placed === 'open' : !typed.has('vgs'))
    say('vgs', [...bias, ...(placed === 'open' ? ['id_w'] : placers).map(d)]);
  if (byCircuit && selector === undefined)
    out.push(relationOf(`g:${P}vgs`, 'given', P, `${P}vgs`, d('vgs'), between(b, wired.ends.vgs)));
  // A line that states its gm and no width is also placed by that gm over its current. A current alone
  // places nothing.
  const isByGm = placed === 'point' && placers.length === 1 && placers[0] !== 'id';
  if (byCircuit && selector === undefined && isByGm)
    say('vgs', [...bias, ...[...placers, 'id'].map(d)]);
  const extensive =
    bound.find((k) => k !== 'W' && EXTENSIVES.has(k)) ?? (byCircuit ? 'id' : undefined);
  if (!typed.has('W') || placed === 'open')
    say('W', [d('vgs'), ...bias, ...(extensive === undefined ? [] : [d(extensive)])]);
  // Every other quantity read, and the current whether or not something reads it: the point
  // placed, the table answers it. On a netlist, the currents of matched transistors read the current
  // density of each other one.
  const refs = new Set(['id', ...(wired ? ['id_w'] : []), ...(b.refs.get(lv) ?? [])]);
  for (const q of [...refs].sort()) {
    if (typed.has(q) || COORDINATES.includes(q) !== (q === 'id')) continue;
    // The sized device's own scalar: its width, after the sizing. The number of its fingers follows
    // from the width too.
    if (SIZED_META.has(q) || q === FINGERS) say(q, [d('W')]);
    // Its current over its width gives this one (planOf).
    else if (q === 'id_w' && placed === 'size') continue;
    else say(q, [d('vgs'), ...bias, ...(widthInvariant(q) ? [] : [d('W')])]);
  }
  return out;
}

/** The graph of a sheet tree. */
function build(levels: readonly Level[], opts: StructureOptions): Builder {
  const b = new Builder(levels, opts);
  const top = levels[0].at as LinedSheet;
  const shared = new Relations(top, opts.columns);
  if (shared) algebraOf(b, shared);
  else for (const lv of b.levels) algebra(b, lv);
  const netlist = netlistOf(b, shared);
  // What a table gives needs every quantity that something reads, and a parent reads the ones of a
  // block through its provides. So this comes after what each line states.
  const first = b.relations.length;
  const sizings = b.levels.flatMap((lv) =>
    lv.line ? [stated(b, lv, lv.line, netlist?.wired.get(lv))] : [],
  );
  const tables = sizings.map((x) => tablesOf(b, x));
  const chosen = netlist && planOf(b, netlist, tables.flat());
  // What the choice knows a typed width as, it compares itself with the width of the table (Balance).
  const widths = new Set(
    (netlist?.lines ?? []).flatMap(({ W, width }) =>
      width && plainVoltage(width, netlist!.ids) ? [W] : [],
    ),
  );
  sizings.forEach((x, i) => table(b, x, tables[i], widths, chosen));
  // The relations of one transistor stand together.
  const place = new Map(b.levels.map((lv, i) => [lv.path, i]));
  const placeOf = (x: StructureRelation): number => place.get(x.level)!;
  b.relations.push(...b.relations.splice(first).sort((x, y) => placeOf(x) - placeOf(y)));
  if (netlist && chosen) nodes(b, netlist, sizings, tables, chosen);
  // The searches of a sheet file are chosen without a circuit too. Where no part is on a node, there is
  // then no circuit to check.
  b.nodes = !shared || namesNodes(flatCircuit(b.levels)) ? chosen?.plan : undefined;
  return b;
}

/** What the choice gives, and which relation gave each unknown its value on the way. */
interface Chosen {
  readonly plan: NodePlan;
  readonly known: Known;
}

/** Whether the ratio of its own current and width places a transistor, and no other transistor does. */
const isByOwnSize = ({ lv, placed }: Sizing, { plan, known }: Chosen): boolean => {
  const density = `d:${lv.path}id_w`;
  const by = known.by(density);
  return placed !== 'point' && !plan.currents.has(density) && (!by || !by.startsWith('t:'));
};

/**
 * Writes what the table of a transistor gives (tablesOf). Of the relations that give one quantity, the
 * choice has said which one it is. What the line states about that quantity then gives nothing, and a
 * search has to meet it.
 */
function table(
  b: Builder,
  x: Sizing,
  all: readonly StructureRelation[],
  widths: ReadonlySet<string>,
  chosen: Chosen | undefined,
): void {
  const { path } = x.lv;
  const density = `d:${path}id_w`;
  for (const rule of all) {
    const id = rule.determines!;
    // The choice names no relation for what it writes itself.
    const by = chosen && (chosen.known.by(id) || (chosen.plan.currents.has(id) ? '' : undefined));
    const isFirst = by === undefined && all.find((r) => r.determines === id) === rule;
    if (id === density || (by !== rule.id && !isFirst)) continue;
    const stated = b.relations.findIndex((r) => r.determines === id);
    if (stated >= 0 && isFirst) continue;
    if (stated >= 0) {
      const [{ expr = '', at = '', binds = {}, scalars }] = b.relations.splice(stated, 1);
      const own = nameFor(id, new Set([...Object.keys(binds), ...Object.keys(scalars ?? {})]));
      const law = quantityLaw(id, expr, at);
      if (!widths.has(id))
        b.unmet.push({ lhs: own, rhs: expr, at, binds: { ...binds, [own]: id }, scalars, law });
    }
    const reads =
      chosen && isByOwnSize(x, chosen)
        ? rule.reads.flatMap((v) => (v === density ? [`d:${path}id`, `d:${path}W`] : [v]))
        : rule.reads;
    b.relations.push({ ...rule, reads });
  }
}

/** A transistor on its nodes: the two that each of its voltages lies between, the higher one first in
 *  the direction that its table states the voltage. */
interface Wired {
  readonly gate: string;
  readonly source: string;
  /** The sign of its V_GS above the source. */
  readonly sign: 1 | -1;
  readonly ends: Readonly<Record<string, readonly [string, string]>>;
}

/** What the netlist of a sheet states, before anything is chosen from it. */
interface Netlist extends Omit<Stated, 'shares'> {
  readonly ids: Map<string, string>;
  readonly wired: ReadonlyMap<Level, Wired>;
  readonly sources: readonly FlatElement[];
  /** What each unknown of a half is that is equal to another half. */
  readonly same?: ReadonlyMap<string, Same>;
}

/** The statements of the netlist, or undefined for a sheet that states no wiring. With the relations of the
 *  whole sheet (`shared`), its searches are chosen with or without a circuit. */
function netlistOf(b: Builder, shared: Relations | undefined): Netlist | undefined {
  const top = b.levels[0].at as LinedSheet;
  if (!shared && (!statesWiring(top) || top.nodes === 'none')) return undefined;
  // Of two equal halves, the one that is calculated then has the sizes that the sheet states.
  const flat = firstPlacementsFirst(flatCircuit(b.levels));
  // A transistor that states no drain voltage is not sized, so its voltages relate no nodes.
  const signs = new Map<Level, TerminalSigns>();
  for (const { at, line } of flat.devices) {
    const read = signsOf(line.polarity, b.opts.axes?.(at.path) ?? { axis: 1 });
    if (typeof read !== 'string') signs.set(at, read);
  }
  const ids = new Map<string, string>();
  const sym = formsOf(
    { meaning: (n, path, post) => b.meaning(n, path, post) },
    { ids, scalarsStay: true },
  );
  const voltages = statementsOf(flat, sym, ids, (dev) => signs.get(dev.at));
  const currents: CurrentStatement[] = [];
  const lines: SizedLine[] = [];
  for (const { at, line, name } of flat.devices) {
    const [id, W, density] = ['id', 'W', 'id_w'].map((q) => {
      ids.set(`${prefixAt(at)}${q}`, `d:${at.path}${q}`);
      return `d:${at.path}${q}`;
    });
    if (!signs.has(at) || b.opts.refused) continue;
    const [current, width] = [line.states.id?.expr, line.states.W?.expr];
    const [idAt, widthAt] = [levelOfGiven(b, at, line, 'id'), levelOfGiven(b, at, line, 'W')];
    if (current !== undefined)
      currents.push({
        id,
        label: name,
        expr: { src: current, at: idAt, place: givenPlace(at, 'id') },
      });
    const form =
      width === undefined
        ? {}
        : {
            width: sym.srcIn(width, widthAt, undefined, false),
            typed: quantityLaw(W, width, widthAt.path),
          };
    lines.push({
      id,
      W,
      density,
      placed: placingOf(line),
      isAsked: isOpenLine(line),
      isScaled:
        isOpenLine(line) && BINDABLE.some((k) => k !== 'id' && EXTENSIVES.has(k) && line.states[k]),
      ...form,
    });
  }
  const sources = flat.elements.filter(({ element }) => element.kind === 'I');
  const amounts = new Map<string, Poly>();
  for (const e of flat.elements) {
    const id = componentId(e);
    ids.set(currentTerm(id.slice('i:'.length)), id);
    if (sources.includes(e))
      amounts.set(id, sym.srcIn(String(e.element.value), e.sheet.statedAt, undefined));
  }
  // The quantities that a source or a typed current reads, which get their table relations with all the
  // others.
  for (const { expr, kind } of voltages)
    if (expr && kind !== STATEMENT_KINDS.placement) b.bound(expr.at, expr.src, expr.post);
  for (const { expr } of currents) b.bound(expr.at, expr.src, false);
  for (const { element, sheet } of sources) b.bound(sheet.statedAt, String(element.value), true);
  const wired = new Map<Level, Wired>();
  for (const { at, on } of flat.devices) {
    const s = signs.get(at);
    if (!s || b.opts.refused) continue;
    const ends = (a: string, z: string, sign: 1 | -1): readonly [string, string] =>
      sign === 1 ? [a, z] : [z, a];
    wired.set(at, {
      gate: on.g,
      source: on.s,
      sign: s.m,
      ends: { vgs: ends(on.g, on.s, s.m), vds: ends(on.d, on.s, s.m), vsb: ends(on.b, on.s, s.k) },
    });
  }
  const laws = b.opts.refused ? [] : currentLaws(flat);
  const all = { voltages, currents, lines, laws, ids, amounts, sym, wired, sources };
  return shared ? withOneHalf({ ...all, ...openOf(b, shared, all, flat) }, flat) : all;
}

/** What a sheet from a file leaves to the choice, with what it requires as statements beside the others. */
function openOf(
  b: Builder,
  shared: Relations,
  { voltages, currents, ids, sym }: Netlist,
  flat: FlatCircuit,
): Pick<Netlist, 'voltages' | 'currents' | 'open'> {
  const equal: EqualStatement[] = [];
  const required = { voltages: [...voltages], currents: [...currents] };
  for (const { id, said, at: place } of shared.statements) {
    // A requirement that reads an unknown name says nothing about the circuit.
    if (place?.list !== 'required' || said?.length !== 2 || shared.unread.has(id)) continue;
    const [x, y] = said.map((s) => ({ ...s, lv: b.levelAt(s.at)! }));
    const [left, right] = [x, y].map((s) => b.bound(s.lv, s.expr, s.post));
    const form = add(...([x, y].map((s) => sym.srcIn(s.expr, s.lv)) as [Poly, Poly]), -1);
    const label = place.name;
    const voltage = voltageIn(form, ids);
    const said_ = voltage && saidOf(voltage, [left, right], ids);
    const current = [x, y].findIndex((s, i) =>
      /^d:.*id$/.test([left, right][i].binds[s.expr.trim()]),
    );
    const [gm] = [x, y].flatMap((s, i) => {
      const id = [left, right][i].binds[s.expr.trim()];
      const of = flat.devices.find(({ at }) => `d:${at.path}gm` === id);
      return of && isSetByGm(of.line) ? [{ ...of, name: s.expr.trim(), is: [y, x][i] }] : [];
    });
    if (voltage && said_) {
      const { a, b: low, form } = voltage;
      const kind = low === REF ? STATEMENT_KINDS.anchor : STATEMENT_KINDS.element;
      required.voltages.push({
        a,
        b: low,
        sign: 1,
        said: said_,
        sides: [left.expr, right.expr],
        form,
        kind,
        inst: x.at,
        tie: id,
        label,
      });
    } else if (current >= 0) {
      const [own, other] = current ? [y, x] : [x, y];
      const { expr: src, lv: at } = other;
      required.currents.push({
        id: own.binds[own.expr.trim()],
        label,
        expr: { src, at, place: id },
      });
    } else if (gm) {
      // A gm gives the current at a known gm/ID, or the gm/ID at a known current.
      const { at, line, name, is } = gm;
      const src = `(${is.expr})/(${name}_id)`;
      b.bound(is.lv, src, true);
      const said = line.states.gm_id?.expr;
      const point =
        said === undefined
          ? sym.srcIn(`${name}_id`, is.lv)
          : sym.srcIn(said, levelOfGiven(b, at, line, 'gm_id'), undefined, false);
      const product = mul(atomPoly(`${prefixAt(at)}id`), point);
      const law = lineLaw(left.expr, right.expr, x.at);
      required.currents.push({
        id: `d:${at.path}id`,
        label,
        expr: { src, at: is.lv, place: id },
        gm: {
          sides: [left, right],
          form: product ? add(product, sym.srcIn(is.expr, is.lv), -1) : form,
          law,
        },
      });
    } else equal.push({ sides: [left, right], form, law: lineLaw(left.expr, right.expr, x.at) });
  }
  const searchOf = (wire: string): Share => {
    const { sheet, name } = shared.nodes.get(wire) ?? { sheet: '', name: wire };
    const own = nodeVoltageName(name);
    const share = { id: `p:${sheet}${own}`, term: `${prefixAt({ path: sheet })}${own}` };
    ids.set(share.term, share.id);
    return share;
  };
  const finds = shared.open.map((x) => {
    const { id, p, lv } = x;
    const term = `${prefixAt(lv)}${p.name}`;
    ids.set(term, id);
    return { id, term, hasRange: shared.isRanged(x) };
  });
  const read = new Set(shared.laws.flatMap((law) => law.reads));
  const nodes = [...shared.nodes.keys()].filter((w) => read.has(nodeId(w)));
  const values = new Map(nodes.map((w) => [searchOf(w).id, nodeId(w)]));
  const rankOf = placesIn(shared, flat, values);
  return {
    ...required,
    open: { finds, equal, searchOf, nodes, waiting: shared.waiting(), rankOf, flat },
  };
}

/** What two unknowns of a sheet file, or two relations, are compared by: the place of the node or of the
 *  part that they are about. `values` has the node of each value that a search gives one. */
function placesIn(
  relations: Relations,
  flat: FlatCircuit,
  values: ReadonlyMap<string, string>,
): (id: string) => string {
  const { statements, open } = relations;
  /** The transistors with the width and the length of each one: itself, and those in second copies. */
  const ofSize = new Map<string, string[]>();
  for (const { at } of flat.devices) {
    const { path } = sizedAt(at);
    ofSize.set(path, [...(ofSize.get(path) ?? []), at.path]);
  }
  const partsIn = (id: string): string[] => {
    const { kind, path, name } = partsOf(id);
    if (kind !== 'device') return [id];
    const all = name === 'W' || name === 'L' ? ofSize.get(path) : undefined;
    return (all ?? [path]).map((of) => `d:${of}`);
  };
  const ranks = ranksOf([
    { says: 'ground', of: [nodeId(GROUND)] },
    ...open.map((x) => ({ says: relations.isRanged(x) ? 'range' : 'find', of: [x.id] })),
    ...flat.devices.map(({ at, line, on: { g, s, d, b } }) => ({
      says: `transistor ${line.polarity}`,
      of: [`d:${at.path}`, ...[g, s, d, b].map(nodeId)],
    })),
    ...flat.elements.map((e) => ({
      says: e.element.kind,
      of: [componentId(e), nodeId(e.from), nodeId(e.to)],
    })),
    ...statements.flatMap(({ id, reads, form, at }) => {
      const says = `${at?.list} ${at?.key ?? ''}`;
      const terms = form ? [...form].flatMap(([key, c]) => factorsOf(key).map((f) => [f, c])) : [];
      const all = (terms.length ? terms : reads.map((x) => [x, ''])) as [string, unknown][];
      return all.flatMap(([x, c]) =>
        partsIn(x).map((part) => ({
          says: `${says} ${c} ${x.startsWith('d:') ? partsOf(x).name : ''}`,
          of: [`s:${id}`, part],
        })),
      );
    }),
  ]);
  return (id) => {
    const own = values.get(id) ?? id;
    const { path, name } = partsOf(own);
    const rank = ranks.get(own);
    const place = rank ?? ranks.get(`d:${path}`);
    if (place === undefined) return id;
    return `${id[0]} ${String(place).padStart(6, '0')} ${rank === undefined ? name : ''}`;
  };
}

/** The voltage that a form with one node, or with the difference of two, says: V(a) - V(b). */
function voltageIn(
  form: Poly,
  ids: Netlist['ids'],
): Pick<VoltageStatement, 'a' | 'b' | 'form'> | undefined {
  const isNode = (key: string): boolean => !!ids.get(key)?.startsWith('n:');
  const own = [...form].filter(([key]) => isNode(key));
  const isRead = [...form].some(
    ([key]) =>
      factorsOf(key).length > 1 && factorsOf(key).some((f) => ids.get(f)?.startsWith('n:')),
  );
  // The factors of the two nodes add up to zero, except for the rounding.
  const isDifference = picked(form, (key) => (isNode(key) ? '' : undefined)).size === 0;
  if (!own.length || own.length > 2 || isRead || (own.length === 2 && !isDifference))
    return undefined;
  const [a, b = REF] = own.map(([key]) => ids.get(key)!.slice('n:'.length));
  const rest = scale(
    picked(form, (key) => (isNode(key) ? undefined : key)),
    -1 / own[0][1],
  );
  return { a, b, form: rest };
}

/** What a voltage is, as the sheet writes it where one side is that voltage, and else from its form. */
function saidOf(
  { a, b, form }: Pick<VoltageStatement, 'a' | 'b' | 'form'>,
  sides: readonly Bound[],
  ids: Netlist['ids'],
): Written | undefined {
  const plain = plainVoltage(form, ids);
  if (plain) return plain;
  const other = sides.findIndex((s) => s.binds[s.expr.trim()] === nodeId(a));
  return b === REF && other >= 0 ? sides[1 - other] : undefined;
}

/** The difference of two node voltages, as a relation reads it. */
function between(b: Builder, [high, low]: readonly [string, string]): Bound {
  if (high === low) return { ids: [], expr: '0', at: '', binds: {}, scalars: {}, unplaced: [] };
  const [x, y] = [b.node(high), b.node(low)];
  const name = nameFor(x, new Set());
  const binds = { [name]: x, [nameFor(y, new Set([name]))]: y };
  const expr = Object.keys(binds).join(' - ');
  return { ids: [x, y], expr, at: '', binds, scalars: {}, unplaced: [] };
}

/** Writes a relation for each node, each current and each value that the choice gives. */
function nodes(
  b: Builder,
  netlist: Netlist,
  sizings: readonly Sizing[],
  tables: readonly (readonly StructureRelation[])[],
  chosen: Chosen,
): void {
  const { plan } = chosen;
  const component = (id: string, how: Bound): void =>
    b.relation(id, 'component', '', id.slice('i:'.length), b.component(id), how);
  for (const e of netlist.sources)
    component(componentId(e), b.bound(e.sheet.statedAt, String(e.element.value), true));
  for (const giver of plan.givers.values())
    b.relation(`n:${giver.wire}`, 'node', '', giver.wire, b.node(giver.wire), boundOf(giver));
  // A current that a line states and that the choice leaves without a value waits on itself, or on
  // something with no value. It stays the current, so the report can say what it waits on.
  const waiting = sizings.flatMap(({ lv, line }): [string, Written][] => {
    const id = `d:${lv.path}id`;
    return netlist.open && line.states.id && !plan.currents.has(id) && !chosen.known.by(id)
      ? [[id, typedIn(b, lv, line, 'id')]]
      : [];
  });
  for (const [id, how] of [...plan.currents, ...waiting]) {
    const { kind, path, name } = partsOf(id);
    if (kind === 'component') component(id, boundOf(how));
    else {
      b.device(b.levelAt(path)!, name);
      b.relation(`g:${path}${name}`, 'given', path, `${path}${name}`, id, boundOf(how));
    }
  }
  for (const [id, how] of plan.shares) {
    const i = b.relations.findIndex((x) => x.determines === null && `p:${x.about}` === id);
    const { ids, ...rest } = boundOf(how);
    if (i < 0) {
      const { path, name } = partsOf(id);
      b.relation(`v:${path}${name}`, 'value', path, `${path}${name}`, id, boundOf(how));
      const own = b.levelAt(path)!.params.find((p) => p.name === name)!;
      b.searches.set(path, [...(b.searches.get(path) ?? []), { ...own, expr: how.expr }]);
      continue;
    }
    b.relations[i] = { ...b.relations[i], determines: id, reads: [id, ...ids], ...rest };
    b.unknowns.set(id, { ...b.unknowns.get(id)!, solved: false });
  }
  differences(b, netlist.wired, plan, netlist.ids);
  // The current density of a transistor, where something reads it.
  const read = new Set([
    ...b.relations.flatMap((x) => x.reads.filter((id) => id !== x.determines)),
    ...plan.unmet.flatMap(({ binds }) => Object.values(binds)),
  ]);
  sizings.forEach((x, i) => {
    const { path } = x.lv;
    const density = `d:${path}id_w`;
    const isOwn = isByOwnSize(x, chosen);
    const rule = tables[i].find((r) => r.determines === density);
    // Other transistors give its current density, so its width gives its current, or its current its width.
    const nameOf = (q: string): string => `${prefixAt(x.lv)}${q}`;
    for (const [q, from, sign] of [
      ['id', 'W', '*'],
      ['W', 'id', '/'],
    ]) {
      const own = b.relations.findIndex((r) => r.id === `t:${path}${q}`);
      if (x.placed !== 'open' || !plan.currents.has(density) || own < 0) continue;
      b.relations.splice(own, 1);
      const binds = { [nameOf(from)]: `d:${path}${from}`, [nameOf('id_w')]: density };
      const how = { expr: Object.keys(binds).join(sign), at: '', binds };
      b.relation(`g:${path}${q}`, 'given', path, `${path}${q}`, `d:${path}${q}`, boundOf(how));
    }
    if (!x.wired || plan.currents.has(density) || !(read.has(density) || isOwn)) return;
    b.device(x.lv, 'id_w');
    if (isOwn)
      b.relation(`t:${path}id_w`, 'table', path, `${path}id_w`, density, [
        `d:${path}id`,
        `d:${path}W`,
      ]);
    else if (rule) b.relations.push(rule);
  });
  if (netlist.open) searches(b, netlist, chosen);
  // The current of a component whose value can't be read has no number.
  for (const { reads } of b.relations)
    for (const id of reads) if (partsOf(id).kind === 'component') b.component(id);
}

/** How much the V_DS or the V_SB of a transistor moves its current, against its V_GS: about one part in its
 *  intrinsic gain. */
const BY_VDS = 1 / 30;
/** The least that a value moves a balance that reads it. */
const LEAST = 1e-6;

/** How much each value moves a quantity, from what gives the quantity. The V_GS of a transistor and a current
 *  that is a copy of another one count fully, and a V_DS a little. Along a chain, the shares multiply. */
function movedBy(
  netlist: Netlist,
  { givers }: NodePlan,
  reads: ReadonlyMap<string, readonly string[]>,
): (id: string) => ReadonlyMap<string, number> {
  const formOf = (wire: string): Poly => givers.get(wire)?.form ?? new Map();
  // Two nodes that move together do not move the voltage between them.
  const inForm = (form: Poly): string[] =>
    [...form.keys()].flatMap(factorsOf).flatMap((f) => netlist.ids.get(f) ?? []);
  const behind = (id: string): readonly string[] => {
    const read = reads.get(id) ?? [];
    const nodes = read.filter((x) => x.startsWith('n:')).map((x) => formOf(x.slice('n:'.length)));
    if (id.startsWith('n:')) return inForm(formOf(id.slice('n:'.length)));
    if (nodes.length !== 2) return read;
    return [...inForm(add(nodes[0], nodes[1], -1)), ...read.filter((x) => !x.startsWith('n:'))];
  };
  return (id) => {
    const moves = new Map([[id, 1]]);
    for (const [by, share] of moves)
      for (const x of behind(by)) {
        const next = share * (/\.v[ds][sb]$/.test(x) ? BY_VDS : 1);
        if (next <= (moves.get(x) ?? LEAST)) continue;
        // A quantity that moves more than it did is followed again.
        moves.delete(x);
        moves.set(x, next);
      }
    return moves;
  };
}

/** What the searches of a choice have to meet: each statement that gives nothing, with what it reads. */
interface ToMeet {
  /** The values of the sheet that stand for what is searched for. */
  readonly values: readonly string[];
  readonly said: Map<string, Equality>;
  readonly relations: readonly { readonly id: string; readonly reads: readonly string[] }[];
  /** Whether no statement is left out, because it reads a value that nothing gives. */
  readonly isWhole: boolean;
}

/** What the searches of a choice have to meet, where `more` adds to what the choice leaves over. `readsOf`
 *  gives what a quantity is calculated from. */
function toMeet(
  { open: left }: Netlist,
  { plan, known }: Chosen,
  more: readonly Equality[],
  readsOf: (id: string) => readonly string[] | undefined,
): ToMeet {
  const { searchOf, rankOf } = left!;
  const { searched } = plan;
  const values = searched.map((id) =>
    id.startsWith('n:') ? searchOf(id.slice('n:'.length)).id : id,
  );
  const behind = (ids: Iterable<string>): Set<string> =>
    reach(ids, (v) => readsOf(v)?.filter((u) => u !== v));
  const openIn = (ids: Iterable<string>): Set<string> => {
    const reached = behind(ids);
    return new Set(values.filter((id) => reached.has(id)));
  };
  // A statement can read a value that nothing gives: one that waits for the designer, or a current that only
  // an unsupported part would give. No search can meet it, and the count of the statements names what is
  // missing.
  const every = [...plan.unmet, ...more];
  const all = every.filter(({ binds }) =>
    [...behind(Object.values(binds))].every((id) => known.has(id)),
  );
  const others = all.filter((x) => !x.ratio);
  const ratios = finest(
    all.flatMap((x) => x.ratio ?? []),
    (f) => openIn(plan.sums.termsOf(productOf([f]))),
    others.map(({ binds }) => openIn(Object.values(binds))),
    rankOf,
  );
  const unmet = [
    ...all.filter((x) => !x.ratio || ratios.includes(x.ratio)),
    ...ratios.flatMap((r) => (all.some((x) => x.ratio === r) ? [] : [isOne(r, plan.sums)])),
  ];
  const said = new Map(unmet.map((x, i) => [`${i}`, x]));
  const relations = [...said].map(([id, { binds }]) => ({
    id,
    reads: [...behind(Object.values(binds))],
  }));
  return { values, said, relations, isWhole: all.length === every.length };
}

/** How many values have to be searched for together in the largest group of a choice. It compares choices
 *  before one of them is written as statements, so it leaves out what a current that the table gives reads.
 *  The groups of the circuit that is chosen are in CircuitGraph.searched. */
function largestGroup(
  netlist: Netlist,
  chosen: Chosen,
  relations: readonly StructureRelation[],
): number {
  const { plan, known } = chosen;
  const byId = new Map(relations.map((x) => [x.id, x.reads]));
  const { values, relations: said } = toMeet(netlist, chosen, [], (id) => {
    const how = id.startsWith('n:')
      ? plan.givers.get(id.slice('n:'.length))
      : plan.currents.get(id);
    const given = how ?? plan.shares.get(id);
    return given ? Object.values(given.binds) : byId.get(known.by(id) ?? '');
  });
  const { components } = decomposeGraph({ unknowns: values, relations: said });
  return Math.max(0, ...components.map((x) => x.length));
}

/**
 * Writes the searches of a circuit. Each finds the voltage of a node or a value of the sheet, and has to
 * meet one of the statements that give nothing. A designer finds the voltage of a node from a current that
 * it controls, such as the voltage at the sources of a pair from the current of the pair. So each value has
 * a statement with such a current where it can be, and else one that reads the value in another way. A node
 * or a value that no statement is left for has no number, and the count of the statements names it.
 */
function searches(b: Builder, netlist: Netlist, chosen: Chosen): void {
  const { plan } = chosen;
  const lawOf = balanceLaws(netlist.open!.flat, netlist.same);
  const noteLaw = (id: string, how: Omit<Equality, 'lhs' | 'rhs'>): void => {
    const { law, currents, over, binds } = how;
    b.laws.set(id, law ?? lawOf(currents ?? Object.values(binds), over));
  };
  for (const [id, how] of plan.shares) noteLaw(id, how);
  const reads = new Map(
    b.relations.flatMap((x) => (x.determines === null ? [] : [[x.determines, x.reads] as const])),
  );
  const { values, said, relations, isWhole } = toMeet(netlist, chosen, b.unmet, (id) =>
    reads.get(id),
  );
  const movesOf = movedBy(netlist, plan, reads);
  const pairs = relations.flatMap(({ id, reads }) => {
    const by = Object.values(said.get(id)!.binds).map(movesOf);
    return values.flatMap((value) => {
      if (!reads.includes(value)) return [];
      const sum = by.reduce((all, x) => all + (x.get(value) ?? 0), 0);
      return [{ balance: id, value, moves: Math.max(sum / by.length, LEAST) }];
    });
  });
  // This only gives each value the statement that its search meets. Which values are found together follows
  // from the statements that are written here (CircuitGraph.searched).
  const { matching, left, over, under } = decomposeGraph(
    { unknowns: values, relations },
    strongestPairs(pairs),
  );
  // No current of a simplified circuit depends on some voltages, such as that of the output of an amplifier
  // without feedback. Each leaves one statement over, and the values that are found have to meet it as well.
  if (b.opts.isSimplified && isWhole) b.unread.push(...under);
  const free = b.unread.filter((id) => !matching.has(id));
  const met = new Map(matching);
  if (left.length <= free.length) left.forEach((id, i) => met.set(free[i], id));
  // Where there are more statements than values to find, no search would meet one of them. None of these
  // values then has a number, because it could be one that the statement rules out.
  else for (const id of over) said.delete(id);
  // A balance is met with the values that move it most found before. So the search for the voltage at the
  // sources of a pair comes before the one for the voltage of its load.
  const before = new Map(
    [...matching].map(([value, id]) => [
      value,
      pairs.flatMap((x) => (x.balance === id && x.moves > 2 * BY_VDS ? [x.value] : [])),
    ]),
  );
  for (const id of tarjan(values, before).flat()) {
    const { path, name } = partsOf(id);
    const how = said.get(met.get(id) ?? '');
    const isNode = nodeOfName(name) !== undefined;
    b.unknown(id, 'param', path, `${path}${name}`, how !== undefined);
    const own: SheetVar = b.levelAt(path)?.params.find((p) => p.name === name) ?? {
      name,
      unit: 'V',
      value: NaN,
    };
    const { lhs = '', rhs = '' } = how ?? {};
    const all = b.searches.get(path) ?? [];
    const search = { ...own, ...own.range, relation: { lhs, rhs } };
    b.searches.set(path, [...all, how ? search : own]);
    if (!how) {
      if (isNode) b.relation(`v:${path}${name}`, 'value', path, `${path}${name}`, id, []);
      continue;
    }
    noteLaw(id, how);
    const expr = `(${lhs}) - (${rhs})`;
    const { at, binds, scalars } = how;
    b.relation(
      `c:${path}${name}`,
      'constraint',
      path,
      `${path}${name}`,
      null,
      boundOf({ expr, at, binds, scalars }),
    );
  }
}

/**
 * Chooses the givers of a circuit, with a value that the currents give (Share) where they do. Every
 * other solved param is known to the choice, because a search finds it. The search needs its relation. So
 * where that relation states the balance of a node once more, the balance gives no current.
 *
 * A sheet from a file says nothing about searches, so the choice makes them (chooseWithSearches).
 */
function planOf(b: Builder, netlist: Netlist, tables: readonly StructureRelation[]): Chosen {
  // A quantity that nothing gives, such as the current of a transistor with no V_DS, is reported where
  // it is read. The choice doesn't wait on it.
  // A second transistor is calculated on its own nodes, which gives it the current of the first one.
  const same = [...(netlist.same ?? [])]
    .filter(([id]) => !id.startsWith('d:'))
    .map(([id, { id: by, sign }]) => {
      const { binds, nameOf } = namer();
      return { id, how: { expr: `${sign === 1 ? '' : '-'}${nameOf(by)}`, at: '', binds } };
    });
  const copies = same.map(({ id, how }) => relationOf(id, 'node', '', '', id, boundOf(how)));
  const sources = netlist.sources.map((e) => {
    const how = b.bound(e.sheet.statedAt, String(e.element.value), true);
    return relationOf(componentId(e), 'component', '', '', componentId(e), how);
  });
  const written = [...b.relations, ...tables, ...sources, ...copies];
  // The first relation that can give a value of a sheet file gives it, whatever the order of the file is.
  const relations = netlist.open ? inOrder(written, ({ id }) => netlist.open!.rankOf(id)) : written;
  const given = new Set(relations.map((x) => x.determines));
  const chosen = new Set([
    ...netlist.currents.map((s) => s.id),
    ...netlist.lines.flatMap((l) => (l.placed === 'point' ? [] : [l.density])),
    ...(netlist.open?.finds ?? []).map((s) => s.id),
  ]);
  const read = (src: string, at: Level, post: boolean): Bound => b.bound(at, src, post);
  const knownWith = (open: ReadonlySet<string>): Known => {
    const known = new Follows(relations);
    const rankOf = netlist.open?.rankOf ?? ((id: string): string => id);
    for (const { id, kind, solved } of inOrder([...b.unknowns.values()], ({ id }) => rankOf(id)))
      if (
        (solved && !open.has(id)) ||
        !(solved || given.has(id) || chosen.has(id) || kind === 'node' || kind === 'component')
      )
        known.add(id);
    return known;
  };
  const { open } = netlist;
  if (open) {
    const none = new Set<string>();
    // Of the ways to choose, the best one searches for the fewest values together. The first way does where it
    // searches for each value alone.
    let best: { readonly chosen: Chosen; readonly together: number } | undefined;
    const given = { ...netlist, shares: [], open };
    for (const way of waysOf(given)) {
      if (best && best.together <= 1) break;
      const chosen = chooseWithSearches(given, read, () => knownWith(none), way);
      const together = largestGroup(netlist, chosen, relations);
      if (!best || together < best.together) best = { chosen, together };
    }
    const { chosen } = best!;
    return { ...chosen, plan: withHalves(chosen.plan, same) };
  }
  const conditions = sumsOf(b, netlist);
  const shares = conditions.filter(({ term }) =>
    netlist.currents.some(({ expr: { src, at, place } }) =>
      [...netlist.sym.srcIn(src, at, place, false).keys()].some((k) => factorsOf(k).includes(term)),
    ),
  );
  const planWith = (open: readonly Share[]): Chosen | undefined => {
    const ids = new Set(open.map((s) => s.id));
    const known = knownWith(ids);
    const laws = conditions.reduce(
      (rows, s) => (ids.has(s.id) ? [...rows, s.sum] : withoutSum(rows, s.sum)),
      netlist.laws,
    );
    const plan = chooseGivers({ ...netlist, laws, shares: open }, read, known);
    return plan && { plan, known };
  };
  const all = planWith(shares);
  if (all) return all;
  const alone = shares.length > 1 ? shares.filter((s) => planWith([s])) : [];
  return (alone.length && planWith(alone)) || planWith([])!;
}

/** A choice with the nodes and the currents of a half that is equal to another one. */
function withHalves(
  plan: NodePlan,
  same: readonly { readonly id: string; readonly how: Written }[],
): NodePlan {
  const givers = new Map(plan.givers);
  const currents = new Map(plan.currents);
  for (const { id, how } of same) {
    const wire = id.slice('n:'.length);
    const from = Object.values(how.binds)[0].slice('n:'.length);
    const by = givers.get(from);
    if (!id.startsWith('n:')) currents.set(id, how);
    else if (by) givers.set(wire, { wire, from, root: by.root, form: by.form, ...how });
  }
  return { ...plan, givers, currents };
}

/** The solved params whose relation is a sum of currents, each with that sum over their unknowns. */
function sumsOf(b: Builder, { ids, lines, laws, sym }: Netlist): (Share & { sum: Poly })[] {
  const currents = new Set([...laws.flatMap((row) => [...row.keys()]), ...lines.map((l) => l.id)]);
  return b.relations.flatMap((x) => {
    const own = b.levelAt(x.level);
    if (x.determines !== null || !x.expr || !own) return [];
    const says = sym.srcIn(x.expr, own);
    if (![...says.keys()].every((term) => currents.has(ids.get(term) ?? ''))) return [];
    const term = `${prefixAt(own)}${x.about.slice(x.level.length)}`;
    const sum = picked(says, (key) => ids.get(key));
    return [{ id: `p:${x.about}`, term, sum }];
  });
}

/** Rows without one that `sum` states once more, together with others or alone. */
function withoutSum(rows: readonly Poly[], sum: Poly): readonly Poly[] {
  const again = rankOf([...rows, sum]).sums.find((s) => s.row === rows.length);
  const last = again?.of.at(-1);
  return last === undefined ? rows : rows.filter((_, i) => i !== last);
}

const boundOf = ({ expr, at, binds, scalars, unplaced = [] }: Written): Bound => ({
  expr,
  at,
  binds: { ...binds },
  scalars: { ...scalars },
  unplaced,
  ids: Object.values(binds),
});

/**
 * Writes each voltage of a transistor over what gives its two nodes, where the difference has a plain
 * form. What the two nodes share cancels, so a V_DS on top of a searched node does not read it.
 *
 * Where a search finds the voltage of a node and the V_GS of a sized transistor sets it too, as at the
 * diode of a mirror, the other gates on the node read that V_GS. The search finds the node for the
 * V_DS that the transistor's current needs. A gate that the V_GS itself depends on reads the node.
 */
function differences(
  b: Builder,
  wired: Netlist['wired'],
  { givers, left }: NodePlan,
  ids: Netlist['ids'],
): void {
  const at = new Map(b.relations.map((x, i) => [x.determines, i]));
  const reads = (id: string): readonly string[] | undefined => {
    const i = at.get(id);
    return i === undefined ? undefined : b.relations[i].reads.filter((v) => v !== id);
  };
  const write = (id: string, how: Written | undefined): void => {
    const i = at.get(id);
    if (i === undefined || !how) return;
    const read = boundOf(how);
    b.relations[i] = {
      ...b.relations[i],
      reads: [...new Set([id, ...read.ids])],
      ...written(read),
    };
  };
  for (const [lv, { ends }] of wired)
    for (const [quantity, [high, low]] of Object.entries(ends)) {
      const [x, y] = [givers.get(high), givers.get(low)];
      if (x && y && x.root === y.root && b.fromNodes.has(`d:${lv.path}${quantity}`))
        write(`d:${lv.path}${quantity}`, plainVoltage(add(x.form, y.form, -1), ids));
    }
  for (const [lv, { gate, source, sign }] of wired) {
    const own = `d:${lv.path}vgs`;
    const node = givers.get(gate);
    const searched = Object.values(node?.binds ?? {}).some((id) => b.unknowns.get(id)?.solved);
    if (!b.fromNodes.has(own) || !searched || node?.by?.gate) continue;
    const by = left.filter(isVoltage).find((s) => s.gate && s.a === gate && s.gate !== lv);
    const [from, to] = [givers.get(by?.b ?? ''), givers.get(source)];
    if (!by?.gate || !from || !to || from.root !== to.root) continue;
    if (reach([`d:${by.gate.path}vgs`], reads).has(own)) continue;
    write(own, plainVoltage(scale(add(add(from.form, by.form), to.form, -1), sign), ids));
  }
}

/** The unknowns that have a value once some are known: those, and each that a relation gives from
 *  them. The first relation that can give one does. */
class Follows implements Known {
  private readonly known = new Map<string, string>();
  private readonly waits: { readonly gives: string; readonly id: string; left: number }[] = [];
  private readonly readers = new Map<string, number[]>();

  constructor(relations: readonly StructureRelation[]) {
    const now: [string, string][] = [];
    for (const { id, determines, reads } of relations) {
      if (determines === null) continue;
      const from = reads.filter((x) => x !== determines);
      if (!from.length) now.push([determines, id]);
      for (const x of from) {
        const list = this.readers.get(x);
        if (list) list.push(this.waits.length);
        else this.readers.set(x, [this.waits.length]);
      }
      this.waits.push({ gives: determines, id, left: from.length });
    }
    for (const [id, by] of now) this.add(id, by);
  }

  get size(): number {
    return this.known.size;
  }

  has(id: string): boolean {
    return this.known.has(id);
  }

  by(id: string): string | undefined {
    return this.known.get(id);
  }

  add(id: string, by = ''): void {
    const queue: [string, string][] = [[id, by]];
    // The nodes place a transistor only where its current density does not.
    const late: [string, string][] = [];
    for (let next = queue.shift(); next; next = queue.shift() ?? late.shift()) {
      const [value, from] = next;
      if (this.known.has(value)) continue;
      this.known.set(value, from);
      for (const i of this.readers.get(value) ?? []) {
        const { gives, id: rule } = this.waits[i];
        if (--this.waits[i].left === 0) (/^g:.*vgs$/.test(rule) ? late : queue).push([gives, rule]);
      }
    }
  }
}

/** The forward evaluation as a graph: each determined unknown → what its relation reads, and
 *  each residual → what it reads. An unknown no relation determines (a solved param) reads
 *  nothing. */
function forward(relations: readonly StructureRelation[]): {
  reads: Map<string, string[]>;
  residuals: Map<string, string[]>;
} {
  const reads = new Map<string, string[]>();
  const residuals = new Map<string, string[]>();
  for (const r of relations) {
    if (r.determines === null) residuals.set(r.id, r.reads);
    else
      reads.set(
        r.determines,
        r.reads.filter((u) => u !== r.determines),
      );
  }
  return { reads, residuals };
}

/** The reduced graph over one choice of solved params, decomposed. `fanin` is each residual's
 *  closure; the relations read the solved params in that closure, in document order. */
function reduce(
  fanin: ReadonlyMap<string, ReadonlySet<string>>,
  solved: readonly string[],
  prefer: ReadonlyMap<string, string>,
): { graph: StructureGraph; d: Decomposition } {
  const graph: StructureGraph = {
    unknowns: solved,
    relations: [...fanin].map(([id, f]) => ({ id, reads: solved.filter((s) => f.has(s)) })),
  };
  return { graph, d: decomposeGraph(graph, prefer) };
}

// ---------------------------------------------------------------------------------------------
// The graph of a sheet and its blocks.

/** The graph of a sheet whose transistors are lines, which is what the engine calculates, checks,
 *  searches and proves from. */
export const circuitGraph = (doc: LinedSheet, opts: StructureOptions = {}): CircuitGraph =>
  new SheetTree(doc, opts).graph;

/** What the structure of a sheet gives. */
interface Read {
  readonly graph: CircuitGraph;
  readonly nodes?: NodePlan;
  readonly ends: ReadonlyMap<string, readonly [string, string]>;
  readonly searches: ReadonlyMap<string, readonly SheetVar[]>;
  readonly laws: ReadonlyMap<string, Law>;
  readonly unread: readonly string[];
}

/**
 * A sheet and its blocks: what each name in them stands for, and the graph of what depends on what.
 */
export class SheetTree extends SheetNames {
  private known?: Read;

  constructor(
    doc: LinedSheet,
    private readonly opts: StructureOptions = {},
    /** The tree of the sheet that differs from `doc` only in typed values: the two share a graph. */
    private readonly origin?: SheetTree,
  ) {
    super(doc, opts);
  }

  get graph(): CircuitGraph {
    return this.read().graph;
  }

  /** What gives each node of the netlist its voltage. Undefined for a sheet that states no wiring. */
  get nodes(): NodePlan | undefined {
    return this.read().nodes;
  }

  /** The values that the choice of what gives each node searches for, by the path of the sheet that each
   *  belongs to: a value of the sheet, or the voltage of a node by the name `V(node)`. */
  get searches(): ReadonlyMap<string, readonly SheetVar[]> {
    return this.read().searches;
  }

  /** The voltages that no statement of a simplified circuit reads, by path. Nothing gives one a number. */
  get unread(): readonly string[] {
    return this.read().unread.map((id) => id.slice('p:'.length));
  }

  /** What a value of a sheet file that the tool finds has to meet, by the unknown of the value. */
  lawOf(id: string): Law | undefined {
    return this.read().laws.get(id);
  }

  /** Whether validation refuses the netlist, so that what it says is a finding already. */
  get refused(): boolean {
    return this.opts.refused === true;
  }

  /** The two nodes that give a voltage of a transistor, or undefined where its line gives it. */
  endsOf(id: string): readonly [string, string] | undefined {
    return this.read().ends.get(id);
  }

  private read(): Read {
    if (this.known) return this.known;
    if (this.origin) return (this.known = this.origin.read());
    const b = build([...this.levels.values()], this.opts);
    const { nodes, fromNodes: ends, searches, laws, unread } = b;
    return (this.known = { graph: analysed(b), nodes, ends, searches, laws, unread });
  }
}

/** The tree of a sheet read alone, without tables. The graph is made once for each structure
 *  (sameStructure). */
export function treeOf(doc: LinedSheet): SheetTree {
  let tree = TREES.get(doc);
  if (!tree) {
    const origin = structureOrigin(doc);
    tree = new SheetTree(doc, {}, origin === doc ? undefined : treeOf(origin));
    TREES.set(doc, tree);
  }
  return tree;
}
const TREES = new WeakMap<LinedSheet, SheetTree>();

/** The analysis of a graph, once each solved relation that says what its param equals has become
 *  the relation that determines it. */
function analysed(b: Builder): CircuitGraph {
  const out = analyse(b);
  return calculate(b, out) ? analyse(b) : out;
}

function analyse(b: Builder): CircuitGraph {
  const { reads, residuals } = forward(b.relations);

  // Circular definitions: determined unknowns reading themselves through others.
  const determined = [...reads.keys()];
  const determinedSet = new Set(determined);
  const inner = new Map(
    determined.map((u) => [u, (reads.get(u) as string[]).filter((v) => determinedSet.has(v))]),
  );
  const cycles = tarjan(determined, inner).filter((c) => c.length > 1);
  // The reduced graph: each residual → its closure; the solved params in document order.
  const fanin = new Map<string, Set<string>>();
  for (const [id, r] of residuals)
    fanin.set(
      id,
      reach(r, (u) => reads.get(u)),
    );
  const solved = [...b.unknowns.values()].filter((u) => u.solved).map((u) => u.id);
  // A solved relation is tried against its own param first, so the pairing reads as authored.
  const prefer = new Map<string, string>();
  for (const r of b.relations) if (r.determines === null) prefer.set(r.id, `p:${r.about}`);
  const { graph, d } = reduce(fanin, solved, prefer);

  const depends: Record<string, string[]> = {};
  for (const r of graph.relations) depends[r.id] = [...r.reads];
  const searched = searchGroups({ relations: b.relations, depends });
  const well = new Set(d.components.flat());
  const sets = searched
    .map((names) => names.map((n) => `p:${n}`))
    .filter((params) => params.every((id) => well.has(id)))
    .map((params) => ({ params, relations: params.map((id) => d.matching.get(id)!) }));
  const pairing: Record<string, string> = {};
  for (const set of sets) for (const r of set.relations) pairing[r] = set.params.join('+');
  return {
    unknowns: [...b.unknowns.values()],
    relations: b.relations,
    depends,
    searched,
    sets,
    pairing,
    cycles,
    unresolved: [...b.unresolved].sort(),
  };
}

/**
 * Turns solved relations that are assignments into relations that determine their params: the param
 * stands alone on one side, and nothing on the other side depends on it without a search. Such a value
 * is calculated, and nothing searches for it. Assignments that read each other stay searches, because
 * a choice of one of them could miss the solution that a search of the other finds.
 * Whether it turned any.
 */
function calculate(b: Builder, { sets }: CircuitGraph): boolean {
  const { reads } = forward(b.relations);
  const relations = new Map(b.relations.map((r, i) => [r.id, i]));
  const found = new Map<string, Bound>();
  for (const { params, relations: pins } of sets)
    for (const id of params) {
      if (!pins.includes(`c:${id.slice('p:'.length)}`)) continue;
      const lv = b.levelAt((b.unknowns.get(id) as StructureUnknown).level);
      const p = lv?.params.find((q) => `p:${lv.path}${q.name}` === id);
      if (!lv || !p) continue;
      if (b.bound(lv, p.name, true).binds[p.name] !== id) continue;
      const value = (p.relation ? assignments(p) : [])
        .map((other) => b.bound(lv, other, true))
        .find((v) => !v.unplaced.length && !reach(v.ids, (x) => reads.get(x)).has(id));
      if (value) found.set(id, value);
    }
  // Values that read one another are found together, each by its own search.
  const edges = new Map(
    [...found].map(([id, { ids }]) => [
      id,
      [...reach(ids, (v) => reads.get(v))].filter((v) => found.has(v)),
    ]),
  );
  for (const ring of tarjan([...found.keys()], edges))
    if (ring.length > 1) for (const id of ring) found.delete(id);
  for (const [id, value] of found) {
    const at = relations.get(`c:${id.slice('p:'.length)}`) as number;
    b.relations[at] = {
      ...b.relations[at],
      determines: id,
      reads: [...new Set([id, ...value.ids])],
      ...written(value),
    };
    b.unknowns.set(id, { ...(b.unknowns.get(id) as StructureUnknown), solved: false });
  }
  return found.size > 0;
}

/** The groups of a document alone (CircuitGraph.searched), under `assume`: no table gives its transistors
 *  any column. */
export const searchOrder = (
  doc: LinedSheet,
  assume: readonly StructureAssumption[] = [],
): readonly (readonly string[])[] => circuitGraph(doc, { assume }).searched;
