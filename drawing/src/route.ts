// The lines of a drawing: from the places of the parts to the lines of each node, with a dot where lines
// of one node meet. A search on a grid finds each line (board.ts). A node whose line finds no way, or a
// very long one, is shown by its name in each place. Pure; zero DOM.

import {
  board,
  crosses,
  inside,
  isText,
  lay,
  open,
  search,
  toll,
  write,
  COST,
  type Edge,
  type Price,
} from './board';
import { PORT_GAP, type KeptPort } from './keep';
import {
  after,
  REACH,
  bodyOf,
  isTied,
  meets,
  nameBox,
  nodeLong,
  terminalsOf,
  type Pin,
  type PlacedPart,
} from './symbols';

export interface Point {
  readonly x: number;
  readonly y: number;
}
/** A straight line between two points, across or down. */
export interface Line {
  readonly node: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}
export interface Dot extends Point {
  readonly node: string;
}
/** The end of a line at the edge of the drawing, where something outside connects. */
export interface PortEnd extends Dot {
  readonly side: Edge;
}
/** The name of a node that stands in place of a line, at a point of that node. It reads away from the
 *  point to the left or to the right, or stands over it. */
export interface NameTag extends Dot {
  readonly at: Edge | 'over';
}
/** A supply or ground: a line over or under the parts, or a short bar at one terminal. */
export interface Rail {
  readonly node: string;
  /** Whether it is over the parts that it joins, or under them. */
  readonly side: 'top' | 'bottom';
  readonly y: number;
  readonly x1: number;
  readonly x2: number;
}

/** A place where a name has too little room, and how many steps are missing there. */
export interface Tight {
  readonly x: number;
  readonly by: number;
}

export interface Routed {
  /** The parts, each with whether the line of its gate runs through it. */
  readonly parts: readonly PlacedPart[];
  readonly lines: readonly Line[];
  readonly dots: readonly Dot[];
  readonly ports: readonly PortEnd[];
  readonly names: readonly NameTag[];
  readonly rails: readonly Rail[];
  /** What the lines cost to read: their length, corners and crossings, and each name in place of one. */
  readonly cost: number;
  /** The points where a line across passes over a line down of another node without joining it. A
   *  screen can draw a jump there. */
  readonly crossings: readonly Point[];
  /** Where names have too little room. */
  readonly tight: readonly Tight[];
}

export interface ToRoute {
  readonly parts: readonly PlacedPart[];
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly supplies: ReadonlySet<string>;
  readonly grounds: ReadonlySet<string>;
  readonly ports: ReadonlyMap<string, { readonly input: boolean }>;
  /** The letters of a value after the name of a port or a supply (parts.ts). */
  readonly rooms?: Readonly<Record<string, number>>;
  /** The nodes that may be shown by name where a line would be long. */
  readonly byName: ReadonlySet<string>;
  /** The places of ports that the designer has set. */
  readonly keptPorts?: ReadonlyMap<string, KeptPort>;
  /** Whether one straight line joins the gates of a node in one row, through the symbols between them. */
  readonly gateLines: boolean;
  readonly price: Price;
  /** How many times each node may look for a better way once the lines of the others are there. */
  readonly again: number;
  /** A cost from which on the lines are of no use, because better ones are known. */
  readonly under: number;
}

/** What the longest line may cost before a name stands in its place. */
const LONGEST = { byName: 60, port: 70, rail: 16, other: 400 } as const;
/** The cost of each name in place of a line. */
const NAME_COST = 40;
/** What it costs to put an input on the right edge, or an output on the left one. */
const OTHER_EDGE = 20;
/** The length of the line at a port that only its name joins to the circuit. */
const STUB = 2;

/** A name on the grid, the end of its room, and how much room is missing there. */
interface Tag extends NameTag {
  readonly end: number;
  readonly short: number;
}

/** The points that the lines of a node join. A node has more than one group where names join them. */
type Group = Set<number>;

