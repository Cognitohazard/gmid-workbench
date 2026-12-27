// What Kirchhoff's current law says at each node of a flat circuit: which currents meet there, and
// how the balance of a node changes with each node voltage. The check of the wiring adds up the
// currents, and the check for a single operating point (onepoint.ts) reads the changes. It holds
// names and no values. Pure; zero DOM.

import { currentInto } from '@gmid/circuit-drawing';
import {
  drivenPorts,
  nodesOf,
  portsOf,
  voltagesJoined,
  type FlatCircuit,
  type FlatDevice,
  type FlatElement,
} from './flat';
import { add, atomPoly, constPoly, scale, type Poly } from './linear';
import { flowsEitherWay } from './lines';
import { nodesOn, GROUND, childPath } from './types';

/** A direct current at a node: the drain or source of a transistor, or one end of a component. */
export type NodeCurrent = {
  /** What carries it, as a message names it: `in.d`, `bias.ref.s`, `rbias`. */
  readonly terminal: string;
  /** Which way it flows where the current of its part is positive: 1 into the node, -1 out of it. A
   *  positive current of a component flows from its first node to its second. */
  readonly into: 1 | -1;
} & (
  | {
      readonly device: FlatDevice;
      readonly end: 'd' | 's';
    }
  | { readonly element: FlatElement }
);

/** The direct currents at each node. A capacitor carries none, and neither does an open switch or a part that is
 *  idle because of how the circuit is connected. */
export function currentsAt({ devices, elements }: FlatCircuit): Map<string, NodeCurrent[]> {
  const out = new Map<string, NodeCurrent[]>();
  const put = (w: string, c: NodeCurrent): void => {
    const list = out.get(w);
    if (list) list.push(c);
    else out.set(w, [c]);
  };
  for (const device of devices.filter(({ idle, line }) => !idle && !line.off?.isOpen))
    for (const end of ['d', 's'] as const) {
      const into = currentInto(device.line.polarity, end);
      put(device.on[end], { terminal: `${device.name}.${end}`, into, device, end });
    }
  for (const e of elements) {
    if (e.idle || e.element.kind === 'C') continue;
    const terminal = childPath(e.sheet.inst, e.element.name);
    put(e.from, { terminal, into: -1, element: e });
    put(e.to, { terminal, into: 1, element: e });
  }
  return out;
}

/** Gives the value of a current source. Only its sign is read. */
export type SourceValue = (source: FlatElement) => number | undefined;

/** Whether a component carries a current either way, as the rest of the circuit asks. A switch that is off does so
 *  too, with a much smaller current. */
export const eitherWay = (c: NodeCurrent): boolean =>
  'element' in c ? c.element.element.kind !== 'I' : flowsEitherWay(c.device.line);

/** The two nodes that the part of a current joins. */
export const endsOf = (c: NodeCurrent): readonly [string, string] =>
  'element' in c ? [c.element.from, c.element.to] : [c.device.on.d, c.device.on.s];

/** Whether the currents of a node can only bring current there, or only take it, or give none. A current
 *  source flows the way that the sign of its value gives. */
export function flowsOneWay(currents: readonly NodeCurrent[], currentOf: SourceValue): boolean {
  const ways = currents.flatMap((c) =>
    eitherWay(c) ? [1, -1] : [c.into * ('element' in c ? Math.sign(currentOf(c.element) ?? 0) : 1)],
  );
  return !(ways.includes(1) && ways.includes(-1));
}

/** The ports of the top sheet that something outside can bring a current to (FlatCircuit.feeds). */
const fedPorts = (flat: FlatCircuit): ReadonlySet<string> =>
  new Set(portsOf(flat.sheets[0]).filter((w) => flat.feeds.has(w)));

/** The nodes that no source holds and where the transistors and current sources can only bring current,
 *  or only take it, or give none. Nodes that a resistor, a voltage source or a switch that is off joins count as
 *  one node, because these carry a current either way. Each comes with all nodes that are joined to it. */
