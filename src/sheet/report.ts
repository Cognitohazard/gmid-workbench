// What one calculation of a circuit says, sheet by sheet: the values of each sheet, its findings in the
// order of its file, its checks, and its items with the verdict they give. It is put together once,
// from the values of the one calculation and from how the searches ended, and it calculates no
// quantity again. A trial of a search asks for it only where the trial gives no number and the
// search has to say why. Pure; zero DOM.

import { namesOf, nodeOfName, nodeVoltageName } from '../expr';
import { idOf, partsOf, relationsOf, sheetOf, type Level, type SheetTree } from './structure';
import { fallbackMessage, tableFallbacks } from '../derive';
import { flatCircuit, nodesIn, statedAt as firstPlaced, type FlatElement } from './flat';
import { componentId } from './currents';
import { BASE_QUANTITIES, DERIVED_QUANTITIES } from '../namespace';
import type { OutsideTable, QAWarning } from '../types';
import { statedAt, valuesAt, type Pass, type Reading } from './calculate';
import { calculatedAt } from './calculated';
import { capacitancesIn } from './capacitance';
import {
  addedChecks,
  evalCheck,
  headroomAt,
  headroomCheck,
  sourceCheck,
  VOLTAGE_ROUNDING,
  type SourceMiss,
} from './checks';
import { asStated, providesOf, type Circuit, type CircuitLevel, type UnreadBlock } from './circuit';
import { boundsOf, type Bounds } from './bounds';
import { lineText, otherValueLines, structureMessage, textOf, untriedLine } from './describe';
import { gatesTo, lawBehind, namesAt } from './laws';
import { levelPrefix } from './depends';
import { solveFailureOf } from './derived';
import { isOfPoint } from './relations';
import {
  STRUCTURE,
  type Blocker,
  type Origin,
  type StructureFinding,
  type StructureGates,
} from './gate';
import {
  advisoryValues,
  runVerdict,
  itemsOf,
  outsideOrigin,
  paramKind,
  resolveWithheld,
  searchItems,
  under,
  withFindings,
  withReasons,
  type SheetPlace,
} from './items';
import {
  balancedBy,
  belowOf,
  coveredBy,
  inNamesOfSheet,
  partWord,
  isLine,
  leastHeadroomsOf,
  passedTo,
  placeOf,
  solvedRelation,
  type LinedSheet,
  type Member,
  type TransistorLine,
  isBeforeSizing,
  type LinedVar,
} from './lines';
import { capacitanceId, nodeId } from './voltages';
import type { ProofMargin } from './proofmargin';
import {
  differenceText,
  loadOn,
  nodesBeyond,
  sourceNodes,
  vgsBy,
  type SourceNodes,
} from './sources';
import { withWiring, withoutWiring } from './wiring';
import { noNumberIn, type NoNumber } from './nonumber';
import { quantityText, rangeText } from './quantity';
import { endMissed } from './ranges';
import { readersOf } from './reads';
import { NO_WARN, evalFinite, evalScalar, sheetScope } from './scalar';
import { problemAt } from './units';
import type { Settings } from './settings';
import type { Cause, Item, ItemRef, MarginError, NodeBeyond, WithheldOn } from './states';
import { assumedLevelRefusal } from './coverage';
import {
  DEVICE_NAMES,
  GROUND,
  OWN_DEVICE,
  PATH_SEP,
  childPath,
  deviceName,
  engineSolved,
  failedParams,
  finds,
  holds,
  isConstantName,
  isOfSource,
  joinProvide,
  prefixBlockPath,
  blockMessage,
  prefixBlockWarning,
  sameStructure,
  selectorText,
  signText,
  splitProvide,
  addressOf,
  type CheckResult,
  type OtherValue,
  type SelectorSource,
  type SheetBlockReport,
  type SheetResult,
  type SheetVar,
  type SizingReport,
  type SolveFailure,
  type SourceCheck,
  type SolveRange,
  type Unsearched,
  type VoltageFrom,
} from './types';
import type { Sized } from './transistor';

// ---------------------------------------------------------------------------------------------
// How the searches of a circuit stand
// ---------------------------------------------------------------------------------------------

/** What a quantity follows from where it waits on itself: a transistor that is not sized gives no
 *  number to what its own line states. */
const ITSELF: Origin = { level: '', name: STRUCTURE };

/** An origin as the sheet at `level` names it (SheetResult.withheld): by its own name in that sheet, by
 *  the path of the block it lies in below it, and as the sheet itself (STRUCTURE) where it lies
 *  outside, because what comes from outside reaches a sheet through what its parent sets. */
const seenFrom = ({ level: at, name, isPart }: Origin, level: string): string =>
  at === level || (isPart && at.startsWith(level))
    ? at.slice(level.length) + name
    : at.startsWith(level)
      ? at.slice(level.length, -PATH_SEP.length)
      : STRUCTURE;

/** What gives a sheet no number, as the sheet names it. What lies outside the sheet has its name in the
 *  top sheet too. */
type Source = ItemRef & ReturnType<typeof outsideOrigin>;

/** One failure of the solve, about params of one sheet of the circuit. */
export interface Failed {
  /** The sheet's path, as a prefix. Everything below is in that sheet's names. */
  readonly path: string;
  /** The param whose own statement failed, where the failure is about that one param's statement:
   *  its item carries it (searchItems). */
  readonly param?: string;
  /** The params a failure of their own statements is about, where it is about several (a missing
   *  range): each one's item carries it (searchItems). */
  readonly params?: readonly string[];
  readonly failure: SolveFailure;
  readonly cause: Cause;
  /** The block that the failure follows from, where it has one: the relation it is about read a value
   *  that the block did not give. */
  readonly from?: string;
}

/** A pair of values found by a search inside a search, by their names in the sheet that holds both: a
 *  value of a block below it by its path (`amp.V_x`). */
export interface PairNames {
  readonly outer: string;
  readonly inner: string;
}

/** A solved param as a report names it. */
export interface Solved {
  readonly p: LinedVar;
  /** What a message calls it. */
  readonly what: string;
  /** Where it may be searched, and where that came from. */
  readonly range: SolveRange;
  /** The two sides of its relation. */
  readonly lhs: string;
  readonly rhs: string;
}

/** What the solve reads of one sheet before it searches anything. */
export interface Solving {
  /** The sheet's own solved params that are searched. */
  unknowns: readonly Solved[];
  /** Those of them whose author's range lies outside the wiring's: refused before any search. */
  outside: readonly Solved[];
  /** Its solved params whose relation says what they equal: calculated, and never searched. */
  calculated: readonly Solved[];
  /** Its solved params that are not searched, and why (Unsearched): what follows from one says so in
   *  those words, never that a search did not find it. */
  readonly unsearched: Map<string, Unsearched>;
  /** Its params that are settled in a set of more than two. */
  readonly together: Set<string>;
}

/** How the solve of a circuit stands. Each solved param goes by its path: `V_x` for the top sheet's
 *  own, `amp.V_x` for a block's. */
export interface Standing {
  readonly gates: StructureGates;
  readonly sheets: ReadonlyMap<string, Solving>;
  /** The params not found, each with what it follows from: itself, where its own search failed. */
  readonly unfound: ReadonlyMap<string, Origin>;
  /** The failures, in the order the solve met them. */
  readonly failed: readonly Failed[];
  readonly pairs: ReadonlyMap<string, PairNames>;
  /** The other values that a search found for a param (SolveRange.others). */
  readonly others: ReadonlyMap<string, readonly OtherValue[]>;
  /** The voltages of known sizes for which not every value could be tried. */
  readonly untried?: readonly string[];
  /** Why the operating point that was found is not the design. Its voltages keep their values. */
  readonly oneOf?: readonly Failed[];
  readonly settings: Settings;
  /** What the error of the tables says of the voltage by which each of the nodes `high` is below each of the
   *  nodes `low`, in every design that the sheet allows. Undefined where that is not shown (marginBetween). */
  readonly marginBetween?: (
    pass: Pass,
    high: readonly string[],
    low: readonly string[],
  ) => ProofMargin | undefined;
  /** The same for the direction of the current of a source (marginOfDirection). */
  readonly marginOfDirection?: (pass: Pass, source: FlatElement) => ProofMargin | undefined;
}

/** That a circuit can have another operating point than the one that was found. */
function untriedNote(names: readonly string[]): QAWarning {
  const of = names.map((name) => {
    const path = name.split(PATH_SEP);
    return { unknown: path.pop()!, path };
  });
  return {
    rule: 'sheet-operating-points',
    severity: 'info',
    message: lineText(untriedLine(of)),
  };
}

/** The block of `path` that is not evaluated: the first of the path that the circuit does not have. */
export function unreadAt(levels: ReadonlyMap<string, CircuitLevel>, path: string): Origin {
  let at = '';
  for (const name of path.split(PATH_SEP).filter(Boolean)) {
    at += name + PATH_SEP;
    if (!levels.has(at)) break;
  }
  return { level: at, name: STRUCTURE };
}

/** What a name that stands for nothing (`amp.bias__vgs`) follows from: the block that it asks for an
 *  output, where that block is not evaluated and its sheet is not known. */
export function unknownBlock(
  levels: ReadonlyMap<string, CircuitLevel>,
  name: string,
): Origin | undefined {
  const level = levels.get(sheetOf(name));
  const block = splitProvide(name.slice(sheetOf(name).length))?.[0];
  const member = level?.place.members.find((m) => m.name === block);
  return member && level?.unread.get(member)?.own
    ? { level: `${level.path}${member.name}${PATH_SEP}`, name: STRUCTURE }
    : undefined;
}

/**
 * What leaves an unknown of the graph without a number whatever the calculation reads: a block that is
 * not evaluated, a param that was not found, a transistor with no table, or the structure gate. `beyond` has
 * the transistors that a typed value puts beyond their tables. What a table gives has no number there, and
 * the rest of the circuit can still give the current.
 */
export function stoppedBy(
  id: string,
  { graph, levels }: Circuit,
  on: Pick<Standing, 'unfound' | 'gates'> & { readonly beyond?: ReadonlySet<string> },
): Origin | undefined {
  const { kind, path, name } = partsOf(id);
  // The nodes and the components of a circuit belong to its top sheet.
  const level = kind === 'node' || kind === 'component' ? '' : path;
  if (!levels.has(level)) return unreadAt(levels, level);
  const isBeyond = (): boolean =>
    on.beyond?.has(level) === true && relationsOf(graph).get(id)?.kind === 'table';
  if (kind === 'device' && (!levels.get(level)?.table || isBeyond()))
    return { level, name: OWN_DEVICE };
  return (kind === 'param' && on.unfound.get(`${path}${name}`)) || on.gates.withheld.get(id);
}

/** A value, and a range, of a param as a message quotes them. */
export const valueText = ({ p }: Pick<Solved, 'p'>, x: number): string => quantityText(x, p.unit);
export const spanOf = ({ p }: Pick<Solved, 'p'>, lo: number, hi: number): string =>
  rangeText(lo, hi, p.unit);

// ---------------------------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------------------------

/** One sheet as a calculation leaves it. */
export interface LevelReport {
  /** The calculation alone, which a search of one of its params reads. */
  readonly pass: SheetResult;
  /** It with how the searches of its params ended, its held expressions, its items and its verdict. */
  readonly res: SheetResult;
  /** The sheet or the line with the values that its parent sets. */
  readonly at: LinedSheet | TransistorLine;
}

