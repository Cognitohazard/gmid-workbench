// The conditions of a circuit that are ratios, multiplied with one another. The conditions at the nodes of
// a cascode often read the voltages of several nodes. Their products can read the voltage of one node
// alone, as the balance of that node does. The search for that voltage then waits on no other one, which
// is how a designer finds the voltages of a cascode one after the other. Pure; zero DOM.

import { times, type Product } from './products';

/** The most values that are looked for together. A larger set is left as the circuit states it. */
const MOST = 4;

const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : Math.abs(x));

/** A product to a power, which is a whole number or one over a whole number that all its powers share. */
const power = ({ k, of }: Product, n: number): Product => ({
  k: k ** n,
  of: new Map([...of].map(([f, p]) => [f, p * n])),
});

/** A ratio without the factor `f`, by a second one that has it. */
function without(ratio: Product, f: string, by: Product): Product {
  const [n, p] = [ratio.of.get(f), by.of.get(f)!];
  if (!n) return ratio;
  const both = gcd(n, p) * Math.sign(p);
  const left = times(power(ratio, p / both), power(by, n / both), -1);
  const shared = [...left.of.values()].reduce(gcd, 0);
  return shared > 1 ? power(left, 1 / shared) : left;
}

/** Each set of `n` of some values. */
function* setsOf(values: readonly string[], n: number): Generator<string[]> {
  if (!n) yield [];
  else
    for (const [i, x] of values.entries())
      for (const more of setsOf(values.slice(i + 1), n - 1)) yield [x, ...more];
}

/**
 * Multiplies `ratios`, each of which has to be one, so that each reads as few values as it can. `readsOf`
 * gives the values that a factor reads, and `others` those that each further condition reads. The result
 * says the same as the ratios. A ratio that needs no other one is in it as it came. Equal choices follow
 * `rankOf`.
 *
 * The smallest set of values comes first for which there are as many conditions that read nothing else.
 * The searches for these values then come first, so their values count as known for the next set.
 */
export function finest(
  ratios: readonly Product[],
  readsOf: (factor: string) => ReadonlySet<string>,
  others: readonly ReadonlySet<string>[],
  rankOf = (value: string): string => value,
): Product[] {
  const factors = new Map(
    ratios.flatMap(({ of }) => [...of.keys()].map((f) => [f, readsOf(f)] as const)),
  );
  const values = [...new Set([...factors.values(), ...others].flatMap((reads) => [...reads]))].sort(
    (x, y) => (rankOf(x) < rankOf(y) ? -1 : 1),
  );
  const known = new Set<string>();
  const done: Product[] = [];
  let left = [...ratios];
  /** The ratios that read the known values and `some` alone, and the ones that are left with them. */
  const within = (isRead: (reads: ReadonlySet<string>) => boolean): [Product[], Product[]] => {
    let own = left.map((now, i) => ({ now, was: left[i] }));
    const rest: Product[] = [];
    for (const [f, reads] of factors) {
      if (isRead(reads)) continue;
      const by = own.find(({ now }) => now.of.has(f));
      if (!by) continue;
      rest.push(by.was);
      own = own.flatMap((x) => (x === by ? [] : [{ ...x, now: without(x.now, f, by.now) }]));
    }
    return [own.map(({ now }) => now), rest];
  };
  for (let n = 1; left.length && n <= MOST;) {
    const open = values.filter((v) => !known.has(v));
    const next = [...setsOf(open, n)].find((some) => {
      const isRead = (reads: ReadonlySet<string>): boolean =>
        [...reads].every((v) => known.has(v) || some.includes(v));
      const [own, rest] = within(isRead);
      const more = others.filter((x) => isRead(x) && ![...x].every((v) => known.has(v)));
      if (own.length + more.length < n) return false;
      done.push(...own);
      left = rest;
      return true;
    });
    next?.forEach((v) => known.add(v));
    n = next ? 1 : n + 1;
  }
  return [...done, ...left];
}
