// The small-signal solution of a circuit at one frequency: the voltage of every node for a question, and
// what a current into each node adds to an output. Both come from one matrix, which is factored once.
// Nothing is searched, and no conductance is added to make a circuit solvable. Pure; zero DOM.

import type { Term } from './terms';

/** A small-signal circuit. */
export interface SmallSignalCircuit {
  readonly terms: readonly Term[];
  /** The nodes that a source holds, ground among them. Each is an AC ground until a question moves it. */
  readonly held: ReadonlySet<string>;
  /** The node that a voltage source ties a node to, by the node: the two move together. A held node that
   *  a question moves by itself doesn't follow. */
  readonly follows: ReadonlyMap<string, string>;
  /** The transistors whose table gives no capacitances, each with the first column that is missing. The
   *  circuit is then complete for direct current alone. */
  readonly uncharged: readonly { readonly part: string; readonly quantity: string }[];
}

/** The held nodes with those that a voltage source ties to one of them, and the node that each tied node
 *  follows. `ties` has the two nodes of each source. Two free nodes with a source between them move
 *  together. */
export function withTies(
  ties: readonly (readonly [string, string])[],
  still: ReadonlySet<string>,
): Pick<SmallSignalCircuit, 'held' | 'follows'> {
  const held = new Set(still);
  const follows = new Map<string, string>();
  for (let before = 0; before !== held.size;) {
    before = held.size;
    for (const [from, to] of ties) {
      if (held.has(from) === held.has(to)) continue;
      const [other, node] = held.has(from) ? [from, to] : [to, from];
      follows.set(node, other);
      held.add(node);
    }
  }
  const rootOf = (node: string): string => {
    const other = follows.get(node);
    return other === undefined ? node : rootOf(other);
  };
  for (const [from, to] of ties) {
    const [a, b] = [rootOf(from), rootOf(to)];
    if (!held.has(from) && a !== b) follows.set(b, a);
  }
  return { held, follows };
}

/** A complex number: its real and its imaginary part. */
export type Complex = readonly [number, number];

/** A number for each node, such as its voltage. A node that no current reaches has none. */
export type NodeValues = ReadonlyMap<string, Complex>;

/** What a question does to a circuit. */
export interface Drive {
  /** The held nodes that move, with the change of the voltage [V]: 0.5 at one input of a pair and -0.5 at
   *  the other one. */
  readonly moves?: ReadonlyMap<string, number>;
  /** The currents that enter nodes [A]. */
  readonly currents?: ReadonlyMap<string, Complex>;
}

/** Why a circuit has no answer. */
export type NoSolution =
  /** No current reaches the node at this frequency, such as the node between two capacitors at DC, so
   *  nothing sets its voltage. The question is about it, or the current of the transistor `part` follows
   *  its voltage. */
  | { readonly kind: 'no-path'; readonly node: string; readonly part?: string }
  /** The balances of the circuit leave the voltage of the node open. */
  | { readonly kind: 'singular'; readonly node: string }
  /** The question moves a node that no source holds. */
  | { readonly kind: 'not-held'; readonly node: string }
  /** The table of a transistor lacks a capacitance, and the frequency is above DC. */
  | { readonly kind: 'no-value'; readonly part: string; readonly quantity: string };

/** A circuit solved at one frequency. */
export interface Solved {
  /** The frequency [Hz]. Zero is DC. */
  readonly f: number;
  /** At DC, whether the determinant of the conductances is negative. Each row has the current out of a node that no
   *  source holds, and each column the voltage of such a node. */
  readonly isNegative?: boolean;
  /** The voltage of every node. */
  readonly voltages: (drive: Drive) => NodeValues | NoSolution;
  /** What one ampere into each node adds to an output. The output is a sum of node voltages, each with
   *  its weight: `outp` with 1 and `outn` with -1 for the voltage between the two. */
  readonly toOutput: (out: ReadonlyMap<string, number>) => NodeValues | NoSolution;
}

const ZERO: Complex = [0, 0];

/** The smallest pivot, as a share of the largest entry of its row, that still says something. Rounding
 *  leaves about 1e-16 of the row, so a smaller pivot has fewer than four digits left. */
const LEAST_PIVOT = 1e-12;

