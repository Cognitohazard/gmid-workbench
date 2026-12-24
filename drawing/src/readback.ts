// Read a drawing back into nodes, as a person reads it: from the points where lines, dots, terminals and
// names meet, and not from the node that the drawing states for each line. The end of a line, a dot, a
// terminal and a name each join every line at their point, also where two lines cross there. A bare
// crossing joins nothing. A test compares what it reads with the circuit. Pure; zero DOM.

import type { Drawing } from '.';
import { GROUND, type Circuit } from './parts';
import { LETTER, REACH, nameBox, terminalsOf, type PlacedPart } from './symbols';

/** The terminals that one node joins, such as `M1.d`, and the names that the drawing shows on it. The two
 *  ends of a resistor or a capacitor have one name, because its symbol does not tell them apart. */
export interface ReadNode {
  readonly terminals: readonly string[];
  readonly names: readonly string[];
}

interface Segment {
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
  ...d.rails.map((r) => ({ x1: r.x1, y1: r.y, x2: r.x2, y2: r.y })),
];

/** What each terminal of a part is called, from what its symbol shows: the upper one, the lower one and
 *  the gate. */
function terminalNames({ part }: PlacedPart): string[] {
  const { name, kind } = part;
  if (kind === 'n') return [`${name}.d`, `${name}.s`, `${name}.g`];
  if (kind === 'p') return [`${name}.s`, `${name}.d`, `${name}.g`];
  if (kind === 'I' || part.plus === part.upper) return [`${name}.1`, `${name}.2`];
  if (kind === 'V') return [`${name}.2`, `${name}.1`];
  return [name, name];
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
      terminals.push({ name: terminalNames(p)[i], point: pointOf(x, y) });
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

/** The nodes of a circuit in the same form, each with its name. */
export function nodesOf({ parts }: Circuit): ReadNode[] {
  const at = new Map<string, string[]>();
  const put = (node: string, terminal: string): void => {
    at.set(node, [...(at.get(node) ?? []), terminal]);
  };
  for (const p of parts)
    if ('between' in p) {
      const alike = p.kind === 'R' || p.kind === 'C';
      p.between.forEach((w, i) => put(w, alike ? p.name : `${p.name}.${i + 1}`));
    } else for (const t of ['d', 'g', 's'] as const) put(p[t], `${p.name}.${t}`);
  return inOrder([...at].map(([node, terminals]) => ({ terminals, names: [node] })));
}

/** What a reader could take wrongly or not see, one line for each place. */
export function unclear(d: Drawing): string[] {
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
    for (const { part, x, y, turned } of d.parts) {
      const [w, h] = turned ? [REACH, 1] : [1, REACH];
      const inside =
        Math.max(s.x1, s.x2) > x - w &&
        Math.min(s.x1, s.x2) < x + w &&
        Math.max(s.y1, s.y2) > y - h &&
        Math.min(s.y1, s.y2) < y + h;
      if (inside) out.push(`line through ${part.name}`);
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
    for (const b of d.parts.slice(i + 1))
      if (Math.abs(a.x - b.x) < 2 * REACH && Math.abs(a.y - b.y) < 2 * REACH)
        out.push(`${a.part.name} on ${b.part.name}`);
  });
  return out;
}

interface Box {
  readonly name: string;
  readonly x1: number;
  readonly x2: number;
  readonly y1: number;
  readonly y2: number;
}

/** The names that stand on another name, on a part or on the line of another node. A letter is one step
 *  high. */
export function touching(d: Drawing): string[] {
  const nodes = [
    ...d.names,
    // The name of a port reads inwards from its edge, over its line.
    ...d.ports.map((p) => ({ ...p, at: p.side === 'left' ? 'over' : 'before' })),
  ].map(({ node, x, y, at }): Box => {
    const long = node.length * LETTER;
    if (at === 'over') return { name: node, x1: x, x2: x + long, y1: y - 1.5, y2: y - 0.5 };
    if (at === 'before') return { name: node, x1: x - long, x2: x, y1: y - 1.5, y2: y - 0.5 };
    const x1 = at === 'right' ? x + 0.5 : x - 0.5 - long;
    return { name: node, x1, x2: x1 + long, y1: y - 0.5, y2: y + 0.5 };
  });
  const names = d.parts.map((p): Box => {
    const { x1, x2 } = nameBox(p);
    const y = p.turned ? p.y - 2 : p.y;
    return { name: p.part.name, x1, x2, y1: y - 0.5, y2: y + 0.5 };
  });
  const bodies = d.parts.map(({ part, x, y, side, turned }): Box => {
    const { name, gate } = part;
    const [x1, x2] =
      turned || gate === undefined ? [x - 1, x + 1] : side === 1 ? [x, x + 1.5] : [x - 1.5, x];
    return { name: `the body of ${name}`, x1, x2, y1: y - 1, y2: y + 1 };
  });
  const lines = d.lines.map((l): Box => {
    const [x1, x2] = [Math.min(l.x1, l.x2), Math.max(l.x1, l.x2)];
    return { name: l.node, x1, x2, y1: Math.min(l.y1, l.y2), y2: Math.max(l.y1, l.y2) };
  });
  const over = (a: Box, b: Box): boolean =>
    a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
  const all = [...nodes, ...names];
  return all.flatMap((a, i) => {
    const others = lines.filter((l) => i >= nodes.length || l.name !== a.name);
    return [...all.slice(i + 1), ...bodies, ...others]
      .filter((b) => over(a, b))
      .map((b) => `${a.name} on ${b.name}`);
  });
}

/** The body node of each transistor: what the drawing says, or ground and the supply where it says
 *  nothing. */
export function bodiesOf(d: Drawing): Map<string, string> {
  const supply = d.rails.map((r) => r.node).find((w) => w !== GROUND);
  return new Map(
    d.parts.flatMap(({ part }) =>
      part.kind === 'n' || part.kind === 'p'
        ? [[part.name, part.body ?? (part.kind === 'n' ? GROUND : (supply ?? ''))]]
        : [],
    ),
  );
}

/** What a drawing shows in another way than its circuit has it, and what a reader could take wrongly. It
 *  is empty for each drawing. */
export function faultsOf(d: Drawing, circuit: Circuit): string[] {
  const own = new Map(nodesOf(circuit).map(({ terminals, names }) => [terminals.join(), names[0]]));
  const read = new Map(readBack(d).map(({ terminals, names }) => [terminals.join(), names]));
  const ends = new Set([...d.ports, ...d.rails].map((e) => e.node));
  const used = new Set(own.values());
  const bodies = bodiesOf(d);
  return [
    ...[...own].filter(([ts]) => !read.has(ts)).map(([ts, node]) => `${node} does not join ${ts}`),
    ...[...read.keys()].filter((ts) => !own.has(ts)).map((ts) => `${ts} are joined`),
    ...[...read].flatMap(([ts, names]) =>
      names.filter((w) => own.has(ts) && w !== own.get(ts)).map((w) => `${w} stands at ${ts}`),
    ),
    ...circuit.ports.filter((w) => used.has(w) && !ends.has(w)).map((w) => `no port ${w}`),
    ...circuit.parts.flatMap((p) =>
      'b' in p && bodies.get(p.name) !== p.b ? [`the body of ${p.name} is not at ${p.b}`] : [],
    ),
    ...unclear(d),
  ];
}
