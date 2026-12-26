// The two halves of a differential circuit, from its connections alone. The search supposes that two
// transistors of one type swap. Their drains, gates and sources then swap too, and the parts on a swapped
// node have to swap with equal parts on the opposite node. The search follows the circuit in this way from
// each place where two halves can meet. It keeps the swap in which the most connections stay as they are.
// Pure and deterministic; zero DOM.

import { grouped } from './grouped';
import { isTransistor, terminalsIn, type Part } from './parts';

/** The halves of a circuit. A number is that of a part in the list. */
export interface Halves {
  /** Each part of one half with the part of the other half that it swaps with. */
  readonly mates: readonly (readonly [number, number])[];
  /** What passes between the halves. */
  readonly crossing: readonly Crossing[];
  /** Where a direct current can pass from one half to the other. */
  readonly joined: readonly Joint[];
  /** The node on the other side of each node that swaps, both ways. */
  readonly opposite: ReadonlyMap<string, string>;
}
/** Parts in series from a node of one half to the opposite node of the other one. They read the same from both
 *  ends, so no direct current passes them when the two halves are in balance. */
export interface Crossing {
  readonly between: readonly [string, string];
  readonly parts: readonly number[];
}

/** Two opposite nodes that a direct current can join: over a branch, or over a resistor each to one node.
 *  `nodes` are the ones where a current for both halves comes in: the two ends of the branch, or that node. */
export interface Joint {
  readonly between: readonly [string, string];
  readonly nodes: readonly string[];
}

/** A part as the search reads it. The nodes are the drain, the gate and the source of a transistor, or the
 *  two ends of a component. The body follows from the well, so it says nothing. */
interface Piece {
  readonly kind: Part['kind'];
  readonly nodes: readonly string[];
}
/** Whether nothing tells the two ends of a part from each other. */
const isEven = ({ kind }: Piece): boolean => /^[RLC]$/.test(kind);
/** Where current enters and leaves a part. */
const endsOf = ({ nodes }: Piece): [string, string] => [nodes[0], nodes[nodes.length - 1]];

/** The nodes that swap when two parts do, the ones that both are on, and how many of all agree with it. */
interface Fit {
  readonly nodes: readonly (readonly [string, string])[];
  readonly shared: readonly string[];
  readonly agreed: number;
}
/** A swap while the search follows the circuit. */
interface Growing {
  /** The part and the node on the other side of each one that swaps, both ways. */
  readonly mate: Map<number, number>;
  readonly opposite: Map<string, string>;
  /** The nodes that stay in place, because two parts that swap are both on them. */
  readonly fixed: Set<string>;
  /** The parts and the nodes of one half. */
  readonly half: number[];
  readonly side: Set<string>;
  /** The nodes of that half where more parts can still swap, and the ones where the search did not look yet. */
  readonly open: Set<string>;
  readonly fresh: Set<string>;
  /** Parts on opposite nodes that can agree on two terminals. */
  readonly waiting: Map<string, readonly [number, number]>;
  agreed: number;
}
/** A swap that the search has followed to its end. */
interface Swap extends Halves {
  readonly mate: ReadonlyMap<number, number>;
  readonly half: readonly number[];
  /** How well the connections agree with it. */
  readonly rank: number;
  /** Whether a signal can pass between the halves. Two amplifiers that only look alike have no such link. */
  readonly isLinked: boolean;
  /** How many nodes the opposite nodes have in common around them. Each of several equal cells swaps with the
   *  one that it shares its controls with. */
  readonly shared: number;
  /** Its mates as a text, which decides between two swaps that are as good. */
  readonly name: string;
}

/** The better one of two swaps: the one that agrees more, or else the one that swaps what is closer
 *  together. */
const better = (x: Swap, y: Swap): Swap => {
  const by = x.rank - y.rank || x.shared - y.shared;
  return by > 0 || (by === 0 && x.name <= y.name) ? x : y;
};

/** How many ways to go on the search follows from one start. Then it takes the first of several that are as
 *  good. */
const WAYS = 32;
/** From how many parts of one kind on a node the search starts. It pairs each of them with every other part of
 *  that kind there. So it finds the halves in which one of them has a mate. */
const FIRST = 8;
/** After how many comparisons of two parts the search starts from no further place. It then gives the halves
 *  that it found so far. A circuit with hundreds of parts can come to it, and so can one with tens of equal
 *  inputs on one tail current. */
const MOST_COMPARED = 1e5;

/**
 * Each two halves of a circuit, the ones that agree best first. A half can have two halves of its own, as each
 * side of a double-balanced mixer does. A part then has a mate in both. `held` tells whether a node is a
 * supply or ground, which never swaps. `equal` tells whether two parts of one kind can swap, for example by
 * their sizes. The order of the parts changes nothing.
 *
 * The halves come from the connections, and some of them can disagree. So no calculation and no proof may take
 * two voltages or two currents as equal because of this function.
 */
