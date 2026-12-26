// The structural well-posedness analysis of a sheet tree: is the sheet a function from its
// decisions to one design, and what does finding that design take?
//
// A sheet evaluates forward. Every relation but a solved one DETERMINES one unknown from the
// unknowns it reads: a decision's value its param, an equation its value, a parent's override
// the child's param, a given a device coordinate, a device's table one quantity from the point
// the sizing placed. The solved relations (a design constraint, a hold) determine nothing: they
// are RESIDUALS, and the params the engine solves are what a one-unknown search inverts on so
// that the residuals vanish. The structural question is therefore about the REDUCED graph:
// which solved params each residual reads, transitively. That graph is matched (Hopcroft–Karp),
// split into its over-determined, under-determined and well-determined parts
// (Dulmage–Mendelsohn), and the well-determined part is ordered into sets (Tarjan). A set of one
// param is one inversion; a set of more is a LOOP, the params reading each other through their
// residuals, which only nested inversions settle.
//
// A device's table relations are per QUANTITY, not per device: a width-invariant quantity of a
// device bound by an operating-point selector (its gate voltage, its saturation voltage) reads the
// selector and the bias, never the current or the width, so a parent reading `in__vgs` does not
// thereby depend on `in__id`. That refinement is what separates two unknowns that are solved one
// after the other from two that read each other.
//
// Nothing here evaluates. The engine reads the graph for the check before the calculation, for the
// order of the calculation and of the searches, and for a proof. A caller that has the tables says
// which names each table gives; without them the graph reads the sheet alone. Deterministic: every
// order is the document's. Pure; zero DOM.