/** The lines for the places, or nothing where they cost `under` or more. */
export function route(input: ToRoute): Routed | undefined {
  const { left, top, supplies, grounds, ports, byName } = input;
  const b = board(input.width, input.height, input.price);
  const { width, height, xOf, yOf, across, down } = b;
  const parts = input.parts.map((p) => ({ ...p, x: p.x - left, y: p.y - top }));
  const nodes = ['', ...new Set(parts.flatMap(terminalsOf).map((t) => t.node))];
  const ids = new Map(nodes.map((w, i) => [w, i]));
  const at = (x: number, y: number): number => y * width + x;
  const isRail = (w: string): boolean => supplies.has(w) || grounds.has(w);
  /** How many steps the name of a port or a rail takes, with the value after it. */
  const endLong = (w: string): number => Math.ceil(nodeLong(w, input.rooms?.[w]));

  const pins = new Map<number, Pin[]>();
  /** The points of the gates of each node, and the node whose gate line may use a point of a symbol. */
  const gates = new Map<number, number[]>();
  const symbol = new Map<number, number>();
  /** The point right after each terminal. */
  const next = new Map<number, number>();
  const lines: Line[] = [];
  const rails: Rail[] = [];
  /** Where the name of each short bar starts. */
  const bars: Dot[] = [];
  const names: NameTag[] = [];
  for (const p of parts) {
    for (const [x, y] of bodyOf(p)) if (inside(b, x, y)) b.blocked[at(x, y)] = 1;
    const name = nameBox(p);
    const from = Math.floor(name.x1);
    const long = Math.floor(name.x2) - from + 1;
    for (let y = name.y1; y <= name.y2; y++) write(b, from, y, long, 1);
    const { part } = p;
    const isPassed = input.gateLines && !p.turned;
    if (isPassed && 'gate' in part && part.gate !== undefined && !isRail(part.gate)) {
      const id = ids.get(part.gate)!;
      gates.set(id, [...(gates.get(id) ?? []), at(p.x + REACH * p.side, p.y)]);
      for (let x = from; x < from + long; x++)
        if (inside(b, x, p.y)) b.middle[at(x, p.y)] = at(p.x, p.y);
      // The symbol shows a tied body as a line from there to the source, which a gate line would meet.
      if (!isTied(part)) for (let x = 1 - REACH; x < REACH; x++) symbol.set(at(p.x + x, p.y), id);
    }
    for (const t of terminalsOf(p)) {
      const id = ids.get(t.node)!;
      b.pin[at(t.x, t.y)] = id;
      const [x, y] = after(p, t);
      if (inside(b, x, y)) next.set(at(t.x, t.y), at(x, y));
      if (t.level || !isRail(t.node)) pins.set(id, [...(pins.get(id) ?? []), t]);
    }
  }
  /** The points of the lines that go straight to a rail, where a gate is on the rail too. A line can join
   *  the gate to them. */
  const toRail = new Map<number, Set<number>>();
  railLines(true, supplies);
  railLines(false, grounds);

  const groups = new Map<number, Group[]>();
  const ends = new Map<number, PortEnd>();
  const kept = new Map<number, { side: Edge; row: number }>();
  for (const [node, { side, y }] of input.keptPorts ?? []) {
    const id = ids.get(node);
    const row = id && ports.has(node) ? rowAt(id, side, y - top, () => true) : undefined;
    if (id && row !== undefined) kept.set(id, { side, row });
  }
  // Nodes that can fall back on a name come last, then the ports, and the short lines come first.
  const span = (xs: readonly number[]): number => Math.max(...xs) - Math.min(...xs);
  const sized = [...pins]
    .map(([id, ps]) => ({
      id,
      rank: Number(byName.has(nodes[id])) * 2 + Number(ports.has(nodes[id])),
      size: toRail.has(id) ? 0 : span(ps.map((p) => p.x)) + span(ps.map((p) => p.y)),
      toEdge: Math.min(...ps.map((p) => Math.min(p.x, width - 1 - p.x))),
    }))
    .sort((p, q) => p.rank - q.rank || p.size - q.size || p.toEdge - q.toEdge);
  const order = sized.map(({ id }) => id);
  for (const id of order) straight(id);
  // The lines of a node are at least as long as the node is wide and high, or two names stand in place of
  // them.
  const least = (size: number): number => Math.min(size, 2 * NAME_COST);
  let spent = sized.reduce((n, { size }) => n + least(size), 0);
  for (const { id, size } of sized) {
    if (spent >= input.under) return undefined;
    connect(id);
    spent += costOf(id) - least(size);
  }
  if (spent >= input.under) return undefined;
  // The first lines were laid without the later ones, so each node looks again for its way.
  for (let k = 0, better = true; better && k < input.again; k++) {
    better = false;
    for (const id of order) if (improve(id)) better = true;
  }
  let tags = nameAll();
  // Where a name has too little room, each line that runs through it looks for another way.
  if (tags.some((t) => t.short) && input.again) {
    for (const id of order) improve(id);
    for (const t of tags) writeTag(t, -1);
    tags = nameAll();
  }
  return drawn();

  /** The line over or under the parts for the rail with the most of them, and a bar of its own for each
   *  other terminal: on another rail, or with something in its way. A supply is up. A terminal without room
   *  for a bar is joined to its rail as a gate is. */
  function railLines(up: boolean, these: ReadonlySet<string>): void {
    const drops = parts.flatMap(terminalsOf).filter((t) => !t.level && these.has(t.node));
    const count = (w: string): number => drops.filter((d) => d.node === w).length;
    const [main] = [...these].sort((p, q) => count(q) - count(p));
    const edge = up ? 0 : height - 1;
    const step = up ? -1 : 1;
    const reached: Pin[] = [];
    for (const pin of drops) {
      const { node, x, y } = pin;
      const id = ids.get(node)!;
      const free = (to: number): boolean => {
        for (let j = y + step; j !== to + step; j += step)
          if (b.blocked[at(x, j)] || b.pin[at(x, j)]) return false;
        return true;
      };
      const far = node === main && free(edge);
      const to = far ? edge : y + step;
      const bar = [x - 1, x, x + 1].map((i) => at(i, to));
      if (!far && bar.some((c) => b.blocked[c] || b.pin[c] || across[c] || down[c])) {
        pins.set(id, [...(pins.get(id) ?? []), pin]);
        continue;
      }
      for (let j = y; j !== to + step; j += step) down[at(x, j)] = id;
      if (far) reached.push(pin);
      else {
        line(node, x, y, x, to);
        rail(node, up, to, x - 1, x + 1);
        for (const c of bar) b.blocked[c] = 1;
        if (!inside(b, x - 1, to + step)) continue;
        bars.push({ node, x: x - 1, y: to + step });
        write(b, x - 1, to + step, endLong(node), 1);
      }
    }
    if (!reached.length) return;
    const id = ids.get(main)!;
    const joined = new Set<number>();
    for (const { x, y } of reached) {
      if (!pins.has(id)) line(main, x, y, x, edge);
      for (let j = y; j !== edge + step; j += step) joined.add(at(x, j));
    }
    if (pins.has(id)) toRail.set(id, joined);
    const xs = reached.map((t) => t.x);
    rail(main, up, edge, Math.min(...xs) - 2, Math.max(...xs) + 2);
    for (let x = 0; x < width; x++) b.blocked[at(x, edge)] = 1;
  }
  function rail(node: string, up: boolean, y: number, x1: number, x2: number): void {
    const side = up ? 'top' : 'bottom';
    rails.push({ node, side, y: y + top, x1: x1 + left, x2: x2 + left });
  }
  function line(node: string, x1: number, y1: number, x2: number, y2: number): void {
    lines.push({ node, x1: x1 + left, y1: y1 + top, x2: x2 + left, y2: y2 + top });
  }

  /** Join the terminals of a node that stand straight under one another, so that a column stays a
   *  straight line. Then join its gates that stand side by side in a row. */
  function straight(id: number): void {
    const own: Group[] = [];
    groups.set(id, own);
    const drop = toRail.get(id);
    if (drop) own.push(new Set(drop));
    for (const c of drop ?? []) down[c] = id;
    let above: Pin | undefined;
    for (const p of [...pins.get(id)!].sort((q, r) => q.x - r.x || q.y - r.y)) {
      const way: number[] = [];
      if (above?.x === p.x) for (let y = above.y; y <= p.y; y++) way.push(at(p.x, y));
      above = p;
      const free = (c: number): boolean =>
        open(b, id, c) && (!down[c] || down[c] === id) && !isText(b, c);
      if (way.length && way.every(free)) {
        lay(b, id, way);
        for (const c of way) own[own.length - 1].add(c);
      } else own.push(new Set([at(p.x, p.y)]));
    }
    const row = [...(gates.get(id) ?? [])].sort((p, q) => p - q);
    for (const [i, to] of row.entries()) {
      const from = row[i - 1];
      if (i === 0 || yOf[from] !== yOf[to]) continue;
      const way = Array.from({ length: to - from + 1 }, (_, j) => from + j);
      const free = (c: number): boolean =>
        (symbol.get(c) === id || open(b, id, c)) && (!across[c] || across[c] === id);
      if (!way.every(free)) continue;
      lay(b, id, way);
      const [group, other] = [from, to].map((c) => own.find((g) => g.has(c))!);
      for (const c of [...way, ...other]) group.add(c);
      if (other !== group) own.splice(own.indexOf(other), 1);
    }
  }

  /** Join the groups of a node by lines, and take one to an edge where the node is a port. */
  function connect(id: number): void {
    const node = nodes[id];
    const ps = pins.get(id)!;
    const [first, ...rest] = groups.get(id)!;
    const own = [first];
    groups.set(id, own);
    const all = (): Group => new Set(own.flatMap((g) => [...g]));
    /** Lay a line that starts at one of the groups, and give that group. */
    const add = (path: readonly number[]): Group => {
      const group = own.find((g) => g.has(path[0]))!;
      for (const c of path) group.add(c);
      lay(b, id, path);
      return group;
    };
    const [x, y] = [ps[0].x, ps[0].y];
    const near = (g: Group): number =>
      Math.min(...[...g].map((c) => Math.abs(xOf[c] - x) + Math.abs(yOf[c] - y)));
    for (const g of rest.sort((p, q) => near(p) - near(q))) {
      const kind = isRail(node) ? 'rail' : byName.has(node) ? 'byName' : 'other';
      const limit = LONGEST[kind];
      const ways = ps
        .map((p) => at(p.x, p.y))
        .filter((c) => g.has(c))
        .flatMap((c) => search(b, id, all(), c, limit) ?? []);
      if (ways.length) {
        const group = add(ways.reduce((p, q) => (q.cost < p.cost ? q : p)).path);
        for (const c of g) group.add(c);
      } else own.push(g);
    }
    loosen(id, id);
    const port = ports.get(node);
    if (!port) return;
    const set = kept.get(id);
    const usual: readonly Edge[] = port.input ? ['left', 'right'] : ['right', 'left'];
    const sides = set ? [set.side] : usual;
    const ways = sides.flatMap((side) => {
      const free = (row: number): boolean => (set ? row === set.row : isFree(id, side, row));
      const other = set || side === usual[0] ? 0 : OTHER_EDGE;
      const way = search(b, id, all(), side, LONGEST.port - other, free);
      return way ? [{ side, path: way.path, cost: way.cost + other }] : [];
    });
    if (ways.length) {
      const { side, path } = ways.reduce((p, q) => (q.cost < p.cost ? q : p));
      loosen(id, 0);
      add(path);
      loosen(id, id);
      endAt(side, path[path.length - 1]);
      return;
    }
    // The line would be too long, so a short one stands at the edge, and the name joins the two.
    for (const side of sides) {
      const out = side === 'left' ? 0 : width - 1;
      const stub = (r: number): number[] =>
        Array.from({ length: STUB + 1 }, (_, i) => at(Math.abs(out - STUB + i), r));
      const fits = (r: number): boolean =>
        stub(r).every((c) => open(b, id, c) && !crosses(b, id, c));
      // The name over it stands clear of the names of the parts, where a row has room for that.
      const long = endLong(node);
      const clear = (r: number): boolean =>
        Array.from({ length: long + 1 }, (_, i) => at(Math.abs(out - i), r - 1)).every(
          (c) => !isText(b, c),
        );
      const near = set?.row ?? y;
      const row =
        (set ? undefined : rowAt(id, side, near, (r) => fits(r) && clear(r))) ??
        rowAt(id, side, near, fits);
      if (row === undefined) continue;
      own.push(new Set(stub(row)));
      lay(b, id, stub(row));
      b.loose[at(Math.abs(out - STUB - 1), row)] = id;
      endAt(side, at(out, row));
      return;
    }

    function endAt(side: Edge, c: number): void {
      ends.set(id, { node, x: xOf[c], y: yOf[c], side });
      writePort(id, 1);
    }
  }
  /** Mark the point after each terminal of a node that no line has reached, or take the mark away with 0. */
  function loosen(id: number, mark: number): void {
    for (const g of groups.get(id)!)
      for (const c of g.size === 1 ? g : []) if (next.has(c)) b.loose[next.get(c)!] = mark;
  }
  /** Whether a port of a node may stand at a row: far enough from the other ports at that edge. */
  function isFree(id: number, side: Edge, row: number): boolean {
    const near = (own: number, edge: Edge, r: number): boolean =>
      own !== id && edge === side && Math.abs(r - row) < PORT_GAP;
    return (
      ![...ends].some(([own, e]) => near(own, e.side, e.y)) &&
      ![...kept].some(([own, k]) => near(own, k.side, k.row))
    );
  }
  /** The row nearest to `y` where a port of a node may stand, and which `fits`. */
  function rowAt(
    id: number,
    side: Edge,
    y: number,
    fits: (row: number) => boolean,
  ): number | undefined {
    for (let far = 0; far < height; far++)
      for (const row of [y - far, y + far])
        if (row > 0 && row < height - 1 && isFree(id, side, row) && fits(row)) return row;
    return undefined;
  }
  /** Add or take away the end of a port with the name over it. No other line may use its point. */
  function writePort(id: number, by: 1 | -1): void {
    const end = ends.get(id);
    if (!end) return;
    b.pin[at(end.x, end.y)] = by === 1 ? id : 0;
    const long = endLong(end.node);
    write(b, end.side === 'left' ? 0 : width - long, end.y - 1, long, by);
  }

  /** Find the lines of one node again, and keep the new ones where they cost less. */
  function improve(id: number): boolean {
    const [oldAcross, oldDown, oldLoose, own, end] = [
      across.slice(),
      down.slice(),
      b.loose.slice(),
      groups.get(id)!,
      ends.get(id),
    ];
    const cost = costOf(id);
    writePort(id, -1);
    ends.delete(id);
    for (const g of own)
      for (const c of g) {
        if (across[c] === id) across[c] = 0;
        if (down[c] === id) down[c] = 0;
      }
    for (let c = 0; c < b.loose.length; c++) if (b.loose[c] === id) b.loose[c] = 0;
    straight(id);
    connect(id);
    if (costOf(id) < cost) return true;
    writePort(id, -1);
    ends.delete(id);
    across.set(oldAcross);
    down.set(oldDown);
    b.loose.set(oldLoose);
    groups.set(id, own);
    if (end) ends.set(id, end);
    writePort(id, 1);
    return false;
  }

  /** Whether a line joins a group to its rail. */
  function onRail(id: number, g: Group): boolean {
    const [drop] = toRail.get(id) ?? [];
    return drop !== undefined && g.has(drop);
  }
  /** Whether lines show the whole node. A gate that no line joins to its rail shows the name of the
   *  rail. */
  function whole(id: number): boolean {
    const [first, ...more] = groups.get(id)!;
    const port = ports.has(nodes[id]) && !ends.has(id);
    return !more.length && !port && (!isRail(nodes[id]) || onRail(id, first));
  }
  /** The groups that show the name of the node. The one at the edge has the name of the port. */
  function named(id: number): Group[] {
    const end = ends.get(id);
    if (whole(id)) return [];
    return groups.get(id)!.filter((g) => !(end && g.has(at(end.x, end.y))) && !onRail(id, g));
  }
  /** Which ways the lines of a node leave a point: right, left, down, up. */
  function arms(id: number, c: number): boolean[] {
    const [x, y] = [xOf[c], yOf[c]];
    const has = (line: Int16Array, i: number, j: number): boolean =>
      line[c] === id && inside(b, i, j) && line[at(i, j)] === id;
    return [has(across, x + 1, y), has(across, x - 1, y), has(down, x, y + 1), has(down, x, y - 1)];
  }
  function costOf(id: number): number {
    const own = groups.get(id)!;
    const end = ends.get(id);
    // Each group of terminals that no line joins to the others costs a name, also where the port has it.
    const apart = own.filter(
      (g) => !onRail(id, g) && pins.get(id)!.some((p) => g.has(at(p.x, p.y))),
    );
    let cost = whole(id) ? 0 : NAME_COST * apart.length;
    if (end && (end.side === 'left') !== ports.get(end.node)!.input) cost += OTHER_EDGE;
    for (const g of own)
      for (const c of g) {
        if (toRail.get(id)?.has(c)) continue;
        const ways = arms(id, c);
        const [level, upright] = [ways[0] || ways[1], ways[2] || ways[3]];
        cost += ways.filter(Boolean).length / 2;
        if (level && upright) cost += COST.corner;
        if (level && !upright && ways[0] !== ways[1] && gates.get(id)?.includes(c)) {
          if (symbol.get(ways[0] ? c + 1 : c - 1) === id) cost += b.price.behind;
        }
        if (level) cost += toll(b, id, c, true);
        if (upright) cost += toll(b, id, c, false);
      }
    return cost;
  }

  /** What the grid holds, as lines, dots and names. */
  function drawn(): Routed {
    const dots: Dot[] = [];
    const crossings: Point[] = [];
    const tight = tags.flatMap(({ end, short }) => (short ? [{ x: end + left, by: short }] : []));
    let cost = 0;
    for (let c = 0; c < across.length; c++)
      if (across[c] && down[c] && across[c] !== down[c])
        crossings.push({ x: xOf[c] + left, y: yOf[c] + top });
    for (const [id, own] of groups) {
      const node = nodes[id];
      const terminals = new Set(pins.get(id)!.map((p) => at(p.x, p.y)));
      cost += costOf(id);
      for (const g of own) {
        for (const c of g) {
          const [x, y] = [xOf[c], yOf[c]];
          const [right, back, under, over] = arms(id, c);
          const met = [right, back, under, over, terminals.has(c)].filter(Boolean).length;
          // A line that runs on through a gate joins it as a line that ends there does.
          const passes = right && back && !under && !over && gates.get(id)?.includes(c);
          if (met > 2 && !passes) dots.push({ node, x: x + left, y: y + top });
          let to = c;
          if (right && !back) while (arms(id, to)[0]) to++;
          if (to !== c) line(node, x, y, xOf[to], y);
          to = c;
          if (under && !over) while (arms(id, to)[2]) to += width;
          if (to !== c) line(node, x, y, x, yOf[to]);
        }
      }
    }
    const out = [...ends.values()].map((e) => ({ ...e, x: e.x + left, y: e.y + top }));
    /** Ask for more room where a name that starts at a point has too little of it. */
    const measure = (node: string, x: number, y: number, dir: 1 | -1): void => {
      const long = endLong(node);
      const own = (w: number): boolean => !w || nodes[w] === node;
      const free = (i: number): boolean => {
        const c = at(i, y);
        return inside(b, i, y) && !b.blocked[c] && b.text[c] <= 1 && own(across[c]) && own(down[c]);
      };
      let n = 0;
      while (n <= long && free(x + dir * n)) n++;
      if (n <= long) tight.push({ x: x + left, by: long + 1 - n });
    };
    // The name of a port reads inwards from its edge, over its line. The one of a bar stands on the other
    // side of the bar than the part.
    for (const { node, x, y, side } of ends.values())
      measure(node, x, y - 1, side === 'left' ? 1 : -1);
    for (const { node, x, y } of bars) measure(node, x, y, 1);
    for (const { node, x, y, at } of tags) names.push({ node, x: x + left, y: y + top, at });
    for (const p of parts) {
      const { x1, x2, y1, y2 } = nameBox(p);
      if (p.shape || p.turned) continue;
      // A line that runs down through the name of a part needs one step beside it.
      for (let x = Math.floor(x1); x <= x2; x++)
        for (let y = y1; y <= y2; y++)
          if (inside(b, x, y) && down[at(x, y)] && isText(b, at(x, y))) {
            tight.push({ x: x + left, by: 1 });
            break;
          }
    }
    // A part that stands between two columns has no room of its own for its name. It moves by half of what
    // the gap grows.
    const standing = parts.filter((p) => !p.shape && !p.turned);
    standing.forEach((p, i) => {
      const a = nameBox(p);
      for (const c of standing.slice(i + 1).map(nameBox)) {
        if (!meets(a, c)) continue;
        const [from, to] = [Math.max(a.x1, c.x1), Math.min(a.x2, c.x2)];
        tight.push({ x: from + left, by: 2 * Math.ceil(to - from) });
      }
    });
    const shown = input.parts.map((p, i): PlacedPart => {
      const { x, y } = parts[i];
      return gates.size && 'gate' in p.part && p.part.gate !== undefined && across[at(x, y)]
        ? { ...p, through: true }
        : p;
    });
    return { parts: shown, lines, dots, ports: out, names, rails, cost, crossings, tight };
  }

  function nameAll(): Tag[] {
    return [...groups].flatMap(([id]) => named(id).map((g) => tag(id, g)));
  }
  /** Write a name on the grid, or take it away with `by` -1. */
  function writeTag({ node, x, y, at }: NameTag, by: 1 | -1): void {
    const long = Math.ceil(nodeLong(node));
    if (at === 'over') write(b, x, y - 1, long, by);
    else write(b, at === 'right' ? x + 1 : x - long, y, long, by);
  }

  /** Where the name of a group stands: where it has the most room. A name on a crossing would name
   *  both lines, so it stands beside one. */
  function tag(id: number, group: Group): Tag {
    const node = nodes[id];
    const long = nodeLong(node);
    const clear = (x: number, y: number): boolean => {
      const c = at(x, y);
      return (
        inside(b, x, y) && !b.blocked[c] && !across[c] && !down[c] && !b.pin[c] && !isText(b, c)
      );
    };
    let best = { c: [...group][0], at: 'right' as NameTag['at'], end: 0, short: Infinity };
    const offer = (c: number, side: NameTag['at'], dir: 1 | -1): void => {
      if ((across[c] && across[c] !== id) || (down[c] && down[c] !== id)) return;
      const [x, y] = side === 'over' ? [xOf[c], yOf[c] - 1] : [xOf[c] + dir, yOf[c]];
      // A name over a line starts right at the point, and one beside the point half a step from it.
      const need = side === 'over' ? Math.ceil(long) + 1 : Math.ceil(long + 0.5);
      let n = 0;
      while (n < need && clear(x + dir * n, y)) n++;
      if (need - n < best.short) best = { c, at: side, end: x + dir * (n - 1), short: need - n };
    };
    for (const p of pins.get(id)!)
      if (p.out && group.has(at(p.x, p.y)))
        offer(at(p.x, p.y), p.out === 1 ? 'right' : 'left', p.out);
    for (const c of group) if (across[c] === id) offer(c, 'over', 1);
    for (const c of group) offer(c, 'right', 1);
    const { c, ...found } = best;
    const own = { node, x: xOf[c], y: yOf[c], ...found };
    writeTag(own, 1);
    return own;
  }
}
