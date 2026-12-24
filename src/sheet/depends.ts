// Questions about what depends on what in a sheet: which typed voltages its sizing rests on, what an
// expression rests on, what moves in a corner check, and which typed value is the length of a
// transistor. Each is answered from the one graph of the sheet and the one rule for what a name
// stands for (structure.ts). Structural: no table is read. Pure; zero DOM.

import { cornerCheckShape } from './coverage';
import { asLines, inNamesOfSheet, passedTo, type LinedSheet, type Member } from './lines';
import {
  COORDINATES,
  partsOf,
  reach,
  readersIn,
  relationsOf,
  restsOn,
  treeOf,
  type Level,
  type SheetTree,
  type NameMeaning,
} from './structure';
import {
  IDENTIFIER,
  PARAM_CLASSES,
  PATH_SEP,
  blockPath,
  engineSolved,
  finds,
  holds,
  type ParamClass,
  type SheetDoc,
  type SheetVar,
  isConstantName,
} from './types';

const isDevice = (id: string): boolean => partsOf(id).kind === 'device';

/** A block path (`a.b`, `''` at the top) as the prefix that the names of its level carry. */
export const levelPrefix = (level: string): string => (level === '' ? '' : `${level}${PATH_SEP}`);

/** The class a param is reported under: `solved` when the engine solves it, `hold` when it carries a
 *  `hold` (stated at the nominal run, re-solved in a corner check), else its authored class, else
 *  `unclassified`. */
export type RootClass = ParamClass | 'solved' | 'hold' | 'unclassified';

export const classOf = (p: SheetVar): RootClass =>
  engineSolved(p)
    ? 'solved'
    : holds(p)
      ? 'hold'
      : PARAM_CLASSES.has(p.class ?? '')
        ? (p.class as ParamClass)
        : 'unclassified';

/** Whether a name stands for a constant or for a value that the designer types, which no search and no
 *  hold changes. */
export function isTyped({ kind, name, at }: NameMeaning): boolean {
  const p = kind === 'param' && at.params.find((q) => q.name === name);
  return p ? !engineSolved(p) && !holds(p) : kind === 'value' && isConstantName(name);
}

/** The params of a tree that no parent sets, in the order of the file, each with its unknown. */
const ownParams = ({ levels, graph }: SheetTree): { id: string; p: SheetVar }[] =>
  [...levels.values()]
    .flatMap((lv) => lv.params.map((p) => ({ id: `p:${lv.path}${p.name}`, p })))
    .filter(({ id }) => relationsOf(graph).get(id)?.kind !== 'override');

/**
 * What an unknown of the tree follows from, directly. A solved param follows from what its relation
 * reads. A typed value of the top sheet also follows from what an end of the operating range puts in
 * its place. A quantity of a transistor that nothing on the sheet reads follows from its whole
 * sizing.
 */
function followsFrom(
  tree: SheetTree,
  { operatingRange, operatingAxes }: Pick<SheetDoc, 'operatingRange' | 'operatingAxes'>,
): (id: string) => readonly string[] {
  const ends = new Map<string, string[]>();
  const add = (param: string, by: unknown): void => {
    const id = `p:${param}`;
    ends.set(id, [...(ends.get(id) ?? []), ...tree.reads(by, '').ids]);
  };
  for (const e of operatingRange ?? []) for (const [k, v] of Object.entries(e.set ?? {})) add(k, v);
  for (const a of Array.isArray(operatingAxes) ? operatingAxes : [])
    for (const by of [a?.lo, a?.hi]) add(a?.param, by);
  const by = relationsOf(tree.graph);
  return (id) => [
    ...(by.get(id)?.reads ??
      (isDevice(id) ? COORDINATES.map((q) => `d:${partsOf(id).path}${q}`) : [])),
    ...(ends.get(id) ?? []),
  ];
}

/** The typed voltages that the sizing of a sheet rests on, by block path below the top sheet
 *  (`stage1.V_out`) and in the order of the file. */
export interface TypedVoltages {
  /** The params classed `assumed`: a typed guess at a value that the circuit determines. */
  assumed: string[];
  /** The voltages that carry no class, which validation refuses (`sheet-dc-inputs`), each with the
   *  transistors whose givens read it. */
  unclassified: { param: string; devices: string[] }[];
}

/**
 * The typed voltages that some transistor of the tree is sized from. A param that a parent sets
 * leads to what the parent's expression reads, and a solved param to what its relation reads. One
 * that a hold keeps is a node under a gate and no typed voltage. The ends of the operating range
 * count like the values they replace.
 */
