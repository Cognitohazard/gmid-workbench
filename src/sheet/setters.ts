// What sets a quantity of a transistor: the typed value that its line reads, such as the one that is its
// length, or the two nodes that give a voltage. Structural: no table is read. Pure; zero DOM.

import { scalarScope } from '../expr';
import { valueIn } from './forms';
import { passedTo, type LinedSheet } from './lines';
import { NO_WARN, evalScalar } from './scalar';
import { partsOf, type Level } from './meaning';
import { relationsOf, restsOn, type RelationKind } from './graph';
import { treeOf, type SheetTree } from './structure';
import { IDENTIFIER, engineSolved, finds } from './types';

/** A param that a transistor's line states a quantity by. */
export interface StatedBy {
  /** The level that holds the param. */
  readonly at: Level;
  readonly param: string;
}

/** The param whose value alone the transistor of `lv` states as its `quantity`, read through what each
 *  sheet above sets for it. Undefined where the transistor states an expression. */
export const statedBy = (tree: SheetTree, lv: Level, quantity: string): StatedBy | undefined =>
  paramOf(tree, lv.line?.states[quantity]?.expr, lv.path);

/** The param whose value alone an expression of the sheet at `path` is, read through what each sheet above
 *  sets for it. */
export function paramOf(
  tree: SheetTree,
  expr: string | undefined,
  path: string,
): StatedBy | undefined {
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
  const written = line ? line.states[quantity]?.expr : undefined;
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
  const typed = p && !engineSolved(p) && !finds(p) ? by : undefined;
  const id = `d:${lv.path}${quantity}`;
  const nodes = tree.endsOf(id);
  const relation = nodes && relationsOf(tree.graph).get(id);
  const rests = (x: StatedBy): boolean =>
    !!relation && restsOn(tree.graph, relation).has(`p:${x.at.path}${x.param}`);
  if (nodes && !(typed && rests(typed))) return { nodes };
  const set = typed ?? (by ? undefined : typedIn(tree, lv, stated));
  return set ? { typed: set } : {};
}

/** The place where the length of a transistor is written: a param, an equation, or by its name on the sheet
 *  (`M1.L`) the length that the sheet writes in a transistor or sets for a block. */
export interface LengthSource extends StatedBy {
  /** The length that is typed there. Absent where an expression gives it or the tool finds it. */
  readonly typed?: number;
}

/** Where the length of the transistor of `lv` is written, also for one that takes the length of another
 *  transistor. Undefined where the place has no value. */
export function lengthSource(
  tree: SheetTree,
  lv: Level,
  passed: readonly Level[] = [],
): LengthSource | undefined {
  const { line, parent } = lv;
  const written = line?.states.L?.expr;
  if (!line || typeof written !== 'string' || passed.includes(lv)) return undefined;
  return parent
    ? sourceOf(written, lv, { at: parent, param: `${line.name}.L` })
    : sourceOf(written, lv, { at: lv, param: 'L' });

  /** `expr` is read at `from`, and it is written at `place`. */
  function sourceOf(expr: string, from: Level, place: StatedBy): LengthSource | undefined {
    if (!tree.meanings(expr, from.path, false).size) {
      const typed = evalScalar(expr, {}, scalarScope({}), NO_WARN, place.param);
      return typed === undefined ? undefined : { ...place, typed };
    }
    if (!IDENTIFIER.test(expr.trim())) return place;
    const { kind, at, name } = tree.meaning(expr.trim(), from.path, false);
    if (kind === 'device' && name === 'L') return lengthSource(tree, at, [...passed, lv]);
    if (kind === 'equation') return { at, param: name };
    if (kind !== 'param') return place;
    const { member, parent: above } = at;
    const set = member && passedTo(member, name);
    if (set !== undefined && above)
      return sourceOf(set, above, { at: above, param: `${member!.name}.${name}` });
    const p = at.params.find((q) => q.name === name)!;
    if (engineSolved(p) || finds(p) || p.open === 'find') return { at, param: name };
    return Number.isFinite(p.value) ? { at, param: name, typed: p.value } : undefined;
  }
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

/** What gives a number without a table: a typed value, an equation, and what a sheet or a transistor
 *  states. */
const WRITTEN: ReadonlySet<RelationKind> = new Set(['value', 'equation', 'override', 'given']);

/** The length of a transistor that follows from a value of the top sheet. */
export interface LengthFrom {
  /** The transistor that has the length. */
  readonly of: Level;
  /** The length where the values of the top sheet in `set` have those numbers. Undefined where it follows
   *  from a calculated value too, because it then has no number before the calculation. */
  readonly at: (set: Readonly<Record<string, number>>) => number | undefined;
}

/** Each length that follows from the value `name` of the top sheet, also through an equation, such as
 *  `2*L_in`. */
export function lengthsFrom(doc: LinedSheet, name: string): LengthFrom[] {
  const { levels, graph } = treeOf(doc);
  const relations = relationsOf(graph);
  const at = (length: string, set: Readonly<Record<string, number>>): number | undefined => {
    const known = new Map(Object.entries(set).map(([n, x]) => [`p:${n}`, x as number | undefined]));
    const numberOf = (id: string): number | undefined => {
      if (known.has(id)) return known.get(id);
      // An expression that reads itself has no number.
      known.set(id, undefined);
      const x = relations.get(id);
      if (!x || x.determines === null || !WRITTEN.has(x.kind)) return undefined;
      const { path, name } = partsOf(id);
      const scope = Object.entries(x.binds ?? {}).flatMap(([n, of]) => {
        const v = numberOf(of);
        return v === undefined ? [] : [[n, v] as const];
      });
      const v =
        x.expr === undefined
          ? levels.get(path)?.params.find((p) => p.name === name)?.value
          : valueIn(x.expr, scalarScope(Object.fromEntries(scope)));
      known.set(id, v);
      return v;
    };
    return numberOf(length);
  };
  return [...levels.values()].flatMap((of) => {
    const id = `d:${of.path}L`;
    const stated = of.line && relations.get(id);
    return stated && restsOn(graph, stated).has(`p:${name}`)
      ? [{ of, at: (set): number | undefined => at(id, set) }]
      : [];
  });
}
