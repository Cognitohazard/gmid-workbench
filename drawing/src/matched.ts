// Which transistors of a circuit are drawn to match: the two sides of a differential pair with what
// stands on them, and the outputs of a current mirror. The rule reads only the type and the nodes of
// each transistor. The caller tells how the sizes compare, so a netlist, a sheet and a drawing can
// all use it. The comparison with a netlist and the reading of a sheet from one ask this rule too, so a
// change here can alter a result there. Pure and deterministic; zero DOM.

/** A transistor as the rule reads it. */
export interface PlacedTransistor {
  readonly polarity: 'n' | 'p';
  readonly nodes: Readonly<Record<'d' | 'g' | 's' | 'b', string>>;
}

/** Whether two transistors carry currents in the ratio of their sizes: one type, one gate node and
 *  one source node. */
export const isMirror = (a: PlacedTransistor, b: PlacedTransistor): boolean =>
  a.polarity === b.polarity && a.nodes.g === b.nodes.g && a.nodes.s === b.nodes.s;

/**
 * Whether two transistors are the two sides of a differential pair. They have one type and one
 * source node, and each has a gate node of its own. `held` tells whether a node is a supply or
 * ground. Transistors that share only such a node are not a pair, unless each has its gate at the
 * drain of the other one, as in a latch.
 */
export const isPair = (
  a: PlacedTransistor,
  b: PlacedTransistor,
  held: (node: string) => boolean,
): boolean =>
  a.polarity === b.polarity &&
  a.nodes.s === b.nodes.s &&
  a.nodes.g !== b.nodes.g &&
  (!held(a.nodes.s) || (a.nodes.g === b.nodes.d && b.nodes.g === a.nodes.d));

/** Two transistors that are drawn to match, by their index in the list. `a` comes first there. */
export interface Match {
  readonly kind: 'mirror' | 'pair';
  readonly a: number;
  readonly b: number;
}

/** How far a ratio of two sizes may be from another one before the two differ. */
const RATIO_TOL = 1e-6;
const near = (x: number | undefined, y: number | undefined): boolean =>
  x !== undefined && y !== undefined && Math.abs(x / y - 1) <= RATIO_TOL;

/** The terminals that the rule compares. The body follows from the well, so it says nothing. */
const COMPARED = ['d', 'g', 's'] as const;

/** The items by their key, each group in the order of the items. */
export function grouped<T>(items: Iterable<T>, keyOf: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = out.get(key);
    if (group) group.push(item);
    else out.set(key, [item]);
  }
  return out;
}

/**
 * Every match that the connections show and the sizes confirm. `ratio` gives the width of the second
 * transistor over the width of the first one, or undefined where the two do not compare, for example
 * because their lengths differ. A drawing has no sizes, so it gives 1.
 *
 * The rule starts at the mirrors and the differential pairs, and follows the circuit from there. The
 * cascodes with one gate node that stand on a mirror are a mirror too, and they have its ratio. Two
 * transistors match when they stand in the same way on the two sides of a pair, for example the loads
 * and the cascodes. They have equal sizes.
 *
 * Every transistor of a mirror matches the first one of it. Two transistors can be both a mirror and
 * a part of a pair, and then the list has them twice.
 */
