// The list of the values that a search finds (CircuitGraph.searched): which ones are found together, and in
// which order. Everything that asks this reads the one list.

import { describe, expect, it } from 'vitest';
import { Calculation, valueOf, type Pass } from './calculate';
import { openCircuit, withSearches } from './circuit';
import { evaluateLines } from './eval';
import { filled, nodesOf, readSheet, rename, split, type FileSheet, type Pair } from './file';
import { olderForm } from './lines.fixtures';
import { LIBRARY, table, wholeFile } from './library.fixtures';
import { runSheet } from './index';
import { searchOrder, searchPlan, solvedReadBy, treeOf } from './structure';
import { solvedValuesIn, type SheetDoc, type SheetResult } from './types';

const library = [...LIBRARY.keys()].map((path) => ({ path, file: wholeFile(path) }));
const fileOf = (path: string): FileSheet => library.find((e) => e.path === path)!.file;
const calculated = (file: FileSheet): SheetResult =>
  evaluateLines(readSheet(file).lines!, table, undefined, { rangePoint: 'none' });
const listOf = (file: FileSheet) => treeOf(readSheet(file).lines!).graph.searched;

/** A sheet with the width that its design has typed in some transistors, in place of their gm/ID. */
function withWidths(path: string, names: readonly string[]): FileSheet {
  const file = fileOf(path);
  const { values } = calculated(file);
  const transistors = file.transistors!.map((t) => {
    if (!names.includes(t.name)) return t;
    const { gm_id: _, ...rest } = t as unknown as Record<string, unknown>;
    return { ...rest, W: values[`${t.name}__W`] };
  });
  return { ...file, transistors } as FileSheet;
}

describe('the list of what is searched together', () => {
  it('has the voltages that a typed width ties together in the telescopic OTA', () => {
    const file = withWidths('otas/telescopic-cascode-ota', ['mirr']);
    expect(listOf(file)).toEqual([['V(a)'], ['V(b)'], ['V(tail)', 'V(ar)', 'V(br)']]);
  });

  it('is what the searches of each library sheet take', () => {
    for (const { path, file } of library) {
      const { graph } = treeOf(readSheet(file).lines!);
      const steps = searchPlan(graph, graph.searched.flat());
      expect(steps, path).toEqual(graph.searched.map((names) => ({ names })));
    }
  });

  const TYPED = [
    ['otas/telescopic-cascode-ota', 'mirr'],
    ['otas/telescopic-cascode-ota', 'casc_nr'],
    ['otas/gain-boosted-cascode-ota', 'casc_p'],
    ['otas/folded-cascode-ota', 'inr'],
  ] as const;

  it.each(TYPED)(
    'has the same groups in any order of the lines, and with other names: %s, W of %s',
    (path, name) => {
      const file = withWidths(path, [name]);
      // Each node gets a name at another place in the alphabet, so a choice by name falls the other way.
      const other = (node: string): string =>
        node === 'gnd' ? node : `${String.fromCharCode(219 - node.charCodeAt(0))}_${node}`;
      const renamed = filled(
        [...nodesOf(file)].reduce((pair: Pair, node) => {
          const change = rename(pair, 'node', node, other(node));
          return 'pair' in change ? change.pair : pair;
        }, split(file)),
      );
      const turned = { ...renamed, transistors: [...renamed.transistors!].reverse() };
      const inOther = (n: string): string =>
        n.replace(/V\((\w+)\)/, (_, w: string) => `V(${other(w)})`);
      const groups = (list: readonly (readonly string[])[]) =>
        list.map((set) => [...set].sort()).sort();
      const was = listOf(file);
      expect(was.length).toBeGreaterThan(0);
      expect(groups(listOf(turned))).toEqual(groups(was.map((set) => set.map(inOther))));
    },
  );

  // A proof takes a value that a statement does not read as one that cannot move it.
  it('knows each searched value that moves a statement', () => {
    /** How far the two sides of the statement of a searched value are apart. */
    const apart = ({ of, ...pass }: Pass, name: string): number => {
      const { lhs, rhs } = of.order.sides.get(name)!;
      return valueOf(lhs, { of, ...pass })! - valueOf(rhs, { of, ...pass })!;
    };
    let moved = 0;
    const typed = TYPED.map(([path, name]) => ({ path, file: withWidths(path, [name]) }));
    for (const { path, file } of [...library, ...typed]) {
      const lines = readSheet(file).lines!;
      const doc = withSearches({ doc: lines, table, resolveDevice: undefined });
      const circuit = openCircuit({ doc, table, resolveDevice: undefined });
      const at = solvedValuesIn(calculated(file));
      const names = circuit.graph.searched.flat();
      if (names.some((n) => !Number.isFinite(at[n]))) continue;
      const calculation = new Calculation(circuit);
      const from = calculation.run(at);
      const before = new Map(names.map((n) => [n, apart(from, n)]));
      for (const name of names) {
        const to = calculation.run({ ...at, [name]: at[name] * 1.001 });
        for (const n of names) {
          if (apart(to, n) === before.get(n)) continue;
          moved++;
          expect(solvedReadBy(circuit.graph, n), `${path}: ${name} moves ${n}`).toContain(name);
        }
      }
    }
    expect(moved).toBeGreaterThan(80);
  });

  // In a sheet of the older form each value is searched with its own statement, so a statement that another value moves waits for it.
  it.each([
    ['each reads only the other', ['Y^2', '4'], ['X^3', '8'], [['X', 'Y']]],
    ['one reads only the other', ['Y^2', '4'], ['X*Y', '8'], [['X', 'Y']]],
    ['one reads neither', ['A', '1'], ['X*Y', '8'], [['X'], ['Y']]],
  ] as const)(
    'gives no number where a statement does not read its own value: %s',
    (_, x, y, groups) => {
      const found = (
        name: string,
        [lhs, rhs]: readonly [string, string],
      ): SheetDoc['params'][number] => ({
        name,
        role: 'choice',
        value: 1,
        min: 0.1,
        max: 10,
        designConstraint: { lhs, rhs },
      });
      const doc = olderForm({
        formatVersion: 2,
        title: 'two values',
        params: [{ name: 'A', role: 'spec', value: 1 }, found('X', x), found('Y', y)],
        equations: [{ name: 'e', expr: 'X * Y' }],
        checks: [],
      });
      expect(searchOrder(doc)).toEqual(groups);
      const res = runSheet(doc, table);
      expect(res.verdict?.verdict).toBe('undetermined');
      expect(res.values.e).toBeUndefined();
    },
  );
});
