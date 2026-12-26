// Neither the order of the entries of a sheet file nor the names in it change a result.

import { describe, expect, it } from 'vitest';
import { apart, sizesOf } from './circuits.fixtures';
import { rename } from './change';
import type { FileSheet } from './form';
import { filled, type Pair } from './pair';
import { file, ofLibrary } from './sized.fixtures';
import { split } from './split';
import { LIBRARY, wholeFile } from '../library.fixtures';
import type { SheetResult } from '../types';

/** The same sheet with the entries of each list in the opposite order. */
function reversed(f: FileSheet): FileSheet {
  const turned = (x: unknown): unknown =>
    Array.isArray(x)
      ? [...x].reverse()
      : x && typeof x === 'object'
        ? Object.fromEntries(Object.entries(x).reverse())
        : x;
  const all = Object.entries(f).map(([key, x]) => [key, key === 'sheets' ? x : turned(x)]);
  const sheets = f.sheets?.map((s) => ({ ...s, sheet: reversed(s.sheet) })).reverse();
  return { ...(Object.fromEntries(all) as FileSheet), ...(sheets && { sheets }) };
}

/** The same sheet with other names for its nodes and its parts, which sort the other way round. `was` has
 *  the first name of each new one. */
function renamed(f: FileSheet): { readonly file: FileSheet; readonly was: Map<string, string> } {
  const { transistors = [], elements = [], blocks = [] } = f;
  const nodes = [
    ...transistors.flatMap((t) => [t.d, t.g, t.s, t.b]),
    ...elements.flatMap((e) => ('between' in e ? e.between : Object.values(e.nodes))),
    ...blocks.flatMap((b) => Object.values(b.ports ?? {})),
    ...(f.ports ?? []),
  ].filter((w): w is string => typeof w === 'string' && w !== 'gnd');
  const parts = [...transistors, ...elements, ...blocks].map((x) => x.name);
  const was = new Map<string, string>();
  let pair: Pair = split(f);
  for (const [kind, names] of [
    ['node', nodes],
    ['part', parts],
  ] as const)
    [...new Set(names)].sort().forEach((name, i) => {
      const to = `${kind[0]}${String(999 - i)}x`;
      const now = rename(pair, kind, name, to);
      if ('refused' in now) throw new Error(now.refused);
      pair = now.pair;
      was.set(to, name);
    });
  return { file: filled(pair), was };
}

describe('a library sheet with its entries in another order, and with other names', () => {
  /** The verdict of a result and of its range ends, and each number in them. */
  const saidBy = (
    res: SheetResult,
    was: ReadonlyMap<string, string> = new Map(),
  ): readonly [Map<string, number>, readonly unknown[]] => {
    const named = (x: string): string => x.replace(/[np]\d{3}x/g, (to) => was.get(to)!);
    const all = [res, ...(res.rangeEnds ?? [])];
    const numbers = all.flatMap((r, i) => [
      ...[...sizesOf(r as SheetResult)].flatMap(([n, s]) =>
        (['W', 'id', 'vgs'] as const).map((q) => [`${i} ${named(n)}.${q}`, s[q]] as const),
      ),
      ...r.checks.map((c) => [`${i} ${named(c.id)}`, c.lhsValue] as const),
    ]);
    const values = Object.entries(res.values).map(([n, x]) => [named(n), x] as const);
    return [new Map([...values, ...numbers]), all.map((r) => r.verdict?.verdict)];
  };
  const ways: [string, (f: FileSheet) => ReturnType<typeof renamed>][] = [
    ['another order', (f) => ({ file: reversed(f), was: new Map() })],
    ['other names', renamed],
    ['both', (f) => renamed(reversed(f))],
  ];
  const results = new Map<string, readonly SheetResult[]>();
  /** The results of a library sheet whose numbers stand in the fields. A name that says no more than its
   *  field is gone then, as in a sheet that a designer renames. */
  const inFields = (path: string): readonly SheetResult[] => {
    const found = results.get(path) ?? file(filled(split(wholeFile(path))));
    results.set(path, found);
    return found;
  };
  const cases = [...LIBRARY.keys()].flatMap((path) =>
    ways.map(([way, change]) => [way, path, change] as const),
  );
  it.each(cases)('%s: %s', (_, path, change) => {
    const { file: other, was } = change(wholeFile(path));
    const now = file(other);
    (was.size ? inFields : ofLibrary)(path).forEach((res, i) => {
      const [[numbers, verdicts], [is, verdictsNow]] = [saidBy(res), saidBy(now[i], was)];
      expect(verdictsNow).toEqual(verdicts);
      expect([...is.keys()].sort()).toEqual([...numbers.keys()].sort());
      const far = [...numbers].filter(
        ([n, x]) => Number.isFinite(x) && !(apart(x, is.get(n)!) <= 1e-6),
      );
      expect(far).toEqual([]);
    });
  });
});