export function halvesOf(
  parts: readonly Part[],
  held: (node: string) => boolean,
  equal: (a: number, b: number) => boolean = () => true,
): Halves[] {
  const read = parts.map((p, number) => {
    const nodes = terminalsIn(p).map(([, node]) => node);
    const piece = { kind: p.kind, nodes: p.kind === 'box' ? nodes : nodes.slice(0, 3) };
    if (isEven(piece)) piece.nodes.sort();
    return { number, piece, key: [p.kind, ...piece.nodes, p.name].join(' ') };
  });
  read.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.number - b.number));
  const number = (i: number): number => read[i].number;
  const pieces = read.map(({ piece }) => piece);
  const isNamed = namedIn(pieces, held);
  // A part with all its ends on one node joins nothing.
  const all = [...pieces.keys()].filter((i) => new Set(pieces[i].nodes).size > 1);
  const at = nodesOf(pieces, all);
  const circuit = {
    pieces,
    held,
    count: (node: string) => at.get(node)?.length ?? 0,
    isNamed,
    equal: (a: number, b: number) => equal(number(a), number(b)),
  };
  const { single, doubles, cells, inner } = copiesIn(
    circuit,
    // Nothing is known of a box.
    all.filter((i) => pieces[i].kind !== 'box'),
  );
  // The first cell, and then each cell that equals it. A node outside the cells is the same one for all.
  const count = Math.max(0, ...[...cells.values()].map((others) => others.length));
  const each: Cell[] = [
    { part: (i) => i, node: (w) => w },
    ...Array.from({ length: count }, (_, k): Cell => ({
      part: (i) => cells.get(i)?.[k],
      node: (w) => inner.get(w)?.[k] ?? w,
    })),
  ];
  const partsIn = ({ part }: Cell, of: readonly number[]): number[][] => {
    const own = of.flatMap((i) => part(i) ?? []);
    return own.length < of.length ? [] : [own];
  };
  /** A run, and the ones that stand on the same nodes. */
  const withDoubles = (run: readonly number[]): number[][] => {
    const copies = Math.min(...run.map((i) => doubles.get(i)?.length ?? 0));
    const others = Array.from({ length: copies }, (_, k) => run.map((i) => doubles.get(i)![k]));
    return [[...run], ...others];
  };
  return swapsIn(circuit, single).map(({ mates, crossing, joined, opposite }) => ({
    mates: mates.flatMap((pair) =>
      each.flatMap((cell) => partsIn(cell, pair).map(([a, b]) => [number(a), number(b)] as const)),
    ),
    crossing: crossing.flatMap(({ between: [x, y], parts }) =>
      each.flatMap((cell) =>
        partsIn(cell, parts)
          .flatMap(withDoubles)
          .map(
            (run) => ({ between: [cell.node(x), cell.node(y)], parts: run.map(number) }) as const,
          ),
      ),
    ),
    joined: each.flatMap(({ node }) =>
      joined.map(({ between: [x, y], nodes }) => ({
        between: [node(x), node(y)] as const,
        nodes: nodes.map(node),
      })),
    ),
    opposite: new Map(
      each.flatMap(({ node }) => [...opposite].map(([x, y]) => [node(x), node(y)] as const)),
    ),
  }));
}

/** One of several equal cells in parallel: the part and the node in it for each one of the first cell. */
interface Cell {
  readonly part: (i: number) => number | undefined;
  readonly node: (w: string) => string;
}
/** The other parts that a part stands for. */
type Copies = ReadonlyMap<number, readonly number[]>;
interface Wiring {
  readonly pieces: readonly Piece[];
  readonly held: (node: string) => boolean;
  /** How many parts are on a node. */
  readonly count: (node: string) => number;
  /** Whether something other than the parts between two nodes tells a node apart: a rail, a gate or a box. */
  readonly isNamed: (node: string) => boolean;
  readonly equal: (a: number, b: number) => boolean;
}

function namedIn(pieces: readonly Piece[], held: Wiring['held']): Wiring['isNamed'] {
  const named = new Set(
    pieces.flatMap((p) => (p.kind === 'box' ? p.nodes : isTransistor(p) ? [p.nodes[1]] : [])),
  );
  return (w) => named.has(w) || held(w);
}

/**
 * The parts without their copies. Parts of one kind on the same nodes are one part that is drawn in several, so
 * the others are `doubles` of the first one. In the same way, equal cells in parallel are one cell, such as an
 * input transistor with its cascode. For a part of the first cell, `cells` gives the part in each other one, and
 * `inner` does so for its inner nodes. No gate is on them.
 */
