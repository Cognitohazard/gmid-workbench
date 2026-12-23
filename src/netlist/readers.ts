// Which expressions of a sheet read a part at a node. Where a netlist has something else at that
// node, these are the expressions to look at again. The list says nothing about whether an expression
// is right, and it cannot name one that is missing.

import { DERIVED_QUANTITIES } from '../namespace';
import { PATH_SEP, childPath, joinProvide, namesOf, type SheetDoc } from '../sheet/types';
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

/** An expression with the full name of what it gives and of everything that it reads. */
interface Entry {
  reader: Reader;
  gives?: string;
  reads: readonly string[];
}

/** Every expression of a sheet and its blocks. A full name carries the names of the blocks above it, as
 *  a name does that a block provides: `Rout` of block `s1` is `s1__Rout` at the top. */
function entriesOf(doc: SheetDoc): Entry[] {
  const out: Entry[] = [];
  const visit = (d: SheetDoc, block: string, prefix: string): void => {
    const add = (
      kind: Reader['kind'],
      name: string,
      exprs: readonly (string | undefined)[],
      gives?: string,
      at = block,
      label?: string,
    ): void => {
      const reads = exprs.flatMap((e) => namesOf(e)).map((n) => prefix + n);
      if (reads.length)
        out.push({
          reader: { kind, name, ...(label ? { label } : {}), block: at },
          reads,
          ...(gives ? { gives } : {}),
        });
    };
    for (const p of d.params) {
      const c = p.designConstraint;
      add('value', p.name, [p.solveFor, c?.lhs, c?.rhs], prefix + p.name, block, p.label);
    }
    for (const b of d.blocks ?? []) {
      const inner = prefix + joinProvide(b.name, '');
      const path = childPath(block, b.name);
      for (const [k, e] of Object.entries(b.params ?? {})) {
        const { label } = b.doc?.params.find((p) => p.name === k) ?? {};
        add('input', k, [e], inner + k, path, label);
      }
      if (b.doc) visit(b.doc, path, inner);
    }
    for (const e of d.equations) add('value', e.name, [e.expr], prefix + e.name);
    for (const c of d.checks) add('check', c.label ?? c.id, [c.lhs, c.rhs]);
  };
  visit(doc, '', '');
  return out;
}

/** What the full name of anything in a block starts with. */
const prefixOf = (blocks: readonly string[]): string =>
  blocks.map((b) => joinProvide(b, '')).join('');

/** The sheet of a block, by the names of the blocks that lead to it. */
export const sheetAt = (doc: SheetDoc, blocks: readonly string[]): SheetDoc | undefined =>
  blocks.reduce<SheetDoc | undefined>((d, b) => d?.blocks?.find((x) => x.name === b)?.doc, doc);

/** The names of the values that an element of the sheet takes, by full name. A value that a block is
 *  given as one name of its parent is that name too. */
function valuesOf(doc: SheetDoc, element: string, entries: readonly Entry[]): string[] {
  const { blocks, name } = blocksOfComponent(element);
  const value = sheetAt(doc, blocks)?.elements?.find((e) => e.name === name)?.value;
  const out = namesOf(value).map((n) => prefixOf(blocks) + n);
  for (const n of out) {
    const given = entries.find((e) => e.reader.kind === 'input' && e.gives === n);
    if (given?.reads.length === 1) out.push(given.reads[0]);
  }
  return out;
}

/**
 * The expressions of `doc` that read a part at a node, where `at` lists the terminals of the sheet
 * there. A sheet that reads none of them gives an empty list, which is an answer of its own.
 */
export function equationsAt(doc: SheetDoc, at: readonly TerminalAt[]): Readers {
  const entries = entriesOf(doc);
  const tests = at.map(({ part, terminal }): ((full: string) => boolean) => {
    if (terminal === 'end') {
      const names = new Set(valuesOf(doc, part, entries));
      return (n) => names.has(n);
    }
    const prefix = prefixOf(deviceOfName(part).split(PATH_SEP).filter(Boolean));
    const belongs = quantitiesAt(terminal);
    return (n) => n.startsWith(prefix) && belongs(n.slice(prefix.length));
  });
  const direct = entries.filter((e) => e.reads.some((n) => tests.some((t) => t(n))));
  const seen = new Set(direct);
  const given = new Set(direct.flatMap((e) => (e.gives ? [e.gives] : [])));
  for (let more = true; more;) {
    more = false;
    for (const e of entries)
      if (!seen.has(e) && e.reads.some((n) => given.has(n))) {
        seen.add(e);
        if (e.gives) given.add(e.gives);
        more = true;
      }
  }
  return { direct: direct.map((e) => e.reader), later: seen.size - direct.length };
}