/** Raises a finding of one level. `of` is what the finding is about where it can follow from something
 *  else: the names of a level, one of which it says is not defined, or an expression with no number. */
type Say = (
  w: QAWarning,
  of?: { readonly names: CircuitLevel } | { readonly reading: Reading },
) => void;

/** A value that a parent sets for a block and that gives no number, with the names it read. */
interface NoValue {
  readonly key: string;
  readonly expr: string;
  readonly reading?: Reading;
  readonly values: Readonly<Record<string, number>>;
}

/** A choice whose value misses its range, as the item that it is and with the reason. */
interface OutsideRange {
  readonly ref: ItemRef;
  readonly cause: Cause;
}

export class Report {
  private readonly origins = new Map<number, Origin | undefined>();
  /** The places whose origin is being read. */
  private readonly asked = new Set<number>();
  private readonly causes = new Map<string, ReadonlyMap<string, Origin>>();
  private readonly sound = new Map<string, boolean>();
  private readonly levels = new Map<string, LevelReport>();
  private readonly noValues = new Map<string, readonly NoValue[]>();

  constructor(
    readonly pass: Pass,
    private readonly on: Standing,
  ) {}

  /** The report of the level at `path`. One that is not evaluated says nothing. */
  at(path: string): LevelReport {
    const level = this.levelAt(path);
    return level ? this.reportOf(level) : NOT_EVALUATED;
  }

  private levelAt(path: string): CircuitLevel | undefined {
    return this.pass.of.circuit.levels.get(path);
  }

  private value(id: string): number | undefined {
    const cell = this.pass.of.order.cell.get(id);
    return cell === undefined ? undefined : this.pass.values[cell];
  }

  /** The block that a failed search of the sheet at `path` follows from, where the relation of one of
   *  its params `names` reads a value that the block did not give: the search had nothing to steer
   *  by, and the block is the finding. */
  blockBehind(path: string, names: readonly string[]): string | undefined {
    for (const name of names) {
      const sides = this.pass.of.order.sides.get(`${path}${name}`);
      const from = sides && (this.originOfReading(sides.lhs) ?? this.originOfReading(sides.rhs));
      // What the structure gate withholds is this failure's own.
      const by = from && seenFrom(from, path);
      if (by !== undefined && by !== STRUCTURE) return by;
    }
    return undefined;
  }

  // What a quantity with no number follows from ------------------------------------------------

  /** What the quantity at a place of the calculation follows from, where it has no number. Undefined
   *  where it follows from nothing: what is wrong with it is its own finding. */
  private originOf(cell: number): Origin | undefined {
    if (this.origins.has(cell)) return this.origins.get(cell);
    if (this.asked.has(cell)) return ITSELF;
    this.asked.add(cell);
    const read = this.readOrigin(cell);
    this.asked.delete(cell);
    if (read === ITSELF && this.asked.size) return ITSELF;
    const out = read === ITSELF ? undefined : read;
    this.origins.set(cell, out);
    return out;
  }

  private readOrigin(cell: number): Origin | undefined {
    const { circuit, order } = this.pass.of;
    const step = order.givenBy.get(cell);
    if (!step) return undefined;
    const level = circuit.levels.get(step.level);
    if (!level) return unreadAt(circuit.levels, step.level);
    if (step.kind === 'transistor') return this.originOfDevice(level);
    if (step.kind === 'statement') return this.originOfReading(step.reading);
    const { id, name } = step;
    const isParam = id.startsWith('p:');
    const stopped = stoppedBy(id, circuit, this.on);
    if (stopped) return stopped;
    // An axis-sign selector whose tables disagree, and a choice with nothing found for it: what
    // reads one is withheld on its own item.
    if (isParam && this.isOpen(level, name)) return { level: level.path, name };
    if (step.kind === 'param') return undefined;
    const from = this.originOfReading(step.reading);
    if (from || !isParam) return from;
    // What a parent sets for a block and what gives no number leaves the block without that value. A
    // solved param that its relation gives no number is not found, as one that a search misses.
    return { level: level.path, name: step.reading.level === level.path ? name : STRUCTURE };
  }

  /** Whether a param has no value until something outside the calculation decides it. */
  private isOpen({ selectors, place }: CircuitLevel, name: string): boolean {
    return (
      selectors.some((s) => s.name === name && s.from === 'conflict') ||
      place.params.some((p) => p.name === name && finds(p) && !Number.isFinite(p.value))
    );
  }

  /** What an expression with no number follows from: the first name it reads that has none, where
   *  each of them follows from something. A name missing for any other reason, such as a
   *  misspelling, is a finding of its own, and so is the expression. */
  private originOfReading(reading: Reading): Origin | undefined {
    let first: Origin | undefined;
    let itself = false;
    if (!reading.compiled) return undefined;
    for (const n of reading.names) {
      const cell = reading.cells.get(n);
      const scalar = reading.scalars.get(n);
      let from: Origin | undefined;
      if (cell !== undefined) {
        if (this.pass.values[cell] !== undefined) continue;
        from =
          this.originOf(cell) ?? this.failedBelow(this.pass.of.order.levels[cell], reading.level);
      } else if (scalar) {
        const at = this.levelAt(scalar.level);
        if (at && Object.hasOwn(at.scalars, scalar.name)) continue;
        if (at && isConstantName(n)) continue;
        from = at ? undefined : unreadAt(this.pass.of.circuit.levels, scalar.level);
      } else if (reading.unplaced.includes(n)) {
        const at = this.levelAt(reading.level);
        from = at && unknownBlock(this.pass.of.circuit.levels, at.path + n);
      } else continue;
      if (!from) return undefined;
      if (from === ITSELF) itself = true;
      else first ??= from;
    }
    return first ?? (itself ? ITSELF : undefined);
  }

  /** What an expression follows from where it is read by the names of one level alone: a check, or a
   *  held expression. */
  private originOfNames(level: CircuitLevel, expr: string): Origin | undefined {
    const values = valuesAt(this.pass, level.path);
    let first: Origin | undefined;
    for (const n of namesOf(expr)) {
      if (Object.hasOwn(values, n)) continue;
      const from = this.originOfName(level, n);
      // A name of the sheet that is withheld is read before a constant of the same name.
      if (!from) {
        if (isConstantName(n)) continue;
        return undefined;
      }
      first ??= from;
    }
    return first;
  }

  /** What a name that a level reads and that has no number there follows from. */
  private originOfName(level: CircuitLevel, name: string): Origin | undefined {
    const { tree, levels } = this.pass.of.circuit;
    const meaning = tree.meaning(name, level.path);
    const { kind, at, name: own } = meaning;
    if (kind === 'nothing') return unknownBlock(levels, level.path + name);
    const place = levels.get(at.path);
    if (!place) return unreadAt(levels, at.path);
    const cell = this.pass.of.order.cell.get(idOf(meaning));
    const from =
      kind === 'param' || kind === 'equation' || kind === 'node' || kind === 'capacitance'
        ? cell !== undefined && this.originOf(cell)
        : place.line && (kind === 'device' || isBeforeSizing(own)) && this.originOfDevice(place);
    return from || this.failedBelow(at.path, level.path);
  }

  /** What a transistor that is not sized follows from. One read beyond its table, or that waits on
   *  itself, is its own failure, whatever else has no number yet. */
  private originOfDevice(level: CircuitLevel): Origin | undefined {
    const { path } = level;
    const report = this.pass.sized.get(path)?.report;
    if (report?.loop) return { level: path, name: OWN_DEVICE };
    const gate = this.on.gates.withheld.get(`d:${path}W`);
    if (gate) return gate;
    if (!report || report.ok) return undefined;
    if (report.outside?.length) return { level: path, name: OWN_DEVICE };
    const above = this.notGiven(level);
    if (above) return above;
    if (this.saysNothingMore(level)) return { level: path, name: STRUCTURE };
    const stated = report.given === undefined ? undefined : this.statement(path, report.given);
    return stated && this.originOfReading(stated);
  }

  /** What a transistor waits on where the sheet above gives no number to a value that its line states:
   *  whatever else is wrong with it is not known before it has that value. */
  private notGiven({ path, line }: CircuitLevel): Origin | undefined {
    for (const quantity of Object.keys(line?.states ?? {})) {
      const reading = this.statement(path, quantity);
      if (!reading || this.value(`s:${path}${quantity}`) !== undefined) continue;
      const from = this.originOfReading(reading);
      if (from && from !== ITSELF && !from.level.startsWith(path)) return from;
    }
    return undefined;
  }

  /** What the line of the transistor at `path` states about a quantity. */
  private statement(path: string, quantity: string): Reading | undefined {
    const { order } = this.pass.of;
    const step = order.givenBy.get(order.cell.get(`s:${path}${quantity}`) as number);
    return step?.kind === 'statement' ? step.reading : undefined;
  }

  /** The innermost block from the one at `path` up to below `reader` that failed: an output of it that
   *  has no number, and says nothing of why, follows from it. */
  private failedBelow(path: string, reader: string): Origin | undefined {
    for (let at = this.levelAt(path); at && at.path !== reader; at = at.parent) {
      if (!at.path.startsWith(reader)) return undefined;
      if (!this.stands(at)) return { level: at.path, name: STRUCTURE };
    }
    return undefined;
  }

  /** Whether nothing failed at a level or below it. */
  private stands(level: CircuitLevel): boolean {
    let known = this.sound.get(level.path);
    if (known === undefined) {
      known = !this.on.failed.some((f) => f.path === level.path);
      if (known)
        this.findings(level, (w) => {
          if (w.severity === 'error') known = false;
        });
      known &&= level.place.params.every((p) => !holds(p) || !this.heldAt(level, p).cause);
      known &&= level.below.every((b) => this.stands(b));
      this.sound.set(level.path, known);
    }
    return known;
  }

  /** The names of a level that have no number because of something else, each with what that is: its
   *  params, what its blocks provide, the quantities of its transistor and its equations. */
  private withheldAt(level: CircuitLevel): ReadonlyMap<string, Origin> {
    const known = this.causes.get(level.path);
    if (known) return known;
    const out = new Map<string, Origin>();
    this.causes.set(level.path, out);
    const { path, place, at } = level;
    const values = valuesAt(this.pass, path);
    const put = (name: string, from: Origin | undefined): void => {
      if (from) out.set(name, from);
    };
    const missing = (name: string, id: string): void => {
      const { cell, givenBy } = this.pass.of.order;
      const at = cell.get(id);
      if (at === undefined || this.pass.values[at] !== undefined) return;
      // No step of the calculation gives a value that the sheet leaves open.
      if (this.pass.of.circuit.tree.isFromFile && !givenBy.has(at))
        return put(name, this.on.gates.withheld.get(id));
      const from = this.originOf(at);
      // What reads a solved param that its relation gives no number follows from that param. The
      // item of the param itself says what its relation reads.
      const own = from?.level === path && from.name === name;
      if (own && givenBy.get(at)?.kind === 'expression' && !this.on.unfound.has(`${path}${name}`))
        return;
      if (from?.level === path && from.name === STRUCTURE && this.isSized(level)) return;
      put(name, from);
    };
    for (const p of place.params) missing(p.name, `p:${path}${p.name}`);
    // A node with no param of its own takes its voltage from a transistor.
    if (!isLine(at) && at.fromFile)
      for (const node of nodesIn(at)) {
        const name = nodeVoltageName(node);
        if (Object.hasOwn(values, name) || out.has(name)) continue;
        // No step of the calculation gives the voltage of a node that lacks a part.
        const id = idOf(this.pass.of.circuit.tree.meaning(name, path));
        put(name, this.originOfName(level, name) ?? this.on.gates.withheld.get(id));
      }
    for (const m of place.members) {
      const unread = level.unread.get(m);
      const keys = !unread
        ? (this.levelAt(`${path}${m.name}${PATH_SEP}`)?.place.provides ?? [])
        : unread.own && !isLine(at)
          ? providesOf(at, m)
          : [];
      for (const n of keys.map((k) => joinProvide(m.name, k)))
        if (!Object.hasOwn(values, n)) put(n, this.originOfName(level, n));
    }
    if (place.line) {
      const from = this.originOfDevice(level);
      for (const n of DEVICE_NAMES) if (!Object.hasOwn(values, n)) put(n, from);
    }
    for (const e of place.equations) missing(e.name, `e:${path}${e.name}`);
    for (const [name, node] of capacitancesIn(this.pass.of.circuit.tree, level))
      missing(name, capacitanceId(node));
    return out;
  }

