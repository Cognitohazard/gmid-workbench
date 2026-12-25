// The grid that the lines of a drawing are laid on, and the search for one line on it. A point holds at
// most one line across and one line down, so two nodes can only cross straight over each other. Pure;
// zero DOM.

/** The grid. A point is a number: its row times the width, plus its column. A node is a number from 1
 *  on, and 0 stands for none. */
export interface Board {
  readonly width: number;
  readonly height: number;
  readonly price: Price;
  readonly xOf: Int32Array;
  readonly yOf: Int32Array;
  /** The points that no line may use. */
  readonly blocked: Uint8Array;
  /** How many names stand over a point. */
  readonly text: Uint8Array;
  /** The middle of the transistor whose name stands over a point at the height of its gate, or -1. Where a
   *  line runs through that middle, the name leaves the point free (`isText`). */
  readonly middle: Int32Array;
  /** The node of the terminal at a point. */
  readonly pin: Int16Array;
  /** The node that has a loose end right before a point: a terminal that no line joins, or the inner end of
   *  a short line at an edge. */
  readonly loose: Int16Array;
  /** The node whose line runs across a point, and the one whose line runs down it. */
  readonly across: Int16Array;
  readonly down: Int16Array;
  /** Where a search has come, for each point and direction: the lowest cost, or -1, and the state
   *  before it. Each search leaves `cost` at -1, so that the next one can use both again. */
  readonly reached: { readonly cost: Int32Array; readonly from: Int32Array };
}

/** What it costs a line to pass what a reader can still make out. */
export interface Price {
  /** Over the line of another node. */
  readonly crossing: number;
  /** Through a name, for each step. */
  readonly name: number;
  /** Right after a loose end of another node, which seems to join the line there. */
  readonly loose: number;
  /** To a gate from behind, through the symbol, where the line ends there. */
  readonly behind: number;
}

export type Edge = 'left' | 'right';
export interface Way {
  readonly path: readonly number[];
  readonly cost: number;
}

/** What a line costs to read. Each step along the grid costs 1. */
export const COST = {
  corner: 4,
  /** Right beside the line of another node, for each step. */
  beside: 2,
  /** Right beside a part, for each step. */
  part: 1,
} as const;

/** The directions of a step: right, left, down, up. The two of one axis differ in the last bit. */
const DX = [1, -1, 0, 0];
const DY = [0, 0, 1, -1];

export function board(width: number, height: number, price: Price): Board {
  const size = width * height;
  return {
    width,
    height,
    price,
    xOf: new Int32Array(size).map((_, c) => c % width),
    yOf: new Int32Array(size).map((_, c) => Math.floor(c / width)),
    blocked: new Uint8Array(size),
    text: new Uint8Array(size),
    middle: new Int32Array(size).fill(-1),
    pin: new Int16Array(size),
    loose: new Int16Array(size),
    across: new Int16Array(size),
    down: new Int16Array(size),
    reached: { cost: new Int32Array(size * 4).fill(-1), from: new Int32Array(size * 4) },
  };
}

export const inside = (b: Board, x: number, y: number): boolean =>
  x >= 0 && y >= 0 && x < b.width && y < b.height;

/** Whether the line of a node may use a point. */
export const open = (b: Board, node: number, c: number): boolean =>
  !b.blocked[c] && (!b.pin[c] || b.pin[c] === node);

/** Whether the line of another node runs over a point. */
export const crosses = (b: Board, node: number, c: number): boolean =>
  (b.across[c] !== 0 && b.across[c] !== node) || (b.down[c] !== 0 && b.down[c] !== node);

/** Add a name along a row, or take it away with `by` -1. */
export function write(b: Board, x: number, y: number, length: number, by: 1 | -1): void {
  for (let i = 0; i < length; i++) if (inside(b, x + i, y)) b.text[y * b.width + x + i] += by;
}

/** Whether a name stands over a point. */
export const isText = (b: Board, c: number): boolean =>
  b.text[c] > (b.middle[c] >= 0 && b.across[b.middle[c]] ? 1 : 0);

