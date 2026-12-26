// The graph of what depends on what in a sheet: its unknowns and relations, the matching of the two with
// what is left over or not determined, and the order in which the searches find their values. structure.ts
// makes the graph.
//
// Each solved relation is matched with a value that it reads, directly or through other relations
// (decomposeGraph). The matching splits the graph into its over-determined, under-determined and
// well-determined parts (Dulmage-Mendelsohn), and the well-determined part is put in order as sets
// (Tarjan). A set of one value is one search. In a set of more, the values read each other through their
// relations. Pure; zero DOM.

import { PATH_SEP } from './types';
import type { TerminalCapacitance } from '../smallsignal/terms';
import type { NodePart } from './capacitance';
import { type UnknownKind, type Bound, sheetOf } from './meaning';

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
  /** A value to find that no relation determines. A search finds it. */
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
  /** The names the expression reads that nothing on the sheet places (CircuitGraph.unresolved),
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

/** The graph of a sheet tree with its analysis: what the check before the calculation, the order of
 *  the calculation and of the searches, and a proof read. */
export interface CircuitGraph {
  unknowns: StructureUnknown[];
  relations: StructureRelation[];
  /** Each solved relation → the solved params it reads, transitively: the reduced graph. */
  depends: Record<string, string[]>;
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
}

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

/** The solved params that a search finds, in the order of their searches: those of `among`, by path, or all
 *  of them. Every other value counts as known, so a group can fall apart where one of its params is. */
export function searchGroups(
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
