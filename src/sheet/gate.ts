// The structure gate: before a sheet is evaluated, its structural analysis (structure.ts) must
// show that its statements determine one design. Every unknown is determined by exactly one
// relation or found by one search, no relation is left over, nothing defines itself, and every
// name resolves. What a problem touches, and everything that reads it, is withheld from the
// evaluation; the rest is evaluated as usual. Pure and table-free: it reads one report.

import {
  decomposeGraph,
  identifiersOf,
  type StructureReport,
  type StructureRelation,
} from './structure';
import { PATH_SEP, parses } from './types';

/** The cause a name the structure gate withholds carries (SheetResult.withheld): the sheet's own
 *  item, which fails with the problems. No param, block or device has this name. */
export const STRUCTURE = '';

/** Which way a sheet's statements fail to determine one design:
 *  - `over`: a relation left over: more relations pin a set of solved params than it has;
 *  - `under`: a solved param nothing determines: no relation is left to pin it;
 *  - `cycle`: values that define each other, which no forward evaluation computes;
 *  - `unresolved`: a name that nothing on the sheet, its device's table or the constants define;
 *  - `wiring`: a loop of the wiring whose statements are all fixed before any search, so that two
 *    of them set one wire (statedTwice in nodes.ts);
 *  - `duplicate`: a param name the level declares more than once, so no one value is the param's. */
export type StructureWhy = 'over' | 'under' | 'cycle' | 'unresolved' | 'wiring' | 'duplicate';

/** One problem the gate found, at the level it is about. Names are as the level reads them. */
export interface StructureFinding {
  readonly why: StructureWhy;
  /** The unknowns the problem is about: the params set twice, the params nothing determines,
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
  /** For a param declared more than once: the 1-based position of each declaration in the
   *  level's params list. */
  readonly places?: readonly number[];
}

/** A finding of the gate with its fix: what the designer does to remove it, as one sentence (see
 *  structureProblems in describe.ts, which writes it). */
export interface StructureProblem extends StructureFinding {
  readonly fix: string;
}

/** What the gate is told of the run it reads for. */
export interface GateOptions {
  /** The level's params the run imposes at given values: values, not unknowns. */
  readonly imposed?: Iterable<string>;
  /** The level's solved params whose relations validation refuses as ones that do not read them
   *  (notReadByItsRelation): that refusal reports them. */
  readonly refused?: Iterable<string>;
  /** The level's param names declared more than once, each with the 1-based position of every
   *  declaration (duplicateParams). */
  readonly duplicates?: readonly Duplicate[];
}

/** A param name a level declares more than once, and where. */
export interface Duplicate {
  readonly name: string;
  readonly places: readonly number[];
}

/** The param names `params` declares more than once, in the order each first appears. */
export function duplicateParams(params: readonly { readonly name: string }[]): Duplicate[] {
  const at = new Map<string, number[]>();
  params.forEach((p, k) => at.set(p.name, [...(at.get(p.name) ?? []), k + 1]));
  return [...at]
    .filter(([, places]) => places.length > 1)
    .map(([name, places]) => ({ name, places }));
}

/** What the gate withholds at the level it reads, and why. */
export interface StructureGate {
  readonly problems: readonly StructureFinding[];
  /** The level's params, equations and device that a problem touches or that read one: not
   *  evaluated, and withheld on the problems. */
  readonly params: ReadonlySet<string>;
  readonly equations: ReadonlySet<string>;
  readonly device: boolean;
}

/** The unknown a relation gives its result to: what it determines, or, for a solved relation, the
 *  param its search finds. */
const targetOf = (x: StructureRelation): string => x.determines ?? `p:${x.about}`;

/** Whether an unknown or relation is of the level the gate reads: the top of the analysed tree. */
const own = (level: string): boolean => level === '';

/** Whether an expression a relation evaluates parses; one with none (a table relation) does. */
const readable = (expr: string | undefined): boolean => expr === undefined || parses(expr);

/** A name of an unknown id, as the level reads it: `p:V_x` is `V_x`, `d:vds` is `vds`. */
const nameOf = (id: string): string => id.slice(2);

/**
 * The structure gate over one report, for its top level: the problems found there, and what they
 * withhold at that level. A block's own problems are its own gate's, read where the block is
 * evaluated; an output of the block they withhold is withheld in this level by that evaluation, as
 * following from the block.
 */
