// Read a drawing back into nodes, as a person reads it: from the points where lines, dots, terminals and
// names meet, and not from the node that the drawing states for each line. The end of a line, a dot, a
// terminal and a name each join every line at their point, also where two lines cross there. A bare
// crossing joins nothing. A test compares what it reads with the circuit. Pure; zero DOM.

import type { Drawing } from '.';
import { grouped } from './matched';
import { GROUND, terminalsIn, type Circuit, type Part } from './parts';
import type { Point, Rail } from './route';
import {
  after,
  extentOf,
  isTied,
  meets,
  nameBox,
  nodeLong,
  terminalsOf,
  textsOf,
  type PlacedPart,
} from './symbols';

/** The terminals that one node joins, such as `M1.d`, and the names that the drawing shows on it. The two
 *  ends of a resistor or a capacitor have one name, because its symbol does not tell them apart. */
export interface ReadNode {
  readonly terminals: readonly string[];
  readonly names: readonly string[];
}

interface Segment {
  readonly node: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

const between = (v: number, a: number, b: number): boolean =>
  v >= Math.min(a, b) && v <= Math.max(a, b);
const over = (s: Segment, x: number, y: number): boolean =>
  between(x, s.x1, s.x2) && between(y, s.y1, s.y2);
const endsAt = (s: Segment, x: number, y: number): boolean =>
  (s.x1 === x && s.y1 === y) || (s.x2 === x && s.y2 === y);

const segmentsOf = (d: Drawing): Segment[] => [
  ...d.lines,
  ...d.rails.map((r) => ({ node: r.node, x1: r.x1, y1: r.y, x2: r.x2, y2: r.y })),
];

/** The point right after each loose end: after a terminal without a line, and after the inner end of a short
 *  line at an edge. */
function afterLoose(d: Drawing, segments: readonly Segment[]): (Point & { node: string })[] {
  const pins = d.parts.flatMap((p) => terminalsOf(p).map((t) => ({ ...t, after: after(p, t) })));
  const free = pins
    .filter((t) => !segments.some((s) => over(s, t.x, t.y)))
    .map(({ node, after: [x, y] }) => ({ node, x, y }));
  const met = [...pins, ...d.ports];
  const short = d.lines.flatMap((s) => {
    const [dx, dy] = [Math.sign(s.x2 - s.x1), Math.sign(s.y2 - s.y1)];
    return [
      { x: s.x1, y: s.y1, dx: -dx, dy: -dy },
      { x: s.x2, y: s.y2, dx, dy },
    ]
      .filter(({ x, y }) => !segments.some((o) => o !== s && over(o, x, y)))
      .filter(({ x, y }) => !met.some((p) => p.x === x && p.y === y))
      .map((e) => ({ node: s.node, x: e.x + e.dx, y: e.y + e.dy }));
  });
  return [...free, ...short];
}

/** Whether the symbol of a part leaves its two ends alike. The symbol of a transistor of an unknown type
 *  has no arrow. */
const isAlike = (kind: Part['kind']): boolean => /^(R|L|C|mos|bipolar)$/.test(kind);

/** The parts that a symbol stands for: its own part, and the equal ones in parallel with it. */
const partsOf = ({ part }: PlacedPart): string[] => [
  part.name,
  ...('parallel' in part ? (part.parallel ?? []) : []),
];

/** What each terminal of the part `name` is called, from what its symbol shows: the upper one, the lower one
 *  and the gate. A box shows the names itself. */
function terminalNames({ part, shape }: PlacedPart, name: string): string[] {
  const { kind } = part;
  if (shape) return shape.pins.map((p) => `${name}.${p.name}`);
  if (isAlike(kind)) return [name, name, `${name}.${kind === 'mos' ? 'g' : 'b'}`];
  if (kind === 'n') return [`${name}.d`, `${name}.s`, `${name}.g`];
  if (kind === 'p') return [`${name}.s`, `${name}.d`, `${name}.g`];
  if (kind === 'npn') return [`${name}.c`, `${name}.e`, `${name}.b`];
  if (kind === 'pnp') return [`${name}.e`, `${name}.c`, `${name}.b`];
  const up = kind === 'I' || part.first === part.upper;
  return up ? [`${name}.1`, `${name}.2`] : [`${name}.2`, `${name}.1`];
}

/** The nodes that a drawing shows. */
export function readBack(d: Drawing): ReadNode[] {
  const segments = segmentsOf(d);
  const parent = new Map<string, string>();
  const root = (a: string): string => {
    const up = parent.get(a);
    return up === undefined ? a : root(up);
  };
  const join = (a: string, b: string): void => {
    if (root(a) !== root(b)) parent.set(root(a), root(b));
  };
  const at = (x: number, y: number): string[] =>
    segments.flatMap((s, i) => (over(s, x, y) ? [`line ${i}`] : []));
  /** A point where everything that passes it is connected. */
  const meet = (x: number, y: number, what: string[] = []): void => {
    const all = [...what, ...at(x, y)];
    for (const a of all) join(all[0], a);
  };
  for (const s of segments) {
    meet(s.x1, s.y1);
    meet(s.x2, s.y2);
  }
  for (const { x, y } of d.dots) meet(x, y);
  const names = new Map<string, Set<string>>();
  const terminals: { name: string; point: string }[] = [];
  const pointOf = (x: number, y: number): string => `point ${x} ${y}`;
  for (const p of d.parts)
    terminalsOf(p).forEach(({ x, y }, i) => {
      for (const name of partsOf(p))
        terminals.push({ name: terminalNames(p, name)[i], point: pointOf(x, y) });
      // A line over a terminal connects to it, also where it only passes.
      meet(x, y, [pointOf(x, y)]);
    });
  const labels = [
    ...[...d.ports, ...d.names].map(({ node, x, y }) => ({ node, x, y })),
    ...d.rails.map((r) => ({ node: r.node, x: r.x1, y: r.y })),
  ];
  for (const { node, x, y } of labels) meet(x, y, [`name ${node}`, pointOf(x, y)]);
  for (const { node } of labels) {
    const own = root(`name ${node}`);
    names.set(own, (names.get(own) ?? new Set()).add(node));
  }
  const groups = new Map<string, string[]>();
  for (const { name, point } of terminals)
    groups.set(root(point), [...(groups.get(root(point)) ?? []), name]);
  return inOrder(
    [...groups].map(([own, ts]) => ({ terminals: ts, names: [...(names.get(own) ?? [])] })),
  );
}

/** The nodes in the order of their terminals, so that two readings can be compared. */
const inOrder = (nodes: readonly ReadNode[]): ReadNode[] =>
  nodes
    .map(({ terminals, names }) => ({ terminals: [...terminals].sort(), names }))
    .sort((a, b) => (a.terminals.join() < b.terminals.join() ? -1 : 1));

/** The terminal of a transistor that has no line: its body or its substrate. */
const substrateOf = (p: Part): string | undefined => ('g' in p ? 'b' : 'c' in p ? 's' : undefined);

/** The nodes of a circuit in the same form, each with its name. */
function nodesOf({ parts }: Circuit): ReadNode[] {
  const at = new Map<string, string[]>();
  const put = (node: string, terminal: string): void => {
    at.set(node, [...(at.get(node) ?? []), terminal]);
  };
  for (const p of parts)
    for (const [t, node] of terminalsIn(p)) {
      if (t === substrateOf(p)) continue;
      const alike = isAlike(p.kind) && t !== ('g' in p ? 'g' : 'b');
      put(node, alike ? p.name : `${p.name}.${t}`);
    }
  return inOrder([...at].map(([node, terminals]) => ({ terminals, names: [node] })));
}

/** How far from the middle of a part no line may come, to the sides and up and down. */
const clearOf = (p: PlacedPart): readonly [number, number] => {
  const [w, h] = extentOf(p);
  return p.shape ? [w, h] : p.turned ? [w, 1] : [1, h];
};

/** Whether a line runs level through a whole symbol, over its gate. A reader takes it for the line of that
 *  gate, so `readBack` joins the two. A tied body shows as a line of its own there, so nothing may cross it. */
const passesGate = (s: Segment, { part, x, y, turned }: PlacedPart): boolean =>
  'gate' in part &&
  part.gate !== undefined &&
  !turned &&
  !isTied(part) &&
  s.y1 === y &&
  s.y2 === y &&
  Math.min(s.x1, s.x2) <= x - 2 &&
  Math.max(s.x1, s.x2) >= x + 2;

/** What a reader could take wrongly or not see, one line for each place. */
function unclear(d: Drawing): string[] {
  const out: string[] = [];
  const segments = segmentsOf(d);
  const [right, bottom] = [d.left + d.width - 1, d.top + d.height - 1];
  const shown = (x: number, y: number): boolean =>
    between(x, d.left, right) && between(y, d.top, bottom);
  for (const s of d.lines) {
    for (const [x, y] of [
      [s.x1, s.y1],
      [s.x2, s.y2],
    ]) {
      const through = d.lines.some((o) => o !== s && over(o, x, y) && !endsAt(o, x, y));
      if (through && !d.dots.some((p) => p.x === x && p.y === y)) out.push(`no dot at ${x} ${y}`);
      if (!shown(x, y)) out.push(`line outside at ${x} ${y}`);
    }
    for (const p of d.parts) {
      const { part, x, y } = p;
      const [w, h] = clearOf(p);
      const inside =
        Math.max(s.x1, s.x2) > x - w &&
        Math.min(s.x1, s.x2) < x + w &&
        Math.max(s.y1, s.y2) > y - h &&
        Math.min(s.y1, s.y2) < y + h;
      if (inside && !passesGate(s, p)) out.push(`line through ${part.name}`);
    }
  }
  const crossed = new Set<string>();
  for (const a of d.lines)
    for (const o of d.lines)
      if (a.node !== o.node && a.y1 === a.y2 && o.x1 === o.x2 && over(a, o.x1, a.y1))
        if (over(o, o.x1, a.y1)) crossed.add(`${o.x1} ${a.y1}`);
  const told = d.crossings.map(({ x, y }) => `${x} ${y}`);
  if (told.length !== crossed.size || told.some((c) => !crossed.has(c)))
    out.push(`crossings at ${[...crossed].join(', ')} and told at ${told.join(', ')}`);
  for (const { x, y } of d.dots)
    if (!segments.some((s) => over(s, x, y))) out.push(`dot on nothing at ${x} ${y}`);
  for (const p of d.ports)
    if (p.x !== (p.side === 'left' ? d.left : right)) out.push(`port ${p.node} not at the edge`);
  d.parts.forEach((a, i) => {
    if (!shown(a.x, a.y)) out.push(`${a.part.name} outside`);
    for (const b of d.parts.slice(i + 1)) {
      const [[aw, ah], [bw, bh]] = [extentOf(a), extentOf(b)];
      if (Math.abs(a.x - b.x) < aw + bw && Math.abs(a.y - b.y) < ah + bh)
        out.push(`${a.part.name} on ${b.part.name}`);
    }
  });
  return out;
}

interface Area {
  readonly name: string;
  readonly x1: number;
  readonly x2: number;
  readonly y1: number;
  readonly y2: number;
}

/** What stands too close: a name on another name, on a part or on the line of another node, and a loose end
 *  right before the line of another node, which seems to join it. A letter is one step high. Where the
 *  designer sets the places, a drawing can have some of these. */
export function touching(d: Drawing): string[] {
  const nodes = [
    ...d.names.map((n) => ({ ...n, room: 0 })),
    ...[
      // The name of a port reads inwards from its edge, over its line.
      ...d.ports.map((p) => ({ ...p, at: p.side === 'left' ? 'over' : 'before' })),
      ...d.rails.map((r) => ({ ...r, x: r.x1, at: r.side === 'top' ? 'over' : 'under' })),
    ].map((end) => ({ ...end, room: d.rooms?.[end.node] })),
  ].map(({ node, x, y, at, room }): Area => {
    const long = nodeLong(node, room);
    if (at === 'over') return { name: node, x1: x, x2: x + long, y1: y - 1.5, y2: y - 0.5 };
    if (at === 'under') return { name: node, x1: x, x2: x + long, y1: y + 0.5, y2: y + 1.5 };
    if (at === 'before') return { name: node, x1: x - long, x2: x, y1: y - 1.5, y2: y - 0.5 };
    const x1 = at === 'right' ? x + 0.5 : x - 0.5 - long;
    return { name: node, x1, x2: x1 + long, y1: y - 0.5, y2: y + 0.5 };
  });
  const names = d.parts.flatMap((p): Area[] => {
    // The name of a box stands inside it.
    if (p.shape) return [];
    const { x1, x2 } = nameBox(p);
    const own = { name: p.part.name, x1, x2 };
    const lines = textsOf(p.part).length;
    if (p.through) {
      const over = { ...own, y1: p.y - 1.45, y2: p.y - 0.45 };
      return lines === 1 ? [over] : [over, { ...own, y1: p.y + 0.4, y2: p.y - 0.5 + lines }];
    }
    const y = p.turned ? p.y - 2 : p.y;
    const half = p.turned ? 0.5 : [0.5, 1.2, 1.9][lines - 1];
    return [{ ...own, y1: y - half, y2: y + half }];
  });
  const bodies = d.parts.map(({ part, x, y, side, turned, shape }): Area => {
    const name = `the body of ${part.name}`;
    if (shape) {
      const { w, h } = shape;
      return { name, x1: x - w, x2: x + w, y1: y - h, y2: y + h };
    }
    const [x1, x2] =
      turned || part.gate === undefined ? [x - 1, x + 1] : side === 1 ? [x, x + 1.5] : [x - 1.5, x];
    return { name, x1, x2, y1: y - 1, y2: y + 1 };
  });
  const lines = d.lines.map((l): Area => {
    const [x1, x2] = [Math.min(l.x1, l.x2), Math.max(l.x1, l.x2)];
    return { name: l.node, x1, x2, y1: Math.min(l.y1, l.y2), y2: Math.max(l.y1, l.y2) };
  });
  const all = [...nodes, ...names];
  const covered = all.flatMap((a, i) => {
    const others = lines.filter((l) => i >= nodes.length || l.name !== a.name);
    return [...all.slice(i + 1), ...bodies, ...others]
      .filter((b) => meets(a, b))
      .map((b) => `${a.name} on ${b.name}`);
  });
  const segments = segmentsOf(d);
  const joined = afterLoose(d, segments).flatMap(({ node, x, y }) => {
    const next = segments.find((s) => s.node !== node && over(s, x, y));
    return next ? [`${node} ends at a line of ${next.node}`] : [];
  });
  return [...covered, ...joined];
}

/** The nodes that the drawing lets a reader take for the body of each transistor: the one that it states.
 *  Where it states none, the body is at the only ground, or at the only supply for a p-channel
 *  transistor. A drawing without a rail for ground has it at `gnd`. */
function bodiesOf(d: Drawing): Map<string, readonly string[]> {
  const only = (side: Rail['side'], none: string[]): string[] => {
    const nodes = [...new Set(d.rails.filter((r) => r.side === side).map((r) => r.node))];
    return nodes.length === 1 ? nodes : nodes.length ? [] : none;
  };
  const [supply, ground] = [only('top', []), only('bottom', [GROUND])];
  return new Map(
    d.parts.flatMap((p) => {
      const { part } = p;
      if (!('gate' in part)) return [];
      const usual =
        part.kind === 'p' ? supply : part.kind === 'mos' ? [...ground, ...supply] : ground;
      const at = part.body === undefined ? usual : [part.body];
      return partsOf(p).map((name) => [name, at] as const);
    }),
  );
}

/** What a drawing shows in another way than its circuit has it, and what a reader could take wrongly. It
 *  is empty for each drawing. */
export function faultsOf(d: Drawing, circuit: Circuit): string[] {
  // Two nodes can have the same terminals, because the two ends of a resistor have one name.
  const byTerminals = (nodes: readonly ReadNode[]): Map<string, ReadNode[]> =>
    grouped(nodes, ({ terminals }) => terminals.join());
  const nodes = nodesOf(circuit);
  const [own, read] = [byTerminals(nodes), byTerminals(readBack(d))];
  const namesAt = (of: Map<string, ReadNode[]>, ts: string): string[] =>
    (of.get(ts) ?? []).flatMap((n) => n.names);
  const missing = (ts: string): number => own.get(ts)!.length - (read.get(ts)?.length ?? 0);
  const ends = new Set([...d.ports, ...d.rails].map((e) => e.node));
  const used = new Set(nodes.flatMap((n) => n.names));
  const bodies = bodiesOf(d);
  return [
    ...[...own.keys()]
      .filter((ts) => missing(ts) > 0)
      .map((ts) => `${namesAt(own, ts).join(' or ')} does not join ${ts}`),
    ...[...read.keys()].filter((ts) => !own.has(ts)).map((ts) => `${ts} are joined`),
    ...[...read.keys()].flatMap((ts) =>
      namesAt(read, ts)
        .filter((w) => own.has(ts) && !namesAt(own, ts).includes(w))
        .map((w) => `${w} stands at ${ts}`),
    ),
    ...circuit.ports.filter((w) => used.has(w) && !ends.has(w)).map((w) => `no port ${w}`),
    ...circuit.parts.flatMap((p) => {
      const at = terminalsIn(p).find(([t]) => t === substrateOf(p))?.[1];
      const right = at === undefined || bodies.get(p.name)?.includes(at);
      return right ? [] : [`the body of ${p.name} is not at ${at}`];
    }),
    ...unclear(d),
  ];
}