export function matchesOf(
  transistors: readonly PlacedTransistor[],
  held: (node: string) => boolean,
  ratio: (a: number, b: number) => number | undefined,
): Match[] {
  const all = transistors.map((_, i) => i);
  const equal = (a: number, b: number): boolean => near(ratio(a, b), 1);
  const standing = grouped(all, (i) => `${transistors[i].polarity} ${transistors[i].nodes.s}`);

  // The mirrors: each as the transistors of one gate and one source node that compare.
  const mirrors: number[][] = [];
  const add = (into: number[][], i: number, fits: (first: number) => boolean): void => {
    const mirror = into.find(([first]) => fits(first));
    if (mirror) mirror.push(i);
    else into.push([i]);
  };
  for (const group of grouped(all, (i) => {
    const { polarity, nodes } = transistors[i];
    return `${polarity} ${nodes.g} ${nodes.s}`;
  }).values()) {
    const apart: number[][] = [];
    for (const i of group) add(apart, i, (first) => ratio(first, i) !== undefined);
    mirrors.push(...apart.filter((m) => m.length > 1));
  }
  // The list grows while the loop runs, because a second cascode can stand on the first one.
  const cascodes = new Set<number>();
  for (const mirror of mirrors) {
    const { polarity } = transistors[mirror[0]];
    /** The transistor of the mirror that each cascode stands on. */
    const under = new Map<number, number>();
    for (const low of mirror) {
      const { d } = transistors[low].nodes;
      if (held(d)) continue;
      for (const i of standing.get(`${polarity} ${d}`) ?? [])
        if (!under.has(i) && !cascodes.has(i)) under.set(i, low);
    }
    const stacked = [...under.keys()].sort((a, b) => a - b);
    for (const group of grouped(stacked, (i) => transistors[i].nodes.g).values()) {
      const apart: number[][] = [];
      for (const i of group)
        add(apart, i, (first) => near(ratio(first, i), ratio(under.get(first)!, under.get(i)!)));
      for (const m of apart) {
        if (m.every((i) => transistors[i].nodes.s === transistors[m[0]].nodes.s)) continue;
        mirrors.push(m);
        for (const i of m) cascodes.add(i);
      }
    }
  }
  /** The mirrors that have a transistor with its drain at a node, with that transistor. */
  const drains = grouped(
    mirrors.flatMap((mirror) => mirror.map((i) => ({ mirror, i }))),
    ({ i }) => transistors[i].nodes.d,
  );
  /** Whether two nodes are the drains of two equal transistors of one mirror. */
  const onMirror = (x: string, y: string): boolean =>
    !!drains
      .get(x)
      ?.some((p) => drains.get(y)?.some((q) => p.mirror === q.mirror && equal(p.i, q.i)));

  const pairs: Match[] = [];
  /** The node that lies across from a node, on the other side of the pair. */
  const across = new Map<string, string>();
  const paired = new Set<number>();
  const pair = (a: number, b: number): void => {
    pairs.push({ kind: 'pair', a, b });
    paired.add(a).add(b);
    for (const t of COMPARED) {
      const [x, y] = [transistors[a].nodes[t], transistors[b].nodes[t]];
      if (x === y || held(x) || held(y) || across.has(x) || across.has(y)) continue;
      across.set(x, y).set(y, x);
    }
  };
  // Transistors on the same nodes are one transistor drawn in parts. They mirror each other, so the
  // first one is enough here.
  const single = [
    ...grouped(all, (i) => {
      const { polarity, nodes } = transistors[i];
      return [polarity, ...COMPARED.map((t) => nodes[t])].join(' ');
    }).values(),
  ].map(([first]) => first);
  for (const group of grouped(single, (i) => transistors[i].nodes.s).values())
    group.forEach((a, k) => {
      for (const b of group.slice(k + 1))
        if (isPair(transistors[a], transistors[b], held) && equal(a, b)) pair(a, b);
    });

  /** On how many terminals two transistors stand in the same way, or undefined where they can not
   *  be the two sides of one pair. */
  const alike = (a: number, b: number): number | undefined => {
    let count = 0;
    for (const t of COMPARED) {
      const [x, y] = [transistors[a].nodes[t], transistors[b].nodes[t]];
      if (x === y || across.get(x) === y || (t === 's' && onMirror(x, y))) count++;
      else if (held(x) || held(y) || across.has(x) || across.has(y)) return undefined;
    }
    return count;
  };
  const at = {
    d: grouped(single, (i) => transistors[i].nodes.d),
    g: grouped(single, (i) => transistors[i].nodes.g),
    s: grouped(single, (i) => transistors[i].nodes.s),
  };
  for (;;) {
    const found = new Map<string, { a: number; b: number; count: number }>();
    for (const [x, y] of across)
      for (const t of COMPARED)
        for (const a of at[t].get(x) ?? [])
          for (const b of at[t].get(y) ?? []) {
            if (a >= b || paired.has(a) || paired.has(b) || !equal(a, b)) continue;
            if (transistors[a].polarity !== transistors[b].polarity) continue;
            const count = alike(a, b);
            // Few transistors have their source at an inner node, so two sources across from each
            // other are enough. Many meet at a drain or a gate node, so there a second terminal has
            // to agree.
            if (count !== undefined && (t === 's' || count > 1))
              found.set(`${a} ${b}`, { a, b, count });
          }
    const most = Math.max(...[...found.values()].map((f) => f.count));
    const best = [...found.values()].filter((f) => f.count === most);
    const uses = new Map<number, number>();
    for (const f of best) for (const i of [f.a, f.b]) uses.set(i, (uses.get(i) ?? 0) + 1);
    // A transistor that fits two others equally well is left alone, because the connections do not
    // tell which of them it matches.
    const clear = best.filter((f) => uses.get(f.a) === 1 && uses.get(f.b) === 1);
    if (!clear.length)
      return [
        ...mirrors.flatMap(([a, ...rest]) => rest.map((b): Match => ({ kind: 'mirror', a, b }))),
        ...pairs,
      ];
    const { a, b } = clear.reduce((f, g) => (g.a < f.a ? g : f));
    pair(a, b);
  }
}
