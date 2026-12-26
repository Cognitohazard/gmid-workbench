// Which transistors of a circuit are drawn to match. They swap between the two halves of a differential
// circuit, divide one tail current, or are the outputs of a current mirror. The rule reads only the type and
// the nodes of each part. The caller tells how the sizes compare, so a netlist and a sheet can both use it.
// The comparison with a netlist and the reading of a sheet from one ask this rule too. So a change here can
// alter a result there. Pure and deterministic; zero DOM.

import { grouped } from './grouped';
import { halvesOf } from './halves';
import { isTransistor, terminalsIn, type Part } from './parts';

/** A transistor as the rule reads it. */
export interface PlacedTransistor {
  readonly polarity: 'n' | 'p';
  readonly nodes: Readonly<Record<'d' | 'g' | 's' | 'b', string>>;
}

/** What decides how the currents of two transistors compare. */
interface Driven {
  readonly polarity: string;
  readonly nodes: Pick<PlacedTransistor['nodes'], 'g' | 's'>;
}

/** Whether two transistors carry currents in the ratio of their sizes: one type, one gate node and
 *  one source node. */
export const isMirror = (a: Driven, b: Driven): boolean =>
  a.polarity === b.polarity && a.nodes.g === b.nodes.g && a.nodes.s === b.nodes.s;

/** Whether one current divides between two transistors by their gate voltages: one type, one source node that
 *  no supply holds, and a gate node each. Two inputs do so, and also three inputs that have no halves. */
export const shareTail = (a: Driven, b: Driven, held: (node: string) => boolean): boolean =>
  a.polarity === b.polarity &&
  a.nodes.s === b.nodes.s &&
  a.nodes.g !== b.nodes.g &&
  !held(a.nodes.s);

/** Two transistors that are drawn to match, by their index in the list. `a` comes first there. */
export interface Match {
  readonly kind: 'mirror' | 'pair';
  readonly a: number;
  readonly b: number;
}

/** How far a ratio of two sizes may be from another one before the two differ. A search for a voltage stops
 *  within some microvolts. At a gm/ID of 25 per volt, two calculated widths of one size can then differ by a
 *  few parts in 100,000. */
const RATIO_TOL = 1e-4;
/** Whether two ratios of sizes are the same. */
export const isSameRatio = (x: number | undefined, y: number | undefined): boolean =>
  x !== undefined && y !== undefined && Math.abs(x / y - 1) <= RATIO_TOL;

/**
 * Every match that the connections show and the sizes confirm. `ratio` gives the width of the second part over
 * the width of the first one. It gives undefined where the two do not compare, for example because their
 * lengths differ. A resistor or a capacitor compares by its value.
 *
 * The rule for mirrors starts at the transistors with one gate and one source node, and follows the circuit
 * from there. The cascodes with one gate node that stand on a mirror are a mirror too, and they have its
 * ratio. A pair is two equal transistors that swap between two halves (halvesOf), for example the inputs, the
 * loads and the cascodes. Two of several equal inputs on one tail current are a pair too.
 *
 * Every transistor of a mirror matches the first one of it. A transistor can match several others. The two
 * loads of an amplifier are a mirror and a pair, and a transistor of a mixer is in two pairs.
 */
export function matchesOf(
  parts: readonly Part[],
  held: (node: string) => boolean,
  ratio: (a: number, b: number) => number | undefined,
): Match[] {
  const transistors = parts.map((p) => {
    const [d, g, s] = terminalsIn(p).map(([, node]) => node);
    return { polarity: p.kind, nodes: { d, g, s } };
  });
  const all = [...parts.keys()].filter((i) => /^(n|p|npn|pnp)$/.test(parts[i].kind));
  const equal = (a: number, b: number): boolean => isSameRatio(ratio(a, b), 1);
  const swapped = halvesOf(parts, held, equal)
    .flatMap(({ mates }) => mates.filter(([a]) => isTransistor(parts[a])))
    .map(([a, b]) => (a < b ? [a, b] : [b, a]));
  // Transistors on the same nodes are one transistor that is drawn in parts. They mirror each other, so the
  // first one is enough here.
  const single = [...grouped(all, (i) => JSON.stringify(transistors[i])).values()].map(([i]) => i);
  const standing = [...grouped(single, (i) => transistors[i].nodes.s).values()];
  const inputs = standing.flatMap((group) =>
    group.flatMap((a, k) =>
      group
        .slice(k + 1)
        .filter((b) => shareTail(transistors[a], transistors[b], held) && equal(a, b))
        .map((b) => [a, b]),
    ),
  );
  const pairs = [
    ...new Map([...swapped, ...inputs].map(([a, b]) => [`${a} ${b}`, { a, b }])).values(),
  ]
    .map((pair): Match => ({ kind: 'pair', ...pair }))
    .sort((x, y) => x.a - y.a || x.b - y.b);
  const mirrors = mirrorsIn(transistors, all, held, ratio).flatMap(([a, ...rest]) =>
    rest.map((b): Match => ({ kind: 'mirror', a, b })),
  );
  return [...mirrors, ...pairs];
}

/** The mirrors of a circuit, each as the numbers of its transistors. */
function mirrorsIn(
  transistors: readonly (Driven & {
    readonly nodes: Pick<PlacedTransistor['nodes'], 'd' | 'g' | 's'>;
  })[],
  all: readonly number[],
  held: (node: string) => boolean,
  ratio: (a: number, b: number) => number | undefined,
): number[][] {
  const standing = grouped(all, (i) => `${transistors[i].polarity} ${transistors[i].nodes.s}`);

  // Each mirror has the transistors of one gate and one source node that compare.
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
        add(apart, i, (first) =>
          isSameRatio(ratio(first, i), ratio(under.get(first)!, under.get(i)!)),
        );
      for (const m of apart) {
        if (m.every((i) => transistors[i].nodes.s === transistors[m[0]].nodes.s)) continue;
        mirrors.push(m);
        for (const i of m) cascodes.add(i);
      }
    }
  }
  return mirrors;
}
