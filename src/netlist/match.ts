// Which transistor of a netlist is which transistor of a sheet, from their types and connections
// alone. The answer is every assignment with the least cost, where the cost counts the places in
// which the two circuits are joined differently. Widths, lengths and models take no part, so a wrong
// size cannot change which transistor it belongs to. Pure and deterministic: the search stops after a
// count of steps and never after a time, so one input always gives one answer.

/** A transistor as the match sees it: its channel type and the nodes of gate, drain, source and
 *  body. */
export interface MatchPart {
  readonly kind: 'n' | 'p';
  readonly nodes: readonly [g: string, d: string, s: string, b: string];
}

export interface MatchInput {
  readonly sheet: readonly MatchPart[];
  readonly netlist: readonly MatchPart[];
  /** Nodes of the sheet that are ports of a block that nothing joins yet. Each may turn out to be a
   *  node that the sheet has elsewhere. */
  readonly open: ReadonlySet<string>;
  /** Pairs of nodes, `[sheet, netlist]`, that share a name or that the designer paired. */
  readonly names: readonly (readonly [string, string])[];
  /** Pairs of parts that the designer chose, by index: `[sheet, netlist]`. */
  readonly fixed: readonly (readonly [number, number])[];
}

/** Where one transistor of the sheet went: the index of its partner, and whether the partner is drawn
 *  with drain and source exchanged. Undefined for a transistor with no partner. */
export type Partner = { readonly to: number; readonly swapped: boolean } | undefined;
export type Assignment = readonly Partner[];

export interface Match {
  /** The cost of every one of them. */
  readonly cost: number;
  readonly found: readonly Assignment[];
}

/** The cost of a transistor of the sheet with no partner. One terminal on a wrong node costs 2: its
 *  node in the sheet then has two nodes in the netlist, and the node where it landed has two in the
 *  sheet. */
const NO_PARTNER = 2.5;
/** The cost of a name that sits on another node. It is less than that of a terminal, so where two
 *  inputs are exchanged, the names are wrong and not the transistors. */
const NAME = 0.4;
/** The highest cost that is still the same circuit with mistakes in it: one terminal in eight on a
 *  wrong node, at least one and at most three. */
const maxCost = (transistors: number): number => Math.min(6, Math.max(2, transistors));
/** The share of the sheet's transistors that may have no partner. */
const MAX_MISSING = 1 / 4;
/** The search gives up after this many steps. Equal circuits of 16 transistors take under 100, and
 *  one with three wrong terminals about 100,000. */
export const MAX_STEPS = 200_000;
/** The search gives up when more assignments than this fit equally well. */
const MAX_MATCHES = 2000;

const EPS = 1e-9;

/** How the nodes of the two sides are joined by the parts placed so far, with the cost of it. */
class Joins {
  cost = 0;
  private readonly count: Int32Array;
  /** For each node of the sheet, the number of netlist nodes that it lands on. */
  private readonly images: Int32Array;
  /** For each node of the netlist, the number of sheet nodes that land on it, open ports left out. */
  private readonly sources: Int32Array;

  constructor(
    sheetNodes: number,
    private readonly netNodes: number,
    private readonly open: readonly boolean[],
    private readonly names: readonly (readonly [number, number])[],
  ) {
    this.count = new Int32Array(sheetNodes * netNodes);
    this.images = new Int32Array(sheetNodes);
    this.sources = new Int32Array(netNodes);
  }

  add(a: number, b: number): void {
    if (this.count[a * this.netNodes + b]++ > 0) return;
    if (this.images[a]++ > 0) this.cost++;
    if (!this.open[a] && this.sources[b]++ > 0) this.cost++;
  }

  remove(a: number, b: number): void {
    if (--this.count[a * this.netNodes + b] > 0) return;
    if (--this.images[a] > 0) this.cost--;
    if (!this.open[a] && --this.sources[b] > 0) this.cost--;
  }

  /** The cost of the names that sit on another node so far. A part placed later can put a name right
   *  only at the cost of one more node, which is more, so the search can stop on this. */
  namesCost(): number {
    let c = 0;
    for (const [a, b] of this.names)
      if (
        this.count[a * this.netNodes + b] === 0 &&
        (this.images[a] > 0 || (this.sources[b] > 0 && !this.open[a]))
      )
        c += NAME;
    return c;
  }
}

/**
 * Every assignment of the sheet's transistors to those of the netlist with the least cost. Undefined
 * where the netlist is another circuit: every assignment costs too much, more than a quarter of the
 * sheet's transistors have no partner, or the search gives up. The parts that the designer paired are
 * placed first, and what they cost is allowed on top.
 */