function oneWayNodes(
  flat: FlatCircuit,
  currents: ReadonlyMap<string, readonly NodeCurrent[]>,
  currentOf: SourceValue,
): Map<string, readonly string[]> {
  const joined = new Map(
    [...currents.keys(), ...portsOf(flat.sheets[0])].map((w) => [w, new Set([w])]),
  );
  for (const c of [...currents.values()].flat()) {
    if (!eitherWay(c)) continue;
    const all = new Set(endsOf(c).flatMap((w) => [...joined.get(w)!]));
    for (const w of all) joined.set(w, all);
  }
  const held = new Set([GROUND, ...flat.levels.map(({ wire }) => wire), ...drivenPorts(flat)]);
  const out = new Map<string, readonly string[]>();
  for (const [w, nodes] of joined) {
    const own = [...nodes].flatMap((x) => currents.get(x) ?? []).filter((c) => !eitherWay(c));
    if (![...nodes].some((x) => held.has(x)) && flowsOneWay(own, currentOf)) out.set(w, [...nodes]);
  }
  return out;
}

/**
 * The node that feeds each group of one-way nodes which resistors join, by each node of the group. That is
 * the node with resistors and nothing else on it, such as the supply over the load resistors of a pair.
 * A port comes first, and then the end of a chain of resistors. The end of a resistor that joins nothing
 * else feeds itself, such as the rail over a divider, because no current flows there otherwise. So does the
 * end of a transistor that conducts both ways, if something outside can bring a current there.
 */
function feedsThroughResistors(
  flat: FlatCircuit,
  currents: ReadonlyMap<string, readonly NodeCurrent[]>,
  oneWay: ReadonlyMap<string, readonly string[]>,
): Map<string, string> {
  const ports = fedPorts(flat);
  const taken = new Set(flat.devices.flatMap(({ on: { d, g, s } }) => [d, g, s]));
  const rank = (w: string): number => (ports.has(w) ? 0 : (currents.get(w)?.length ?? 0));
  const out = new Map<string, string>();
  for (const [w, nodes] of oneWay) {
    const [feed] = nodes
      .filter((x) => nodes.length > 1 && !taken.has(x) && currents.get(x)?.every(eitherWay))
      .sort((a, b) => rank(a) - rank(b));
    if (feed !== undefined) out.set(w, feed);
  }
  const gates = new Set(flat.devices.map(({ on }) => on.g));
  const isEnd = (w: string, c: NodeCurrent): boolean =>
    'element' in c
      ? c.element.element.kind === 'R' && !taken.has(w)
      : !!c.device.line.bothWays && flat.feeds.has(w) && !gates.has(w);
  const apart = new Set([
    GROUND,
    ...flat.levels.map(({ wire }) => wire),
    // A resistor into a capacitor is a filter, and both of its ends are at one voltage.
    ...flat.elements.flatMap((e) => (e.element.kind === 'C' ? [e.from, e.to] : [])),
  ]);
  for (const [w, [c, ...others]] of currents)
    if (!others.length && !apart.has(w) && isEnd(w, c)) out.set(w, w);
  return out;
}

/**
 * How the currents of a node are read: `held` where a source takes what is left over, `stuck` where a
 * current arrives or leaves and nothing can carry it on, and `balanced` at every other node, where
 * Kirchhoff's current law holds.
 *
 * `fed` is a port that something outside feeds, because the currents of the sheet can only flow one way
 * there. Examples are a supply and the output of a mirror with one transistor on it. Kirchhoff's current
 * law gives the current that enters at such a port, and not its voltage. At any other port the currents
 * can both arrive and leave. Such a port carries no current of its own, because nothing is connected to
 * it. Neither does a port with a capacitor and only switches on it. The ports of a block are nodes of the
 * sheet that places it, so none of them is `fed`.
 * A port that a feedback loop outside the sheet drives is `fed` in any case (drivenPorts), because the
 * loop carries the current that is left over.
 *
 * In a sheet file, the node that feeds others through resistors is `fed` too, and the others are
 * `balanced` (feedsThroughResistors).
 *
 * A node that holds its charge is `fed` too (FlatCircuit.unheld), because its voltage has to be set.
 *
 * `idle` is a node that only parts without a current join to the rest of the circuit. Its voltage is that
 * of the node on their other side. Where that node has no current either and no source holds it, something
 * outside gives its voltage, so it is `fed`.
 *
 * `part` is any node with a part that is not supported. The current of the part is not known, so the
 * balance gives no other current, and a source there delivers one that is not known either.
 */
export type NodeRule = 'held' | 'fed' | 'stuck' | 'balanced' | 'idle' | 'part';

interface NodeCurrents {
  readonly currents: readonly NodeCurrent[];
  readonly rule: NodeRule;
  /** The currents of all the nodes that count as one with a `stuck` node. */
  readonly together?: readonly NodeCurrent[];
}