/** Solves a circuit at the frequency `f` [Hz]. */
export function solveAt(circuit: SmallSignalCircuit, f: number): Solved | NoSolution {
  const { held, follows, uncharged } = circuit;
  if (f !== 0 && uncharged.length) return { kind: 'no-value', ...uncharged[0] };
  const w = 2 * Math.PI * f;
  /** The node whose balance a node shares: itself, unless a voltage source ties it to another free one. */
  const rootOf = (node: string): string => {
    const other = held.has(node) ? undefined : follows.get(node);
    return other === undefined ? node : rootOf(other);
  };
  const terms = circuit.terms.flatMap((t) => {
    const [outOf, into] = [rootOf(t.outOf), rootOf(t.into)];
    const [plus, minus] = [rootOf(t.plus), rootOf(t.minus)];
    const isIdle = outOf === into || plus === minus || (t.g === 0 && w * t.c === 0);
    return isIdle ? [] : [{ part: t.part, outOf, into, plus, minus, y: [t.g, w * t.c] as Complex }];
  });

  // The nodes that a current reaches from a held one. The balances of the others say nothing about the
  // voltage that they share, so they stay out of the matrix.
  const reached = new Set(held);
  for (let before = 0; before !== reached.size;) {
    before = reached.size;
    for (const { outOf, into } of terms)
      if (reached.has(outOf) || reached.has(into)) reached.add(outOf).add(into);
  }
  const live = terms.filter((t) => reached.has(t.outOf));
  for (const { part, plus, minus } of live)
    for (const node of [plus, minus])
      if (!reached.has(node)) return { kind: 'no-path', node, part };

  const free = [...reached].filter((node) => !held.has(node));
  const index = new Map(free.map((node, i) => [node, i]));
  const matrix = new Matrix(free.length);
  /** Adds the change of the current out of a node with the voltage of another. */
  const add = (row: string, column: string, [re, im]: Complex, sign: 1 | -1): void => {
    const [i, j] = [index.get(row), index.get(column)];
    if (i !== undefined && j !== undefined) matrix.add(i, j, sign * re, sign * im);
  };
  for (const { outOf, into, plus, minus, y } of live) {
    add(outOf, plus, y, 1);
    add(outOf, minus, y, -1);
    add(into, plus, y, -1);
    add(into, minus, y, 1);
  }
  const open = matrix.factor();
  if (open !== undefined) return { kind: 'singular', node: free[open] };

  const names = new Set([
    ...held,
    ...follows.keys(),
    ...circuit.terms.flatMap((t) => [t.outOf, t.into, t.plus, t.minus]),
  ]);
  /** A value for each node that has one: `atHeld` gives it for a held node, and `x` for the others. */
  const valuesOf = (x: Vector, atHeld: (node: string) => Complex): NodeValues =>
    new Map(
      [...names].flatMap((node): [string, Complex][] => {
        if (held.has(node)) return [[node, atHeld(node)]];
        const i = index.get(rootOf(node));
        return i === undefined ? [] : [[node, [x.re[i], x.im[i]]]];
      }),
    );
  /** The first of the nodes that a question is about and that no current reaches. */
  const beyond = (nodes: Iterable<string>): NoSolution | undefined => {
    for (const node of nodes) if (!reached.has(rootOf(node))) return { kind: 'no-path', node };
    return undefined;
  };

  return {
    f,
    ...(f === 0 ? { isNegative: matrix.isNegative() } : {}),
    voltages: ({ moves = new Map(), currents = new Map() }) => {
      for (const node of moves.keys()) if (!held.has(node)) return { kind: 'not-held', node };
      const away = beyond(currents.keys());
      if (away) return away;
      const moveOf = (node: string): number => {
        const other = follows.get(node);
        return moves.get(node) ?? (other === undefined ? 0 : moveOf(other));
      };
      const x = matrix.vector();
      const put = (node: string, [re, im]: Complex): void => {
        const i = index.get(rootOf(node));
        if (i === undefined) return;
        x.re[i] += re;
        x.im[i] += im;
      };
      for (const [node, current] of currents) put(node, current);
      for (const { outOf, into, plus, minus, y } of live) {
        const v = (held.has(plus) ? moveOf(plus) : 0) - (held.has(minus) ? moveOf(minus) : 0);
        if (v === 0) continue;
        put(outOf, [-v * y[0], -v * y[1]]);
        put(into, [v * y[0], v * y[1]]);
      }
      matrix.solve(x);
      return valuesOf(x, (node) => [moveOf(node), 0]);
    },
    toOutput: (out) => {
      const away = beyond(out.keys());
      if (away) return away;
      const x = matrix.vector();
      for (const [node, weight] of out) {
        const i = index.get(rootOf(node));
        if (i !== undefined) x.re[i] += weight;
      }
      matrix.solveTransposed(x);
      // A source takes the current that enters a node that it holds.
      return valuesOf(x, () => ZERO);
    },
  };
}

/** The current of a term at the voltages `v`, at the frequency of a solution. */
export function currentOf({ g, c, plus, minus }: Term, v: NodeValues, f: number): Complex {
  const [a, b] = [v.get(plus) ?? ZERO, v.get(minus) ?? ZERO];
  return times([g, 2 * Math.PI * f * c], [a[0] - b[0], a[1] - b[1]]);
}

/**
 * How many percent an output moves when a term grows by 1 %. `v` has the voltages for a question, `z` what
 * a current into each node adds to the output, and `output` the output for that question, all at the
 * frequency `f`. The imaginary part is the turn of its phase [rad per 100 %]. An output of zero has no
 * shares.
 */
export function shareOf(
  term: Term,
  v: NodeValues,
  z: NodeValues,
  output: Complex,
  f: number,
): Complex | undefined {
  const [a, b] = [z.get(term.into) ?? ZERO, z.get(term.outOf) ?? ZERO];
  const size = output[0] ** 2 + output[1] ** 2;
  if (size === 0) return undefined;
  const move = times([a[0] - b[0], a[1] - b[1]], currentOf(term, v, f));
  return times(move, [output[0] / size, -output[1] / size]);
}