function copiesIn(
  wiring: Wiring,
  read: readonly number[],
): { single: number[]; doubles: Copies; cells: Copies; inner: ReadonlyMap<string, string[]> } {
  const { pieces, isNamed } = wiring;
  const doubles = new Map<number, number[]>();
  for (const [i, ...more] of grouped(
    read,
    (k) => `${pieces[k].kind} ${pieces[k].nodes.join(' ')}`,
  ).values())
    doubles.set(i, more);
  const all = [...doubles.keys()];
  const at = nodesOf(pieces, all);
  const { nodes, parts } = colorsIn(wiring, all, at);

  const alike = grouped(at.keys(), (w) => `${nodes.get(w)}`);
  const isInner = (w: string): boolean => !isNamed(w) && alike.get(`${nodes.get(w)}`)!.length > 1;
  const inCell = new Set<number>();
  const found: number[][] = [];
  for (const i of all) {
    if (inCell.has(i) || !pieces[i].nodes.some(isInner)) continue;
    const cell = new Set([i]);
    for (const j of cell)
      for (const w of pieces[j].nodes.filter(isInner)) for (const k of at.get(w)!) cell.add(k);
    for (const k of cell) inCell.add(k);
    found.push([...cell].sort((a, b) => parts.get(a)! - parts.get(b)! || a - b));
  }
  const cells = new Map<number, number[]>();
  const inner = new Map<string, string[]>();
  const others = new Set<number>();
  const colorsOf = (cell: readonly number[]): number[] => cell.map((i) => parts.get(i)!);
  for (const [cell, ...more] of grouped(found, (c) => colorsOf(c).join(' ')).values()) {
    // Where two parts of a cell look the same, nothing tells which one of another cell is which.
    if (new Set(colorsOf(cell)).size < cell.length) continue;
    cell.forEach((i, k) =>
      cells.set(
        i,
        more.map((other) => other[k]),
      ),
    );
    for (const i of more.flat()) others.add(i);
    const nodesIn = (own: readonly number[]): string[] => [
      ...new Set(own.flatMap((i) => pieces[i].nodes.filter(isInner))),
    ];
    for (const w of nodesIn(cell))
      inner.set(
        w,
        more.flatMap((other) => nodesIn(other).filter((v) => nodes.get(v) === nodes.get(w))),
      );
  }
  return { single: all.filter((i) => !others.has(i)), doubles, cells, inner };
}

/** A number for each node and each part. Two have the same one where all that is around them looks the same, up
 *  to the nodes that have a name. */
function colorsIn(
  { pieces, isNamed, equal }: Wiring,
  all: readonly number[],
  at: ReadonlyMap<string, readonly number[]>,
): { nodes: ReadonlyMap<string, number>; parts: ReadonlyMap<number, number> } {
  const numbers = new Map<string, number>();
  const color = (text: string): number => {
    const own = numbers.get(text) ?? numbers.size;
    numbers.set(text, own);
    return own;
  };
  const first: number[] = [];
  const sizes = new Map(
    all.map((i) => {
      const same = first.find((k) => pieces[k].kind === pieces[i].kind && equal(k, i));
      if (same === undefined) first.push(i);
      return [i, same ?? i];
    }),
  );
  let nodes = new Map([...at.keys()].map((w) => [w, color(isNamed(w) ? `named ${w}` : 'node')]));
  const partColors = (): Map<number, number> =>
    new Map(
      all.map((i) => {
        const ends = pieces[i].nodes.map((w) => nodes.get(w)!);
        if (isEven(pieces[i])) ends.sort((a, b) => a - b);
        return [i, color(`part ${sizes.get(i)} ${ends.join(' ')}`)];
      }),
    );
  // Each round looks one part further, until it tells no more nodes apart.
  for (let count = 0; count < new Set(nodes.values()).size;) {
    count = new Set(nodes.values()).size;
    const parts = partColors();
    const next = new Map(nodes);
    for (const [w, met] of at) {
      if (isNamed(w)) continue;
      const seen = met.map(
        (i) => `${parts.get(i)}${isEven(pieces[i]) ? '' : ` at ${pieces[i].nodes.indexOf(w)}`}`,
      );
      next.set(w, color([nodes.get(w), ...seen.sort()].join(', ')));
    }
    nodes = next;
  }
  return { nodes, parts: partColors() };
}

/** The parts on each node. */
function nodesOf(pieces: readonly Piece[], among: Iterable<number>): Map<string, number[]> {
  const at = new Map<string, number[]>();
  for (const i of among)
    for (const w of new Set(pieces[i].nodes)) at.set(w, [...(at.get(w) ?? []), i]);
  return at;
}