export function structureGate(r: StructureReport, opts: GateOptions = {}): StructureGate {
  const unknowns = new Map(r.unknowns.map((u) => [u.id, u]));
  const relations = new Map(r.relations.map((x) => [x.id, x]));
  const isOwn = (id: string): boolean => own(unknowns.get(id)?.level ?? '');
  const imposed = new Set([...(opts.imposed ?? [])].map((n) => `p:${n}`));
  // Each problem with what it touches. An imposed param is a value in the run that imposes it: nothing
  // about it is found, so it is no unknown a problem can leave undetermined.
  const found: { finding: StructureFinding; touches: string[] }[] = [];
  const add = (finding: StructureFinding, touches: Iterable<string>): void => {
    const left = [...touches].filter((u) => !imposed.has(u));
    if (left.length) found.push({ finding, touches: left });
  };
  const statement = (x: StructureRelation): string => nameOf(targetOf(x));

  // A param declared more than once has no one value: no declaration is preferred over another, so
  // the param and everything that reads it are withheld.
  for (const d of opts.duplicates ?? [])
    add({ why: 'duplicate', names: [d.name], relations: [], places: d.places }, [`p:${d.name}`]);

  // Names that resolve to nothing: each, with the statements that read it. Where the level sizes a
  // device, the name may be a column of a table other than the one the gate was given.
  const sized = r.unknowns.some((u) => u.kind === 'device' && own(u.level));
  for (const q of r.unresolved) {
    if (q.includes(PATH_SEP)) continue;
    // A given or a block's override that reads one is refused where it is evaluated, in its own
    // words: the device is not sized, the block not evaluated. The gate takes the rest: an
    // equation, and a solved relation, whose search would otherwise only find nothing evaluates.
    const readers = r.relations.filter(
      (x) =>
        x.unplaced === true &&
        x.kind !== 'given' &&
        x.kind !== 'override' &&
        own(x.at ?? x.level) &&
        x.expr !== undefined &&
        identifiersOf(x.expr).includes(q),
    );
    if (!readers.length) continue;
    add(
      {
        why: 'unresolved',
        names: [q],
        relations: readers.map(statement),
        ...(sized ? { column: true as const } : {}),
      },
      readers.map(targetOf),
    );
  }

  // An expression of this level that does not parse reads nothing the analysis can see, so the
  // counts below would judge a sheet the analysis cannot read: its syntax error is the finding,
  // and the gate counts nothing more.
  const unread = r.relations.some((x) => own(x.at ?? x.level) && !readable(x.expr));

  // Unknowns that define each other. A loop through a device (a given that reads what the device
  // gives) is validation's to refuse, as a device that depends on its own operating point.
  for (const cycle of unread ? [] : r.cycles) {
    if (!cycle.some(isOwn) || cycle.some((u) => unknowns.get(u)?.kind === 'device')) continue;
    add({ why: 'cycle', names: cycle.map(nameOf), relations: cycle.map(nameOf) }, cycle);
  }

  // Relations left over, and solved params nothing determines. A param whose relation validation
  // refuses as one that does not read it (`refused`) is that refusal's, in its own words: it and
  // its relation are set aside and the rest is counted again, so one defect is reported once.
  let over = r.over;
  let under = r.under.filter((u) => unknowns.get(u)?.kind !== 'device');
  const refused = new Set([...(opts.refused ?? [])].map((n) => `p:${n}`));
  if (refused.size && (over.length || under.length)) {
    const prefer = new Map<string, string>();
    for (const x of r.relations) if (x.determines === null) prefer.set(x.id, `p:${x.about}`);
    const aside = new Set([...prefer].filter(([, p]) => refused.has(p)).map(([id]) => id));
    const d = decomposeGraph(
      {
        unknowns: r.unknowns.filter((u) => u.solved && !refused.has(u.id)).map((u) => u.id),
        relations: Object.entries(r.depends)
          .filter(([id]) => !aside.has(id))
          .map(([id, reads]) => ({ id, reads })),
      },
      prefer,
    );
    over = d.over;
    under = d.under;
  }
  // A relation left over that is the own relation of a param nothing determines is one defect,
  // the relation not moving with its param: it is reported once, as that param's.
  const loose = new Set(under);
  const left = unread
    ? []
    : over
        .map((id) => relations.get(id))
        .filter((x): x is StructureRelation => !!x && own(x.level) && !loose.has(`p:${x.about}`));
  if (left.length) {
    const pinnedDown = [...new Set(left.flatMap((x) => r.depends[x.id] ?? []))].filter(isOwn);
    add({ why: 'over', names: pinnedDown.map(nameOf), relations: left.map(statement) }, [
      ...pinnedDown,
      ...left.map(targetOf),
    ]);
  }
  // A coordinate of the device nothing places (a drain voltage the givens leave out) is the
  // sizing's to refuse, in its own words and with the axes it asks for, and is not counted here.
  const undetermined = unread ? [] : under.filter(isOwn);
  if (undetermined.length)
    add(
      {
        why: 'under',
        names: undetermined.map(nameOf),
        // Its own relation, where that is one left over: the relation that does not move with it.
        relations: over
          .map((id) => relations.get(id))
          .filter((x): x is StructureRelation => !!x && undetermined.includes(`p:${x.about}`))
          .map(statement),
      },
      undetermined,
    );

  // What reads what was touched, through the whole tree. An imposed param is a value: nothing is
  // reached through it.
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
  const reached = new Set(found.flatMap((f) => f.touches));
  const queue = [...reached];
  while (queue.length) {
    const u = queue.pop() as string;
    for (const v of readers.get(u) ?? [])
      if (!reached.has(v) && !imposed.has(v)) {
        reached.add(v);
        queue.push(v);
      }
  }
  const params = new Set<string>();
  const equations = new Set<string>();
  let device = false;
  for (const id of reached) {
    const u = unknowns.get(id);
    if (!u || !own(u.level)) continue;
    if (u.kind === 'param') params.add(u.name);
    else if (u.kind === 'equation') equations.add(u.name);
    else device = true;
  }
  return { problems: found.map((f) => f.finding), params, equations, device };
}

/**
 * The unknowns of a report that read a solved or assumed param, directly or through what determines
 * them: those params themselves, and every equation, device quantity and param a relation
 * determines from one of them. Every other unknown is fixed before any search, by typed values.
 */
export function readingSolved(r: StructureReport): ReadonlySet<string> {
  // A param classed assumed is a typed guess at a value the circuit determines, refused where a
  // level reads it in its own words: it is counted with the solved ones, as never fixed.
  const assumed = new Set(r.assumed.map((n) => `p:${n}`));
  const out = new Set(r.unknowns.filter((u) => u.solved || assumed.has(u.id)).map((u) => u.id));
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
