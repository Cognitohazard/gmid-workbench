// The structure gate: before a sheet is evaluated, the graph of its circuit (graph.ts) must show that
// its statements determine one design. Every unknown is determined by exactly one
// relation or found by one search, no relation is left over, nothing defines itself, and every
// name resolves. What a problem touches, and everything that reads it, is withheld from the
// evaluation; the rest is evaluated as usual. Pure and table-free: it reads one report.

import { nodeOfName } from '../expr';
import type { NetlistAbout } from '../types';
import type { StatementPlace } from './relations';
import {
  givenBy,
  reach,
  readersIn,
  relationsOf,
  restsOn,
  type CircuitGraph,
  type StructureRelation,
} from './graph';
import { partsOf, type NoMeanings } from './meaning';
import { PATH_SEP, parses, type CurrentPath } from './types';

/** The cause a name the structure gate withholds carries (SheetResult.withheld): the sheet's own
 *  item, which fails with the problems. No param, block or device has this name. */
export const STRUCTURE = '';

/** Which way a sheet's statements fail to determine one design:
 *  - `under`: a solved param nothing determines: no relation is left to pin it;
 *  - `cycle`: values that define each other, which no forward evaluation computes;
 *  - `unresolved`: a name that nothing on the sheet, its device's table or the constants define;
 *  - `duplicate`: a name that more than one param or equation of the level has, so no one value is
 *    the value of that name;
 *  - `file`: something that a sheet file states and that its lines leave out (LinedSheet.leftOut), or a
 *    statement of it with an expression that is not read (Undefined.wrong);
 *  - `no-current`: a statement about a transistor that only a current gives, such as its gm, where the circuit
 *    gives it none (Undefined.needsCurrent);
 *  - `left`: statements that a sheet file still needs (countStatements);
 *  - `many`: statements of a sheet file of which one is too many (countStatements);
 *  - `one-way`: a node of a sheet file whose currents all arrive, or all leave (NodeRule `stuck`);
 *  - `one-terminal`: a node that only one terminal names, so its voltage is not one to set;
 *  - `pick`: values to find that the requirements and the goal of a sheet file have to pick. */
export type StructureWhy =
  | 'under'
  | 'cycle'
  | 'unresolved'
  | 'duplicate'
  | 'file'
  | 'no-current'
  | 'left'
  | 'many'
  | 'one-way'
  | 'one-terminal'
  | 'pick';

/** One problem the gate found, at the level it is about. Names are as the level reads them. */
export interface StructureFinding {
  readonly why: StructureWhy;
  /** The unknowns the problem is about: the params nothing determines, the values on the loop, or the
   *  name that does not resolve. */
  readonly names: readonly string[];
  /** The statements involved, by the name they are about: a solved param's relation by the
   *  param, an equation by its name, a device's given by the quantity it gives. */
  readonly relations: readonly string[];
  /** For a name that does not resolve at a level that sizes a device: a column of a table other
   *  than the one evaluated could define it. */
  readonly column?: true;
  /** For a name of a sheet file that reads a node or a part and that does not resolve: why, by the name. */
  readonly noMeaning?: NoMeanings;
  /** For a name declared more than once: the 1-based position of each declaration in the level's
   *  params list, and in its equations list. */
  readonly places?: readonly number[];
  readonly equationPlaces?: readonly number[];
  /** For a sheet file, the places of the statements in it: those that are missing, or those of which one
   *  has to go, with the one to clear first at the start. */
  readonly statements?: readonly StatementPlace[];
  /** For the voltage of a node behind switches that are off (TransistorLine.off): these switches, each by its path,
   *  with its on-resistance where its table gives one. */
  readonly off?: readonly { readonly device: string; readonly ohms?: number }[];
  /** For values to pick: whether each is a length of the sheet itself. The tool finds one of these. */
  readonly areLengths?: true;
  /** For what the lines of a sheet file leave out: the message that says so. */
  readonly message?: string;
  /** For a node whose currents all flow one way: the node, and the transistors on it. For one that only one
   *  terminal names: the node. */
  readonly netlist?: NetlistAbout;
}

/** The finding that nothing determines the solved param `name`: its relation does not move with it. */
export const undeterminedBy = (name: string): StructureFinding => ({
  why: 'under',
  names: [name],
  relations: [name],
});

/** A finding of the gate with its fix: what the designer does to remove it, as one sentence (see
 *  structureProblems in describe.ts, which writes it). */