export function matchTransistors(input: MatchInput): Match | undefined {
  const { sheet, netlist } = input;
  const mayMiss = Math.floor(sheet.length * MAX_MISSING);
  const short = (['n', 'p'] as const).reduce((sum, k) => {
    const of = (ps: readonly MatchPart[]): number => ps.filter((p) => p.kind === k).length;
    return sum + Math.max(0, of(sheet) - of(netlist));
  }, 0);
  if (short > mayMiss) return undefined;

  const index = (
    ps: readonly MatchPart[],
    more: readonly string[],
  ): { of: Map<string, number>; nodes: number[][] } => {
    const of = new Map<string, number>();
    const id = (w: string): number => {
      const had = of.get(w);
      if (had !== undefined) return had;
      of.set(w, of.size);
      return of.size - 1;
    };
    const nodes = ps.map((p) => p.nodes.map(id));
    more.forEach(id);
    return { of, nodes };
  };
  const S = index(
    sheet,
    input.names.map((p) => p[0]),
  );
  const N = index(
    netlist,
    input.names.map((p) => p[1]),
  );
  const names = input.names.map(([a, b]) => [S.of.get(a)!, N.of.get(b)!] as const);
  const open = [...S.of.keys()].map((w) => input.open.has(w));

  // The designer's pairs first, then always the transistor with the most terminals on nodes that are
  // already placed, so a wrong branch shows its cost early.
  const fixed = new Map(input.fixed);
  const seen = new Set(names.map(([a]) => a));
  const order: number[] = [];
  const left = new Set(sheet.map((_, i) => i));
  const take = (i: number): void => {
    left.delete(i);
    order.push(i);
    S.nodes[i].forEach((w) => seen.add(w));
  };
  for (const i of fixed.keys()) take(i);
  while (left.size) {
    let best = -1;
    let most = -1;
    for (const i of left) {
      const known = S.nodes[i].filter((w) => seen.has(w)).length;
      if (known > most) [best, most] = [i, known];
    }
    take(best);
  }

  // For each part of the netlist, the one before it that is in parallel with it. The two can be exchanged
  // without a change, so of the free ones only the first is tried.
  const twin = N.nodes.map((n, j) => {
    const [g, d, s, b] = n;
    for (let i = j - 1; i >= 0; i--) {
      const m = N.nodes[i];
      const ends = (m[1] === d && m[2] === s) || (m[1] === s && m[2] === d);
      if (netlist[i].kind === netlist[j].kind && m[0] === g && m[3] === b && ends) return i;
    }
    return -1;
  });

  const joins = new Joins(S.of.size, N.of.size, open, names);
  let steps = 0;
  let gaveUp = false;

  /** The assignments of the first `count` parts of the order that cost `bound` or less, and of
   *  those only the cheapest. */
  const solve = (count: number, limit: number): Match => {
    let bound = limit;
    let found = new Map<string, { swaps: number; match: Partner[] }>();
    let cost = Infinity;
    const at: Partner[] = sheet.map(() => undefined);
    const used = new Uint8Array(netlist.length);
    const place = (k: number, missing: number): void => {
      if (gaveUp) return;
      if (++steps > MAX_STEPS) {
        gaveUp = true;
        return;
      }
      const now = joins.cost + missing * NO_PARTNER + joins.namesCost();
      if (now > bound + EPS) return;
      if (k === count) {
        if (now < cost - EPS) {
          found = new Map();
          cost = bound = now;
        }
        const key = at.map((p) => p?.to ?? '').join();
        const swaps = at.filter((p) => p?.swapped).length;
        const had = found.get(key);
        if (!had || swaps < had.swaps) found.set(key, { swaps, match: [...at] });
        if (found.size > MAX_MATCHES) gaveUp = true;
        return;
      }
      const i = order[k];
      const [g, d, s, b] = S.nodes[i];
      const only = fixed.get(i);
      for (let j = 0; j < netlist.length; j++) {
        if (used[j] || netlist[j].kind !== sheet[i].kind) continue;
        if (only !== undefined ? j !== only : twin[j] >= 0 && !used[twin[j]]) continue;
        const to = N.nodes[j];
        for (const swapped of to[1] === to[2] ? [false] : [false, true]) {
          const ends = swapped ? [to[2], to[1]] : [to[1], to[2]];
          joins.add(g, to[0]);
          joins.add(d, ends[0]);
          joins.add(s, ends[1]);
          joins.add(b, to[3]);
          used[j] = 1;
          at[i] = { to: j, swapped };
          place(k + 1, missing);
          at[i] = undefined;
          used[j] = 0;
          joins.remove(b, to[3]);
          joins.remove(s, ends[1]);
          joins.remove(d, ends[0]);
          joins.remove(g, to[0]);
        }
      }
      if (only === undefined && missing < mayMiss) place(k + 1, missing + 1);
    };
    place(0, 0);
    return { cost, found: [...found.values()].map((f) => f.match) };
  };

  const base = fixed.size ? solve(fixed.size, Infinity).cost : 0;
  for (let k = Math.floor(base); k <= base + maxCost(sheet.length) + EPS && !gaveUp; k++) {
    const match = solve(order.length, k);
    if (match.found.length && !gaveUp) return match;
  }
  return undefined;
}
