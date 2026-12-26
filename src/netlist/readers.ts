// Which expressions of a sheet read a part at a node. Where a netlist has something else at that
// node, these are the expressions to look at again. The list says nothing about whether an expression
// is right, and it cannot name one that is missing.

import { namesOf } from '../expr';
import { DERIVED_QUANTITIES } from '../namespace';
import { isLine, type LinedSheet } from '../sheet/lines';
import { givenBy, reach, relationsOf, type StructureRelation } from '../sheet/graph';
import { partsOf, type Level } from '../sheet/meaning';
import { treeOf, type SheetTree } from '../sheet/structure';
import { PATH_SEP } from '../sheet/types';
import { blocksOfComponent, deviceOfName, type TerminalAt } from './compare';

/** An expression of the sheet, by what it gives. */
export interface Reader {
  /** `value`: an equation, or a value that the sheet solves for. `check`: a check. `input`: a value
   *  that a block is given. */
  readonly kind: 'value' | 'check' | 'input';
  /** The name in its sheet; for a check its label, and its id where it has none. */
  readonly name: string;
  /** What the sheet calls it on the screen, where it gives a label. */
  readonly label?: string;
  /** The path of the block that holds it, `''` for the sheet itself. For an `input`, the block that
   *  is given the value. */
  readonly block: string;
}

export interface Readers {
  /** What reads a part at the node, in the order of the sheet. */
  readonly direct: readonly Reader[];
  /** How many more expressions read one of those results, directly or through others. */
  readonly later: number;
}

/** The quantities of a transistor that belong to what one of its terminals connects to: at a drain or
 *  a source its current, its output conductance and the capacitances of that terminal, and at a gate
 *  the gate capacitances. A derived quantity belongs to it where its definition reads one of them. */
function quantitiesAt(terminal: TerminalAt['terminal']): (name: string) => boolean {
  if (terminal === 'b' || terminal === 'end') return () => false;
  const own = (q: string): boolean =>
    (terminal !== 'g' && q === 'gds') ||
    (/^c[gdsb][gdsb]$/.test(q) && q.slice(1).includes(terminal)) ||
    q === `cj${terminal}`;
  const derived = new Set(
    DERIVED_QUANTITIES.filter((d) => namesOf(d.expr).some(own)).map((d) => d.key),
  );
  return (q) => own(q) || derived.has(q) || (terminal !== 'g' && q === 'id');
}

/** An expression of the sheet, with the quantity that it gives and those that it reads, by their ids in
 *  the graph of the sheet. */
interface Entry {
  readonly reader: Reader;
  readonly gives?: string;
  readonly reads: readonly string[];
}

/** The path of a level as a reader names it, `''` for the sheet itself. */
const blockOf = (lv: Level): string => lv.path.slice(0, -PATH_SEP.length);

/** Every expression of a sheet and its blocks that gives a value, and every check, in the order of the
 *  file. */
function entriesOf(tree: SheetTree): Entry[] {
  // The capacitance of a node adds up what the parts have there, so what reads it reads those too.
  const sums = new Map(
    tree.graph.relations.filter((x) => x.kind === 'capacitance').map((x) => [givenBy(x), x.reads]),
  );
  const withParts = (ids: readonly string[]): readonly string[] =>
    ids.flatMap((id) => [id, ...(sums.get(id) ?? [])]);
  const given = (kind: StructureRelation['kind'], lv: Level): Entry[] =>
    tree.graph.relations
      .filter((x) => x.kind === kind && x.level === lv.path)
      .map((x) => {
        const gives = givenBy(x);
        const { name } = partsOf(gives);
        const label = kind !== 'equation' && lv.params.find((p) => p.name === name)?.label;
        return {
          reader: {
            kind: kind === 'override' ? 'input' : 'value',
            name,
            ...(label ? { label } : {}),
            block: blockOf(lv),
          },
          gives,
          reads: withParts(Object.values(x.binds ?? {})),
        };
      });
  const visit = (lv: Level): Entry[] => [
    ...given('constraint', lv),
    // A relation that the sheet requires can give another value than a searched one.
    ...given('value', lv).filter((e) => e.reads.some((id) => id !== e.gives)),
    ...[...lv.kids.values()].flatMap((kid) => [...given('override', kid), ...visit(kid)]),
    ...given('equation', lv),
    ...(isLine(lv.at) ? [] : lv.at.checks).map((c): Entry => ({
      reader: { kind: 'check', name: c.label ?? c.id, block: blockOf(lv) },
      reads: withParts([c.lhs, c.rhs].flatMap((e) => tree.reads(e, lv.path).ids)),
    })),
  ];
  return visit(tree.levels.get('') as Level);
}

/** The path of a level, by the names of the blocks that lead to it. */
export const pathOfBlocks = (blocks: readonly string[]): string =>
  blocks.map((b) => b + PATH_SEP).join('');

/** The quantities that an element of the sheet takes its value from. A value that a block is given as
 *  one name of its parent is that quantity too. */
function valuesOf(tree: SheetTree, element: string): ReadonlySet<string> {
  const { blocks, name } = blocksOfComponent(element);
  const path = pathOfBlocks(blocks);
  const at = tree.levels.get(path)?.at;
  const elements = at && !isLine(at) ? at.elements : undefined;
  const value = elements?.find((e) => e.name === name)?.value;
  const relations = relationsOf(tree.graph);
  return reach(tree.reads(value, path).ids, (id) => {
    const given = relations.get(id);
    const from = given?.kind === 'override' ? Object.values(given.binds ?? {}) : [];
    return from.length === 1 ? from : undefined;
  });
}

/**
 * The expressions of `doc` that read a part at a node, where `at` lists the terminals of the sheet
 * there. A sheet that reads none of them gives an empty list, which is an answer of its own.
 */
export function equationsAt(doc: LinedSheet, at: readonly TerminalAt[]): Readers {
  const tree = treeOf(doc);
  const entries = entriesOf(tree);
  const tests = at.map(({ part, terminal }): ((id: string) => boolean) => {
    if (terminal === 'end') {
      const values = valuesOf(tree, part);
      return (id) => values.has(id);
    }
    const device = deviceOfName(part);
    const belongs = quantitiesAt(terminal);
    return (id) => {
      const { kind, path, name } = partsOf(id);
      return kind === 'device' && path === (device && `${device}${PATH_SEP}`) && belongs(name);
    };
  });
  const direct = entries.filter((e) => e.reads.some((id) => tests.some((t) => t(id))));
  const given = reach(
    direct.flatMap((e) => e.gives ?? []),
    (id) => entries.flatMap((e) => (e.gives && e.reads.includes(id) ? [e.gives] : [])),
  );
  const later = entries.filter((e) => !direct.includes(e) && e.reads.some((id) => given.has(id)));
  return { direct: direct.map((e) => e.reader), later: later.length };
}