export function typedVoltages(doc: SheetDoc | LinedSheet): TypedVoltages {
  const tree = treeOf(asLines(doc));
  const isAssumed = (p: SheetVar): boolean => classOf(p) === 'assumed';
  // An invalid class is reported on the param itself.
  const lacksClass = (p: SheetVar): boolean =>
    classOf(p) === 'unclassified' && p.class === undefined && p.unit?.trim() === 'V';
  // Most sheets have none, and what each transistor follows from takes a while to read.
  if (
    ![...tree.levels.values()].some(({ params }) =>
      params.some((p) => isAssumed(p) || lacksClass(p)),
    )
  )
    return { assumed: [], unclassified: [] };
  const from = followsFrom(tree, doc);
  const devices = new Map<string, string[]>();
  for (const lv of tree.levels.values()) {
    if (!lv.line) continue;
    const given = tree.graph.relations.filter((x) => x.kind === 'given' && x.level === lv.path);
    const reads = given.flatMap((x) => x.reads.filter((id) => id !== x.determines));
    for (const id of reach(reads, (v) => (isDevice(v) ? undefined : from(v))))
      devices.set(id, [...(devices.get(id) ?? []), blockPath(lv.path)]);
  }
  const typed = ownParams(tree).filter(({ id }) => devices.has(id));
  return {
    assumed: typed.flatMap(({ id, p }) => (isAssumed(p) ? [id.slice(2)] : [])),
    unclassified: typed.flatMap(({ id, p }) =>
      lacksClass(p) ? [{ param: id.slice(2), devices: devices.get(id) as string[] }] : [],
    ),
  };
}

/** What one expression rests on, for deciding where it may be written. Every name is qualified by
 *  block path; transistors are named as warnings name them. */
export interface ExprProvenance {
  /** The params that no parent sets, by class. */
  roots: Record<RootClass, string[]>;
  /** Names that resolve to nothing on the sheet. */
  unresolved: string[];
  /** What lies on the way to them: a transistor whose quantity is read, an equation, the relation of
   *  a solved param, an analysis. */
  crossings: { device: string[]; equation: string[]; solved: string[]; analysis: string[] };
  /** The names of each loop reached, in the order in which each one reads the next. */
  cycles: { via: string[] }[];
}

/** What the expression `expr` of the level at block path `level` rests on, directly or through
 *  others. */
export function exprProvenance(
  doc: SheetDoc | LinedSheet,
  level: string,
  expr: string,
): ExprProvenance {
  const tree = treeOf(asLines(doc));
  const by = relationsOf(tree.graph);
  const { ids, unplaced } = tree.reads(expr, levelPrefix(level));
  const reached = reach(ids, followsFrom(tree, doc));
  const nothing = new Set([
    ...unplaced,
    ...[...reached].flatMap((id) => by.get(id)?.unplaced ?? []),
  ]);
  const roots: ExprProvenance['roots'] = {
    independent: [],
    assumed: [],
    solved: [],
    hold: [],
    unclassified: [],
  };
  for (const { id, p } of ownParams(tree)) if (reached.has(id)) roots[classOf(p)].push(id.slice(2));
  const isAnalysis = analysesOf(tree);
  const readsItself = (id: string): boolean => {
    const x = by.get(id);
    return !!x?.determines && Object.values(x.binds ?? {}).includes(id);
  };
  return {
    roots,
    unresolved: [...nothing].filter((n) => !isAnalysis(n)),
    crossings: {
      device: [...new Set([...reached].filter(isDevice).map((id) => blockPath(partsOf(id).path)))],
      equation: [...reached].flatMap((id) =>
        partsOf(id).kind === 'equation' ? [id.slice(2)] : [],
      ),
      solved: roots.solved,
      analysis: [...nothing].filter(isAnalysis),
    },
    cycles: [...tree.graph.cycles, ...[...reached].filter(readsItself).map((id) => [id])]
      .filter((c) => reached.has(c[0]))
      .map((c) => ({ via: loopOf(tree, c) })),
  };
}

/** Whether a name is that of an analysis of the tree, which is no quantity of it. */
export function analysesOf({ levels }: SheetTree): (name: string) => boolean {
  const names = new Set(
    [...levels.values()].flatMap(({ path, at }) =>
      'analyses' in at && Array.isArray(at.analyses)
        ? at.analyses.map((a) => `${path}${a?.name}`)
        : [],
    ),
  );
  return (name) => names.has(name);
}

/** The unknowns of a loop, in the order in which each one reads the next, from its first one and back
 *  to it by the shortest way, by name. */
export function loopOf({ graph }: SheetTree, cycle: readonly string[]): string[] {
  const by = relationsOf(graph);
  const [start] = cycle;
  const before = new Map<string, string>();
  const queue = [start];
  for (const id of queue)
    for (const v of by.get(id)?.reads ?? [])
      if ((v !== id || cycle.length === 1) && cycle.includes(v) && !before.has(v)) {
        before.set(v, id);
        queue.push(v);
      }
  const via = [start];
  do via.unshift(before.get(via[0]) as string);
  while (via[0] !== start);
  return via.map((id) => id.slice(2));
}