export interface StructureProblem extends StructureFinding {
  readonly fix: string;
}

/** What a value waits for in a sheet file: a part whose entry has a mistake (`mistake`), a statement that is
 *  missing (`left`), one that is too many (`many`), one that reads a name which nothing defines
 *  (`unresolved`), one that needs a current which its transistor does not have (`no-current`), a value to find that nothing picks (`pick`), the voltage of a node whose currents all
 *  flow one way (`one-way`), or a node that only one terminal names (`one-terminal`). */
export interface Blocker {
  readonly why:
    'mistake' | 'left' | 'many' | 'unresolved' | 'no-current' | 'pick' | 'one-way' | 'one-terminal';
  /** The place of the statement, or the entry of the part (PartEntry). */
  readonly at: StatementPlace;
  /** The names that nothing defines. */
  readonly names?: readonly string[];
  /** The node whose currents all flow one way, and the transistors on it, or the node of one terminal. */
  readonly netlist?: NetlistAbout;
}

/** The same with the unknowns that have no one value because of it alone, by their ids, and with those that
 *  have one all the same. */
export interface OpenBlocker extends Blocker {
  readonly open: Iterable<string>;
  readonly settled: ReadonlySet<string>;
}

/** What the count of the statements of a sheet file finds, and the unknowns that have no one value because
 *  of it, by their ids. */
export interface Counted {
  readonly findings: readonly StructureFinding[];
  readonly open: Iterable<string>;
  readonly blockers?: readonly OpenBlocker[];
  /** Whether validation refuses the netlist, so that what it says is a finding already. */
  readonly refused?: boolean;
}

/** The quantities that a table is read at. */
const PLACED_BY: ReadonlySet<string> = new Set(['L', 'vgs', 'vds', 'vsb']);

/** What the gate is told of the run it reads for. A level is named by its path, as a prefix. */
export interface GateOptions {
  /** The params the run imposes at given values, by path: values, not unknowns. */
  readonly imposed?: Iterable<string>;
  /** The names that more than one param or equation of a level has (duplicateNames). */
  readonly duplicates?: (level: string) => readonly StructureFinding[];
  /** Whether a name of a level that nothing defines is an output of a block that the graph
   *  does not hold, because its sheet is not known or it is nested too deep.
   *  The block's own item says why it is not evaluated, and what reads it waits on that block. */
  readonly waits?: (level: string, name: string) => boolean;
  /** Why a name of a level that nothing defines reads no node and no part (StructureFinding.noMeaning). */
  readonly noMeaning?: (
    level: string,
    names: readonly string[],
  ) => { readonly noMeaning?: NoMeanings };
  /** What the count of the statements of a sheet file finds. */
  readonly counted?: Counted;
  /** The unknowns that something outside the graph leaves without a value, by their ids, each with what
   *  it waits on. An example is the current of a part that is not supported, by the path of its sheet and
   *  its name. What reads one of them waits on the same. */
  readonly without?: ReadonlyMap<string, Origin>;
  /** Each transistor whose current flows against its line, by its level. */
  readonly exchanged?: ReadonlyMap<string, CurrentPath>;
  /** The first transistor that has no table, so the graph has no relation of it. */
  readonly noTable?: Origin;
}

/** What the gate withholds at one level, and why. */
export interface StructureGate {
  readonly problems: readonly StructureFinding[];
  /** The level's params, equations and device that a problem touches or that read one: not
   *  evaluated, and withheld on the problems. */
  readonly params: ReadonlySet<string>;
  readonly equations: ReadonlySet<string>;
  readonly device: boolean;
  /** Whether a problem leaves the level with no design: it reaches a param or the device, or it lies
   *  in the blocks below. One confined to the level's equations leaves the design standing. */
  readonly design: boolean;
}

/**
 * What a quantity with no number follows from: a param of the sheet at `level` that was not found, the
 * transistor at `level`, which failed itself (originOfTransistor), a part of that sheet that is not
 * supported, or that sheet itself, where `name` is empty (STRUCTURE). The sheet itself stands for a
 * block that is not evaluated or that its parent gives no number, and for the problems of the structure
 * gate.
 */
export interface Origin {
  readonly level: string;
  readonly name: string;
  /** Whether it is a part that is not supported. */
  readonly isPart?: true;
  /** Whether it is a transistor that failed itself. `name` is empty. */
  readonly isTransistor?: true;
}