import {
  parse,
  type ExprNode,
  namesOf,
  nodeCapacitanceName,
  nodeOfCapacitance,
  nodeOfName,
  nodeVoltageName,
} from '../expr';
import { BINDABLE, EXTENSIVE, OP_SELECTORS } from '../device';
import {
  BASE_KEYS,
  DERIVED_QUANTITIES,
  PER_WIDTH_KEYS,
  SIZING_SCALARS,
  TABLE_AFFIX,
  FINGERS,
} from '../namespace';
import { CONSTANTS } from '../constants';
import {
  GROUND,
  MAX_BLOCK_DEPTH,
  META_PUBLISHED,
  PATH_SEP,
  engineSolved,
  splitProvide,
  structureOrigin,
  type SheetDoc,
  type SheetGivens,
  type SheetVar,
} from './types';
import {
  asLines,
  assignments,
  belowOf,
  inNamesOfSheet,
  isLine,
  isOpenLine,
  isQuantity,
  passedTo,
  placeOf,
  readsScalar,
  restated,
  solvedRelation,
  unsupportedPart,
  type LinedSheet,
  type LinedVar,
  type Place,
  type Member,
  type PartEntry,
  type TransistorLine,
  FINGER,
  isBeforeSizing,
} from './lines';
import { capacitanceOn, type TerminalCapacitance } from '../smallsignal/terms';
import type { NodePart } from './capacitance';
import { openedSheet, type SheetRefIndex } from './resolve';
import { componentId, currentLaws, type CurrentStatement, type SizedLine } from './currents';
import {
  REF,
  entryLeftOut,
  firstPlacementsFirst,
  flatCircuit,
  hasParts,
  namesNodes,
  nodesIn,
  prefixAt,
  sizedAt,
  statesWiring,
  wireAt,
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

export type UnknownKind = 'param' | 'equation' | 'device' | 'node' | 'component' | 'capacitance';

export type RelationKind =
  | 'value'
  | 'constraint'
  | 'equation'
  | 'override'
  | 'given'
  | 'diode'
  | 'default'
  | 'table'
  | 'node'
  | 'component'
  | 'capacitance';

export interface StructureUnknown {
  /** `p:`, `e:`, `d:`, `n:`, `i:` or `C:` plus the qualified name, so a param, a device quantity, a node,
   *  the current of a component and the capacitance of a node stay apart where they have one name. */
  id: string;
  kind: UnknownKind;
  /** The block path prefix the unknown belongs to: `''` at the top, `in.` for a child. */
  level: string;
  /** The qualified name, as a message shows it. */
  name: string;
  /** A param the engine solves (a design constraint or a solveFor) that no relation determines: a
   *  search finds it, in the range the author states. */
  solved?: boolean;
}

export interface StructureRelation {
  id: string;
  kind: RelationKind;
  level: string;
  /** What the relation is about: the param, equation or quantity it determines in the author's
   *  reading. */
  about: string;
  /** The unknown it determines when evaluated forward; `null` for a solved relation, which
   *  determines nothing and is a residual. A solved relation that says what its own param equals,
   *  in terms of nothing that depends on the param, determines it (see calculated). */
  determines: string | null;
  /** The unknowns it reads, including the one it determines. */
  reads: string[];
  /** The expression the relation evaluates, where it has one: a value's, an equation's, a given's,
   *  an override's, or a solved relation's left side minus its right side. Absent for a table
   *  relation, a diode and a default. */
  expr?: string;
  /** The level the expression is read at: the relation's own, or its parent's for an override. */
  at?: string;
  /** Each name the expression reads that stands for an unknown, with that unknown. A name not here
   *  is a constant, a table scalar, or a name nothing places. */
  binds?: Readonly<Record<string, string>>;
  /** Each name the expression reads that is a scalar of the table of a level below (`amp__T`), with
   *  that level and the scalar. */
  scalars?: Readonly<Record<string, { readonly level: string; readonly name: string }>>;
  /** The names the expression reads that nothing on the sheet places (StructureReport.unresolved),
   *  qualified: the evaluation may find each anywhere, a column of a device's table say. */
  unplaced?: readonly string[];
  /** What adds up to the unknown, where the engine adds it up by itself: the capacitance of a node. Such
   *  a relation has no expression of its own. */
  sum?: readonly Summand[];
}

/** One term of a sum that the engine adds up by itself. */
export interface Summand {
  readonly part: NodePart;
  /** The unknowns that the term reads, and what it says in the names of the level where it is read. */
  readonly said: Bound;
  /** What the table of a transistor gives for its terminals on the node. */
  readonly charge?: TerminalCapacitance;
}

/** The input decomposeGraph takes: unknowns, and relations each naming the unknowns it reads. */
export interface StructureGraph {
  unknowns: readonly string[];
  relations: readonly { id: string; reads: readonly string[] }[];
}

export interface Decomposition {
  /** Unknown → the relation it is matched to. */
  matching: ReadonlyMap<string, string>;
  /** The relations that no unknown is left for, in the order of the list. */
  left: string[];
  /** Relations in the over-determined part: the ones left over, and every relation an
   *  alternating path from one reaches. Empty for a square graph. */
  over: string[];
  /** Unknowns in the under-determined part: nothing determines them. Empty for a square graph. */
  under: string[];
  /** The well-determined part as strongly connected components, dependencies first: the order a
   *  block-triangular evaluation takes. */
  components: string[][];
}

/** One step of the inversion order: the solved params that are found together, and the residuals
 *  that pin them. One param is one inversion; more is a loop. */
export interface StructureSet {
  params: string[];
  relations: string[];
}

/** "Make `decide` a decision; `derive` becomes derived": the swap of which quantity carries a
 *  value, and the sizes of the loops that remain after it. */
export interface StructureSuggestion {
  decide: string;
  derive: string;
  loops: number[];
}

/** The graph of a sheet tree with its analysis: what the check before the calculation, the order of
 *  the calculation and of the searches, and a proof read. */
export interface CircuitGraph {
  assume: StructureAssumption[];
  unknowns: StructureUnknown[];
  relations: StructureRelation[];
  /** Each solved relation → the solved params it reads, transitively: the reduced graph. */
  depends: Record<string, string[]>;
  /** Solved relations in the over-determined part of the reduced graph: no solved param is left
   *  for them to pin. A conflict. */
  over: string[];
  /** Free unknowns: a coordinate nothing places (a device with no drain voltage stated), then the
   *  solved params in the under-determined part, which no solved relation is left to pin. */
  under: string[];
  /** The solved params by path, in the order that the engine searches them. Those of one group read one
   *  another, so they are found together, and each group comes after the groups that it reads. It is made
   *  once for a circuit, and everything that asks what is searched together reads it. Each param is searched
   *  with its own relation (relationsOf), and `depends` has what that one reads. */
  searched: readonly (readonly string[])[];
  /** The groups of `searched` that are well determined, with their relations. */
  sets: StructureSet[];
  /** Each solved relation → the param it is paired with, or its loop joined with `+`. */
  pairing: Record<string, string>;
  /** Determined unknowns that read themselves through others: circular definitions, which no
   *  forward evaluation computes. Each cycle in document order. */
  cycles: string[][];
  /** Names an expression reads that resolve to nothing on the sheet, qualified. */
  unresolved: string[];
  /** Params classed `assumed`, qualified. */
  assumed: string[];
  /** The degrees of freedom the sheet leaves open: the size of the under-determined part. */
  dof: number;
}

export interface StructureReport extends CircuitGraph {
  /** Top-level implementation knobs at the author's values: `choice` decisions the engine does
   *  not solve. */
  defaulted: string[];
  suggestions: StructureSuggestion[];
}

import { STRUCTURE_ASSUMPTIONS, type StructureAssumption } from './types';
export { STRUCTURE_ASSUMPTIONS, type StructureAssumption };

export interface StructureOptions {
  /** The sheet library, to materialize by-reference children first. */
  refs?: SheetRefIndex;
  /** Simplifications to analyse under: a device quantity loses its drain-voltage edge under
   *  `no-channel-length-modulation` (or `fixed-vds-lookups`) and its body-bias edge under
   *  `no-body-effect`; under `ideal-mirrors` the current of a device that copies another's gate
   *  voltage and width reads that device's current and the ratio, not the table. */
  assume?: readonly StructureAssumption[];
  /** The givens each level's device is read with, where they differ from the document's. `path` is
   *  the level path (`''`, `in.`). */
  givensAt?: (path: string, givens: SheetGivens) => SheetGivens;
  /** The columns each level's table carries, by level path, where the caller has the tables: a
   *  name a sized level does not otherwise place but its table carries is a quantity of that
   *  level's device. Without it, such a name is unresolved. */
  columns?: (path: string) => ReadonlySet<string> | undefined;
  /** Whether the sizing of the level's device gives a quantity of the name, by level path, where the
   *  caller has the tables. Such a quantity takes the place of a param of its name in everything
   *  read after the sizing. Without it, that holds for each quantity of a transistor, except where the
   *  param is what the sheet states for the quantity, and so has the same value. */
  gives?: (path: string, name: string) => boolean;
  /** Which way the bias axes of the level's table run, by level path. Undefined where the level has no
   *  table: its axes are then read as magnitudes. */
  axes?: (path: string) => Parameters<typeof signsOf>[1] | undefined;
  /** Whether validation refuses the netlist. The voltages of each transistor are then the typed ones,
   *  and its nodes are only checked. */
  refused?: boolean;
}

/** What the graph of a sheet whose transistors are lines takes (circuitGraph). */
export interface LineStructureOptions extends Omit<StructureOptions, 'refs' | 'givensAt'> {
  /** The line each device is read with, where it differs from the sheet's: a device that a declared
   *  simplification covers is read as that declaration says, so the graph of a simplified circuit
   *  follows each level's own coverage. `path` is the level path (`''`, `in.`). */
  lineAt?: (path: string, line: TransistorLine) => TransistorLine;
  /** Whether the lines are those of a simplified circuit. */
  isSimplified?: boolean;
}

// ---------------------------------------------------------------------------------------------
// Width law of a quantity: what a device's table relation for it reads.

type Degree = number | null; // null: a sum of unlike degrees, read as width-dependent

/** The width degree of an expression over the base namespace: a per-width base is degree one, a
 *  voltage or a constant zero; products add, quotients subtract, a sum of unlike degrees is
 *  `null`. Degree zero is width-invariant. */
function degree(n: ExprNode): Degree {
  switch (n.type) {
    case 'Literal':
      return 0;
    case 'Identifier':
      return PER_WIDTH_KEYS.has(n.name) ? 1 : 0;
    case 'UnaryExpression':
      return degree(n.argument);
    case 'BinaryExpression': {
      const a = degree(n.left);
      const b = degree(n.right);
      if (a === null || b === null) return null;
      switch (n.operator) {
        case '*':
          return a + b;
        case '/':
          return a - b;
        case '+':
        case '-':
          return a === b ? a : null;
        case '^':
          if (n.right.type === 'Literal' && typeof n.right.value === 'number')
            return a * n.right.value;
          return a === 0 && b === 0 ? 0 : null;
        default:
          return a === 0 && b === 0 ? 0 : null;
      }
    }
    case 'CallExpression': {
      const args = n.arguments.map(degree);
      if (args.some((d) => d === null)) return null;
      const ds = args as number[];
      const name = n.callee.type === 'Identifier' ? n.callee.name : '';
      if (name === 'sqrt') return ds[0] / 2;
      if (name === 'abs' || name === 'min' || name === 'max' || name === 'par')
        return ds.every((d) => d === ds[0]) ? ds[0] : null;
      return ds.every((d) => d === 0) ? 0 : null;
    }
    case 'ConditionalExpression': {
      const a = degree(n.consequent);
      const b = degree(n.alternate);
      return a !== null && a === b ? a : null;
    }
  }
}

const INVARIANCE = new Map<string, boolean>();

/**
 * Whether a device quantity is width-invariant: a terminal voltage, a ratio of per-width
 * quantities, a sizing scalar. Read off the namespace — a derived quantity's own definition
 * decides — so a quantity added there is classed without a list here. A name the namespace does
 * not know (a pass-through column) is read as width-dependent, the safe direction: it then reads
 * the width, and a loop through it is reported rather than missed.
 */
export function widthInvariant(q: string): boolean {
  const hit = INVARIANCE.get(q);
  if (hit !== undefined) return hit;
  let out: boolean;
  if (q === 'W' || PER_WIDTH_KEYS.has(q)) out = false;
  else if (BASE_KEYS.has(q) || META_PUBLISHED.has(q)) out = true;
  else if ((SIZING_SCALARS as readonly string[]).includes(q)) out = true;
  else {
    const def = DERIVED_QUANTITIES.find((d) => d.key === q);
    if (!def) out = false;
    else {
      try {
        out = degree(parse(def.expr)) === 0;
      } catch {
        out = false;
      }
    }
  }
  INVARIANCE.set(q, out);
  return out;
}

// ---------------------------------------------------------------------------------------------
// The bipartite graph of a sheet tree.

/** One place of the tree where names are read: a sheet, or a transistor line. */
export interface Level extends Place {
  at: LinedSheet | TransistorLine;
  /** `''` at the top, `in.` below, like the validator's level paths. */
  path: string;
  member?: Member;
  parent?: Level;
  kids: Map<string, Level>;
}

function levelsOf(top: LinedSheet): Level[] {
  const out: Level[] = [];
  const enroll = (lv: Level, depth: number): void => {
    out.push(lv);
    if (depth >= MAX_BLOCK_DEPTH) return;
    for (const member of lv.members) {
      const at = belowOf(member);
      if (!at || lv.kids.has(member.name)) continue;
      const kid: Level = {
        ...placeOf(at),
        at,
        path: `${lv.path}${member.name}${PATH_SEP}`,
        member,
        parent: lv,
        kids: new Map(),
      };
      lv.kids.set(member.name, kid);
      enroll(kid, depth + 1);
    }
  };
  enroll({ ...placeOf(top), at: top, path: '', kids: new Map() }, 0);
  return out;
}

/** The table scalars a sizing writes over with the sized device's own (the width `w`). */
const SIZED_META: ReadonlySet<string> = new Set(
  [...META_PUBLISHED].filter((k) => PER_WIDTH_KEYS.has(k)),
);

const SELECTORS: ReadonlySet<string> = new Set(OP_SELECTORS);
const EXTENSIVES: ReadonlySet<string> = new Set(EXTENSIVE);

/** The device coordinates every sized device has as unknowns, whatever its givens name. */
export const COORDINATES: readonly string[] = ['L', 'vgs', 'vds', 'vsb', 'W', 'id'];

/** Why a name stands for nothing in a sheet file, where it reads a node or a part. The sheet:
 *  - `no-circuit`: places no part of a circuit, so nothing says what is on the node;
 *  - `no-node`: has no node of the name;
 *  - `ground`: reads ground, which has no capacitance of its own;
 *  - `no-part`: has no transistor and no block of the name;
 *  - `no-column`: reads something of a transistor that is no quantity and no column of its table;
 *  - `no-value`: reads something of a block that the block does not give. */
export type NoMeaning = 'no-circuit' | 'no-node' | 'ground' | 'no-part' | 'no-column' | 'no-value';

/** Names such as `C(mir)` and `M1__gm` that stand for nothing in a sheet file, each with why. */
export type NoMeanings = Readonly<Record<string, NoMeaning>>;

/** What a name in an expression stands for. */
export interface NameMeaning {
  /** `node` is the voltage of a node and `capacitance` its capacitance, each by the name of the node in the
   *  flat circuit. `value` is a constant or a scalar of the table. `refused` is a value or an equation of
   *  the sheet whose name is not allowed. `nothing` is a name that nothing provides. */
  readonly kind:
    'param' | 'equation' | 'device' | 'node' | 'capacitance' | 'value' | 'refused' | 'nothing';
  /** Its name at the place that has it, or that does not provide it. */
  readonly name: string;
  readonly at: Level;
  /** For the name of a quantity of a node or a part that a sheet file does not have: why. */
  readonly noMeaning?: NoMeaning;
}

/** Where a name is read, beside the level it is read at. */
interface ReadAt extends Pick<StructureOptions, 'columns' | 'gives'> {
  /** The name is read after the level's sizing. A statement of the level's transistor and what the
   *  level sets for a block are read before it, so a param there keeps its own value. */
  readonly post: boolean;
  /** The equation whose expression reads it, by its name. */
  readonly equation?: string;
}

/**
 * What a name read at `lv` stands for: the first of a param, an equation, a scalar a child provides
 * (an alias into the child), a quantity of the level's own sized device, a table scalar and a
 * constant. A quantity that the sizing gives comes before a param of its name in what is read after
 * the sizing (`gives`). An equation named like a quantity of the device or a scalar of its table
 * takes its place for every other reader, and reads the device's own under that name.
 *
 * What a line states for its transistor is written in the names of the sheet that holds the line, unless
 * the line comes from a sheet of its own.
 */
function meaningOf(lv: Level, name: string, from: ReadAt): NameMeaning {
  const is = (kind: NameMeaning['kind']): NameMeaning => ({ kind, name, at: lv });
  const { post } = from;
  const charged = nodeOfCapacitance(name);
  const node = charged ?? nodeOfName(name);
  const sheet = isLine(lv.at) ? lv.parent : lv;
  if (node !== undefined && sheet) {
    const doc = sheet.at as LinedSheet;
    const kind = charged === undefined ? 'node' : 'capacitance';
    const isKnown = node === GROUND ? kind === 'node' : nodesIn(doc).has(node);
    const at = topOf(sheet);
    // A sheet of an earlier format does not say what is on a node.
    if (isKnown && (kind === 'node' || (doc.fromFile && hasParts(at.at as LinedSheet))))
      return { kind, name: wireAt(sheet, node), at };
    if (!doc.fromFile) return is('nothing');
    const noMeaning = node === GROUND ? 'ground' : hasParts(doc) ? 'no-node' : 'no-circuit';
    return { ...is('nothing'), noMeaning };
  }
  if (!post && sheet && sheet !== lv && isLine(lv.at) && !lv.at.block)
    return meaningOf(sheet, name, from);
  // A transistor of a file has a finger width before it is sized.
  if (name === FINGER && lv.line && inNamesOfSheet(lv.line)) return is('value');
  const quantity = !!lv.line && isQuantity(lv.line, name) && !META_PUBLISHED.has(name);
  const own = quantity && lv.line?.states[name]?.expr.trim() !== name;
  const given = !!lv.line && post && (from.gives?.(lv.path, name) ?? own);
  if (lv.params.some((p) => p.name === name)) return is(given ? 'device' : 'param');
  const selfRead = !!lv.line && name === from.equation && (quantity || META_PUBLISHED.has(name));
  if (lv.equations.some((e) => e.name === name) && !selfRead) return is('equation');
  // A column the level's table carries beyond the namespace, under its own name or its affixed one
  // (`table__<column>`): a quantity of the device, read at its operating point like any other.
  if (lv.line && from.columns?.(lv.path)?.has(name)) return is('device');
  const split = splitProvide(name);
  if (split) {
    const kid = lv.kids.get(split[0]);
    const { columns, gives } = from;
    // While a transistor of a sheet file has no table, a name that nothing defines can be a column of it.
    const isColumn =
      kid && isLine(kid.at) && columns && (columns(kid.path)?.has(split[1]) ?? !kid.at.block);
    const m =
      kid && (isColumn || kid.provides.includes(split[1]))
        ? meaningOf(kid, split[1], { post: true, columns, gives })
        : undefined;
    // A name that a sheet with a transistor provides and does not define can only be a column of its
    // table. Where that table is not known, it counts as one.
    if (m?.kind === 'nothing' && m.at.line && !columns?.(m.at.path)) {
      const affix = splitProvide(m.name)?.[0];
      if (!affix || affix === TABLE_AFFIX) return { ...m, kind: 'device' };
    }
    // A sheet provides what it has a value for, and a constant is no value of a sheet.
    const isConstant = m?.kind === 'value' && !isBeforeSizing(m.name);
    if (m && m.kind !== 'nothing' && !isConstant) return m;
    const nothing: NameMeaning = m ? { ...m, kind: 'nothing' } : is('nothing');
    // A part that is there and has no level is a block without a sheet.
    const isFile = !!sheet && (sheet.at as LinedSheet).fromFile;
    if (!isFile || (!kid && lv.members.some((x) => x.name === split[0]))) return nothing;
    return { ...nothing, noMeaning: !kid ? 'no-part' : isLine(kid.at) ? 'no-column' : 'no-value' };
  }
  if (lv.line && post && SIZED_META.has(name)) return is('device');
  if (readsScalar((sheet ?? lv).at, name)) return is('value');
  const constant = Object.prototype.hasOwnProperty.call(CONSTANTS, name);
  // A quantity with the name of a constant (`gamma`) is the constant on a table that lacks it.
  if (quantity && !(constant && from.gives?.(lv.path, name) === false)) return is('device');
  return is(constant ? 'value' : 'nothing');
}

/** The level at the top of the tree. */
const topOf = (lv: Level): Level => (lv.parent ? topOf(lv.parent) : lv);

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
  readonly searches = new Map<string, LinedVar[]>();
  /** What each value that the choice finds has to meet, by its unknown. */
  readonly laws = new Map<string, Law>();
  /** The voltages that no statement of a simplified circuit reads, by their unknowns. */
  readonly unread: string[] = [];
  private readonly at: ReadonlyMap<string, Level>;

  constructor(
    readonly levels: readonly Level[],
    readonly opts: LineStructureOptions,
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

const KINDS: Readonly<Record<string, UnknownKind>> = {
  p: 'param',
  e: 'equation',
  d: 'device',
  n: 'node',
  i: 'component',
  C: 'capacitance',
};

/** An unknown by its id: `d:amp.m1.gm` is the quantity `gm` at the level `amp.m1.`. */
export const partsOf = (
  id: string,
): { readonly kind: UnknownKind; readonly path: string; readonly name: string } => {
  const path = sheetOf(id.slice(2));
  const kind = KINDS[id[0]];
  return { kind, path, name: id.slice(2 + path.length) };
};

/** The unknown that a name stands for, by the meaning of the name. */
export const idOf = (m: NameMeaning): string =>
  m.kind === 'capacitance' ? capacitanceId(m.name) : `${m.kind[0]}:${m.at.path}${m.name}`;

/** What `expr` reads at `lv`, with the expression and each name's unknown kept beside it. Every
 *  identifier is resolved in the engine's own scope order, constants' names included: a param,
 *  an equation or a device quantity of the level is what the engine reads under a constant's
 *  name, and binds to it. */
function boundAt(
  lv: Level,
  expr: unknown,
  from: ReadAt,
  unknown: (m: NameMeaning) => string = idOf,
): Bound {
  const binds: Record<string, string> = {};
  const scalars: Record<string, { level: string; name: string }> = {};
  const unplaced: string[] = [];
  for (const n of namesOf(expr)) {
    const m = meaningOf(lv, n, from);
    if (m.kind === 'nothing') unplaced.push(`${m.at.path}${m.name}`);
    else if (m.kind !== 'value') binds[n] = unknown(m);
    else if (m.at !== lv || m.name !== n) scalars[n] = { level: m.at.path, name: m.name };
  }
  return { ids: Object.values(binds), expr: String(expr), at: lv.path, binds, scalars, unplaced };
}

/** What a relation keeps of the expression it evaluates. */
const written = (b: Bound): Pick<StructureRelation, 'expr' | 'at' | 'binds' | 'scalars'> => ({
  expr: b.expr,
  at: b.at,
  binds: b.binds,
  ...(Object.keys(b.scalars).length ? { scalars: b.scalars } : {}),
  ...(b.unplaced.length ? { unplaced: b.unplaced } : {}),
});

/** What an expression reads (Builder.bound): the unknowns, and the expression they were read from. */
export interface Bound {
  ids: string[];
  expr: string;
  at: string;
  binds: Record<string, string>;
  scalars: Record<string, { level: string; name: string }>;
  /** The names nothing on the sheet places, qualified. */
  unplaced: readonly string[];
}

/** The relations of one level's params and equations. */
function algebra(b: Builder, lv: Level): void {
  const P = lv.path;
  for (const p of lv.params) {
    const rel = solvedRelation(p);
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
  else if (states.vds !== undefined || (wired && inNamesOfSheet(line))) say('vds', given('vds'));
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
  // Under ideal mirrors, a device that copies another's gate voltage and width carries that
  // device's current times the ratio: its current reads the reference's and the ratio's params,
  // never the table. The reference is the one device the gate-voltage given names, read through
  // the level's own param when the parent's override is what names it (`vgs_l: "ldr__vgs"`).
  const through = (ids: string[]): string[] =>
    ids.flatMap((id) => {
      if (!id.startsWith('p:')) return [id];
      const over = b.relations.find((r) => r.kind === 'override' && r.determines === id);
      return over ? over.reads.filter((u) => u !== id) : [id];
    });
  const copied = (k: 'vgs' | 'W'): string[] =>
    typed.has(k) ? through(typedIn(b, lv, line, k).ids) : [];
  const gateOf = copied('vgs').filter((u) => u.startsWith('d:') && u.endsWith('vgs'));
  const widthOf = copied('W');
  const reference = gateOf.length === 1 ? gateOf[0].slice(0, -'vgs'.length) : undefined;
  const mirrored =
    b.assume.has('ideal-mirrors') &&
    reference !== undefined &&
    !typed.has('id') &&
    widthOf.includes(`${reference}W`);
  // Every other quantity read, and the current whether or not something reads it: the point
  // placed, the table answers it. On a netlist, the currents of matched transistors read the current
  // density of each other one.
  const refs = new Set(['id', ...(wired ? ['id_w'] : []), ...(b.refs.get(lv) ?? [])]);
  for (const q of [...refs].sort()) {
    if (typed.has(q) || COORDINATES.includes(q) !== (q === 'id')) continue;
    if (mirrored && q === 'id')
      say(q, [`${reference}id`, ...widthOf.filter((u) => u !== `${reference}W`)]);
    else if (mirrored && q === 'id_w') say(q, [`${reference}${q}`]);
    // The sized device's own scalar: its width, after the sizing. The number of its fingers follows
    // from the width too.
    else if (SIZED_META.has(q) || q === FINGERS) say(q, [d('W')]);
    // Its current over its width gives this one (planOf).
    else if (q === 'id_w' && placed === 'size') continue;
    else say(q, [d('vgs'), ...bias, ...(widthInvariant(q) ? [] : [d('W')])]);
  }
  return out;
}

/** The graph of a sheet tree. */
function build(levels: readonly Level[], opts: LineStructureOptions): Builder {
  const b = new Builder(levels, opts);
  const top = levels[0].at as LinedSheet;
  const shared = top.fromFile ? new Relations(top, opts.columns) : undefined;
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

/** The statements of the netlist, or undefined for a sheet of the earlier format that states no wiring. A
 *  sheet from a file says nothing about searches, so its searches are chosen with or without a circuit. */
function netlistOf(b: Builder, shared: Relations | undefined): Netlist | undefined {
  const top = b.levels[0].at as LinedSheet;
  if (!shared && (!statesWiring(top) || top.nodes === 'none')) return undefined;
  // Of two equal halves, the one that is calculated then has the sizes that the sheet states.
  const flat = firstPlacementsFirst(flatCircuit(b.levels));
  // A transistor that states no drain voltage is not sized, so its voltages relate no nodes.
  const signs = new Map<Level, TerminalSigns>();
  for (const { at, line } of flat.devices) {
    if (!inNamesOfSheet(line) && line.states.vds === undefined && line.diode !== true) continue;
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
    const [current, width] = [line.states.id?.written, line.states.W?.written];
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
  for (const { at, wires } of flat.devices) {
    const s = signs.get(at);
    if (!s || b.opts.refused) continue;
    const [n] = wires;
    const ends = (a: string, z: string, sign: 1 | -1): readonly [string, string] =>
      sign === 1 ? [a, z] : [z, a];
    wired.set(at, {
      gate: n.g,
      source: n.s,
      sign: s.m,
      ends: { vgs: ends(n.g, n.s, s.m), vds: ends(n.d, n.s, s.m), vsb: ends(n.b, n.s, s.k) },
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
      const said = line.states.gm_id?.written;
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
    ...flat.devices.flatMap(({ at, line, wires }) =>
      wires.map(({ g, s, d, b }) => ({
        says: `transistor ${line.polarity}`,
        of: [`d:${at.path}`, ...[g, s, d, b].map(nodeId)],
      })),
    ),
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
    const own: LinedVar = b.levelAt(path)?.params.find((p) => p.name === name) ?? {
      name,
      unit: 'V',
      value: NaN,
    };
    const { lhs = '', rhs = '' } = how ?? {};
    const all = b.searches.get(path) ?? [];
    const search = { ...own, ...own.range, designConstraint: { lhs, rhs } };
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

// ---------------------------------------------------------------------------------------------
// Matching and decomposition.

/**
 * A maximum matching and the Dulmage–Mendelsohn decomposition it induces. Each relation in turn takes
 * an unknown, so the ones that are left over are the last in the list that a maximum matching can leave
 * out. `prefer` seeds the matching with relation → unknown pairs to try first, so a solved param's own
 * relation is matched to it where a maximum matching allows. The parts and the components do not depend
 * on which maximum matching is found.
 */
export function decomposeGraph(
  g: StructureGraph,
  prefer?: ReadonlyMap<string, string>,
): Decomposition {
  const known = new Set(g.unknowns);
  const adjR = new Map<string, string[]>();
  const adjU = new Map<string, string[]>();
  for (const u of g.unknowns) adjU.set(u, []);
  for (const r of g.relations) {
    const reads = [...new Set(r.reads)].filter((u) => known.has(u));
    adjR.set(r.id, reads);
    for (const u of reads) (adjU.get(u) as string[]).push(r.id);
  }
  const matchU = new Map<string, string>();
  const matchR = new Map<string, string>();
  const pair = (r: string, u: string): void => {
    matchR.set(r, u);
    matchU.set(u, r);
  };
  for (const [r, u] of prefer ?? [])
    if (!matchR.has(r) && !matchU.has(u) && adjR.get(r)?.includes(u)) pair(r, u);

  /** Gives `start` an unknown on the shortest way through the relations that can take another one. */
  const match = (start: string): void => {
    const from = new Map<string, string>();
    const queue = [start];
    for (const r of queue)
      for (const u of adjR.get(r) as string[]) {
        if (from.has(u)) continue;
        from.set(u, r);
        const by = matchU.get(u);
        if (by !== undefined) {
          queue.push(by);
          continue;
        }
        for (let free: string | undefined = u; free !== undefined;) {
          const taker = from.get(free) as string;
          const given = matchR.get(taker);
          pair(taker, free);
          free = given;
        }
        return;
      }
  };
  for (const { id } of g.relations) if (!matchR.has(id)) match(id);

  // Dulmage–Mendelsohn: the under-determined part is what alternating paths from unmatched
  // unknowns reach (unknown → any relation → its matched unknown); the over-determined part is
  // what they reach from unmatched relations (relation → any unknown → its matched relation).
  const under = new Set<string>();
  {
    const queue = g.unknowns.filter((u) => !matchU.has(u));
    for (const u of queue) under.add(u);
    for (let i = 0; i < queue.length; i++)
      for (const r of adjU.get(queue[i]) as string[]) {
        const v = matchR.get(r);
        if (v !== undefined && !under.has(v)) {
          under.add(v);
          queue.push(v);
        }
      }
  }
  const over = new Set<string>();
  const overU = new Set<string>();
  {
    const queue = g.relations.map((r) => r.id).filter((r) => !matchR.has(r));
    for (const r of queue) over.add(r);
    for (let i = 0; i < queue.length; i++)
      for (const u of adjR.get(queue[i]) as string[]) {
        overU.add(u);
        const r = matchU.get(u);
        if (r !== undefined && !over.has(r)) {
          over.add(r);
          queue.push(r);
        }
      }
  }

  // The well-determined part: unknown u reads u' when its matched relation does.
  const well = g.unknowns.filter((u) => !under.has(u) && !overU.has(u));
  const wellSet = new Set(well);
  const edges = new Map<string, string[]>();
  for (const u of well) {
    const r = matchU.get(u) as string;
    edges.set(
      u,
      (adjR.get(r) as string[]).filter((v) => v !== u && wellSet.has(v)),
    );
  }
  return {
    matching: matchU,
    left: g.relations.map((r) => r.id).filter((r) => !matchR.has(r)),
    over: g.relations.map((r) => r.id).filter((r) => over.has(r)),
    under: g.unknowns.filter((u) => under.has(u)),
    components: tarjan(well, edges),
  };
}

/** Strongly connected components, emitted dependencies first: a component is emitted once every
 *  component it reads has been. Iterative, so a long chain cannot overflow the stack. */
export function tarjan(nodes: readonly string[], edges: ReadonlyMap<string, string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const out: string[][] = [];
  // Document order inside a component, so a report reads the way the sheet does.
  const rank = new Map(nodes.map((n, i) => [n, i]));
  let next = 0;
  for (const root of nodes) {
    if (index.has(root)) continue;
    const frames: { v: string; i: number }[] = [{ v: root, i: 0 }];
    index.set(root, next);
    low.set(root, next);
    next++;
    stack.push(root);
    onStack.add(root);
    while (frames.length) {
      const f = frames[frames.length - 1];
      const succ = edges.get(f.v) ?? [];
      if (f.i < succ.length) {
        const w = succ[f.i++];
        if (!index.has(w)) {
          index.set(w, next);
          low.set(w, next);
          next++;
          stack.push(w);
          onStack.add(w);
          frames.push({ v: w, i: 0 });
        } else if (onStack.has(w))
          low.set(f.v, Math.min(low.get(f.v) as number, index.get(w) as number));
      } else {
        frames.pop();
        if (frames.length) {
          const p = frames[frames.length - 1].v;
          low.set(p, Math.min(low.get(p) as number, low.get(f.v) as number));
        }
        if (low.get(f.v) === index.get(f.v)) {
          const comp: string[] = [];
          let w: string;
          do {
            w = stack.pop() as string;
            onStack.delete(w);
            comp.push(w);
          } while (w !== f.v);
          comp.sort((a, b) => (rank.get(a) as number) - (rank.get(b) as number));
          out.push(comp);
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The reduced graph: what each residual reads, transitively, through the forward evaluation.

/** `start` and everything that `next` leads to from it. */
export function reach(
  start: Iterable<string>,
  next: (id: string) => Iterable<string> | undefined,
): Set<string> {
  const seen = new Set(start);
  // A set gives what is added to it while it is read.
  for (const id of seen) for (const v of next(id) ?? []) seen.add(v);
  return seen;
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

/** The sets of a decomposition of the reduced graph: each component with the residuals matched
 *  into it. */
function setsOf(graph: StructureGraph, d: Decomposition): StructureSet[] {
  return d.components.map((params) => ({
    params: [...params],
    relations: graph.relations
      .map((r) => r.id)
      .filter((r) => params.some((p) => d.matching.get(p) === r)),
  }));
}

const loopSizes = (sets: readonly StructureSet[]): number[] =>
  sets.filter((s) => s.params.length > 1).map((s) => s.params.length);

/** How many re-pairings a report lists for one loop, and in all. */
const SUGGESTIONS_PER_LOOP = 4;
const SUGGESTIONS_TOTAL = 12;

/**
 * Re-pairings that shrink a loop: for a solved param in it and a top-level decision its residuals
 * read, give the former a value and take the latter's away — "make U a decision; D becomes
 * derived" — and keep the swap when the reduced graph stays square and the largest loop is
 * smaller, or a loop is gone.
 */
function suggestions(
  sets: readonly StructureSet[],
  fanin: ReadonlyMap<string, ReadonlySet<string>>,
  solved: readonly string[],
  unknowns: ReadonlyMap<string, StructureUnknown>,
  decided: readonly string[],
  prefer: ReadonlyMap<string, string>,
): StructureSuggestion[] {
  const before = loopSizes(sets);
  if (!before.length) return [];
  const worst = Math.max(...before);
  const out: StructureSuggestion[] = [];
  const seen = new Set<string>();
  for (const set of sets) {
    if (set.params.length < 2) continue;
    const reached = new Set<string>();
    for (const r of set.relations) for (const u of fanin.get(r) ?? []) reached.add(u);
    const decisions = decided.filter((u) => reached.has(u));
    let found = 0;
    for (const decide of set.params) {
      for (const derive of decisions) {
        if (found >= SUGGESTIONS_PER_LOOP || out.length >= SUGGESTIONS_TOTAL) break;
        const key = `${decide}|${derive}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const swapped = [...solved.filter((s) => s !== decide), derive];
        const { graph, d } = reduce(fanin, swapped, prefer);
        if (d.over.length || d.under.length) continue;
        const after = loopSizes(setsOf(graph, d));
        const most = after.length ? Math.max(...after) : 0;
        const better = most < worst || (most <= worst && after.length < before.length);
        if (!better) continue;
        out.push({
          decide: unknowns.get(decide)?.name ?? decide,
          derive: unknowns.get(derive)?.name ?? derive,
          loops: after,
        });
        found++;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The report.

/**
 * The structural analysis of a sheet tree. References are materialized first when `refs` is given;
 * a block left unresolved contributes nothing, and names read into it resolve to nothing. Pure:
 * reads the document, returns a report.
 */
export function analyzeStructure(
  doc: SheetDoc | LinedSheet,
  opts: StructureOptions = {},
): StructureReport {
  const { refs, givensAt, ...rest } = opts;
  const resolved = openedSheet(doc, refs).doc;
  const b = build(levelsOf(resolved), {
    ...rest,
    ...(givensAt ? { lineAt: (path, line) => restated(line, (g) => givensAt(path, g)) } : {}),
  });
  const { fanin, sets, solved, prefer, graph } = analysed(b);
  // The decisions a loop could trade for one of its params: the top level's, a convention
  // excepted; the ones with a stated range first, since a derived param needs one.
  const top = resolved.params.filter((p) => !engineSolved(p) && p.convention === undefined);
  const ranged = (p: SheetVar): boolean => typeof p.min === 'number' && typeof p.max === 'number';
  const decided = [...top.filter(ranged), ...top.filter((p) => !ranged(p))].map(
    (p) => `p:${p.name}`,
  );
  return {
    ...graph,
    defaulted: resolved.params
      .filter((p) => p.role === 'choice' && !engineSolved(p))
      .map((p) => p.name),
    suggestions: suggestions(sets, fanin, solved, b.unknowns, decided, prefer),
  };
}

/** The graph of a sheet whose transistors are lines, which is what the engine calculates, checks,
 *  searches and proves from. */
export const circuitGraph = (doc: LinedSheet, opts: LineStructureOptions = {}): CircuitGraph =>
  new SheetTree(doc, opts).graph;

/** What the structure of a sheet gives. */
interface Read {
  readonly graph: CircuitGraph;
  readonly nodes?: NodePlan;
  readonly ends: ReadonlyMap<string, readonly [string, string]>;
  readonly searches: ReadonlyMap<string, readonly LinedVar[]>;
  readonly laws: ReadonlyMap<string, Law>;
  readonly unread: readonly string[];
}

/**
 * A sheet and its blocks: what each name in them stands for, and the graph of what depends on what.
 * A question about dependence asks these two, and reads no name by a rule of its own.
 */
export class SheetTree {
  /** The sheet and each block and named transistor below it, by path, each after the one above. */
  readonly levels: ReadonlyMap<string, Level>;
  readonly top: Level;
  private known?: Read;

  constructor(
    doc: LinedSheet,
    private readonly opts: LineStructureOptions = {},
    /** The tree of the sheet that differs from `doc` only in typed values: the two share a graph. */
    private readonly origin?: SheetTree,
  ) {
    const levels = levelsOf(doc);
    this.top = levels[0];
    this.levels = new Map(levels.map((lv) => [lv.path, lv]));
  }

  /** Whether the sheet comes from a sheet file, whose statements are counted before they are calculated. */
  get isFromFile(): boolean {
    return !isLine(this.top.at) && this.top.at.fromFile === true;
  }

  get graph(): CircuitGraph {
    return this.read().graph;
  }

  /** The names that the table of each transistor has. Undefined where the tree has no tables. */
  get columns(): LineStructureOptions['columns'] {
    return this.opts.columns;
  }

  /** What gives each node of the netlist its voltage. Undefined for a sheet that states no wiring. */
  get nodes(): NodePlan | undefined {
    return this.read().nodes;
  }

  /** The values that the choice of what gives each node searches for, by the path of the sheet that each
   *  belongs to: a value of the sheet, or the voltage of a node by the name `V(node)`. */
  get searches(): ReadonlyMap<string, readonly LinedVar[]> {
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
    return (this.known = { graph: analysed(b).graph, nodes, ends, searches, laws, unread });
  }

  /** What a name in an expression of the level at `path` stands for. `post` says whether the level's
   *  transistor is sized where the expression is read (ReadAt). */
  meaning(name: string, path: string, post = true): NameMeaning {
    const lv = this.at(path);
    if (lv === this.top && !isLine(lv.at)) {
      const isRefused = lv.at.leftOut?.some((x) => x.isValue && x.location === name);
      if (isRefused) return { kind: 'refused', name, at: lv };
    }
    return meaningOf(lv, name, { ...this.opts, post });
  }

  /** Why each of `names` that a sheet file writes at `path` and that stands for nothing does so. */
  noMeaningIn(names: readonly string[], path: string): { readonly noMeaning?: NoMeanings } {
    const why = names.flatMap((name) => {
      const { noMeaning } = this.meaning(name, path, false);
      return noMeaning ? [[name, noMeaning] as const] : [];
    });
    return why.length ? { noMeaning: Object.fromEntries(why) } : {};
  }

  /** Each name that an expression of the level at `path` reads, in the order of first use, with what
   *  it stands for. */
  meanings(expr: unknown, path: string, post = true): ReadonlyMap<string, NameMeaning> {
    return new Map(namesOf(expr).map((name) => [name, this.meaning(name, path, post)]));
  }

  /** What an expression reads at the level at `path`: the unknowns, and the names that nothing
   *  provides, qualified. */
  reads(expr: unknown, path: string, post = true): Pick<Bound, 'ids' | 'binds' | 'unplaced'> {
    return boundAt(this.at(path), expr, { ...this.opts, post });
  }

  /** The nodes whose voltage an expression of the top sheet reads. */
  nodesRead(expr: string): string[] {
    const parts = this.reads(expr, '').ids.map(partsOf);
    return parts.flatMap(({ kind, name }) => (kind === 'node' ? [name] : []));
  }

  /** The names in an expression of the level at `path` that nothing defines. An output of a block whose
   *  sheet is missing is none of them, because that is reported for the block. */
  undefinedIn(expr: unknown, path: string): string[] {
    const { members } = this.at(path);
    return this.reads(expr, path).unplaced.flatMap((full) => {
      const name = full.slice(path.length);
      const of = splitProvide(name)?.[0];
      return members.some((m) => m.name === of && !belowOf(m)) ? [] : [name];
    });
  }

  /** The entry of the part that a name with its path, such as `ota.M4__gds`, is of, where the part is left
   *  out for a mistake. */
  leftOutAt(full: string): PartEntry | undefined {
    const start = full.lastIndexOf(PATH_SEP) + 1;
    const lv = this.at(full.slice(0, start));
    const of = splitProvide(full.slice(start))?.[0];
    const part = isLine(lv.at) ? undefined : unsupportedPart(lv.at, of);
    return part && entryLeftOut(lv, part);
  }

  /** What the expression that a parent sets for a param reads, or undefined for an unknown that no
   *  parent sets. */
  passed(id: string): Pick<Bound, 'ids' | 'binds' | 'unplaced'> | undefined {
    const { kind, path, name } = partsOf(id);
    const { member, parent } = this.at(path);
    const over = kind === 'param' && member ? passedTo(member, name) : undefined;
    return over !== undefined && parent ? this.reads(over, parent.path, false) : undefined;
  }

  /** The level at `path`. A path that leads to no sheet is a place where no name has a meaning. */
  private at(path: string): Level {
    return (
      this.levels.get(path) ?? {
        ...this.top,
        path,
        params: [],
        equations: [],
        provides: [],
        line: undefined,
        members: [],
        kids: new Map(),
      }
    );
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

/** The relations of a graph by the unknown that each gives: what it determines or, for a solved
 *  relation, the param that its search finds. */
export function relationsOf(graph: CircuitGraph): ReadonlyMap<string, StructureRelation> {
  let known = RELATIONS.get(graph);
  if (!known) RELATIONS.set(graph, (known = new Map(graph.relations.map((x) => [givenBy(x), x]))));
  return known;
}
const RELATIONS = new WeakMap<CircuitGraph, ReadonlyMap<string, StructureRelation>>();

/** The unknown that a relation gives (relationsOf). */
export const givenBy = (x: StructureRelation): string => x.determines ?? `p:${x.about}`;

/** What reads each unknown of a graph, directly: the unknowns whose relation does. */
export function readersIn(graph: CircuitGraph): ReadonlyMap<string, readonly string[]> {
  let known = READERS.get(graph);
  if (!known) {
    READERS.set(graph, (known = new Map()));
    for (const x of graph.relations)
      for (const v of x.reads) known.set(v, [...(known.get(v) ?? []), givenBy(x)]);
  }
  return known;
}
const READERS = new WeakMap<CircuitGraph, Map<string, readonly string[]>>();

/** A graph with what its analysis read on the way. */
interface Analysed {
  graph: CircuitGraph;
  sets: StructureSet[];
  /** Each residual with everything it reads, directly or through other relations. */
  fanin: ReadonlyMap<string, ReadonlySet<string>>;
  /** The solved params, in document order. */
  solved: string[];
  /** Each residual with its own param, which it is matched to where it can be. */
  prefer: ReadonlyMap<string, string>;
}

/** The analysis of a graph, once each solved relation that says what its param equals has become
 *  the relation that determines it. */
function analysed(b: Builder): Analysed {
  const out = analyse(b);
  return calculate(b, out) ? analyse(b) : out;
}

function analyse(b: Builder): Analysed {
  const { reads, residuals } = forward(b.relations);

  // Circular definitions: determined unknowns reading themselves through others.
  const determined = [...reads.keys()];
  const determinedSet = new Set(determined);
  const inner = new Map(
    determined.map((u) => [u, (reads.get(u) as string[]).filter((v) => determinedSet.has(v))]),
  );
  const cycles = tarjan(determined, inner).filter((c) => c.length > 1);
  // An unknown no relation determines and no search finds.
  const unplaced = [...b.unknowns.values()]
    .filter((u) => !u.solved && !reads.has(u.id))
    .map((u) => u.id);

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
  const assumed: string[] = [];
  for (const lv of b.levels)
    for (const p of lv.params) if (p.class === 'assumed') assumed.push(`${lv.path}${p.name}`);

  return {
    graph: {
      assume: [...(b.opts.assume ?? [])],
      unknowns: [...b.unknowns.values()],
      relations: b.relations,
      depends,
      over: d.over,
      under: [...unplaced, ...d.under],
      searched,
      sets,
      pairing,
      cycles,
      unresolved: [...b.unresolved].sort(),
      assumed,
      dof: unplaced.length + d.under.length,
    },
    sets,
    fanin,
    solved,
    prefer,
  };
}

/**
 * Turns solved relations that are assignments into relations that determine their params: the param
 * stands alone on one side, and nothing on the other side depends on it without a search. Such a value
 * is calculated, and nothing searches for it. Assignments that read each other stay searches, because
 * a choice of one of them could miss the solution that a search of the other finds. A relation that a
 * corner check holds stays a search too. Whether it turned any.
 */
function calculate(b: Builder, { sets }: Analysed): boolean {
  const { reads } = forward(b.relations);
  const relations = new Map(b.relations.map((r, i) => [r.id, i]));
  const found = new Map<string, Bound>();
  for (const { params, relations: pins } of sets)
    for (const id of params) {
      if (!pins.includes(`c:${id.slice('p:'.length)}`)) continue;
      const lv = b.levelAt((b.unknowns.get(id) as StructureUnknown).level);
      const p = lv?.params.find((q) => `p:${lv.path}${q.name}` === id);
      if (!lv || !p || solvedRelation(p)?.field === 'hold') continue;
      if (b.bound(lv, p.name, true).binds[p.name] !== id) continue;
      const value = (solvedRelation(p) ? assignments(p) : [])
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

/** The solved params that a search finds, in the order of their searches: those of `among`, by path, or all
 *  of them. Every other value counts as known, so a group can fall apart where one of its params is. */
function searchGroups(
  { relations, depends }: Pick<CircuitGraph, 'relations' | 'depends'>,
  among?: readonly string[],
): string[][] {
  const own = relations.filter((x) => x.determines === null && (among?.includes(x.about) ?? true));
  const names = own.map((x) => x.about);
  const reads = own.map(({ id, about }): [string, string[]] => {
    const read = new Set(depends[id]);
    return [about, names.filter((n) => n !== about && read.has(`p:${n}`))];
  });
  return tarjan(names, new Map(reads));
}

/** The groups of a document alone (CircuitGraph.searched), under `assume`: no table gives its transistors
 *  any column. */
export const searchOrder = (
  doc: SheetDoc | LinedSheet,
  assume: readonly StructureAssumption[] = [],
): readonly (readonly string[])[] => circuitGraph(asLines(doc), { assume }).searched;

/** Solved params that are found together. */
export interface SearchStep {
  /** The params by path. Two can lie in different sheets. More than two lie in one. */
  readonly names: readonly string[];
  /** What is found again at each trial of one of them. */
  readonly inside?: SearchInside;
}

/** The values of a loop that lie in the blocks below the params that are searched for it. */
export interface SearchInside {
  readonly steps: readonly SearchStep[];
  /** The other solved params that their relations read: the values found follow from these alone. */
  readonly reads: readonly string[];
}

/**
 * The searches that find the params `among` of a circuit, with every other one known: one step for each
 * group of CircuitGraph.searched.
 *
 * A set of three or more that spans sheets is cut. Those of its params in the sheet nearest the top
 * are searched. At each of their trials the ones in the blocks below are found again
 * (SearchStep.inside), in the order this gives for them with the outer values known. Searching one
 * value at a time in turn does not close such a loop within the few repetitions a set is given.
 */
export function searchPlan(graph: CircuitGraph, among: readonly string[]): readonly SearchStep[] {
  let plans = SEARCH_PLAN.get(graph);
  if (!plans) SEARCH_PLAN.set(graph, (plans = new Map()));
  const key = among.join();
  let steps = plans.get(key);
  if (!steps) {
    const plan = (names: readonly string[]): SearchStep[] =>
      searchGroups(graph, names).map((set) => {
        const depth = (id: string): number => id.split(PATH_SEP).length;
        const least = Math.min(...set.map(depth));
        const path = sheetOf(set.find((n) => depth(n) === least) as string);
        const below = set.filter((n) => sheetOf(n) !== path);
        if (set.length < 3 || !below.length) return { names: set };
        const read = below.flatMap((n) => solvedReadBy(graph, n));
        return {
          names: set.filter((n) => sheetOf(n) === path),
          inside: {
            steps: plan(below),
            reads: [...new Set(read)].filter((n) => !below.includes(n)),
          },
        };
      });
    // Anything the analysis has no relation for is searched last, alone.
    const placed = new Set(graph.searched.flat());
    steps = [...plan(among), ...among.filter((n) => !placed.has(n)).map((n) => ({ names: [n] }))];
    plans.set(key, steps);
  }
  return steps;
}
const SEARCH_PLAN = new WeakMap<CircuitGraph, Map<string, SearchStep[]>>();

/** The path of the sheet that holds a quantity, as a prefix of its own path. */
export const sheetOf = (id: string): string => id.slice(0, id.lastIndexOf(PATH_SEP) + 1);

/** The solved params that the relation of the solved param `name` reads, itself among them, by path. */
export const solvedReadBy = (graph: CircuitGraph, name: string): readonly string[] => {
  const own = relationsOf(graph).get(`p:${name}`);
  return own?.determines === null ? graph.depends[own.id].map((id) => id.slice('p:'.length)) : [];
};

/** Everything that a relation of a graph follows from without a search: what it reads, and what the
 *  relations that determine those read. */
export const restsOn = (
  graph: CircuitGraph,
  x: { readonly reads: readonly string[] },
): Set<string> =>
  reach(x.reads, (id) => {
    const by = relationsOf(graph).get(id);
    return by?.determines ? by.reads : undefined;
  });

/** The values that are searched for among the unknowns `ids` and behind them. */
export function searchedBehind(graph: CircuitGraph, ids: readonly string[]): string[] {
  const behind = restsOn(graph, { reads: ids });
  return graph.searched.flat().filter((name) => behind.has(`p:${name}`));
}

/** One line per report, the shape the library census pins: counts, the loops by size, and the
 *  sets in order with each loop's params joined by `+`. */
export function summarizeStructure(r: StructureReport): string {
  const order = r.sets.map((s) => s.params.map((p) => p.slice(2)).join('+')).join(' ');
  return (
    `${r.unknowns.length} unknowns, ${r.relations.length} relations; solved ${r.sets.reduce(
      (n, s) => n + s.params.length,
      0,
    )}; over ${r.over.length}, under ${r.under.length}; loops [${loopSizes(r.sets).join(' ')}]; ` +
    `cycles ${r.cycles.length}; unresolved ${r.unresolved.length}; defaulted ${r.defaulted.length}; ` +
    `suggestions ${r.suggestions.length}; order ${order}`
  );
}
