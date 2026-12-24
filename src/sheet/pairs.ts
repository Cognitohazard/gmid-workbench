// Which balance finds which value, where several values have to meet several balances. Pure; zero DOM.

/** A value that a balance can find, and how much the value moves that balance: more than zero, up to one. */
export interface Pair {
  readonly balance: string;
  readonly value: string;
  readonly moves: number;
}

/** What a sum of logarithms has to gain, so that rounding is not taken for a better choice. */
const TINY = 1e-9;

/**
 * The value that each balance finds. As many balances as possible have one, and of these choices it is the
 * one where the product of `moves` is the largest. No value then has a balance that it hardly moves where
 * another choice avoids it. The first pairs come first where two choices are equal.
 */
export function strongestPairs(pairs: readonly Pair[]): Map<string, string> {
  const taken = new Map<string, Pair>();
  for (;;) {
    // The best way from a balance without a value to each value. On this way, each balance gives up its
    // value for the next one.
    const gains = new Map(pairs.map((p) => [p.balance, 0]));
    for (const p of taken.values()) gains.set(p.balance, -Infinity);
    const reached = new Map<string, { readonly gain: number; readonly by: Pair }>();
    for (let isBetter = true; isBetter;) {
      isBetter = false;
      for (const by of pairs) {
        const gain = gains.get(by.balance)! + Math.log(by.moves);
        const now = taken.get(by.value);
        if (now === by || !(gain > (reached.get(by.value)?.gain ?? -Infinity) + TINY)) continue;
        reached.set(by.value, { gain, by });
        if (now) gains.set(now.balance, gain - Math.log(now.moves));
        isBetter = true;
      }
    }
    const free = [...reached].filter(([value]) => !taken.has(value));
    if (!free.length) return new Map([...taken.values()].map((p) => [p.balance, p.value]));
    const valueOf = new Map([...taken].map(([value, p]) => [p.balance, value]));
    let [next]: [string | undefined, unknown] = free.reduce((x, y) =>
      y[1].gain > x[1].gain + TINY ? y : x,
    );
    while (next !== undefined) {
      const { by } = reached.get(next)!;
      taken.set(next, by);
      next = valueOf.get(by.balance);
    }
  }
}
