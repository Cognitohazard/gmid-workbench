// What sets a quantity of a transistor: the typed value that its line reads, such as the one that is its
// length, or the two nodes that give a voltage. Structural: no table is read. Pure; zero DOM.

import { inNamesOfSheet, passedTo, type LinedSheet } from './lines';
import { relationsOf, restsOn, treeOf, type Level, type SheetTree } from './structure';
import { IDENTIFIER, engineSolved, finds, holds } from './types';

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