/** The transistor at a level, which failed itself, as what a quantity waits on. */
export const originOfTransistor = (level: string): Origin => ({
  level,
  name: STRUCTURE,
  isTransistor: true,
});

/** A part that is not supported, by its path, as what a quantity waits on. */
export const originOfPart = (part: string): Origin => {
  const at = part.lastIndexOf(PATH_SEP) + 1;
  return { level: part.slice(0, at), name: part.slice(at), isPart: true };
};

/** The structure gate of a circuit. */
export interface StructureGates {
  /** The gate of each level that has a problem. */
  readonly levels: ReadonlyMap<string, StructureGate>;
  /** Each unknown that is not calculated, by its id, with what withholds it. */
  readonly withheld: ReadonlyMap<string, Origin>;
  /** What each unknown of a sheet file waits for, by its id. */
  readonly blockers: ReadonlyMap<string, readonly Blocker[]>;
  /** Each transistor whose line states a quantity that follows from the transistor itself, by its
   *  level, with the quantities on the loop. No search finds one of them, so the transistor fails. */
  readonly loops: ReadonlyMap<string, readonly string[]>;
  /** Each transistor whose current flows against its line, by its level. It fails, and what its table gives has
   *  no number. */
  readonly exchanged: ReadonlyMap<string, CurrentPath>;
  /** The solved params, by path, whose own relation does not read them. A search would read the same
   *  value everywhere, so each is refused on its own item and nothing here counts it. */
  readonly unread: ReadonlySet<string>;
}

/** Whether an expression a relation evaluates parses; one with none (a table relation) does. */
const readable = (expr: string | undefined): boolean => expr === undefined || parses(expr);

/** The level that holds every one of `levels`: the longest path they share. */
const holds = (levels: readonly string[]): string =>
  levels.reduce((a, b) => {
    const [x, y] = [a.split(PATH_SEP), b.split(PATH_SEP)];
    const n = x.findIndex((s, i) => s !== y[i]);
    return n < 0
      ? a
      : x
          .slice(0, n)
          .map((s) => s + PATH_SEP)
          .join('');
  });

/**
 * The structure gate over one graph: at each level the problems found there, and what they withhold.
 * A problem that spans levels is reported at the level that holds all of it. An output of a block
 * that its own gate withholds has no value in the level that reads it, and follows from the block.
 *
 * Every solved relation that reads its own param pins that param, so a relation left over, or a param
 * that nothing pins, is always one whose relation does not read it (`unread`).
 */
