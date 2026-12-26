// Questions about what depends on what in a sheet: what a name stands for, which names an expression
// rests on that stand for nothing, and which values read each other in a loop. Each is answered from
// the one graph of the sheet and the one rule for what a name stands for (meaning.ts). Structural: no
// table is read. Pure; zero DOM.

import type { LinedSheet, Member } from './lines';
import { COORDINATES, partsOf, type Level, type NameMeaning } from './meaning';
import { reach, relationsOf } from './graph';
import { treeOf, type SheetTree } from './structure';
import { PATH_SEP, engineSolved, isConstantName } from './types';

/** A block path (`a.b`, `''` at the top) as the prefix that the names of its level carry. */
export const levelPrefix = (level: string): string => (level === '' ? '' : `${level}${PATH_SEP}`);

/** Whether a name stands for a constant or for a value that the designer types, which no search changes. */
export function isTyped({ kind, name, at }: NameMeaning): boolean {
  const p = kind === 'param' && at.params.find((q) => q.name === name);
  return p ? !engineSolved(p) : kind === 'value' && isConstantName(name);
}

/** The names that stand for nothing on the sheet and that the expression `expr` of its top rests on, directly
 *  or through others. A quantity of a transistor that nothing on the sheet reads follows from its whole
 *  sizing. */
export function unresolvedIn(doc: LinedSheet, expr: string): string[] {
  const tree = treeOf(doc);
  const by = relationsOf(tree.graph);
  const { ids, unplaced } = tree.reads(expr, '');
  const sizing = (id: string): string[] =>
    partsOf(id).kind === 'device' ? COORDINATES.map((q) => `d:${partsOf(id).path}${q}`) : [];
  const reached = reach(ids, (id) => by.get(id)?.reads ?? sizing(id));
  return [...new Set([...unplaced, ...[...reached].flatMap((id) => by.get(id)?.unplaced ?? [])])];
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