export function lay(b: Board, node: number, path: readonly number[]): void {
  for (let i = 1; i < path.length; i++) {
    const line = Math.abs(path[i] - path[i - 1]) === 1 ? b.across : b.down;
    line[path[i - 1]] = node;
    line[path[i]] = node;
  }
}

/** What a line of a node pays at a point for what is there and beside it. */
export function toll(b: Board, node: number, c: number, across: boolean): number {
  const same = across ? b.across : b.down;
  const other = across ? b.down : b.across;
  let cost = other[c] && other[c] !== node ? b.price.crossing : 0;
  if (isText(b, c)) cost += b.price.name;
  if (b.loose[c] && b.loose[c] !== node) cost += b.price.loose;
  const beside = (n: number): number =>
    (same[n] && same[n] !== node ? COST.beside : 0) + (b.blocked[n] ? COST.part : 0);
  const at = across ? b.yOf[c] : b.xOf[c];
  const step = across ? b.width : 1;
  if (at > 0) cost += beside(c - step);
  if (at < (across ? b.height : b.width) - 1) cost += beside(c + step);
  return cost;
}

/**
 * The cheapest way for a line of `node` from one of the points `start` to the point `goal`, or to an
 * edge at a row that `free` accepts. There is none where each way costs more than `limit`.
 */
export function search(
  b: Board,
  node: number,
  start: ReadonlySet<number>,
  goal: number | Edge,
  limit: number,
  free: (row: number) => boolean = () => true,
): Way | undefined {
  const { width, across, down, xOf, yOf } = b;
  const { cost: best, from } = b.reached;
  const [goalX, goalY] =
    typeof goal === 'number' ? [xOf[goal], yOf[goal]] : [goal === 'left' ? 0 : width - 1, -1];
  // A state is a point and the direction in which the line came there.
  const queue: number[][] = [];
  /** The least that the rest of the way can cost: its length, and a corner where the direction does not
   *  lead there. */
  const ahead = (state: number): number => {
    const dx = Math.abs(xOf[state >> 2] - goalX);
    const dy = goalY < 0 ? 0 : Math.abs(yOf[state >> 2] - goalY);
    return dx + dy + (((state & 3) < 2 ? dy : dx) ? COST.corner : 0);
  };
  const push = (state: number, cost: number, via: number): void => {
    if (best[state] >= 0 && best[state] <= cost) return;
    const least = cost + ahead(state);
    if (least > limit) return;
    best[state] = cost;
    from[state] = via;
    (queue[least] ??= []).push(state, cost);
  };
  const crossed = (c: number): boolean => crosses(b, node, c);
  for (const c of start) if (!crossed(c)) for (let d = 0; d < 4; d++) push(c * 4 + d, 0, -1);
  const way = cheapest();
  for (const list of queue) if (list) for (let i = 0; i < list.length; i += 2) best[list[i]] = -1;
  return way;

  function cheapest(): Way | undefined {
    for (let k = 0; k < queue.length; k++) {
      const list = queue[k];
      if (!list) continue;
      for (let i = 0; i < list.length; i += 2) {
        const state = list[i];
        const cost = list[i + 1];
        if (best[state] !== cost) continue;
        const c = state >> 2;
        if (goalY < 0 ? xOf[c] === goalX && free(yOf[c]) && !crossed(c) : c === goal) {
          const path = [c];
          for (let s = from[state]; s >= 0; s = from[s]) path.push(s >> 2);
          return { path: path.reverse(), cost };
        }
        // A line starts straight, and it stays straight where it crosses another node.
        const straight = from[state] < 0 || crossed(c);
        for (let to = 0; to < 4; to++) {
          const turn = to !== (state & 3);
          if (turn && (straight || (to ^ 1) === (state & 3))) continue;
          const x = xOf[c] + DX[to];
          const y = yOf[c] + DY[to];
          if (!inside(b, x, y)) continue;
          const n = y * width + x;
          const taken = to < 2 ? across[n] : down[n];
          if (!open(b, node, n) || (taken && taken !== node)) continue;
          push(n * 4 + to, cost + 1 + (turn ? COST.corner : 0) + toll(b, node, n, to < 2), state);
        }
      }
    }
    return undefined;
  }
}