export function structureGates(r: CircuitGraph, opts: GateOptions = {}): StructureGates {
  const unknowns = new Map(r.unknowns.map((u) => [u.id, u]));
  const levelOf = (id: string): string => unknowns.get(id)?.level ?? '';
  const ofDevice = (id: string): boolean => unknowns.get(id)?.kind === 'device';
  const imposed = new Set([...(opts.imposed ?? [])].map((n) => `p:${n}`));
  const levels = new Map<string, StructureGate>();
  const withheld = new Map<string, Origin>();
  const { counted } = opts;

  /** Those of `from` and everything that reads one of them, directly or through others. An imposed
   *  param is a value: nothing is reached through it, nor through one of `settled`. */
  const reachedFrom = (
    from: Iterable<string>,
    settled: ReadonlySet<string> = new Set(),
  ): Set<string> =>
    reach(from, (u) =>
      readersIn(r)
        .get(u)
        ?.filter((v) => !imposed.has(v) && !settled.has(v)),
    );

  /** The unknowns `open`, which have no value, with what has none because of them. A transistor with an
   *  open quantity is not sized, so it has no width. One with an open length or voltage has no operating
   *  point, so it has no gate voltage. A node with a search has its voltage from the value that the search
   *  finds. */
  const openIn = (open: Iterable<string>): string[] => {
    const ids = [...open].filter((u) => unknowns.has(u) && !imposed.has(u));
    const more = ids.flatMap((u) => {
      const { kind, name } = partsOf(u);
      const at = `d:${levelOf(u)}`;
      if (kind === 'device') return PLACED_BY.has(name) ? [`${at}W`, `${at}vgs`] : [`${at}W`];
      if (kind !== 'node') return [];
      const reads = relationsOf(r).get(u)?.reads ?? [];
      return reads.filter((v) => nodeOfName(partsOf(v).name) !== undefined);
    });
    return [...new Set([...ids, ...more])];
  };

  /** The node voltages and the values to find that nothing gives, apart from those in `open`. */
  const unset = (open: ReadonlySet<string>): string[] =>
    r.unknowns.flatMap(({ id, kind, solved }) => {
      if (kind !== 'param' || solved || open.has(id) || imposed.has(id)) return [];
      const by = relationsOf(r).get(id);
      const isNode = nodeOfName(partsOf(id).name) !== undefined;
      return !by || (isNode && by.kind === 'value' && by.expr === undefined) ? [id] : [];
    });

  /** What a search with no relation left withholds. */
  const unsearched = new Set<string>();
  /** What has no value because a statement, or the current of a part, is missing. */
  const open = new Set(openIn([...(counted?.open ?? []), ...(opts.without?.keys() ?? [])]));

  for (const level of new Set(['', ...r.relations.map((x) => x.level)])) {
    const own = (l: string): boolean => l === level;
    /** An unknown by the name the level reads it by: `p:V_x` is `V_x`, `d:vds` is `vds`. */
    const nameOf = (id: string): string =>
      (unknowns.get(id)?.name ?? id.slice(2)).slice(level.length);
    // Each problem with what it touches. An imposed param is a value in the run that imposes it:
    // nothing about it is found, so it is no unknown a problem can leave undetermined.
    const found: { finding: StructureFinding; touches: string[] }[] = [];
    const add = (finding: StructureFinding, touches: Iterable<string>): void => {
      const left = [...touches].filter((u) => !imposed.has(u));
      if (left.length) found.push({ finding, touches: left });
    };

    // A name declared more than once has no one value: no declaration is preferred over another, so
    // each of them and everything that reads the name are withheld.
    for (const d of opts.duplicates?.(level) ?? [])
      add(
        d,
        d.names.flatMap((n) => [
          ...(d.places ? [`p:${level}${n}`] : []),
          ...(d.equationPlaces ? [`e:${level}${n}`] : []),
        ]),
      );

    // Names that resolve to nothing: each, with the statements that read it. Where the level sizes a
    // device, the name may be a column of a table other than the one the gate was given.
    const sized = r.unknowns.some((u) => u.kind === 'device' && own(u.level));
    for (const q of r.unresolved) {
      const name = q.slice(level.length);
      if (!q.startsWith(level) || name.includes(PATH_SEP) || opts.waits?.(level, name)) continue;
      // A given or a block's override that reads one is refused where it is evaluated, in its own
      // words: the device is not sized, the block's param has no value. Validation refuses the
      // voltage of a node that reads one, and the wiring check names a component whose value does.
      // The gate takes the rest: an equation, and a solved
      // relation, whose search would otherwise only find nothing evaluates.
      const reads = r.relations.filter(
        (x) =>
          x.unplaced?.includes(q) === true &&
          x.kind !== 'given' &&
          x.kind !== 'override' &&
          x.kind !== 'node' &&
          x.kind !== 'component' &&
          own(x.at ?? x.level),
      );
      if (!reads.length) continue;
      add(
        {
          why: 'unresolved',
          names: [name],
          relations: reads.map((x) => nameOf(givenBy(x))),
          ...(sized ? { column: true as const } : {}),
          ...opts.noMeaning?.(level, [name]),
        },
        reads.map(givenBy),
      );
    }

    // Unknowns that define each other, except through a transistor (below). An expression of this
    // level that does not parse reads nothing the analysis can see, so no loop is read off a sheet
    // that has one: its syntax error is the finding.
    if (!r.relations.some((x) => own(x.at ?? x.level) && !readable(x.expr)))
      for (const cycle of r.cycles) {
        if (holds(cycle.map(levelOf)) !== level) continue;
        if (cycle.some(ofDevice)) continue;
        add({ why: 'cycle', names: cycle.map(nameOf), relations: cycle.map(nameOf) }, cycle);
      }
    // The count is of the whole file, so its findings stand at the top sheet.
    if (!level && counted) {
      const left = openIn(counted.open);
      counted.findings.forEach((finding, i) => found.push({ finding, touches: i ? [] : left }));
      // A search with no relation left, though the count finds one, says that the choice of what gives
      // each voltage does not fit the circuit. No search has a result to rely on then.
      const names = counted.refused ? [] : unset(open).map(nameOf);
      const solved = r.relations.flatMap((x) => (x.determines === null ? [`p:${x.about}`] : []));
      if (names.length) {
        for (const u of [...unset(new Set()), ...solved]) unsearched.add(u);
        if (opts.noTable) for (const u of reachedFrom(unsearched)) withheld.set(u, opts.noTable);
        else add({ why: 'under', names, relations: [] }, unsearched);
      }
    }
    if (!found.length) continue;

    // What reads what was touched, through the whole tree.
    const touched = found.flatMap((f) => f.touches);
    const here: Origin = { level, name: STRUCTURE };
    for (const u of touched) if (!withheld.has(u)) withheld.set(u, here);
    const reached = reachedFrom(touched);
    const params = new Set<string>();
    const equations = new Set<string>();
    let device = false;
    for (const id of reached) {
      const u = unknowns.get(id);
      if (!u || !own(u.level)) continue;
      withheld.set(id, here);
      if (u.kind === 'param') params.add(nameOf(id));
      else if (u.kind === 'equation') equations.add(nameOf(id));
      else if (u.kind !== 'capacitance') device = true;
    }
    levels.set(level, {
      problems: found.map((f) => f.finding),
      params,
      equations,
      device,
      design:
        params.size > 0 ||
        device ||
        (!level && counted !== undefined && counted.findings.length > 0) ||
        found.some((f) => !f.touches.some((u) => own(levelOf(u)))),
    });
  }

  for (const [id, from] of opts.without ?? [])
    for (const u of reachedFrom(openIn([id]))) if (!withheld.has(u)) withheld.set(u, from);

  // The calculation can take a value from a quantity that is open, though the sheet settles the value in
  // another way. The value doesn't wait for that quantity, unless it would then wait for nothing.
  const waiting = new Map<string, readonly Blocker[]>();
  const through = new Map<string, readonly Blocker[]>();
  for (const { open, settled, ...blocker } of counted?.blockers ?? []) {
    const from = openIn(open);
    for (const u of reachedFrom(from)) through.set(u, [...(through.get(u) ?? []), blocker]);
    for (const u of reachedFrom(from, settled))
      waiting.set(u, [...(waiting.get(u) ?? []), blocker]);
  }
  const blockers = new Map([...through, ...waiting]);
  // A search has a relation again when each of them is gone.
  if (counted?.blockers?.length)
    for (const u of reachedFrom(unsearched))
      if (!blockers.has(u)) blockers.set(u, counted.blockers);

  // A loop through transistors is the failure of each of them, and what reads it waits on the first.
  const loops = new Map<string, readonly string[]>();
  for (const cycle of r.cycles) {
    // Where a statement or a current is missing, a loop is no fault of its own.
    if (cycle.some((u) => open.has(u))) continue;
    const devices = [...new Set(cycle.filter(ofDevice).map(levelOf))];
    for (const level of devices)
      loops.set(
        level,
        cycle.map((u) => unknowns.get(u)?.name ?? u),
      );
    if (devices.length)
      for (const u of reachedFrom(cycle))
        if (!withheld.has(u)) withheld.set(u, originOfTransistor(devices[0]));
  }

  const exchanged = opts.exchanged ?? new Map<string, CurrentPath>();
  for (const level of exchanged.keys()) {
    const isOwn = (u: string): boolean => ofDevice(u) && levelOf(u) === level;
    const read = r.relations.flatMap((x) => {
      if (x.determines !== null)
        return x.kind === 'table' && x.level === level ? [x.determines] : [];
      // The balance of a search counts each current the way that its line draws it.
      return x.reads.some(isOwn) ? [`p:${x.about}`] : [];
    });
    for (const u of reachedFrom(openIn(read)))
      if (!withheld.has(u)) withheld.set(u, originOfTransistor(level));
  }

  // A name that nothing defines may be the param's own device read through a column, and an
  // expression that does not parse reads nothing the analysis can see: neither shows that a relation
  // does not read its param.
  const unseen = (x: StructureRelation): boolean => !!x.unplaced || !readable(x.expr);
  const by = relationsOf(r);
  const unread = new Set(
    r.relations
      .filter(
        (x) =>
          x.determines === null &&
          !(r.depends[x.id] ?? []).includes(`p:${x.about}`) &&
          !imposed.has(`p:${x.about}`) &&
          !unseen(x) &&
          ![...restsOn(r, x)].some((id) => by.get(id)?.determines && unseen(by.get(id)!)),
      )
      .map((x) => x.about),
  );
  return { levels, withheld, blockers, loops, exchanged, unread };
}
