// The structure gate: before a sheet is evaluated, its structural analysis (structure.ts) must
// show that its statements determine one design. Every unknown is determined by exactly one
// relation or found by one search, no relation is left over, nothing defines itself, and every
// name resolves. What a problem touches, and everything that reads it, is withheld from the
// evaluation; the rest is evaluated as usual. Pure and table-free: it reads one report.

import { identifiersOf, restsOn, type CircuitGraph, type StructureRelation } from './structure';
import { OWN_DEVICE, PATH_SEP, parses } from './types';

/** The cause a name the structure gate withholds carries (SheetResult.withheld): the sheet's own
 *  item, which fails with the problems. No param, block or device has this name. */
export const STRUCTURE = '';

/** Which way a sheet's statements fail to determine one design:
 *  - `under`: a solved param nothing determines: no relation is left to pin it;
 *  - `cycle`: values that define each other, which no forward evaluation computes;
 *  - `unresolved`: a name that nothing on the sheet, its device's table or the constants define;
 *  - `wiring`: a loop of the wiring whose statements are all fixed before any search, so that two
 *    of them set one wire (statedTwice in nodes.ts);
 *  - `duplicate`: a name that more than one param or equation of the level has, so no one value is
 *    the value of that name. */
export type StructureWhy = 'under' | 'cycle' | 'unresolved' | 'wiring' | 'duplicate';

/** One problem the gate found, at the level it is about. Names are as the level reads them. */
export interface StructureFinding {
  readonly why: StructureWhy;
  /** The unknowns the problem is about: the params nothing determines,
   *  the values on the loop, the name that does not resolve, or the wires a loop of the wiring
   *  sets twice. */
  readonly names: readonly string[];
  /** The statements involved, by the name they are about: a solved param's relation by the
   *  param, an equation by its name, a device's given by the quantity it gives; for the wiring,
   *  each statement around the loop as the wiring check labels it. */
  readonly relations: readonly string[];
  /** For a name that does not resolve at a level that sizes a device: a column of a table other
   *  than the one evaluated could define it. */
  readonly column?: true;
  /** For a name declared more than once: the 1-based position of each declaration in the level's
   *  params list, and in its equations list. */
  readonly places?: readonly number[];
  readonly equationPlaces?: readonly number[];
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
 * transistor of that level, which failed itself (OWN_DEVICE), or that sheet itself, where `name` is
 * empty (STRUCTURE). The sheet itself stands for a block that is not evaluated or that its parent
 * gives no number, and for the problems of the structure gate.
 */
export interface Origin {
  readonly level: string;
  readonly name: string;
}

/** The structure gate of a circuit. */
export interface StructureGates {
  /** The gate of each level that has a problem. */
  readonly levels: ReadonlyMap<string, StructureGate>;
  /** Each unknown that is not calculated, by its id, with what withholds it. */
  readonly withheld: ReadonlyMap<string, Origin>;
  /** Each transistor whose line states a quantity that follows from the transistor itself, by its
   *  level, with the quantities on the loop. No search finds one of them, so the transistor fails. */
  readonly loops: ReadonlyMap<string, readonly string[]>;
  /** The solved params, by path, whose own relation does not read them. A search would read the same
   *  value everywhere, so each is refused on its own item and nothing here counts it. */
  readonly unread: ReadonlySet<string>;
}

/** The unknown a relation gives its result to: what it determines, or, for a solved relation, the
 *  param its search finds. */
const targetOf = (x: StructureRelation): string => x.determines ?? `p:${x.about}`;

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

  // What reads each unknown. An imposed param is a value: nothing is reached through it.
  const readers = new Map<string, string[]>();
  for (const x of r.relations) {
    const to = targetOf(x);
    for (const v of x.reads)
      if (v !== to) {
        const list = readers.get(v) ?? [];
        list.push(to);
        readers.set(v, list);
      }
  }
  /** Those of `from` and everything that reads one of them, directly or through others. */
  const reachedFrom = (from: Iterable<string>): Set<string> => {
    const reached = new Set(from);
    // A set gives what is added to it while it is read.
    for (const u of reached)
      for (const v of readers.get(u) ?? []) if (!imposed.has(v)) reached.add(v);
    return reached;
  };