  /** What the names that the count of a sheet file withholds at a level wait for
   *  (SheetResult.waitsFor). */
  private waitsAt({ path }: CircuitLevel, withheld: ReadonlyMap<string, Origin>) {
    const { blockers } = this.on.gates;
    const { tree } = this.pass.of.circuit;
    if (!blockers.size) return {};
    const out: Record<string, readonly Blocker[]> = {};
    for (const [name, from] of withheld) {
      if (from.isPart || seenFrom(from, path) !== STRUCTURE) continue;
      // A transistor is not calculated before its size is. What it has for each width needs only its
      // operating point, and one with a stated width can wait for a voltage or its current alone.
      const { at, name: own } = tree.meaning(name, path);
      const point = ['L', 'vgs', 'vds', 'vsb'];
      const ids: readonly string[][] = at.line
        ? [[own], isOfPoint(own) ? point : ['W'], [...point, 'id']].map((names) =>
            names.map((q) => `d:${at.path}${q}`),
          )
        : [[...tree.reads(name, path).ids]];
      const on = new Set(
        ids.map((all) => all.flatMap((id) => blockers.get(id) ?? [])).find((b) => b.length),
      );
      if (on.size) out[name] = [...on];
    }
    return Object.keys(out).length ? { waitsFor: out } : {};
  }

  /** A transistor as its table gives it: with its size, or else, in a sheet file, at its operating
   *  point alone. */
  private placedAt(path: string): Partial<Sized> {
    const { sized, points } = this.pass;
    const own = sized.get(path);
    const line = this.levelAt(path)?.line;
    const point = !own?.report.ok && line && inNamesOfSheet(line) ? points.get(path) : undefined;
    return point ?? own ?? {};
  }

  // The findings of one level -------------------------------------------------------------------

  /** Raises the findings of a level in the order of its file, and gives its checks. `below` stands for
   *  the findings of a block, at its place. */
  private findings(
    level: CircuitLevel,
    say: Say,
    below: (block: CircuitLevel) => void = () => {},
  ): CheckResult[] {
    const { at, path, place, table, selectors } = level;
    const values = valuesAt(this.pass, path);
    const names = { names: level };
    for (const p of place.params)
      if (this.isOpen(level, p.name) && finds(p) && this.value(`p:${path}${p.name}`) === undefined)
        say({
          rule: 'sheet-find',
          severity: 'error',
          message: `no value was found for "${addressOf(p.name)}", so what reads it is not calculated`,
          location: p.name,
        });
    for (const w of selectorWarnings(selectors)) say(w);
    for (const m of place.members) {
      const unread = level.unread.get(m);
      if (unread && !unread.notParams)
        say({ rule: 'sheet-block', severity: 'error', message: unread.message, location: m.name });
      else this.passedFindings(level, m, unread, say);
      const block = unread ? undefined : this.levelAt(`${path}${m.name}${PATH_SEP}`);
      if (block) below(block);
    }
    this.deviceFindings(level, say);
    this.gateFindings(path, say);
    const advisory = isLine(at) ? undefined : (): ReadonlySet<string> => advisoryValues(at);
    for (const [of, name] of [
      ...place.params.map((p) => ['p', p.name] as const),
      ...place.equations.map((e) => ['e', e.name] as const),
    ]) {
      const id = `${of}:${path}${name}`;
      const cell = this.pass.of.order.cell.get(id);
      const step = cell === undefined ? undefined : this.pass.of.order.givenBy.get(cell);
      if (step?.kind !== 'expression' || step.reading.level !== path) continue;
      if (this.value(id) !== undefined || this.on.gates.withheld.has(id)) continue;
      if (this.on.unfound.has(`${path}${name}`)) continue;
      const what = of === 'e' ? 'equation' : 'param';
      const v = this.explain(step.reading, `${what} "${name}"`, say);
      // An expression that is calculated and gives no finite number means that the math of the design
      // broke at this point, so it is an error, also where no check reads it. One that only advisory
      // requirements read decides nothing, as they do (Status.advisory).
      if (v !== undefined && !Number.isFinite(v))
        say({
          rule: 'sheet-nonfinite',
          severity: advisory?.().has(name) ? 'warning' : 'error',
          message: `${what} "${name}" evaluated to a non-finite number from resolved inputs`,
          location: name,
        });
    }

    if (!isLine(at)) this.componentFindings(level, values, say);

    const { nearMiss } = this.on.settings;
    const checks: CheckResult[] = [];
    const scope = sheetScope(this.pass.of.circuit.tree, level, values);
    const warn = (w: QAWarning): void => say(w, names);
    if (!isLine(at))
      for (const c of at.checks) {
        const result = isOfSource(c)
          ? this.sourceCheck(level, c, warn)
          : evalCheck(c, values, scope, warn, nearMiss);
        if (result) checks.push(result);
      }
    if (place.line) checks.push(...addedChecks(place.line, table, this.placedAt(path), nearMiss));
    for (const least of leastHeadroomsOf(at)) {
      const covered = coveredBy(at as LinedSheet, least).map(({ device, line }) => ({
        device,
        headroom: line && headroomAt(line, this.placedAt(path + levelPrefix(device))),
      }));
      const limit = evalScalar(least.min, values, scope, warn, least.id);
      const check = headroomCheck(least, covered, limit, nearMiss);
      if (check) checks.push(check);
    }

    // A temperature the table did not state, read by this sheet's own math. A device sized on the
    // table carries the note on its sizing (SizingReport.fallbacks). A sheet that sizes none here
    // would read the 27 °C default silently, so it says so itself.
    const devices = [level, ...level.below.filter((x) => isLine(x.at) && inNamesOfSheet(x.at))];
    const isSaid = devices.some((x) => x.table === table && this.pass.sized.get(x.path)?.report.ok);
    if (!isLine(at) && table && !isSaid && table.meta.filled?.includes('temp')) {
      const readers = temperatureReaders(this.pass.of.circuit.tree, path);
      const note = readers.length
        ? tableFallbacks(table).find((n) => n.quantity === 'T')
        : undefined;
      if (note)
        say({
          rule: 'sheet-table-temperature',
          severity: 'warning',
          message:
            `${readers.join(', ')} ${readers.length > 1 ? 'read' : 'reads'} the table's ` +
            `temperature (T or U_T), and no device here is sized on that table to say so: ` +
            fallbackMessage(note),
          location: 'T',
        });
    }
    return checks;
  }

  /** A component whose value gives no finite number. A resistor then carries no current, or any, so the
   *  circuit is another one. A second copy of a block reads the values of the first. */
  private componentFindings(level: CircuitLevel, values: Record<string, number>, say: Say): void {
    const { tree } = this.pass.of.circuit;
    const lv = tree.levels.get(level.path)!;
    if (isLine(lv.at) || firstPlaced(lv) !== lv) return;
    const scope = sheetScope(tree, level, values);
    for (const { name, value } of lv.at.elements ?? []) {
      const written = String(value);
      const v = evalScalar(written, values, scope, () => {}, name);
      if (v === undefined || Number.isFinite(v)) continue;
      say({
        rule: 'sheet-nodes',
        severity: 'error',
        message: `the value of component ${name} is ${written}, which gives no finite number`,
        location: 'nodes',
        about: { kind: 'netlist', problem: 'not-finite', devices: [name], value: written },
      });
    }
  }

  /** The check of a current source at the current that it has. Undefined where nothing limits it
   *  (sourceNodes), and where nothing in the sheets gives the voltage of one of its nodes, which is then
   *  said. */
  private sourceCheck(
    { path }: CircuitLevel,
    check: SourceCheck,
    warn: (w: QAWarning) => void,
  ): CheckResult | undefined {
    const { order, circuit } = this.pass.of;
    const { tree } = circuit;
    const flat = flatCircuit(tree.levels.values());
    const source = flat.elements.find(
      ({ sheet, element }) => childPath(sheet.inst, element.name) === path + check.currentSource,
    );
    if (!source) return undefined;
    const voltageOf = (w: string): number | undefined => (w === GROUND ? 0 : this.value(nodeId(w)));
    const current = this.value(componentId(source));
    if (current !== undefined && Math.abs(current) <= this.roundingOf('A')) return undefined;
    // Without a number for its current, the check waits for it.
    const nodes = sourceNodes(flat, source, current ?? 1, voltageOf);
    if (!nodes) return undefined;
    const { node } = namesAt(tree.levels.get(path) ?? tree.top);
    const [high, low] = nodes.map((w) => (w === GROUND ? w : node(w)));
    const open = nodes.find((w) => w !== GROUND && !order.cell.has(nodeId(w)));
    if (open !== undefined) {
      warn({
        rule: 'sheet-source-voltage',
        severity: 'warning',
        message: `V(${node(open)}) has no value, so the voltage across ${check.currentSource} is not checked`,
        location: check.currentSource,
      });
      return undefined;
    }
    const [upper, lower] = nodes.map(voltageOf);
    const isKnown = current !== undefined && upper !== undefined && lower !== undefined;
    const load = loadOn(flat, source, current ?? 1, voltageOf);
    const range = load && {
      node: node(load.node),
      volts: voltageOf(load.node) ?? NaN,
      least: voltageOf(load.lowest),
      most: load.highest === undefined ? undefined : voltageOf(load.highest),
    };
    return sourceCheck(
      check,
      differenceText(high, low),
      isKnown ? upper - lower : undefined,
      () => ({
        ...(current !== undefined && current < 0 ? { current } : {}),
        ...(range ? { range } : {}),
        ...this.missOf(path, source, nodes),
      }),
    );
  }