/** The nodes that direct current can reach, each with its currents and how they are read. */
export function nodeRules(flat: FlatCircuit, currentOf: SourceValue): Map<string, NodeCurrents> {
  const at = currentsAt(flat);
  const held = new Set([GROUND, ...flat.levels.map(({ wire }) => wire)]);
  const oneWay = oneWayNodes(flat, at, currentOf);
  const driven = new Set([...drivenPorts(flat), ...flat.unheld]);
  const ports = fedPorts(flat);
  // A sheet can leave a supply to find, and then the resistors tell which node it is.
  const feeds = feedsThroughResistors(flat, at, oneWay);
  const parts = new Set(flat.unsupported.flatMap(({ currentAt }) => currentAt));
  const ruleOf = (w: string, currents: readonly NodeCurrent[]): NodeRule => {
    if (parts.has(w)) return 'part';
    if (held.has(w)) return 'held';
    if (driven.has(w)) return 'fed';
    const feed = feeds.get(w);
    if (feed !== undefined) return feed === w ? 'fed' : 'balanced';
    const nodes = oneWay.get(w);
    // The part can carry on what the other currents bring.
    if (!nodes || nodes.some((x) => parts.has(x))) return 'balanced';
    if (ports.has(w)) return 'fed';
    return currents.every(eitherWay) || nodes.some((x) => ports.has(x)) ? 'balanced' : 'stuck';
  };
  const rules = new Map<string, NodeCurrents>();
  for (const [w, currents] of at) {
    const rule = ruleOf(w, currents);
    const nodes = rule === 'stuck' && oneWay.get(w);
    const together = nodes && [...at].flatMap(([x, all]) => (nodes.includes(x) ? all : []));
    rules.set(w, { currents, rule, ...(together && { together }) });
  }
  for (const w of nodesOf(voltagesJoined(flat)))
    if (!at.has(w) && !held.has(w) && !parts.has(w))
      rules.set(w, { currents: [], rule: flat.feeds.has(w) ? 'fed' : 'idle' });
  return rules;
}

/** A node that the circuit does not keep on one side of its known voltages. `source` can take it past
 *  them. Without a source, nothing joins the node to that side. */
export interface FreeNode {
  readonly wire: string;
  readonly source?: FlatElement;
  /** The part on it that is not supported. */
  readonly part?: string;
  /** A transistor that would keep it there if its current flowed as it is drawn, which is not known or not so. */
  readonly transistor?: string;
}

/** Which way the current of the transistor at `path` flows: 1 as the sheet draws it, and -1 the other way.
 *  Undefined where that is not known. */
export type DirectionOf = (path: string) => 1 | -1 | undefined;

/** The current of a transistor at its drain or at its source. */
type ChannelEnd = Extract<NodeCurrent, { end: 'd' | 's' }>;

/** The node at the other end of the channel. */
const otherEnd = ({ device, end }: ChannelEnd): string => device.on[end === 'd' ? 's' : 'd'];

/** Finds the node that a circuit does not keep on one side of other nodes (freeNodes). */
export type FreeFrom = (
  wire: string,
  side: 'below' | 'above',
  /** Whether a node is one of those: true where it is, false where it is not and nothing is asked of the
   *  nodes behind it, and undefined where the way goes on through it. */
  keeps: (wire: string) => boolean | undefined,
) => FreeNode | undefined;

/**
 * Whether the circuit keeps the node `wire` below other nodes (`above`) or above them (`below`): undefined
 * where it does, and otherwise the node that it does not keep there.
 *
 * Current passes a transistor from its higher node to its lower one. So a transistor that brings current
 * to a node keeps it below another node, and the same is asked of that node. `directionOf` says which way the
 * current of a transistor flows. Where only resistors, switches that are off and transistors of no known
 * direction can bring the current, the node lies below the highest node that they join it to. An ideal source
 * that pushes current into it can take it past that. A source with no known value counts for both sides.
 *
 * `holds` gives the node that a current source keeps the node `wire` below, or above, where it needs a
 * voltage across it (sourceNodes). It then counts as a transistor does.
 */