  for (const level of new Set(['', ...r.relations.map((x) => x.level)])) {
    const own = (l: string): boolean => l === level;
    /** An unknown by the name the level reads it by: `p:V_x` is `V_x`, `d:vds` is `vds`. */
    const nameOf = (id: string): string => id.slice(2 + level.length);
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
      // words: the device is not sized, the block's param has no value. The gate takes the rest: an
      // equation, and a solved relation, whose search would otherwise only find nothing evaluates.
      const reads = r.relations.filter(
        (x) =>
          x.unplaced === true &&
          x.kind !== 'given' &&
          x.kind !== 'override' &&
          own(x.at ?? x.level) &&
          x.expr !== undefined &&
          identifiersOf(x.expr).includes(name),
      );
      if (!reads.length) continue;
      add(
        {
          why: 'unresolved',
          names: [name],
          relations: reads.map((x) => nameOf(targetOf(x))),
          ...(sized ? { column: true as const } : {}),
        },
        reads.map(targetOf),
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
      else device = true;
    }
    levels.set(level, {
      problems: found.map((f) => f.finding),
      params,
      equations,
      device,
      design:
        params.size > 0 || device || found.some((f) => !f.touches.some((u) => own(levelOf(u)))),
    });
  }

  // A loop through transistors is the failure of each of them, and what reads it waits on the first.
  const loops = new Map<string, readonly string[]>();
  for (const cycle of r.cycles) {
    const devices = [...new Set(cycle.filter(ofDevice).map(levelOf))];
    for (const level of devices)
      loops.set(
        level,
        cycle.map((u) => unknowns.get(u)?.name ?? u),
      );
    if (devices.length)
      for (const u of reachedFrom(cycle))
        if (!withheld.has(u)) withheld.set(u, { level: devices[0], name: OWN_DEVICE });
  }

  // A name that nothing defines may be the param's own device read through a column, and an
  // expression that does not parse reads nothing the analysis can see: neither shows that a relation
  // does not read its param.
  const unseen = restsOn(r, (x) => (x.unplaced || !readable(x.expr) ? [x.id] : []));
  const unread = new Set(
    r.relations
      .filter(
        (x) =>
          x.determines === null &&
          !(r.depends[x.id] ?? []).includes(`p:${x.about}`) &&
          !imposed.has(`p:${x.about}`) &&
          !unseen(x).size,
      )
      .map((x) => x.about),
  );
  return { levels, withheld, loops, unread };
}

/**
 * The unknowns of a report that read a solved or assumed param, directly or through what determines
 * them: those params themselves, and every equation, device quantity and param a relation
 * determines from one of them. Every other unknown is fixed before any search, by typed values.
 */
export function readingSolved(r: CircuitGraph): ReadonlySet<string> {
  // A param classed assumed is a typed guess at a value the circuit determines, refused where a
  // level reads it in its own words: it is counted with the solved ones, as never fixed.
  const assumed = new Set(r.assumed.map((n) => `p:${n}`));
  // The relation of a solved param states no second value where the param is calculated from it: it is
  // what the design has to satisfy, as where the param is searched.
  const out = new Set([
    ...r.unknowns.filter((u) => u.solved || assumed.has(u.id)).map((u) => u.id),
    ...r.relations.flatMap((x) => (x.kind === 'constraint' && x.determines ? [x.determines] : [])),
  ]);
  for (let grew = true; grew;) {
    grew = false;
    for (const x of r.relations)
      if (
        x.determines &&
        !out.has(x.determines) &&
        x.reads.some((v) => v !== x.determines && out.has(v))
      ) {
        out.add(x.determines);
        grew = true;
      }
  }
  return out;
}