  /** Why a current source has less than 0 V across it, between its `nodes` in the direction of its current, and
   *  whether no design exists because of it. */
  private missOf(path: string, source: FlatElement, nodes: SourceNodes): SourceMiss {
    const [high, low] = nodes;
    const { top } = this.pass.of.circuit;
    const [upper, lower] = [this.voltageFrom(path, high), this.voltageFrom(path, low)];
    const takes = [...(upper.isLower ? upper.takes : []), ...(lower.isLower ? [] : lower.takes)];
    const found = { nodes: [upper.from, lower.from], ...(takes.length ? { takes } : {}) };
    // At another condition the sizes are fixed, so nothing there says that no design exists.
    const isDesign = !isLine(top.at) && !top.at.sized;
    const direction = isDesign && this.on.marginOfDirection?.(this.pass, source);
    const margin = direction && this.on.marginBetween?.(this.pass, [high], [low]);
    if (!margin) return found;
    // Where nothing shows the error, the number decides, as for each other requirement.
    const errorOf = ({ open }: ProofMargin): MarginError | undefined =>
      open?.error === undefined || open.gap
        ? undefined
        : { error: open.error, ...(open.source ? { source: open.source } : {}) };
    if (direction.open) {
      const turns = errorOf(direction);
      if (!turns) return found;
      // The voltage counts in the direction of the current, so it changes its sign with it.
      const volts = Math.abs((this.voltageOf(high) ?? NaN) - (this.voltageOf(low) ?? NaN));
      const current = this.value(componentId(source));
      return { ...found, current, turns: turns.error, tableError: { ...turns, error: 2 * volts } };
    }
    if (!margin.open) return { ...found, proved: margin.source ? { source: margin.source } : {} };
    const tableError = errorOf(margin);
    return { ...found, ...(tableError ? { tableError } : {}) };
  }

  /** Where the node `wire` gets its voltage, as the sheet at `path` names it, whether it lies below the node
   *  that it gets it from, and the typed quantities of the transistors between the two. */
  private voltageFrom(path: string, wire: string) {
    const { tree } = this.pass.of.circuit;
    const { node, part } = namesAt(tree.levels.get(path) ?? tree.top);
    const stack = gatesTo(tree, wire);
    const gates = (stack?.gates ?? []).map((g) => ({
      part: part(g),
      vgs: this.value(`d:${g}${PATH_SEP}vgs`) ?? NaN,
    }));
    const sum = gates.reduce((all, { vgs }) => all + Math.abs(vgs), 0);
    const [here, there] = [wire, stack?.from ?? wire].map((w) => this.voltageOf(w) ?? NaN);
    // V_GS of transistors that work against each other are no stack.
    const isStack = Math.abs(Math.abs(here - there) - sum) <= VOLTAGE_ROUNDING;
    const start = isStack && stack ? stack.from : wire;
    const from: VoltageFrom = {
      node: start === GROUND ? GROUND : node(start),
      volts: isStack ? there : here,
      gates: isStack ? gates : [],
    };
    const takes = from.gates.flatMap((g) =>
      vgsBy(g.part, tree.levels.get(`${path}${g.part}${PATH_SEP}`)),
    );
    return { from, isLower: here < from.volts, takes };
  }

  /** The value of an expression, with a finding that says why where it has none. A second placement reads
   *  its sizes in the block of the first one, and has none where that block is not evaluated. */
  private explain(reading: Reading, where: string, say: Say): number | undefined {
    const names = this.levelAt(reading.level);
    if (!names) return undefined;
    const values = this.readBy(reading);
    const scope = sheetScope(this.pass.of.circuit.tree, names, values);
    return evalScalar(reading.src, values, scope, (w) => say(w, { names }), where);
  }