const times = (a: Complex, b: Complex): Complex => [
  a[0] * b[0] - a[1] * b[1],
  a[0] * b[1] + a[1] * b[0],
];

interface Vector {
  readonly re: Float64Array;
  readonly im: Float64Array;
}

/** A dense complex matrix, by rows, with its factors in its place once it is factored. */
class Matrix {
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  /** The row that each step of the elimination swapped in. */
  private readonly swaps: Int32Array;

  constructor(private readonly n: number) {
    this.re = new Float64Array(n * n);
    this.im = new Float64Array(n * n);
    this.swaps = new Int32Array(n);
  }

  vector(): Vector {
    return { re: new Float64Array(this.n), im: new Float64Array(this.n) };
  }

  add(row: number, column: number, re: number, im: number): void {
    this.re[row * this.n + column] += re;
    this.im[row * this.n + column] += im;
  }

  private size(row: number, column: number): number {
    const at = row * this.n + column;
    return Math.abs(this.re[at]) + Math.abs(this.im[at]);
  }

  /** Factors the matrix. Each pivot is the entry that is largest beside the entries that its row had at
   *  the start. Returns the first column with no pivot, or undefined where every one has. */
  factor(): number | undefined {
    const { n, re, im } = this;
    const scale = Array.from({ length: n }, (_, i) => {
      let most = 0;
      for (let j = 0; j < n; j++) most = Math.max(most, this.size(i, j));
      return most;
    });
    for (let k = 0; k < n; k++) {
      let [pivot, best] = [k, 0];
      for (let i = k; i < n; i++) {
        const share = scale[i] === 0 ? 0 : this.size(i, k) / scale[i];
        if (share > best) [pivot, best] = [i, share];
      }
      if (!(best > LEAST_PIVOT)) return k;
      this.swaps[k] = pivot;
      if (pivot !== k) {
        for (const part of [re, im])
          for (let j = 0; j < n; j++) {
            const [a, b] = [k * n + j, pivot * n + j];
            [part[a], part[b]] = [part[b], part[a]];
          }
        [scale[k], scale[pivot]] = [scale[pivot], scale[k]];
      }
      const at = k * n + k;
      const size = re[at] ** 2 + im[at] ** 2;
      for (let i = k + 1; i < n; i++) {
        const [a, b] = [re[i * n + k], im[i * n + k]];
        if (a === 0 && b === 0) continue;
        const lr = (a * re[at] + b * im[at]) / size;
        const li = (b * re[at] - a * im[at]) / size;
        re[i * n + k] = lr;
        im[i * n + k] = li;
        for (let j = k + 1; j < n; j++) {
          const [u, v] = [re[k * n + j], im[k * n + j]];
          re[i * n + j] -= lr * u - li * v;
          im[i * n + j] -= lr * v + li * u;
        }
      }
    }
    return undefined;
  }

  /** Whether the determinant of a real matrix is negative, once it is factored. */
  isNegative(): boolean {
    const signs = Array.from(
      this.swaps,
      (other, k) => this.re[k * this.n + k] < 0 !== (other !== k),
    );
    return signs.filter(Boolean).length % 2 === 1;
  }

  /** Solves the balances for the currents `x`, which become the voltages. */
  solve(x: Vector): void {
    for (let k = 0; k < this.n; k++) this.swap(x, k);
    this.sweep(x, { down: true, transposed: false });
    this.sweep(x, { down: false, transposed: false });
  }

  /** The same with the rows and the columns of the matrix exchanged. */
  solveTransposed(x: Vector): void {
    this.sweep(x, { down: true, transposed: true });
    this.sweep(x, { down: false, transposed: true });
    for (let k = this.n - 1; k >= 0; k--) this.swap(x, k);
  }

  private swap(x: Vector, k: number): void {
    const other = this.swaps[k];
    if (other !== k)
      for (const part of [x.re, x.im]) [part[k], part[other]] = [part[other], part[k]];
  }

  /** Solves one of the two triangles. The lower one has ones on its diagonal. */
  private sweep(x: Vector, { down, transposed }: { down: boolean; transposed: boolean }): void {
    const { n, re, im } = this;
    const divides = down === transposed;
    for (let step = 0; step < n; step++) {
      const i = down ? step : n - 1 - step;
      let [a, b] = [x.re[i], x.im[i]];
      for (let j = down ? 0 : i + 1; j < (down ? i : n); j++) {
        const at = transposed ? j * n + i : i * n + j;
        a -= re[at] * x.re[j] - im[at] * x.im[j];
        b -= re[at] * x.im[j] + im[at] * x.re[j];
      }
      const at = i * n + i;
      const size = re[at] ** 2 + im[at] ** 2;
      x.re[i] = divides ? (a * re[at] + b * im[at]) / size : a;
      x.im[i] = divides ? (b * re[at] - a * im[at]) / size : b;
    }
  }
}