/** The swaps in some parts of a circuit. `whole` gives the parts on each node of all of it. */
function swapsIn(
  circuit: Wiring,
  among: readonly number[],
  whole = nodesOf(circuit.pieces, among),
): Swap[] {
  const { pieces, held, count, isNamed, equal } = circuit;
  const at = nodesOf(pieces, among);
  /** The parts that a swap has taken. */
  const taken = new Set<number>();
  const isFree = (g: Growing, i: number): boolean => !g.mate.has(i) && !taken.has(i);
  let compared = 0;

  /** The nodes of a part in each order in which it can stand for another one. A transistor between two opposite
   *  nodes is a switch or a resistor from one half to the other, and its two ends are alike. */
  const readingsOf = (g: Growing, i: number): (readonly string[])[] => {
    const { nodes } = pieces[i];
    const [x, y] = endsOf(pieces[i]);
    const isEither = isEven(pieces[i]) || g.opposite.get(x) === y;
    return isEither ? [nodes, [...nodes].reverse()] : [nodes];
  };
  /** The nodes that swap when `a` and `b` do, or undefined where this contradicts what swaps already. */
  const fitOf = (g: Growing, a: number, b: number): Fit | undefined => {
    compared++;
    const [p, q] = [pieces[a], pieces[b]];
    if (p.kind !== q.kind || !equal(a, b)) return undefined;
    // Two sources at one inner node show a pair. A gate or a drain of it can be on a rail, which never swaps.
    // In a buffer, the output goes straight back to a gate. The node of that gate swaps as a drain already.
    const isPair = isTransistor(p) && p.nodes[2] === q.nodes[2] && !held(p.nodes[2]);
    const isLoop = isPair && [p, q].some(({ nodes: [d, g] }) => d === g);
    let best: Fit | undefined;
    for (const ends of readingsOf(g, b)) {
      const own = new Map<string, string>();
      const nodes: [string, string][] = [];
      const shared: string[] = [];
      const stays = (w: string): boolean => held(w) || g.fixed.has(w) || shared.includes(w);
      let agreed = 0;
      const fits = p.nodes.every((x, i) => {
        const y = ends[i];
        const across = g.opposite.get(x) ?? own.get(x);
        if (x === y && across === undefined) shared.push(x);
        if (across === y || (x === y && across === undefined)) return (agreed += 1);
        // The gates of a mirror stay together on one side while its drains swap. Gates that swap agree better.
        if (x === y && isTransistor(p) && i === 1) return (agreed += 0.75);
        if (stays(x) || stays(y) || across !== undefined || g.opposite.has(y) || own.has(y))
          return isPair && ((isLoop && i === 1) || held(x) || held(y));
        own.set(x, y).set(y, x);
        return nodes.push([x, y]);
      });
      if (fits && (!best || agreed > best.agreed)) best = { nodes, shared, agreed };
    }
    return best;
  };
  const put = (g: Growing, x: string, y: string): void => {
    g.opposite.set(x, y).set(y, x);
    g.side.add(x);
    g.open.add(x);
    g.fresh.add(x);
  };
  const join = (g: Growing, a: number, b: number, { nodes, shared, agreed }: Fit): void => {
    // A transistor can reach over the middle, as in a mixer. It belongs to the half that its source is on.
    const isOver = isTransistor(pieces[b]) && g.side.has(pieces[b].nodes[2]);
    g.mate.set(a, b).set(b, a);
    g.half.push(isOver ? b : a);
    g.agreed += agreed;
    for (const w of shared) g.fixed.add(w);
    for (const [x, y] of nodes)
      if (isOver) put(g, y, x);
      else put(g, x, y);
  };

  type Step = { readonly a: number; readonly b: number; readonly fit: Fit };
  /** The parts that are on two nodes, each with one terminal. */
  const onTwo = new Map<string, number[]>();
  const twoOf = (kind: Part['kind'], t: number, w: string, u: number, v: string): string =>
    [kind, t, w, u, v].join(' ');
  for (const i of among) {
    const { kind, nodes } = pieces[i];
    for (const [t, w] of nodes.entries())
      for (const [u, v] of nodes.entries()) {
        const key = twoOf(kind, t, w, u, v);
        if (t !== u) onTwo.set(key, [...(onTwo.get(key) ?? []), i]);
      }
  }
  /** The transistors that alone are on a node with their drain, gate or source. */
  const aloneAt = (w: string, met: readonly number[]): number[] => {
    const count = new Map<string, number>();
    const waysOn = (i: number): string[] =>
      pieces[i].nodes.flatMap((v, t) => (v === w ? [`${pieces[i].kind} ${t}`] : []));
    const own = met.filter((i) => isTransistor(pieces[i]));
    for (const way of own.flatMap(waysOn)) count.set(way, (count.get(way) ?? 0) + 1);
    return own.filter((i) => waysOn(i).every((way) => count.get(way) === 1));
  };

  /** What can swap next: the parts on opposite nodes that agree on the most terminals. Where there are none,
   *  it is the transistors that agree on one alone, if no other one is on that node in the same way. */
  const stepsFrom = (g: Growing): { steps: readonly Step[]; isWeak: boolean } => {
    const free = (w: string): number[] => at.get(w)!.filter((i) => isFree(g, i));
    // Two parts that agree on a second terminal come before all others. They are found where a node starts to
    // swap, so each node is read once.
    for (const x of g.fresh) {
      const y = g.opposite.get(x)!;
      for (const a of free(x))
        for (const nodes of readingsOf(g, a))
          for (const [t, from] of nodes.entries())
            for (const [u, v] of nodes.entries())
              for (const w of from === x ? new Set([v, g.opposite.get(v) ?? v]) : [])
                for (const b of onTwo.get(twoOf(pieces[a].kind, t, y, u, w)) ?? [])
                  if (a !== b) g.waiting.set(`${a} ${b}`, [a, b]);
    }
    g.fresh.clear();
    const found = new Map<string, Step>();
    const offer = (a: number, b: number, fit: Fit): void => {
      if (!found.has(`${b} ${a}`)) found.set(`${a} ${b}`, { a, b, fit });
    };
    for (const [key, [a, b]] of g.waiting) {
      const fit = isFree(g, a) && isFree(g, b) ? fitOf(g, a, b) : undefined;
      if (!fit) g.waiting.delete(key);
      else if (fit.agreed > 1) offer(a, b, fit);
    }
    const weak: Step[] = [];
    if (!found.size)
      for (const x of g.open) {
        const y = g.opposite.get(x)!;
        const [own, others] = [free(x), free(y)];
        if (!own.length || !others.length) g.open.delete(x);
        const fitsOf = (from: readonly number[], to: readonly number[]): Step[] =>
          from.flatMap((a) =>
            to.flatMap((b) => {
              const fit = a !== b && pieces[a].kind === pieces[b].kind && fitOf(g, a, b);
              return fit && fit.agreed ? [{ a, b, fit }] : [];
            }),
          );
        // Few transistors have their source at an inner node, so two sources across from each other are enough.
        // Many meet at a drain or a gate node. There no other transistor can be on the node in the same way.
        const isLow = (w: string) => (i: number) =>
          !isTransistor(pieces[i]) || endsOf(pieces[i])[1] === w;
        for (const { a, b, fit } of fitsOf(own.filter(isLow(x)), others.filter(isLow(y))))
          offer(a, b, fit);
        const isBoth = ({ a, b }: Step): boolean => isLow(x)(a) && isLow(y)(b);
        weak.push(...fitsOf(aloneAt(x, own), aloneAt(y, others)).filter((s) => !isBoth(s)));
      }
    if (!found.size) return { steps: weak, isWeak: true };
    const most = Math.max(...[...found.values()].map(({ fit }) => fit.agreed));
    const steps = [...found.values()].filter(({ fit }) => fit.agreed === most);
    return { steps: closest(g, steps), isWeak: false };
  };
  /** Of the steps that agree as well, those whose parts lead to the most nodes that agree. It compares what is
   *  next to the parts first, and goes one part further while this tells nothing. */
  const closest = (g: Growing, steps: readonly Step[]): readonly Step[] => {
    interface Reach {
      readonly parts: Set<number>;
      readonly seen: Set<string>;
      /** The rails, the gates and the nodes that swap, as far as the part leads to them over other nodes. */
      readonly ends: Set<string>;
      /** The parts that the next look starts from. */
      next: readonly number[];
    }
    const known = new Map<number, Reach>();
    const reachOf = (i: number): Reach => {
      const own = known.get(i) ?? {
        parts: new Set([i]),
        seen: new Set<string>(),
        ends: new Set<string>(),
        next: [i],
      };
      known.set(i, own);
      return own;
    };
    /** Looks one part further. */
    const extend = ({ parts, seen, ends, next }: Reach): number[] => {
      const further: number[] = [];
      for (const k of next)
        for (const w of pieces[k].nodes) {
          if (seen.has(w)) continue;
          seen.add(w);
          if (isNamed(w) || g.opposite.has(w)) ends.add(w);
          else
            for (const m of at.get(w)!) {
              if (!parts.has(m)) further.push(m);
              parts.add(m);
            }
        }
      return further;
    };
    let kept = steps;
    while (new Set(kept.map(({ a }) => a)).size < kept.length) {
      const reaches = kept.map(({ a, b }) => [reachOf(a), reachOf(b)] as const);
      if (reaches.every((both) => both.some(({ next }) => !next.length))) break;
      for (const reach of new Set(reaches.flat())) reach.next = extend(reach);
      const agreed = reaches.map(
        ([from, to]) => [...from.ends].filter((w) => to.ends.has(g.opposite.get(w) ?? w)).length,
      );
      const top = new Map<number, number>();
      kept.forEach(({ a, b }, i) => {
        for (const k of [a, b]) top.set(k, Math.max(top.get(k) ?? 0, agreed[i]));
      });
      kept = kept.filter(({ a, b }, i) => agreed[i] === top.get(a) && agreed[i] === top.get(b));
    }
    return kept;
  };

  /** What a step says: where each of its parts and its nodes goes. */
  const saidBy = ({ a, b, fit }: Step): (readonly [string | number, string | number])[] => [
    ...[[a, b] as const, ...fit.nodes].flatMap(([x, y]) => [[x, y] as const, [y, x] as const]),
    ...fit.shared.filter((w) => !held(w)).map((w) => [w, w] as const),
  ];
  /** Follows the circuit from the parts that swap already. Where several ways to go on are as good and
   *  contradict each other, it tries each of them and gives the best swap. */
  const followed = (g: Growing, left: { ways: number }): Swap => {
    for (;;) {
      const { steps, isWeak } = stepsFrom(g);
      const said = new Map<string | number, Map<string | number, Step>>();
      for (const step of steps)
        for (const [from, to] of saidBy(step)) {
          const all = said.get(from) ?? new Map<string | number, Step>();
          said.set(from, all);
          if (!all.has(to)) all.set(to, step);
        }
      const isOpen = ([from]: readonly [string | number, unknown]): boolean =>
        said.get(from)!.size > 1;
      const clear = steps.filter((step) => !saidBy(step).some(isOpen));
      if (clear.length && !isWeak) {
        // A step can agree better with the ones before it.
        for (const { a, b } of clear) {
          const fit = fitOf(g, a, b);
          if (fit) join(g, a, b, fit);
        }
        continue;
      }
      let found = judged(g);
      const [open] = steps.slice(0, 1).flatMap((step) => saidBy(step).filter(isOpen));
      const ways = isWeak || !open ? steps : [...said.get(open[0])!.values()];
      for (const [i, { a, b, fit }] of ways.entries()) {
        if (i && left.ways <= 0) return found;
        left.ways--;
        const { mate, opposite, fixed, half, side, fresh, waiting, agreed } = g;
        const next = {
          mate: new Map(mate),
          opposite: new Map(opposite),
          fixed: new Set(fixed),
          half: [...half],
          side: new Set(side),
          open: new Set(g.open),
          fresh: new Set(fresh),
          waiting: new Map(waiting),
          agreed,
        };
        join(next, a, b, fit);
        found = better(found, followed(next, left));
      }
      return found;
    }
  };

  /** The runs of parts in series between two opposite nodes that read the same from both ends. */
  const runsBetween = (g: Growing, x: string, y: string): Crossing[] =>
    at.get(x)!.flatMap((first) => {
      const run = [first];
      for (let w = x; w !== y;) {
        const last = run[run.length - 1];
        // The voltage across a current source is free, so nothing can be said of a run with one.
        if (pieces[last].kind === 'I') return [];
        const [a, z] = endsOf(pieces[last]);
        if (w !== a && w !== z) return [];
        const to = w === a ? z : a;
        if (to === w) return [];
        if (to !== y) {
          // Another part on the node between two parts of a run can take current from it.
          const next = at.get(to)!.find((i) => i !== last);
          if (next === undefined || held(to) || count(to) !== 2 || run.includes(next)) return [];
          run.push(next);
        }
        w = to;
      }
      return isMirrored(g, run) ? [{ between: [x, y], parts: run }] : [];
    });
  const isMirrored = ({ opposite }: Growing, run: readonly number[]): boolean => {
    // Two transistors that meet in the middle are a pair, or two of a stack.
    if (run.length % 2 === 0 && isTransistor(pieces[run[run.length / 2]])) return false;
    return run.every((i, k) => {
      const j = run[run.length - 1 - k];
      const [p, q] = [pieces[i], pieces[j]];
      if (p.kind !== q.kind || (i !== j && !equal(i, j))) return false;
      // The gate of a switch stays. Two gates that swap are those of a pair, with its loads between them.
      if (isTransistor(p)) return p.nodes[1] === q.nodes[1] && !opposite.has(p.nodes[1]);
      return isEven(p) || i !== j;
    });
  };

  /** The nodes that one part leads to from a node. */
  const near = new Map(
    [...at].map(([w, met]) => [w, new Set(met.flatMap((i) => pieces[i].nodes))] as const),
  );
  /** Whether a part of the circuit on a node is none of the parts here. */
  const isOutside = (i: number, w: string): boolean => !at.get(w)!.includes(i);
  /** Whether a part can carry a direct current at one of its nodes. */
  const canCarry = (i: number, w: string): boolean =>
    pieces[i].kind !== 'C' && endsOf(pieces[i]).includes(w);
  /** Whether a run carries the current of one half, as a cascode carries that of its input. At its end in that
   *  half, only one other part can carry a current. At its other end, the current has more ways. */
  const carriesCurrent = ({ between, parts }: Crossing): boolean => {
    const [x, y] = between.map(
      (w) => whole.get(w)!.filter((i) => !parts.includes(i) && canCarry(i, w)).length,
    );
    return x !== y && (x === 1 || y === 1);
  };
  const judged = (g: Growing): Swap => {
    const { mate, opposite, half, fixed, side } = g;
    const runs = [...opposite].flatMap(([x, y]) =>
      x < y ? runsBetween(g, x, y).filter((run) => !carriesCurrent(run)) : [],
    );
    // The middle of a run is a run between two inner nodes, and it says nothing more.
    const isInner = (run: Crossing): boolean =>
      runs.some(({ parts }) => parts.length > run.parts.length && parts.includes(run.parts[0]));
    const crossing = runs.filter((run) => !isInner(run));
    const mates = [...mate].filter(([a, b]) => a < b).sort(([a], [b]) => a - b);
    const crossed = new Set(crossing.flatMap((run) => run.parts));
    const left = [...opposite.keys()].flatMap((w) =>
      at.get(w)!.filter((i) => !mate.has(i) && !crossed.has(i)),
    );
    const agreed = g.agreed + runs.length - left.length / 2;
    /** Whether transistors carry a current at some nodes, also behind the resistors there, and each part with
     *  current has a mate. Two stages of a chain look like two halves, and a part between them has no mate. */
    const isBalanced = (nodes: readonly string[]): boolean => {
      const reached = new Set(nodes);
      let isFed = false;
      for (const w of reached)
        for (const i of whole.get(w)!) {
          const { kind, nodes: on } = pieces[i];
          if (!canCarry(i, w)) continue;
          if (left.includes(i) || isOutside(i, w)) return false;
          if (isTransistor(pieces[i]) && mate.has(i)) isFed = true;
          if (/^[RL]$/.test(kind)) for (const v of on) if (opposite.has(v)) reached.add(v);
        }
      return isFed;
    };
    /** Whether a signal passes from one half through parts without a mate to a gate of the other one. The two
     *  are then stages of one chain, and a resistor between them is feedback. */
    const isChain = (): boolean => {
      const gates = new Set(
        [...mate.keys()].flatMap((i) => (isTransistor(pieces[i]) ? [pieces[i].nodes[1]] : [])),
      );
      return [...opposite].some(([from, to]) => {
        const reached = new Set([from]);
        for (const w of reached)
          for (const i of whole.get(w)!) {
            if (mate.has(i) || crossed.has(i)) continue;
            for (const v of endsOf(pieces[i])) {
              if (held(v) || fixed.has(v)) continue;
              if (!opposite.has(v)) reached.add(v);
              else if (v !== to && side.has(v) !== side.has(from) && gates.has(v)) return true;
            }
          }
        return false;
      });
    };
    /** Whether a part leads from one half to the other. It then belongs to neither. */
    const isAcross = (i: number): boolean => {
      const [x, y] = endsOf(pieces[i]);
      return opposite.get(x) === y;
    };
    // A capacitor alone also joins two stages of a chain.
    const joined: Joint[] = crossing
      .filter(({ parts }) => parts.every((i) => pieces[i].kind !== 'C'))
      .map(({ between }) => ({ between, nodes: between }));
    let hasSignal = false;
    let isMet = false;
    for (const [a, b] of mates) {
      const [p, q] = [pieces[a], pieces[b]];
      const [from, to] = [endsOf(p), endsOf(q)];
      if (isAcross(a) && p.kind !== 'C') joined.push({ between: from, nodes: from });
      if (!isTransistor(p)) {
        // Two resistors from opposite nodes to one node carry current between the halves too.
        const nodes = p.kind === 'C' ? [] : from.filter((w) => to.includes(w) && !held(w));
        const [x] = from.filter((w) => !nodes.includes(w));
        if (nodes.length) joined.push({ between: [x, opposite.get(x)!], nodes });
        continue;
      }
      // Where the tail current of two transistors also feeds others, those two are no halves of their own.
      const isOwn = (w: string): boolean =>
        whole.get(w)!.every((i) => !canCarry(i, w) || !isOutside(i, w));
      const [g1, g2] = [p.nodes[1], q.nodes[1]];
      if (g1 === g2) continue;
      if (!from.includes(g1) || !to.includes(g2)) hasSignal = true;
      const isShared = from[1] === to[1] && !held(from[1]) && isOwn(from[1]);
      if (isShared || (g1 === to[0] && g2 === from[0])) isMet = true;
    }
    /** Whether a node or the opposite one is the source of an input. */
    const isSource = (w: string): boolean =>
      mates.some(([a]) => {
        const { nodes } = pieces[a];
        return (
          isTransistor(pieces[a]) &&
          opposite.has(nodes[1]) &&
          opposite.get(w) !== undefined &&
          [w, opposite.get(w)].includes(nodes[2])
        );
      });
    // An amplifier can have feedback from one drain to the gate of the other input, so sources say enough.
    const isLink = ({ between, nodes }: Joint): boolean =>
      isBalanced([...between, ...nodes]) && (isSource(between[0]) || !isChain());
    return {
      mates,
      crossing,
      joined,
      mate,
      opposite,
      half: half.filter((i) => !isAcross(i)),
      rank: agreed - opposite.size / 2,
      isLinked: hasSignal && (isMet || joined.some(isLink)),
      shared: [...opposite].reduce((n, [x, y]) => {
        const to = near.get(y)!;
        return n + [...near.get(x)!].filter((w) => to.has(w)).length;
      }, 0),
      name: mates.map(([a, b]) => `${a}-${b}`).join(' '),
    };
  };

  /** The nodes that swap at the start of a search, or the two parts. Two halves meet at the sources of two
   *  transistors or over a resistor each, two transistors drive each other, or a part leads across. So the
   *  search starts at each place where one of these can be. */
  type Start = readonly [number, number] | readonly [string, string];
  const startsIn = (): Start[] => {
    // Nothing tells which end of a transistor of an unknown type is its source.
    const known = among.filter((i) => !/^(mos|bipolar|C)$/.test(pieces[i].kind));
    const driven: Start[] = [];
    const alike: (readonly number[])[] = [];
    for (const [w, met] of nodesOf(pieces, known)) {
      if (held(w)) continue;
      const lower = met.filter((i) => !isTransistor(pieces[i]) || endsOf(pieces[i])[1] === w);
      alike.push(...grouped(lower, (i) => pieces[i].kind).values());
      // Each of two transistors has its gate at the drain of the other one.
      for (const a of met.filter((i) => isTransistor(pieces[i]) && pieces[i].nodes[0] === w))
        for (const b of at.get(pieces[a].nodes[1])!) {
          const [p, q] = [pieces[a], pieces[b]];
          if (a < b && p.kind === q.kind && q.nodes[1] === w && q.nodes[0] === p.nodes[1])
            driven.push([a, b]);
        }
    }
    const pairsOf = (same: readonly number[]): Start[] =>
      same.slice(0, FIRST).flatMap((a, k) => same.slice(k + 1).map((b) => [a, b] as const));
    // The fewer parts are on a node, the more it says that two of them are alike. Transistors say more.
    const isOther = ([i]: readonly number[]): number => (isTransistor(pieces[i]) ? 0 : 1);
    alike.sort((a, b) => a.length - b.length || isOther(a) - isOther(b));
    const across = among.filter((i) => pieces[i].kind !== 'C').map((i) => endsOf(pieces[i]));
    return [
      ...driven,
      ...alike.filter((same) => same.length <= FIRST).flatMap(pairsOf),
      ...across,
      ...alike.filter((same) => same.length > FIRST).flatMap(pairsOf),
    ];
  };
  /** The swap that the search finds from a start. */
  const swapFrom = ([x, y]: Start): Swap | undefined => {
    const g: Growing = {
      mate: new Map(),
      opposite: new Map(),
      fixed: new Set(),
      half: [],
      side: new Set(),
      open: new Set(),
      fresh: new Set(),
      waiting: new Map(),
      agreed: 0,
    };
    if (typeof x === 'number' && typeof y === 'number') {
      const fit = isFree(g, x) && isFree(g, y) ? fitOf(g, x, y) : undefined;
      if (!fit?.nodes.length) return undefined;
      join(g, x, y, fit);
    } else if (typeof x === 'string' && typeof y === 'string') {
      if (held(x) || held(y)) return undefined;
      put(g, x, y);
    }
    return followed(g, { ways: WAYS });
  };

  const out: Swap[] = [];
  const starts = startsIn();
  /** What each start gives. */
  const known = new Map<Start, Swap | undefined>();
  const take = (swaps: readonly Swap[]): void => {
    for (const { mate } of swaps) for (const i of mate.keys()) taken.add(i);
    for (const [start, swap] of known)
      if (swap?.isLinked && [...swap.mate.keys()].some((i) => taken.has(i))) known.delete(start);
  };
  const insideOf = (swaps: readonly Swap[]): Swap[] =>
    swaps
      .flatMap(({ half, mate }) => [half, half.map((i) => mate.get(i)!)])
      .flatMap((half) => (half.length > 2 ? swapsIn(circuit, half, whole) : []));
  for (;;) {
    const all = new Map<string, Swap>();
    for (const start of starts) {
      if (!known.has(start) && compared < MOST_COMPARED) known.set(start, swapFrom(start));
      const swap = known.get(start);
      if (swap?.isLinked) all.set(swap.name, better(swap, all.get(swap.name) ?? swap));
    }
    if (!all.size) return out;
    let best = [...all.values()].reduce(better);
    // Two swaps that give one result in either order are two symmetries of one circuit, as in a mixer. Where
    // they do not, the parts are copies of one another, and nothing tells which two belong together. A copy
    // can still have halves of its own, as each of several equal amplifiers does.
    const equals = [...all.values()].filter((s) => s !== best && s.rank === best.rank);
    const to = ({ mate }: Swap, i: number): number => mate.get(i) ?? i;
    const moved = [...best.mate.keys()].filter((i) => isTransistor(pieces[i]));
    const isCopy = (i: number): boolean =>
      equals.some((s) => s.mate.has(i) && to(s, to(best, i)) !== to(best, to(s, i)));
    if (moved.every(isCopy)) {
      const copies = [best, ...equals.filter((s) => moved.some((i) => s.mate.has(i)))];
      // Where a swap of more parts runs through the copies, they are the bits of one differential circuit.
      const { mates } = best;
      const wider = [...all.values()].filter(
        (s) => s.rank > 0 && s.mates.length > mates.length && !copies.includes(s),
      );
      if (!wider.length) {
        take(copies);
        out.push(...new Map(insideOf(copies).map((s) => [s.name, s])).values());
        continue;
      }
      best = wider.reduce(better);
    }
    out.push(best);
    take([best]);
    out.push(...insideOf([best]));
  }
}