  /** The numbers that an expression reads, by the names it reads them by. */
  private readBy({ cells, scalars }: Reading): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [n, cell] of cells) {
      const v = this.pass.values[cell];
      if (v !== undefined) out[n] = v;
    }
    for (const [n, s] of scalars) {
      const at = this.levelAt(s.level)?.scalars;
      if (at && Object.hasOwn(at, s.name)) out[n] = at[s.name];
    }
    return out;
  }

  /** The values that a parent sets for one of its blocks, or states for one of its transistors, and that
   *  give no number. */
  private noValueIn(parent: CircuitLevel, member: Member): readonly NoValue[] {
    const path = `${parent.path}${member.name}${PATH_SEP}`;
    const known = this.noValues.get(path);
    if (known) return known;
    const { order } = this.pass.of;
    const at = belowOf(member);
    const out: NoValue[] = [];
    const passed = (key: string): Reading | undefined => {
      const step = order.givenBy.get(order.cell.get(`p:${path}${key}`) as number);
      return step?.kind === 'expression' && step.reading.level === parent.path
        ? step.reading
        : undefined;
    };
    const said =
      isLine(member) && inNamesOfSheet(member)
        ? Object.keys(member.states).flatMap((key) => {
            // The nodes of a transistor can give the voltage that its line states.
            const reading = this.statement(path, key);
            return reading ? [{ key, expr: reading.src, reading }] : [];
          })
        : Object.entries(member.params ?? {}).flatMap(([key, expr]) =>
            at && placeOf(at).params.some((p) => p.name === key)
              ? [{ key, expr, reading: passed(key) }]
              : [],
          );
    for (const { key, expr, reading } of said) {
      const values = reading ? this.readBy(reading) : { ...valuesAt(this.pass, parent.path) };
      // The name of a param is that param in a value that is set for a block, and not the quantity
      // of the parent's own transistor.
      if (!reading)
        for (const p of parent.place.params) {
          const v = this.value(`p:${parent.path}${p.name}`);
          if (v !== undefined) values[p.name] = v;
        }
      const scope = sheetScope(this.pass.of.circuit.tree, parent, values);
      if (evalFinite(expr, values, scope, NO_WARN, key) === undefined)
        out.push({ key, expr, ...(reading ? { reading } : {}), values });
    }
    this.noValues.set(path, out);
    return out;
  }

  /** The findings about the values that a parent sets for one of its blocks. A declared value is the
   *  parent explicitly supplying it. So one with no number never leaves the block on its own typed
   *  value, which would size another design than the author wrote. */
  private passedFindings(
    parent: CircuitLevel,
    member: Member,
    unread: UnreadBlock | undefined,
    say: Say,
  ): void {
    const { name } = member;
    const raise = (severity: 'warning' | 'error', message: string, reading?: Reading): void =>
      say(
        {
          rule: 'sheet-block-param',
          severity,
          message: blockMessage(name, message, partWord(member)),
          location: name,
        },
        reading && { reading },
      );
    const params = placeOf(belowOf(member) as LinedSheet | TransistorLine).params;
    const none = this.noValueIn(parent, member);
    const level = this.levelAt(`${parent.path}${name}${PATH_SEP}`);
    const needed = !level || !this.isSized(level);
    for (const k of Object.keys(member.params ?? {})) {
      if (unread?.notParams?.includes(k)) {
        raise(
          'error',
          `override "${k}" does not match any child param (refusing to size the child on its embedded defaults)`,
        );
        continue;
      }
      // A value set for a param that the block solves does nothing: the engine finds it whatever its
      // parent sets.
      const child = params.find((p) => p.name === k) as SheetVar;
      const relation = solvedRelation(child);
      if (relation)
        raise(
          'warning',
          relation.field === 'hold'
            ? `override "${k}" sets a param the child holds — a node under a gate, or a current its balance fixes — and this is a corner check, so the child re-solves it and the override is ignored`
            : `override "${k}" sets a param the child SOLVES — the tool finds it from the child, so the override is ignored entirely`,
        );
      const failed = needed && none.find((x) => x.key === k);
      if (!failed) continue;
      const { expr, values, reading } = failed;
      const scope = sheetScope(this.pass.of.circuit.tree, parent, values);
      evalScalar(
        expr,
        values,
        scope,
        (w) => say(w, { names: parent }),
        `block "${name}" param ${k}`,
      );
      raise(
        'error',
        `override "${k}" did not resolve to a finite number — the block is not evaluated, rather than sized on its own default`,
        reading,
      );
    }
  }

  /** The findings about the transistor of a level: why it is not sized, or what the sizing notes. */
  private deviceFindings(level: CircuitLevel, say: Say): void {
    const sized = this.pass.sized.get(level.path);
    if (!sized) return;
    const { report, notes = [] } = sized;
    if (!report.ok && !report.outside?.length && this.notGiven(level)) return;
    if (report.ok) {
      for (const w of level.names?.notes ?? []) say(w);
      for (const message of notes)
        say({ rule: 'sheet-givens', severity: 'warning', message, location: 'givens' });
      return;
    }
    const reading =
      report.given === undefined ? undefined : this.statement(level.path, report.given);
    if (reading) this.explain(reading, `given ${report.given}`, say);
    say(
      {
        rule: 'sheet-givens',
        severity: 'error',
        message: report.error as string,
        location: 'givens',
      },
      reading && { reading },
    );
  }

  /** Whether a named transistor is sized. A voltage that its parent sets for it can still have no number,
   *  where its nodes give that voltage, and the wiring check then says so. */
  private isSized({ at, path }: CircuitLevel): boolean {
    return isLine(at) && !!this.pass.sized.get(path)?.report.ok;
  }

  /** Whether a named transistor is not sized because a value that its sheet sets for it has no number:
   *  the finding about that value says all there is to say of it. */
  private saysNothingMore(level: CircuitLevel): boolean {
    return isLine(level.at) && this.missingFor(level).length > 0;
  }

  /** The values that the parent of a level sets for it and that give no number, but where one waits on
   *  the level itself: the level then has a failure of its own. So has a transistor whose own statement
   *  is wrong, where the sheet states it in its own names, and not only a value that it reads. A
   *  transistor that is sized needs none of them, and one read beyond its table fails without them. */
  private missingFor(level: CircuitLevel): readonly NoValue[] {
    const { parent, member, path } = level;
    // The count of a sheet file already says why a transistor that it withholds has no size.
    const isCounted =
      isLine(level.at) &&
      inNamesOfSheet(level.at) &&
      this.on.gates.withheld.get(`d:${path}W`)?.name === STRUCTURE;
    const settled =
      isCounted || this.isSized(level) || !!this.pass.sized.get(path)?.report.outside?.length;
    const none = parent && member && !settled ? this.noValueIn(parent, member) : [];
    return none.filter(({ reading }) => {
      const from = reading && this.originOfReading(reading);
      if (!from)
        return !(isLine(level.at) && inNamesOfSheet(level.at)) || this.readsNoNumber(reading);
      return from !== ITSELF && !from.level.startsWith(path);
    });
  }

  /** Whether each name in an expression means something, and one of them gives no number. */
  private readsNoNumber(reading: Reading | undefined): boolean {
    if (!reading?.compiled || reading.unplaced.length) return false;
    return [...reading.cells.values()].some((cell) => this.pass.values[cell] === undefined);
  }

  /** A structural problem confined to equations leaves the design standing: it is said here, and each
   *  equation it is about fails with it (itemsOf). One that reaches the design is the solve's failure
   *  instead. A value that a block does not provide has a finding of its own, by its name, because
   *  the sheet's validation finds the same (standingFindings). */
  private gateFindings(path: string, say: Say): void {
    const gate = this.on.gates.levels.get(path);
    if (!gate || gate.design) return;
    const raise = (
      problems: readonly StructureFinding[],
      symbol?: string,
      severity: 'warning' | 'error' = 'warning',
    ): void => {
      if (problems.length)
        say({
          rule: 'sheet-structure',
          severity,
          message: structureMessage(problems),
          location: problems[0].relations[0] ?? '',
          ...(symbol !== undefined ? { symbol } : {}),
        });
    };
    const provided = (f: StructureFinding): string | undefined =>
      f.why === 'unresolved' && f.names.length === 1 && splitProvide(f.names[0])
        ? f.names[0]
        : undefined;
    // A name declared twice is refused by the sheet's validation, in the same words.
    const twice = (f: StructureFinding): boolean => f.why === 'duplicate';
    for (const f of gate.problems) if (twice(f)) raise([f], undefined, 'error');
    raise(gate.problems.filter((f) => provided(f) === undefined && !twice(f)));
    for (const f of gate.problems) if (provided(f) !== undefined) raise([f], provided(f));
  }

  // One level ----------------------------------------------------------------------------------

  private reportOf(level: CircuitLevel): LevelReport {
    const known = this.levels.get(level.path);
    if (known) return known;
    const { path, place, selectors } = level;
    const at = this.withPassed(level);
    if (this.saysNothingMore(level)) {
      const item = this.passedItem(level) as Item;
      const out = { ...NOT_EVALUATED, at, res: { ...NOT_EVALUATED.res, items: [item] } };
      this.levels.set(path, out);
      return out;
    }
    const warnings: QAWarning[] = [];
    const say: Say = (w, of) => {
      if (!of) return void warnings.push(w);
      if ('reading' in of) {
        const from = this.originOfReading(of.reading);
        return void warnings.push(from ? { ...w, cause: seenFrom(from, path) } : w);
      }
      const from =
        w.rule === 'sheet-undeclared' && w.symbol !== undefined
          ? this.originOfName(of.names, w.symbol)
          : undefined;
      if (!from) return void warnings.push(w);
      // A param of the sheet is defined, whether or not it has a number: what it follows from says
      // why it has none. So does the sheet's own item for what the structure gate withholds and what
      // the parent does not give.
      const cause = seenFrom(from, path);
      if (cause === STRUCTURE || of.names.place.params.some((p) => p.name === w.symbol)) return;
      warnings.push({ ...w, cause });
    };
    const checks = this.findings(level, say, (b) => {
      for (const w of this.reportOf(b).res.warnings) warnings.push(blockWarning(b, w));
    });
    const blocks = place.members.map((m) => this.blockReport(level, m));
    const withheld = this.withheldAt(level);
    const solving = this.on.sheets.get(path);
    const gate = this.on.gates.levels.get(path);
    const calculated = calculatedAt(this.pass, path);
    const pass: SheetResult = {
      values: { ...valuesAt(this.pass, path) },
      sizing: this.sizingOf(level),
      checks,
      warnings,
      ...(place.members.length ? { blocks } : {}),
      ...(withheld.size
        ? { withheld: Object.fromEntries([...withheld].map(([n, o]) => [n, seenFrom(o, path)])) }
        : {}),
      ...this.waitsAt(level, withheld),
      ...(selectors.length ? { selectors: [...selectors] } : {}),
      ...(solving?.unsearched.size ? { unsearched: Object.fromEntries(solving.unsearched) } : {}),
      ...(gate ? { structure: gate.problems } : {}),
      ...(calculated.length ? { calculated } : {}),
      ...this.requiredAt(level),
    };
    const res = this.withReport(level, at, this.withOutcome(level, pass));
    // The numbers of a sized design are read until here, and they are no values of its result.
    const numbers = new Set(place.params.flatMap((p) => (p.isNumber ? [p.name] : [])));
    const values = Object.entries(res.values).filter(([name]) => !numbers.has(name));
    const out = { pass, at, res: { ...res, values: Object.fromEntries(values) } };
    this.levels.set(path, out);
    return out;
  }

  /** What the entries in `required` of a level come to (SheetResult.required). */
  private requiredAt(level: CircuitLevel): Pick<SheetResult, 'required'> {
    const { at, path } = level;
    if (isLine(at) || !at.required) return {};
    const values = valuesAt(this.pass, path);
    const scope = sheetScope(this.pass.of.circuit.tree, level, values);
    const required = Object.entries(at.required).flatMap(([name, right]) => {
      const [a, b] = [name, right].map((x) => evalScalar(x, values, scope, () => {}, name) ?? NaN);
      const difference = a - b;
      return Number.isFinite(difference) ? [{ name, value: a, required: b, difference }] : [];
    });
    return { required };
  }

  /** The sizing of the transistor of a level, with what leaves a quantity from the circuit without a
   *  number (SizingReport.unread). */
  private sizingOf({ path, line }: CircuitLevel): SizingReport | undefined {
    const report = this.pass.sized.get(path)?.report;
    if (report?.given === undefined || line?.states[report.given]) return report;
    const { cell } = this.pass.of.order;
    const read = [...(this.statement(path, report.given)?.cells.values() ?? [])];
    const missing = new Set(read.filter((c) => this.pass.values[c] === undefined));
    const unread = [...cell].flatMap(([id, c]) =>
      !missing.has(c) ? [] : id.startsWith('n:') ? [nodeVoltageName(id.slice(2))] : [id.slice(2)],
    );
    return unread.length ? { ...report, unread } : report;
  }

  /** The sheet or the line of a level with the values that its parent sets. */
  private withPassed({ at, place, path, member }: CircuitLevel): LinedSheet | TransistorLine {
    const params = place.params.map((p) => {
      if (!member?.params || !Object.hasOwn(member.params, p.name)) return p;
      const v = this.value(`p:${path}${p.name}`);
      return v === undefined || v === p.value || solvedRelation(p) ? p : { ...p, value: v };
    });
    if (params.every((p, i) => p === place.params[i])) return at;
    if (isLine(at)) return { ...at, entries: params };
    const sheet: LinedSheet = { ...at, params };
    // Only typed values differ: what is read of the structure of the block is read once for all.
    sameStructure(sheet, at);
    return sheet;
  }

  /** One block or named transistor as the sheet that holds it reports it. */
  private blockReport(parent: CircuitLevel, member: Member): SheetBlockReport {
    const unread = parent.unread.get(member);
    if (unread) return unreadReport(member, unread);
    const level = this.levelAt(`${parent.path}${member.name}${PATH_SEP}`) as CircuitLevel;
    const { name } = member;
    const { title } = level.place;
    const { res } = this.reportOf(level);
    const columns =
      isLine(level.at) && inNamesOfSheet(level.at) ? res.sizing?.passthrough : undefined;
    const provides: Record<string, number> = {};
    for (const k of [...level.place.provides, ...(columns ?? [])])
      if (Number.isFinite(own(res.values, k))) provides[k] = res.values[k];
    return {
      name,
      title,
      ...(res.sizing ? { sizing: res.sizing } : {}),
      provides,
      ...(!isLine(level.at) && level.at.fromFile ? { values: res.values } : {}),
      ...(res.calculated ? { calculated: res.calculated } : {}),
      checks: res.checks,
      ...(res.blocks ? { blocks: res.blocks } : {}),
      ...(res.holdValues ? { holdValues: res.holdValues } : {}),
      ...(res.solve ? { solve: res.solve } : {}),
      ...(res.solved ? { solved: res.solved } : {}),
      ...(res.imposed ? { imposed: res.imposed } : {}),
      ...(res.required ? { required: res.required } : {}),
      ...(res.items ? { items: res.items } : {}),
    };
  }

  /** The own sheet item of a block that its parent leaves without a value (NoValue), by the
   *  withholding rule: an expression that is not read (problemAt); a name that no entry declares is
   *  not defined; items of the parent with no value withhold it; else the value its parent sets gives
   *  no number. Undefined where every value that its parent sets has a number. */
  private passedItem(level: CircuitLevel): Item | undefined {
    const { parent, member } = level;
    const none = this.missingFor(level);
    if (!parent || !none.length) return undefined;
    const sheet: ItemRef =
      isLine(level.at) && inNamesOfSheet(level.at)
        ? { kind: 'device', path: [], name: OWN_DEVICE }
        : { kind: 'sheet', path: [], name: '' };
    const inputs = { inputs: none.map((x) => x.key) };
    for (const { expr } of none) {
      const syntax = problemAt(this.pass.of.circuit.tree, expr, parent.path);
      if (syntax)
        return {
          ...sheet,
          status: 'failed',
          cause: {
            kind: 'cannot-evaluate',
            data: {
              why: 'syntax',
              name: (member as Member).name,
              reason: '',
              ...inputs,
              syntax,
            },
          },
        };
    }
    const sources: Source[] = [];
    const undeclared: string[] = [];
    for (const { expr, values } of none)
      for (const n of namesOf(expr)) {
        if (Number.isFinite(own(values, n))) continue;
        const ref = this.sourceOf(parent, n, values);
        if (ref === 'constant') continue;
        if (ref === undefined) {
          if (!undeclared.includes(n)) undeclared.push(n);
        } else if (!sources.some((x) => same(x, ref))) sources.push(ref);
      }
    if (undeclared.length)
      return {
        ...sheet,
        status: 'failed',
        cause: {
          kind: 'cannot-evaluate',
          data: {
            why: 'not-defined',
            name: undeclared[0],
            reason: '',
            ...inputs,
            ...this.pass.of.circuit.tree.noMeaningIn(undeclared.slice(0, 1), parent.path),
          },
        },
      };
    if (sources.length)
      return {
        ...sheet,
        status: 'withheld',
        on: sources.map((o) => ({ ...o, frame: 'parent', ...inputs }) as WithheldOn),
      };
    const operation = none.reduce<NoNumber | undefined>(
      (found, x) => found ?? noNumberIn(x.expr, x.values),
      undefined,
    );
    return {
      ...sheet,
      status: 'failed',
      cause: {
        kind: 'cannot-evaluate',
        data: {
          why: 'not-finite',
          name: (member as Member).name,
          reason: '',
          ...inputs,
          ...(operation ? { operation } : {}),
        },
      },
    };
  }

  /** The item of `parent` that leaves a name it reads without a value, `constant` for the name of a
   *  constant, or undefined for a name that nothing declares. */
  private sourceOf(
    parent: CircuitLevel,
    name: string,
    values: Readonly<Record<string, number>>,
  ): Source | 'constant' | undefined {
    const from = this.originOfName(parent, name);
    if (from)
      return {
        ...refOf(from, parent),
        ...(seenFrom(from, parent.path) === STRUCTURE ? outsideOrigin(from) : {}),
      };
    const { kind, at } = this.pass.of.circuit.tree.meaning(name, parent.path);
    const block = splitProvide(name)?.[0];
    if (block !== undefined && parent.place.members.some((m) => m.name === block))
      return { kind: 'sheet', path: [block], name: '' };
    const p = kind === 'param' && at.params.find((q) => q.name === name);
    if (p) return { kind: paramKind(p), path: [], name };
    if (kind === 'equation') return { kind: 'value', path: [], name };
    if (kind === 'value' && isConstantName(name) && !Object.hasOwn(values, name)) return 'constant';
    return kind !== 'nothing' && at.line
      ? { kind: 'device', path: [], name: OWN_DEVICE }
      : undefined;
  }

  /** What leaves an expression of `level` without a number: the first name with no value that it reads,
   *  as the item it is, with the record of a device read beyond its table where that is why. A
   *  transistor that its parent gives no number to stays the block it is, because that block waits. */
  private noNumberBy(
    level: CircuitLevel,
    expr: string,
    values: Readonly<Record<string, number>>,
  ): { by?: ItemRef; outside?: OutsideTable } {
    for (const n of namesOf(expr)) {
      const by = Number.isFinite(own(values, n)) ? undefined : this.sourceOf(level, n, values);
      if (by === undefined || by === 'constant') continue;
      const { path } = by;
      const at = this.levelAt(level.path + path.map((b) => b + PATH_SEP).join(''));
      const report =
        at && (by.kind === 'device' || path.length)
          ? this.pass.sized.get(at.path)?.report
          : undefined;
      if (!at || !report || report.ok || this.saysNothingMore(at)) return { by };
      const [outside] = report.outside ?? [];
      return {
        by: { kind: 'device', path, name: OWN_DEVICE },
        ...(outside ? { outside } : {}),
      };
    }
    return {};
  }

  /**
   * One level's calculation with how the searches of its own params ended: each failure about one of
   * them raised as an error, in the order the solve met them, the last of them the solve outcome,
   * and the range of each param searched (withRanges).
   */
  private withOutcome(level: CircuitLevel, res: SheetResult): SheetResult {
    const { path } = level;
    const { unfound: all, failed: failures, sheets, untried, oneOf = [] } = this.on;
    const failed = failures.filter((f) => f.path === path);
    const passed = this.passedItem(level);
    const solving = sheets.get(path);
    const unfound = new Map(
      level.place.params.flatMap((p) => {
        const from = all.get(`${path}${p.name}`);
        return from ? [[p.name, from] as const] : [];
      }),
    );
    let out = res;
    if (failed.length) {
      for (const f of failed) out = failedWith(out, f.failure, f.from);
      // The findings that follow from the params not found come after the failures they follow from,
      // so the solve's own message is the first error a reader meets.
      const causes = new Set([...unfound.values()].map((o) => seenFrom(o, path)));
      const follows = (w: QAWarning): boolean => w.cause !== undefined && causes.has(w.cause);
      out = {
        ...out,
        solve: failed[failed.length - 1].failure,
        warnings: [...out.warnings.filter((w) => !follows(w)), ...out.warnings.filter(follows)],
      };
    } else if (
      solving &&
      (solving.unknowns.length || solving.calculated.length) &&
      solving.calculated.every((c) => own(res.values, c.p.name) !== undefined) &&
      // A param that waits on something that another sheet did not find did not settle.
      (!failures.length || solving.unknowns.every((u) => !unfound.has(u.p.name)))
    )
      out = { ...out, solve: { kind: 'settled' } };
    const outside = this.outsideRange(level, res);
    // The sheet around a block types such a value, or gives it, so nothing was found here.
    const isPassed = ({ ref }: OutsideRange): boolean =>
      !!level.member && passedTo(level.member, ref.name) !== undefined;
    const items = [
      ...(passed ? [passed] : []),
      ...outside.flatMap((o): Item[] =>
        isPassed(o) ? [] : [{ ...o.ref, status: 'failed', cause: o.cause }],
      ),
      ...(failed.length
        ? searchItems(failed, new Map([...unfound].map(([n, o]) => [n, refOf(o, level)])))
        : []),
      ...searchItems(
        oneOf.filter((f) => f.path === path),
        new Map(),
      ),
    ];
    if (items.length) out = { ...out, items };
    if (solving) {
      out = withRanges(out, path, solving, (u) => this.othersOf(path, u));
      out = this.withOtherValues(out, level, solving);
    }
    if (!path && !oneOf.length && untried?.length && untried.every((name) => !all.has(name)))
      out = { ...out, warnings: [...out.warnings, untriedNote(untried)] };
    const typed = outside.filter(isPassed).map(({ ref, cause }): QAWarning => {
      const message = textOf(cause, ref).body.map(lineText).join(' ');
      return { rule: 'sheet-range', severity: 'warning', message, location: ref.name };
    });
    return typed.length ? { ...out, warnings: [...out.warnings, ...typed] } : out;
  }

  /** The other values of a param at which its relation holds, with what they meet (SolveRange.others). */
  private othersOf(path: string, { p, lhs, rhs }: Solved): OtherValues {
    const others = this.on.others.get(path + p.name);
    if (!others?.length) return {};
    const target = lawBehind(this.pass.of.circuit, path, p.name) ?? ([lhs, rhs] as const);
    return { others: [...others], target };
  }

  /** The result with a note for each param of the sheet that has other values (SolveRange.others). */
  private withOtherValues(
    res: SheetResult,
    { path }: CircuitLevel,
    { unknowns }: Solving,
  ): SheetResult {
    const notes = unknowns.flatMap((u): QAWarning[] => {
      const { p, range } = u;
      if (own(res.values, p.name) === undefined) return [];
      // Only a value at the top of a sheet file has a row to say it in.
      const isApart = !!path || !this.pass.of.circuit.tree.isFromFile;
      const lines = otherValueLines({ ...range, ...this.othersOf(path, u) }, p.unit, isApart);
      if (!lines.length) return [];
      const message = lines.map(lineText).join(' ');
      return [{ rule: 'sheet-other-value', severity: 'info', message, location: p.name }];
    });
    return notes.length ? { ...res, warnings: [...res.warnings, ...notes] } : res;
  }

  /** Each choice of a sheet file that is found outside the values that the designer accepts for it
   *  (SheetVar.range), or that the typed values keep out of them although no value was found. At another
   *  condition, the sizes stay and a node voltage or a gm/ID moves, so the range says nothing there. And
   *  a transistor without a size, where the typed values would give it a negative current. */
  private outsideRange(level: CircuitLevel, res: SheetResult): OutsideRange[] {
    const { at, path, place } = level;
    const { circuit, held } = this.pass.of;
    const { at: top } = circuit.top;
    if (isLine(top) || !top.fromFile || top.sized) return [];
    if (isLine(at))
      return this.isSized(level)
        ? []
        : (this.negativeCurrent(path, top) ?? this.negativeDrain(path, top));
    const { imposed = {} } = held;
    // The structure says what the file leaves open, also where a line gives the value.
    const stated = asStated(circuit.tree.levels.get(path)?.at as LinedSheet);
    const open = new Set(stated.params.flatMap((p) => (p.open ? [p.name] : [])));
    const choices = place.params.flatMap((p): OutsideRange[] => {
      const { name, unit, range } = p;
      if (!range || !open.has(name) || own(imposed, path + name) !== undefined) return [];
      // A search ends beside its root, and a value at an end of the range is inside. A value that others
      // leave has their rounding.
      const rounding = this.roundingOf(unit);
      const missed = (x: number): 'min' | 'max' | undefined => endMissed(range, x, rounding);
      const value = own(res.values, name);
      if (value !== undefined && !missed(value)) return [];
      const [least, most] = this.bounds.of(`p:${path}${name}`);
      const proved = missed(least) === 'max' ? least : missed(most) === 'min' ? most : undefined;
      const x = value ?? proved;
      const end = x === undefined ? undefined : missed(x);
      if (!end) return [];
      const limit = range[end] as number;
      const law = lawBehind(circuit, path, name);
      const ref: ItemRef = { kind: paramKind(p), path: [], name };
      const data = { value, unit, end, limit, law, proved };
      return [{ ref, cause: { kind: 'outside-range', data } }];
    });
    // A line that the reader left out can say that a current flows both ways.
    return path === '' && !top.leftOut ? [...choices, ...this.beyondWiring()] : choices;
  }

  /** How far off a value of this unit can be that a sum of others leaves. */
  private roundingOf(unit: string | undefined): number {
    if (unit === 'V') return VOLTAGE_ROUNDING;
    return unit === 'A' ? CURRENT_ROUNDING * this.largestCurrent : 0;
  }

  /** The largest current of the circuit [A]. */
  private get largestCurrent(): number {
    const { order } = this.pass.of;
    return (this.ownLargest ??= [...order.cell.keys()].reduce((most, id) => {
      const { kind, name } = partsOf(id);
      const isCurrent = kind === 'component' || (kind === 'device' && name === 'id');
      const size = isCurrent ? Math.abs(this.value(id) ?? 0) : 0;
      return size > most && Number.isFinite(size) ? size : most;
    }, 0));
  }
  private ownLargest?: number;

  /** That the typed values contradict each other, on the transistor that would need a negative current. A
   *  line that the reader left out can say that its current flows both ways. */
  private negativeCurrent(path: string, { leftOut }: LinedSheet): OutsideRange[] | undefined {
    const { contradiction: found } = leftOut ? {} : this.bounds;
    if (found?.path !== path) return undefined;
    const { most: proved, typed } = found;
    const ref: ItemRef = { kind: 'device', path: [], name: OWN_DEVICE };
    const data = { unit: 'A', end: 'min', limit: 0, proved, typed } as const;
    return [{ ref, cause: { kind: 'outside-range', data } }];
  }

  /** The same for a transistor between two typed voltages that would give it a negative V_DS. A node whose
   *  voltage follows from other values is compared with its wiring (beyondWiring). */
  private negativeDrain(path: string, { leftOut }: LinedSheet): OutsideRange[] {
    const { tree } = this.pass.of.circuit;
    const ends = tree.endsOf(`d:${path}vds`);
    const [high, low] = (ends ?? []).map((w) => this.voltageOf(w));
    if (!ends?.every((w) => this.isTyped(w)) || high === undefined || low === undefined) return [];
    const volts = high - low;
    if (volts >= -VOLTAGE_ROUNDING || leftOut || !(this.bounds.of(`d:${path}id`)[0] > 0)) return [];
    const margin = this.on.marginBetween?.(this.pass, [ends[0]], [ends[1]]);
    if (!margin || margin.open) return [];
    const { node } = namesAt(tree.levels.get(path)!.parent ?? tree.top);
    const typed = ends.flatMap((w, i) =>
      w === GROUND ? [] : [{ name: `V(${node(w)})`, value: [high, low][i], unit: 'V' }],
    );
    const ref: ItemRef = { kind: 'device', path: [], name: OWN_DEVICE };
    const data = { unit: 'V', end: 'min', limit: 0, proved: volts, typed } as const;
    return [{ ref, cause: { kind: 'outside-range', data } }];
  }

  /** That the voltage of a node follows from other values and lies where the circuit cannot take it, for the
   *  node that is the furthest out (nodesBeyond). */
  private beyondWiring(): OutsideRange[] {
    const { order, circuit } = this.pass.of;
    const flat = flatCircuit(circuit.tree.levels.values());
    const currentOf = (e: FlatElement): number | undefined => this.value(componentId(e));
    /** Without the current of a source that the error of the tables can turn round. */
    const knownCurrentOf = (e: FlatElement): number | undefined => {
      const margin = this.on.marginOfDirection?.(this.pass, e);
      return margin && !margin.open ? currentOf(e) : undefined;
    };
    const wires = [...order.cell.keys()].flatMap((id) =>
      id.startsWith('n:') ? [id.slice(2)] : [],
    );
    const known = new Map(
      [GROUND, ...wires].flatMap((w) => {
        const volts = this.voltageOf(w);
        return volts === undefined ? [] : [[w, volts] as const];
      }),
    );
    if (!nodesBeyond(flat, currentOf, known).length) return [];
    const beyond = nodesBeyond(flat, knownCurrentOf, known);
    for (const { wire, volts, side, limit, least, most } of beyond) {
      const isHigh = side === 'above';
      const [high, low] = isHigh ? [limit.by, [wire]] : [[wire], limit.by];
      const margin = this.on.marginBetween?.(this.pass, high, low);
      if (!margin) continue;
      const { open, source } = margin;
      if (open && (open.error === undefined || open.gap)) continue;
      const { from, isLower, takes } = this.voltageFrom('', wire);
      const node: NodeBeyond = {
        node: namesAt(circuit.tree.top).node(wire),
        volts,
        ...(least ? { least: least.volts } : {}),
        ...(most ? { most: most.volts } : {}),
        from,
        ...(takes.length && isLower !== isHigh ? { takes } : {}),
        ...(source && !open ? { source } : {}),
      };
      const said =
        open?.error === undefined
          ? { proved: volts }
          : { tableError: { error: open.error, ...(open.source ? { source: open.source } : {}) } };
      const end = isHigh ? 'max' : 'min';
      const ref: ItemRef = { kind: 'value', path: [], name: nodeVoltageName(node.node) };
      const data = { unit: 'V', end, limit: limit.volts, node, ...said } as const;
      return [{ ref, cause: { kind: 'outside-range', data } }];
    }
    return [];
  }

  private voltageOf(wire: string): number | undefined {
    return wire === GROUND ? 0 : this.value(nodeId(wire));
  }

  /** Whether the sheet types the voltage of a node, so that an ideal voltage source holds it. */
  private isTyped(wire: string): boolean {
    const { levels } = flatCircuit(this.pass.of.circuit.tree.levels.values());
    return wire === GROUND || levels.some((l) => l.wire === wire);
  }

  /** What the typed values of the sheet file and Kirchhoff's current law alone say about its values. They are
   *  the values of this sheet as its file states it, without the searches. The tree can come from another sheet
   *  with other values (sameStructure). */
  private get bounds(): Bounds {
    const { at } = this.pass.of.circuit.top;
    const rounding = CURRENT_ROUNDING * this.largestCurrent;
    return (this.ownBounds ??= boundsOf(asStated(at as LinedSheet), rounding));
  }
  private ownBounds?: Bounds;

  /** A level's result with its held expressions, its items, its verdict and the values that the engine
   *  found in it. Each param that the run imposes at a given value is named on it, because its relation
   *  was not read. */
  private withReport(
    level: CircuitLevel,
    at: LinedSheet | TransistorLine,
    calculated: SheetResult,
  ): SheetResult {
    const { path, place } = level;
    const { imposed } = this.pass.of.held;
    const pairs = new Map(
      place.params.flatMap((p) => {
        const pair = this.on.pairs.get(`${path}${p.name}`);
        return pair ? [[p.name, pair] as const] : [];
      }),
    );
    const res = withSettledInSet(
      withItems(at, this.withHeld(level, calculated), {
        tree: this.pass.of.circuit.tree,
        path,
        origins: this.withheldAt(level),
        ...(isLine(at) && inNamesOfSheet(at)
          ? { stated: (expr: string) => statedAt(this.pass, path, expr) }
          : {}),
      }),
      this.on.sheets.get(path)?.together,
      pairs,
    );
    const found = place.params.filter(engineSolved).map((p) => p.name);
    const values = found.filter((name) => Number.isFinite(res.values[name]));
    const solved = Object.fromEntries(values.map((name) => [name, res.values[name]]));
    const out = values.length ? { ...res, solved } : res;
    const held = found.filter((name) => imposed && Object.hasOwn(imposed, `${path}${name}`));
    return held.length ? withImposedMarks(at, { ...out, imposed: held }, held) : out;
  }

  /** The finished run with each of a sheet's `hold` expressions evaluated against it (see
   *  SheetResult.holdValues). One that does not evaluate fails the run, because a corner check would
   *  have nothing to hold it at. So does a current balance (a hold that reads a device's current, see
   *  balancedBy) that is not zero here. Held at whatever it read, it would carry an offset between
   *  the two currents to every condition the design is asked about, and the declaration that the
   *  two are one current would be false at the very point it was made. */
  private withHeld(level: CircuitLevel, res: SheetResult): SheetResult {
    const params = level.place.params.filter(holds);
    if (params.length === 0) return res;
    const values: Record<string, number> = {};
    let out = res;
    for (const p of params) {
      const { value, cause } = this.heldAt(level, p, res);
      if (value !== undefined && !cause) values[p.name] = value;
      if (!cause) continue;
      const failed = failedWith(out, solveFailureOf(cause));
      out = {
        ...failed,
        items: [
          ...(failed.items ?? []),
          { kind: 'search', path: [], name: p.name, status: 'failed', cause },
        ],
      };
    }
    return { ...out, holdValues: values };
  }

  /** What one `hold` expression reads at this run, or why it cannot be held (withHeld). Neither where
   *  it reads a value that something else leaves without a number: it waits on that, and the item of
   *  what it waits on is the finding. */
  private heldAt(
    level: CircuitLevel,
    p: SheetVar & { hold: string },
    res?: SheetResult,
  ): { value?: number; cause?: Cause } {
    const values = valuesAt(this.pass, level.path);
    const v = evalFinite(
      p.hold,
      values,
      sheetScope(this.pass.of.circuit.tree, level, values),
      NO_WARN,
      `hold ${p.name}`,
    );
    if (v === undefined) {
      const from = res && this.originOfNames(level, p.hold);
      if (from && this.isNotFound(from)) return {};
      // No number where the design is sized: not a false statement, but one that cannot be read,
      // and what the engine found giving none.
      return {
        cause: {
          kind: 'cannot-evaluate',
          data: {
            why: 'not-finite',
            name: p.name,
            reason: '',
            hold: { path: [], param: p.name, statement: p.hold },
            ...(res ? this.noNumberBy(level, p.hold, values) : {}),
          },
        },
      };
    }
    const tol = BALANCE_TOL_REL * Math.abs(values[p.name] ?? p.value);
    if (!isLine(level.at) && balancedBy(level.at, p).length && !(Math.abs(v) <= tol))
      return {
        value: v,
        cause: {
          kind: 'statement-false',
          data: {
            path: [],
            param: p.name,
            statement: p.hold,
            balance: { reads: v, tolerance: tol },
          },
        },
      };
    return { value: v };
  }

  /** Whether an origin is a param that was not found, or a block that is not evaluated at all: no
   *  number of the run changes it. */
  private isNotFound({ level, name }: Origin): boolean {
    return name === STRUCTURE ? !this.pass.of.circuit.levels.has(level) : name !== OWN_DEVICE;
  }

  // The wiring ---------------------------------------------------------------------------------

  /**
   * The top result `res` of a settled circuit with the wiring of every block read, once: the point
   * and the held levels of the block where its parent's walk reads them, and the selector check of a
   * block that states no wiring. The innermost comes first, so each check counts what its own blocks
   * found. Where the circuit's point is not `sized`, nothing is walked or checked, and each block
   * that would have run its own check reports that it was not evaluated (see unwalkedReport). A
   * block's findings are attributed to its path and follow the circuit's own warnings. Each one also
   * fails an item of the block, which every block above it lists. `keepPoint` keeps the full
   * operating point of each sized transistor (SheetBlockReport.point).
   */
  withWiring(res: SheetResult, sized: boolean, settings: Settings, keepPoint = false): SheetResult {
    const { top } = this.pass.of.circuit;
    const own = (r: SheetResult): SheetResult =>
      sized ? withWiring(this.pass, top, r, settings) : withoutWiring(this.pass.of, top, r);
    if (!res.blocks?.length) return own(res);
    const extra: QAWarning[] = [];
    const visit = (
      above: CircuitLevel | undefined,
      reports: readonly SheetBlockReport[],
      path: readonly string[],
    ): SheetBlockReport[] =>
      reports.map((report, i) => {
        const here = [...path, report.name];
        const level = above?.below.find((b) => b.member === above.place.members[i]);
        const below = report.blocks ? visit(level, report.blocks, here) : undefined;
        let out: SheetBlockReport = below ? { ...report, blocks: below } : report;
        /** The findings this block's own wiring check raised. */
        let found: readonly QAWarning[] = [];
        const at = level && this.reportOf(level);
        if (keepPoint && at && out.sizing?.ok)
          out = { ...out, point: operatingPointOf(at.res.values, out.sizing) };
        // The report the check would have written, saying it did not run: none where the parent's
        // walk covers the block, or where the block is read only for its device point.
        if (level && !sized) out = withoutWiring(this.pass.of, level, out);
        else if (at && level) {
          const walked = withWiring(
            this.pass,
            level,
            { ...at.res, ...(out.blocks ? { blocks: out.blocks } : {}), warnings: [] },
            settings,
          );
          for (const w of walked.warnings) extra.push(prefixBlockPath(here, w));
          found = walked.warnings;
          out = {
            ...out,
            ...(walked.nodes ? { nodes: walked.nodes } : {}),
            ...(walked.wiringValues ? { wiringValues: walked.wiringValues } : {}),
          };
        }
        // The block's items: its own, with what its wiring check found, and each block below it as
        // that block now reads.
        if (out.items && (below || found.length))
          out = {
            ...out,
            items: resolveWithheld(
              withFindings(
                [
                  ...out.items.filter((i) => i.path.length === 0),
                  ...(out.blocks ?? []).flatMap((b) => under(b.name, b.items ?? [])),
                ],
                found,
                at?.at,
                'evaluation',
              ),
              here.join(PATH_SEP) + PATH_SEP,
            ),
          };
        return out;
      });
    const blocks = visit(this.levelAt(''), res.blocks, []);
    return own({ ...res, blocks, warnings: [...res.warnings, ...extra] });
  }
}

