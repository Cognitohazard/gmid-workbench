// Where each node and each part stands in a circuit, as a rank that reads no name. Two circuits that
// differ only in their names, or in the order of their entries, get the same ranks. A choice between two
// parts that are equally good then always takes the same one. Pure; zero DOM.

/** Something that a circuit or its sheet says about some of its parts, nodes and statements, in a fixed
 *  order. An example is a transistor with its gate, its source, its drain and its body. */
export interface Tie {
  readonly says: string;
  readonly of: readonly string[];
}

const digits = (n: number): string => String(n).padStart(6, '0');

/**
 * The rank of each part, node and statement in `ties`. At first, all are equal. What is said about each
 * one, with the ranks of the others there, then parts them step by step until nothing changes. Those that
 * are still equal are the same parts of two equal halves, where either gives the same numbers. The first
 * one by name then comes first, and the others follow from it.
 */
export function ranksOf(ties: readonly Tie[]): ReadonlyMap<string, number> {
  const about = new Map<string, { readonly tie: Tie; readonly at: number }[]>();
  for (const tie of ties)
    for (const [at, id] of tie.of.entries()) {
      const all = about.get(id);
      if (all) all.push({ tie, at });
      else about.set(id, [{ tie, at }]);
    }
  const ids = [...about.keys()].sort();
  const ranks = new Map(ids.map((id) => [id, 0]));
  for (let count = 0; ;) {
    const texts = ids.map((id) => {
      const said = about
        .get(id)!
        .map(({ tie, at }) => `${tie.says} ${at} ${tie.of.map((x) => ranks.get(x)).join(' ')}`);
      return [digits(ranks.get(id)!), ...said.sort()].join('\n');
    });
    // Twice the place leaves a rank free before each one.
    const places = new Map([...new Set(texts)].sort().map((text, i) => [text, 2 * i + 1]));
    ids.forEach((id, i) => ranks.set(id, places.get(texts[i])!));
    if (places.size === ids.length) return ranks;
    if (places.size === count) {
      const taken = new Set<number>();
      const again = ids.filter((id) => taken.size === taken.add(ranks.get(id)!).size);
      const least = Math.min(...again.map((id) => ranks.get(id)!));
      ranks.set(
        ids.find((id) => ranks.get(id) === least)!,
        least - 1,
      );
    }
    count = places.size;
  }
}