export function freeNodes(
  flat: FlatCircuit,
  currentOf: SourceValue,
  directionOf: DirectionOf,
  holds: (source: FlatElement, wire: string) => string | undefined = () => undefined,
): FreeFrom {
  const rules = nodeRules(flat, currentOf);
  const isUnknown = (c: NodeCurrent): c is ChannelEnd =>
    'device' in c && !eitherWay(c) && !directionOf(c.device.at.path);
  const isUnsure = (c: NodeCurrent): c is ChannelEnd =>
    'device' in c && !eitherWay(c) && directionOf(c.device.at.path) !== 1;
  return (wire, side, keeps) => {
    const way = side === 'above' ? 1 : -1;
    const pushes = (c: NodeCurrent): boolean => {
      if (!('element' in c) || c.element.element.kind === 'R') return false;
      const value = c.element.element.kind === 'I' ? currentOf(c.element) : undefined;
      return value === undefined || Math.sign(value) * c.into === way;
    };
    const found = new Map<string, FreeNode | undefined>();
    const freeFrom = (start: string): FreeNode | undefined => {
      const isKept = keeps(start);
      if (!found.has(start) && !isKept) {
        // A node that waits on itself is kept by nothing.
        found.set(start, { wire: start });
        if (isKept === undefined) found.set(start, look(start));
      }
      return found.get(start);
    };
    const look = (start: string): FreeNode | undefined => {
      /** The nodes that resistors join to it, up to the first ones that something keeps. */
      const joined = new Set([start]);
      /** The transistors on them that conduct only as they are drawn, where the circuit does not show that. */
      const unsure: ChannelEnd[] = [];
      const asFree = (node: FreeNode): FreeNode => {
        const as = unsure.find((c) => c.into === way && !freeFrom(otherEnd(c)));
        return as ? { wire: node.wire, transistor: as.device.name } : node;
      };
      let isKept = false;
      for (const w of joined) {
        const own = keeps(w);
        if (own === false) return { wire: w };
        if (own) {
          isKept = true;
          continue;
        }
        const { currents = [], rule } = rules.get(w) ?? {};
        // A part that is not supported can bring any current, so no transistor keeps its node.
        if (rule === 'part')
          return { wire: w, part: flat.unsupported.find(({ nodes }) => nodes.includes(w))?.name };
        unsure.push(...currents.filter(isUnsure));
        const beyond = currents.flatMap((c) => {
          if ('device' in c)
            return c.into * (directionOf(c.device.at.path) ?? 0) === way ? [otherEnd(c)] : [];
          return (pushes(c) && holds(c.element, w)) || [];
        });
        const free = beyond.map(freeFrom);
        if (free.includes(undefined)) {
          isKept = true;
          continue;
        }
        const source = currents.find((c) => pushes(c) && 'element' in c && !holds(c.element, w));
        if (source && 'element' in source) return asFree({ wire: w, source: source.element });
        if (free[0]) return asFree(free[0]);
        // A part is missing at a stuck node, and it can take the node anywhere.
        if (rule === 'fed' || rule === 'stuck') return asFree({ wire: w });
        if (rule === 'held') return asFree({ wire: start });
        for (const c of currents)
          if (isUnknown(c)) joined.add(otherEnd(c));
          else if ('device' in c ? eitherWay(c) : c.element.element.kind === 'R')
            for (const end of endsOf(c)) joined.add(end);
      }
      return isKept ? undefined : asFree({ wire: start });
    };
    return freeFrom(wire);
  };
}

/** The three slopes of the current of a transistor: with V_GS, with V_DS, and with V_SB, which lowers
 *  it. For one that conducts both ways, with its gate and its body at the voltages of sources, there are two: with
 *  the voltage of its drain, and with that of its source, which lowers it. */
export type SlopeName = 'gm' | 'gds' | 'gmb' | 'V(d)' | 'V(s)';

/** A slope that the balances read, and the transistor whose it is. */
export interface Slope {
  readonly slope: SlopeName;
  readonly device: FlatDevice;
}

/** A circuit, with what sets the voltages of its nodes from outside. */
export interface DrivenCircuit {
  readonly flat: FlatCircuit;
  /** The nodes at the voltage of a source. */
  readonly held: ReadonlySet<string>;
  /** The nodes whose currents are not known to balance, so they give no balance, and each voltage source
   *  whose voltage is not known to stay, by the term of its current. */
  readonly loose?: ReadonlySet<string>;
  /** Each further statement about the circuit, as a form that is zero. It is a straight line in node
   *  voltages and in currents, each current by its term (currentTermOf). For example, `out - 0.9` puts
   *  the node `out` at 0.9 V with no source. */
  readonly lines: readonly Poly[];
  readonly currentOf: SourceValue;
}

/** The term of a form that stands for a current: `i(in)`, `i(rbias)`. */
export const currentTermOf = (c: NodeCurrent): string =>
  `i(${'device' in c ? c.device.name : c.terminal})`;