const NOT_EVALUATED: LevelReport = {
  pass: { values: {}, checks: [], warnings: [] },
  res: { values: {}, checks: [], warnings: [] },
  at: { title: '', params: [], equations: [], checks: [], transistors: [], blocks: [] },
};

/** `rec[key]` where `rec` holds `key` itself, never what a plain object inherits. */
const own = (rec: Readonly<Record<string, number>>, key: string): number | undefined =>
  Object.hasOwn(rec, key) ? rec[key] : undefined;

const same = (a: ItemRef, b: ItemRef): boolean =>
  a.kind === b.kind && a.name === b.name && a.path.join(PATH_SEP) === b.path.join(PATH_SEP);

/** The item of a level that an origin is: the param, the transistor or the sheet itself, or the sheet
 *  of the block below that it lies in. */
function refOf(from: Origin, { path, place }: CircuitLevel): ItemRef {
  const cause = seenFrom(from, path);
  if (cause === STRUCTURE) return { kind: 'sheet', path: [], name: '' };
  if (from.level !== path) return { kind: 'sheet', path: cause.split(PATH_SEP), name: '' };
  if (cause === OWN_DEVICE) return { kind: 'device', path: [], name: OWN_DEVICE };
  const p = place.params.find((q) => q.name === cause);
  return { kind: p ? paramKind(p) : 'search', path: [], name: cause };
}