/** The tree of a sheet as a corner check evaluates it, with each transistor at its size. */
export const heldTreeOf = (sheet: LinedSheet): SheetTree => treeOf(cornerCheckShape(sheet));

/** What moves when the typed values `moved` of the top sheet do: each unknown that follows from one of
 *  them. A quantity in `still` does not carry a move on. */
export const movedWith = (
  { graph }: SheetTree,
  moved: readonly string[],
  still: ReadonlySet<string> = new Set(),
): ReadonlySet<string> =>
  reach(
    moved.map((name) => `p:${name}`),
    (id) => (still.has(id) ? undefined : readersIn(graph).get(id)),
  );

/** A param that a transistor's line states a quantity by. */
export interface StatedBy {
  /** The level that holds the param. */
  readonly at: Level;
  readonly param: string;
}

/** The param whose value alone the transistor of `lv` states as its `quantity`, read through what each
 *  sheet above sets for it. Undefined where the transistor states an expression. */
export function statedBy(tree: SheetTree, lv: Level, quantity: string): StatedBy | undefined {
  let expr = lv.line?.states[quantity]?.written;
  let path = lv.path;
  while (typeof expr === 'string' && IDENTIFIER.test(expr.trim())) {
    const { kind, at, name } = tree.meaning(expr.trim(), path, false);
    if (kind !== 'param') return undefined;
    const above = at.member && passedTo(at.member, name);
    if (above === undefined || !at.parent) return { at, param: name };
    expr = above;
    path = at.parent.path;
  }
  return undefined;
}

/** The number that a sheet file types in a transistor itself, by the name that the sheet reads it by
 *  (`M1.L`). */
function typedIn(tree: SheetTree, { line, parent }: Level, quantity: string): StatedBy | undefined {
  const written = line && inNamesOfSheet(line) ? line.states[quantity]?.written : undefined;
  if (!line || !parent || !written || tree.meanings(written, parent.path).size) return undefined;
  return { at: parent, param: `${line.name}.${quantity}` };
}

/** What sets the point that a transistor is read at. */
export interface SetterOf {
  /** The value that the designer types for it, on the transistor's own sheet or on one above, or in
   *  the transistor (typedIn). */
  readonly typed?: StatedBy;
  /** The two nodes that give it, for a voltage that does not follow from such a value. */
  readonly nodes?: readonly [string, string];
}

/** What sets a quantity of the transistor of `lv`, under the name that its table has for it (`l`,
 *  `vds`). Neither where the transistor states an expression, or where a search, a hold or a choice of
 *  the length gives the value. */
export function setterOf(tree: SheetTree, lv: Level, quantity: string): SetterOf {
  const stated = quantity === 'l' ? 'L' : quantity;
  const by = statedBy(tree, lv, stated);
  const p = by?.at.params.find((q) => q.name === by.param);
  const typed = p && !engineSolved(p) && !holds(p) && !finds(p) ? by : undefined;
  const id = `d:${lv.path}${quantity}`;
  const nodes = tree.endsOf(id);
  const relation = nodes && relationsOf(tree.graph).get(id);
  const rests = (x: StatedBy): boolean =>
    !!relation && restsOn(tree.graph, relation).has(`p:${x.at.path}${x.param}`);
  if (nodes && !(typed && rests(typed))) return { nodes };
  const set = typed ?? (by ? undefined : typedIn(tree, lv, stated));
  return set ? { typed: set } : {};
}

/** The transistors that each param of a tree states the `quantity` of (statedBy), by the path of the
 *  param (`L_d`, `bias.L`): the members down to each transistor. */
export function setBy(doc: LinedSheet, quantity: 'L' | 'gm_id'): Map<string, Level[]> {
  const tree = treeOf(doc);
  const out = new Map<string, Level[]>();
  for (const lv of tree.levels.values()) {
    const by = statedBy(tree, lv, quantity);
    if (!by) continue;
    const id = `${by.at.path}${by.param}`;
    out.set(id, [...(out.get(id) ?? []), lv]);
  }
  return out;
}

/** The members from the top sheet down to a level. */
export const chainOf = (lv: Level): Member[] =>
  lv.parent && lv.member ? [...chainOf(lv.parent), lv.member] : [];

/** The equations that read themselves or each other, each loop in the order in which one reads the next
 *  and back to the first. No order calculates them. A loop through a transistor is left out, because the
 *  calculation can search for a value there. */
export function loopedEquations(sheet: LinedSheet): string[][] {
  const tree = treeOf(sheet);
  const isEquation = (id: string): boolean => partsOf(id).kind === 'equation';
  const itself = tree.graph.relations.flatMap(({ determines: id, binds }) =>
    id && isEquation(id) && Object.values(binds ?? {}).includes(id) ? [[id]] : [],
  );
  return [...tree.graph.cycles.filter((c) => c.every(isEquation)), ...itself].map((c) =>
    loopOf(tree, c),
  );
}