/** How the balances of a circuit change with its unknowns. */
export interface BalanceChanges {
  /** Each node that no source holds, and the current of each voltage source. */
  readonly unknowns: readonly string[];
  /** By node, the change of the current that leaves it per volt of each unknown. A voltage source, a
   *  part without a current and each line that the caller adds have a row too, with the change of its form. */
  readonly rows: ReadonlyMap<string, ReadonlyMap<string, Poly>>;
  /** The slope that each symbol of a row stands for. Any other symbol is the conductance of a resistor.
   *  Every symbol stands for a positive number. */
  readonly slopes: ReadonlyMap<string, Slope>;
}

/**
 * The balances of a circuit, with each slope of a transistor as a symbol. A source takes any current, so
 * a node that it holds has no balance. A port that something outside feeds has none either, so its
 * voltage must be stated. `slopesOf` names the slopes that the table of a transistor has.
 */
export function balanceChanges(
  { flat, held, loose, lines, currentOf }: DrivenCircuit,
  slopesOf: (device: FlatDevice) => ReadonlySet<SlopeName>,
): BalanceChanges {
  const known = (w: string): boolean => w === GROUND || held.has(w);
  const unknowns = new Set<string>();
  const rows = new Map<string, Map<string, Poly>>();
  const slopes = new Map<string, Slope>();
  const change = (row: string, by: string, amount: Poly): void => {
    if (known(by)) return;
    unknowns.add(by);
    const r = rows.get(row)!;
    const sum = add(r.get(by) ?? new Map(), amount);
    if (sum.size) r.set(by, sum);
    else r.delete(by);
  };
  /** Adds the change of a current, `k` times, to a row. */
  const flow = (row: string, c: NodeCurrent, k: number): void => {
    if ('device' in c) {
      // A higher gate, drain or body voltage makes the current of an n-channel transistor larger, and
      // that of a p-channel transistor smaller. A higher source voltage does the reverse.
      const { device } = c;
      const { name, on } = device;
      const sign = device.line.polarity === 'p' ? -k : k;
      const has = slopesOf(device);
      if (device.line.bothWays) {
        for (const [slope, by, way] of [
          ['V(d)', on.d, sign],
          ['V(s)', on.s, -sign],
        ] as const) {
          const symbol = `${slope} of ${name}`;
          slopes.set(symbol, { slope, device });
          change(row, by, scale(atomPoly(symbol), way));
        }
        return;
      }
      for (const [slope, by] of [
        ['gm', on.g],
        ['gds', on.d],
        ['gmb', on.b],
      ] as const) {
        if (!has.has(slope)) continue;
        const symbol = `${slope}(${name})`;
        slopes.set(symbol, { slope, device });
        change(row, by, scale(atomPoly(symbol), sign));
        change(row, on.s, scale(atomPoly(symbol), -sign));
      }
      return;
    }
    const { element, from, to } = c.element;
    if (element.kind === 'R') {
      const g = atomPoly(`1/${c.terminal}`);
      change(row, from, scale(g, k));
      change(row, to, scale(g, -k));
    } else if (element.kind === 'V') change(row, currentTermOf(c), constPoly(k));
  };

  for (const { on } of flat.devices) for (const w of nodesOn(on)) if (!known(w)) unknowns.add(w);
  const currents = new Map<string, NodeCurrent>();
  for (const [w, { currents: list, rule }] of nodeRules(flat, currentOf)) {
    for (const c of list) currents.set(currentTermOf(c), c);
    if (known(w)) continue;
    unknowns.add(w);
    if (rule === 'fed' || rule === 'idle' || rule === 'part' || loose?.has(w)) continue;
    rows.set(w, new Map());
    for (const c of list) flow(w, c, -c.into);
  }
  const line = (row: string, form: Poly): void => {
    rows.set(row, new Map());
    for (const [term, k] of form) {
      const c = currents.get(term);
      if (c) flow(row, c, k);
      else if (term !== '') change(row, term, constPoly(k));
    }
  };
  for (const { element, sheet, from, to } of flat.elements) {
    const name = childPath(sheet.inst, element.name);
    if (element.kind === 'V' && !loose?.has(`i(${name})`))
      line(`v(${name})`, add(atomPoly(from), atomPoly(to), -1));
  }
  for (const [i, { between }] of voltagesJoined(flat).entries())
    line(`same(${i})`, add(atomPoly(between[0]), atomPoly(between[1]), -1));
  lines.forEach((form, i) => line(`line(${i})`, form));
  return { unknowns: [...unknowns], rows, slopes };
}