/** A block's warning as its parent lists it (prefixBlockWarning). One that follows from the block's own
 *  sheet, or from a param of it that was not found, follows, in the parent's terms, from the block. */
function blockWarning({ member, place }: CircuitLevel, w: QAWarning): QAWarning {
  const { name } = member as Member;
  const part = partWord(member as Member);
  if (
    w.cause === undefined ||
    (w.cause !== STRUCTURE && !place.params.some((p) => p.name === w.cause))
  )
    return prefixBlockWarning(name, w, part);
  return { ...prefixBlockWarning(name, { ...w, cause: undefined }, part), cause: name };
}

// ---------------------------------------------------------------------------------------------
// Parts of a report
// ---------------------------------------------------------------------------------------------

/** What the result says of each selector whose value a table gives or whose tables disagree: a
 *  note naming the selector, the table and the sign, and an error for a conflict, on the netlist
 *  check's terms so the selector's item carries it. */
function selectorWarnings(selectors: readonly SelectorSource[]): QAWarning[] {
  return selectors.flatMap((s): QAWarning[] => {
    if (s.from === 'table')
      return [
        { rule: 'sheet-selector', severity: 'info', message: selectorText(s), location: s.name },
      ];
    // The typed value stands because a table its devices read records no direction: said, so a
    // device the typed sign puts past its table points back to it.
    if (s.from === 'declared' && s.devices.some((d) => d.sign === undefined))
      return [
        { rule: 'sheet-selector', severity: 'warning', message: selectorText(s), location: s.name },
      ];
    if (s.from === 'conflict')
      return [
        {
          rule: 'sheet-nodes',
          severity: 'error',
          message:
            `param "${s.name}" is an axis-sign selector, and the devices that read it are sized on ` +
            `tables whose vgs axes run opposite ways: ${s.devices
              .filter((d) => d.sign !== undefined)
              .map(
                (d) =>
                  `${deviceName(d.device)} on table ${d.table} (${signText(d.sign as number)})`,
              )
              .join(', ')} — size them on tables of one convention, or give each its own selector`,
          location: 'nodes',
          about: {
            kind: 'netlist',
            problem: 'selector',
            devices: s.devices.map((d) => d.device),
            param: s.name,
            tables: s.devices.flatMap((d) =>
              d.sign === undefined ? [] : [{ device: d.device, table: d.table, sign: d.sign }],
            ),
          },
        },
      ];
    return [];
  });
}

/** The report of a block that is not evaluated: one item, its own sheet item, failed as not read. A
 *  reference carries the sheet it names, so the block's own list and its parent's give one
 *  sentence. */
function unreadReport(
  block: Member,
  { message, device, notParams }: UnreadBlock,
): SheetBlockReport {
  const at = belowOf(block);
  /** The sheet the block refers to, where no sheet answers. */
  const ref = isLine(block) || at ? undefined : block.ref;
  const where = block.name;
  return {
    name: where,
    title: at ? placeOf(at).title : (ref ?? ''),
    provides: {},
    checks: [],
    items: [
      {
        kind: 'sheet',
        path: [],
        name: '',
        status: 'failed',
        cause: {
          kind: 'not-read',
          data:
            ref !== undefined
              ? {
                  why: 'reference',
                  where,
                  message,
                  field: { name: 'ref', value: ref, problem: 'no-sheet' },
                }
              : {
                  why: 'field',
                  where,
                  message,
                  entry: 'block',
                  ...(device ? { device } : {}),
                  ...(notParams
                    ? { field: { name: 'params', key: notParams[0], problem: 'unknown-name' } }
                    : {}),
                },
        },
      },
    ],
  };
}

/** Every quantity a device's table gives at its point, base and derived, in the namespace's order. */
const POINT_KEYS: readonly string[] = [
  ...new Set([...BASE_QUANTITIES.map((q) => q.key), ...DERIVED_QUANTITIES.map((q) => q.key)]),
];

/**
 * A sized device's full operating point, read from the values of the evaluation that sized it:
 * every namespace quantity, base and derived, and every pass-through column the sizing read (see
 * SizingReport.passthrough), that has a finite value. The quantities are the ones the sizing
 * gives, so the point is exactly what the sheet's equations read.
 */
export function operatingPointOf(
  values: Readonly<Record<string, number>>,
  sizing: Pick<SizingReport, 'passthrough'>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of [...POINT_KEYS, ...(sizing.passthrough ?? [])]) {
    const v = values[k];
    if (v !== undefined && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

/** What in a sheet's own math reads the table's temperature scalars, `T` and `UT` (see
 *  metaScalars), each as a message names it. None where the sheet shadows both with a name of its
 *  own. */
function temperatureReaders(tree: SheetTree, path: string): string[] {
  let byPath = TEMPERATURE_READERS.get(tree);
  if (!byPath) TEMPERATURE_READERS.set(tree, (byPath = new Map()));
  let out = byPath.get(path);
  if (!out) {
    const sheet = tree.levels.get(path) as Level;
    out = readersOf(
      tree,
      sheet,
      ({ kind, name, at }) => kind === 'value' && at === sheet && (name === 'T' || name === 'UT'),
    );
    byPath.set(path, out);
  }
  return out;
}

/** temperatureReaders, by tree: a search reads one tree at every probe. */
const TEMPERATURE_READERS = new WeakMap<SheetTree, Map<string, string[]>>();

/** A result whose solve failed. Its finding names the first param the failure is about, unless
 *  no search ran because the statements could not be solved as written, and carries the block the
 *  failure traces back to, where it has one, as its cause. */
function failedWith(res: SheetResult, failure: SolveFailure, cause?: string): SheetResult {
  return {
    ...res,
    solve: failure,
    warnings: [
      ...res.warnings,
      {
        rule: 'sheet-solve',
        severity: 'error',
        message: failure.message,
        ...(failure.kind === 'not-settled' && failure.why === 'malformed'
          ? {}
          : { location: failedParams(failure)[0] }),
        ...(cause !== undefined ? { cause } : {}),
      },
    ],
  };
}

/** The evaluation with its item list and the verdict the list gives (SheetResult.items). */
export const withItems = (
  sheet: LinedSheet | TransistorLine,
  res: SheetResult,
  place: SheetPlace,
  assumed: readonly string[] = [],
): SheetResult => {
  const items = withFindings(itemsOf(sheet, res, place), res.warnings, sheet, 'evaluation');
  // A design that rests on a level the sheet marks as assumed is not determined by its sheet: each
  // assumed value says so, by its path.
  for (const a of assumed) {
    const parts = a.split(PATH_SEP);
    const ref = { kind: 'value' as const, path: parts.slice(0, -1), name: parts[parts.length - 1] };
    const at = items.findIndex(
      (i) =>
        i.kind === 'value' &&
        i.name === ref.name &&
        i.path.join(PATH_SEP) === ref.path.join(PATH_SEP),
    );
    const failed: Item = {
      ...ref,
      status: 'failed',
      cause: {
        kind: 'not-determined',
        data: { why: 'assumed-level', names: [a], message: assumedLevelRefusal(assumed) },
      },
    };
    if (at < 0) items.push(failed);
    else if (items[at].status === 'ok') items[at] = failed;
  }
  const resolved = resolveWithheld(items, place.path);
  return {
    ...res,
    checks: withReasons(res.checks, resolved),
    items: resolved,
    ...runVerdict(sheet, resolved),
  };
};

/** The items of a run with each value to find that it imposed at a given one marked so: the value it
 *  was held at, and the relation that was not checked there, where the sheet writes one; and the
 *  verdict they give. */
function withImposedMarks(
  at: LinedSheet | TransistorLine,
  res: SheetResult,
  held: readonly string[],
): SheetResult {
  if (!res.items) return res;
  const items = res.items.map((i): Item => {
    const p = placeOf(at).params.find((q) => q.name === i.name);
    if (!p || i.kind !== paramKind(p) || i.path.length || !held.includes(i.name)) return i;
    if (i.status !== 'ok') return i;
    const said = solvedRelation(p);
    return {
      kind: i.kind,
      path: i.path,
      name: i.name,
      status: 'ok',
      attributes: {
        kind: 'imposed',
        value: res.values[i.name],
        ...(p.unit !== undefined ? { unit: p.unit } : {}),
        ...(said ? { relation: { lhs: said.lhs, rhs: said.rhs, field: said.field } } : {}),
      },
    };
  });
  return { ...res, items, ...runVerdict(at, items) };
}

/**
 * How far from zero a current balance may read where the design is sized, as a fraction of its
 * param's own magnitude. The balance is zero by construction — the device was sized to carry the
 * current the param sets — so what is left is rounding, some ten orders below this; anything
 * larger is a hold that does not balance what it names.
 */
const BALANCE_TOL_REL = 1e-6;

/** How far off a current can be that a balance of other currents leaves, as a fraction of the largest
 *  current. For example, 30, 10 and 20 µA at one node leave −3.4e-21 A for the fourth current. */
const CURRENT_ROUNDING = 1e-9;

type OtherValues = Pick<SolveRange, 'others' | 'target'>;

/** A sheet's result with the range each of its searched params may be searched in (SheetResult.ranges),
 *  and a `sheet-range` note for each that is a wire's level, saying where its range came from, and
 *  where it landed if that is outside its author's range. None for one that is refused, whose range
 *  lies outside the wiring's and whose error says so. The ranges of a block are its author's (see
 *  searchRangeOf). So a block notes only the range of a param that states none, which is never used
 *  silently. A param that its relation gives was searched nowhere: it is noted only where it lies
 *  outside its author's range. */
function withRanges(
  res: SheetResult,
  path: string,
  solving: Solving,
  othersOf: (u: Solved) => OtherValues,
): SheetResult {
  const { unknowns, outside: refused, calculated } = solving;
  const top = path === '';
  const note = (s: Solved, message = s.range.note): QAWarning => ({
    rule: 'sheet-range',
    severity: 'info',
    message,
    location: s.p.name,
  });
  /** What a note says of a value outside the range that the author typed for its search. */
  const beyond = (s: Solved): string | undefined => {
    const x = own(res.values, s.p.name);
    const author = s.range.author;
    if (!author || x === undefined || (x >= author[0] && x <= author[1])) return undefined;
    return `${valueText(s, x)}, outside the author's range ${spanOf(s, ...author)}`;
  };
  const settled = res.solve?.kind === 'settled';
  const ranges = unknowns.map((u): SolveRange => {
    const isFound = own(res.values, u.p.name) !== undefined;
    const range = isFound ? { ...u.range, ...othersOf(u) } : u.range;
    const landed = top && settled && u.range.from === 'wiring' ? beyond(u) : undefined;
    return landed === undefined
      ? range
      : {
          ...range,
          outside: res.values[u.p.name],
          // The choice of a sheet file has a range that it must keep, and a warning says so.
          note: u.p.range
            ? u.range.note
            : `${u.range.note} — it landed at ${landed}: min/max pick which root is meant where there ` +
              `are several, and do not bound the answer`,
        };
  });
  const notes = [
    ...unknowns.flatMap((u, i) => {
      // The sheet doesn't write a value for a node that the circuit leaves open.
      const isNode = nodeOfName(u.p.name) !== undefined;
      const said = top ? ranges[i].wires && !isNode : !u.range.author;
      return said && !refused.includes(u) ? [note(u, ranges[i].note)] : [];
    }),
    ...calculated.flatMap((c) => {
      const at = c.p.range ? undefined : beyond(c);
      return at === undefined ? [] : [note(c, `${c.what} is ${at}`)];
    }),
  ];
  return {
    ...res,
    ...(top && ranges.length ? { ranges } : {}),
    ...(notes.length ? { warnings: [...res.warnings, ...notes] } : {}),
  };
}

/** Each search item of the node's own that was found in a set of several, marked with how: settled
 *  in a set by repetition, or found in a pair by a search inside a search. */
function withSettledInSet(
  res: SheetResult,
  together: ReadonlySet<string> | undefined,
  nested: ReadonlyMap<string, PairNames> | undefined,
): SheetResult {
  if ((!together?.size && !nested?.size) || !res.items) return res;
  return {
    ...res,
    items: res.items.map((i) => {
      if (
        i.kind !== 'search' ||
        i.path.length !== 0 ||
        i.status !== 'ok' ||
        i.attributes?.kind !== 'search'
      )
        return i;
      const pair = nested?.get(i.name);
      if (pair) return { ...i, attributes: { ...i.attributes, nested: pair } };
      return together?.has(i.name)
        ? { ...i, attributes: { ...i.attributes, settledInSet: true } }
        : i;
    }),
  };
}
