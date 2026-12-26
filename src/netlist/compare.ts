// A sheet against the netlist of a schematic: whether both describe one circuit, and every place
// where they do not. It compares transistors, connections, size ratios and the other components. It
// reads no table and changes neither side, and it says nothing about the equations of the sheet.
//
// The sheet side is the flat circuit that `sizedNetlist` returns, and the netlist side is what the
// reader returns. The steps are:
//
//  1. Prepare both sides. The two nodes of a 0 V source become one, because schematics draw current
//     probes that way. A part of the netlist that does nothing is left out (connected.ts), and parts
//     in parallel become one part.
//  2. Match the transistors by type and connections (match.ts).
//  3. Find the resistors, capacitors and sources of the sheet at the nodes where the transistors put
//     them.
//  4. Compare the ratios of mirrors and matched pairs. A width of the sheet is a result and the
//     schematic can hold an older one, so a different width is no difference by itself. Another finger
//     width is one, because the tables of the sheet describe a transistor with their own.
//  5. Pair the ports. A port that only the circuit pairs is not checked, because the sheet and the
//     netlist never said that they mean the same node.
//
// Where the transistors fit in more than one way, only what holds in each of them is reported.

import {
  grouped,
  isMirror,
  isSameRatio,
  isSupply,
  matchesOf,
  railsIn,
  type Part,
} from '@gmid/circuit-drawing';
import {
  copiesOf,
  type NetlistDevice,
  type NetlistElement,
  type SizedNetlist,
} from '../sheet/spice';
import { FINGER_TOL } from '../finger';
import { sameSpiceTransistor } from '../sheet/spiceprocess';
import { unwiredDevices } from '../sheet/nodes';
import type { LinedSheet } from '../sheet/lines';
import { GROUND, PROVIDE_SEP } from '../sheet/types';
import { amount, known, over, parallel, same, sum, times, type Amount } from './amount';
import { connectedParts, onOneNode } from './connected';
import { matchTransistors, type Assignment, type MatchPart } from './match';
import { probesJoined } from './probes';
import type { CircuitRemark, SpiceCircuit, Statement } from './types';

/** A size or a value. Without a number it is known by its text only, and two equal texts are equal. */
export interface Size {
  readonly value?: number;
  readonly text: string;
}

/** The terminals of a transistor. */
export type Terminal = 'd' | 'g' | 's' | 'b';

/** A transistor of either side, after parts in parallel became one. */
export interface ComparedTransistor {
  /** What the comparison refers to it by: the first of its names. */
  readonly id: string;
  /** Every transistor that it stands for. On the sheet side a name is the block path, `''` for the
   *  sheet's own device, with ` (1)`, ` (2)` where one device is placed several times. */
  readonly names: readonly string[];
  readonly polarity: 'n' | 'p';
  /** Its nodes, by {@link ComparedNode.key} on the netlist side. */
  readonly nodes: Readonly<Record<Terminal, string>>;
  /** The width of all of it, and its length. */
  readonly W?: Size;
  readonly L?: Size;
  /** Its device: the model that the netlist names, or the table that the sheet sizes it on. */
  readonly model?: string;
  /** How it is drawn: the number of fingers in all, and the width of one. On the sheet side, as the
   *  export of the sheet draws it. */
  readonly fingers?: readonly { readonly count: Size; readonly width: Size }[];
  /** The lines of the netlist that state it. */
  readonly lines: readonly Statement[];
}

/** A resistor, capacitor, source or any other component of either side. */
export interface ComparedComponent {
  readonly id: string;
  readonly names: readonly string[];
  /** The letter of its SPICE type. */
  readonly kind: string;
  readonly nodes: readonly string[];
  readonly value?: Size;
  readonly lines: readonly Statement[];
}

/** A node of the netlist, with every name that the file has for it. */
export interface ComparedNode {
  readonly key: string;
  readonly name: string;
}

/** A terminal at a node: of a transistor, or an end of a component. */
export interface TerminalAt {
  readonly part: string;
  readonly terminal: Terminal | 'end';
}

/** Parts that share a node on one side and not on the other. No part is named as the wrong one,
 *  because the two circuits cannot tell which part moved. */
export interface NodeDifference {
  /** The side on which the two groups share a node. */
  readonly shared: 'sheet' | 'netlist';
  /** That node. */
  readonly node: string;
  /** The two groups, each with its node on the other side. */
  readonly groups: readonly [NodeGroup, NodeGroup];
  /** Parts that connect the nodes of the two groups on the other side, such as a resistor in series. */
  readonly between: readonly string[];
}
export interface NodeGroup {
  readonly node: string;
  readonly terminals: readonly TerminalAt[];
  /** What else the other side has at that node, and the shared side has at another one. */
  readonly beside: readonly TerminalAt[];
}

/** Two transistors that the sheet relates by size, where the netlist does not keep the relation. */
export interface SizeDifference {
  /** `mirror`: the same gate and source node, or cascodes on a mirror. `pair`: equal W and L in the sheet, with
   *  a shared gate or source node or in the two halves of a differential circuit. */
  readonly relation: 'mirror' | 'pair';
  /** What differs. For `fingers`, the two have fingers of different width. */
  readonly of: 'W' | 'L' | 'fingers';
  readonly part: string;
  readonly reference: string;
  /** The size of `part` over that of `reference`. */
  readonly ratio: { readonly sheet: number; readonly netlist: number };
}

/** Transistors whose fingers in the netlist are much wider or narrower than those of the tables that the
 *  sheet sizes them on. The tables then describe other transistors. */
export interface FingerDifference {
  /** The finger width of the tables, and the widths in the netlist from the narrowest [m]. */
  readonly sheet: number;
  readonly netlist: readonly number[];
  /** The transistors, by id. */
  readonly parts: { readonly sheet: readonly string[]; readonly netlist: readonly string[] };
}

/** Two transistors that the sheet relates by size, where a size is missing. */
export interface NotCompared {
  readonly relation: 'mirror' | 'pair';
  readonly part: string;
  readonly reference: string;
  /** The parts with a W or an L that is not known, each by its id on its side. */
  readonly missing: readonly { readonly side: 'sheet' | 'netlist'; readonly part: string }[];
}

/** A port of the sheet, or a node whose voltage it imposes or the tool finds, with its node in the
 *  netlist. */
export interface PortPair {
  readonly port: string;
  /** Where the circuit puts it. Absent where no part that was found is on it, or where it depends on
   *  parts that are not decided. */
  readonly node?: string;
  /** What names that node as this port: an equal name, the designer, or only the circuit. `exchange`
   *  is a port whose node another port has by name or by choice, so it gets the node of that port. */
  readonly by: 'names' | 'choice' | 'circuit' | 'exchange' | 'undecided' | 'none';
  /** The node that has its name, that the designer chose or that an exchange leaves for it, where that
   *  is another one. */
  readonly named?: string;
  /** False for a supply, which its transistors identify. */
  readonly signal: boolean;
}

export interface ComponentPair {
  readonly sheet: string;
  readonly netlist: string;
}

/** A component that only one side has. */
export interface ExtraComponent {
  readonly side: 'sheet' | 'netlist';
  readonly part: string;
  /** Whether it is a difference. It is none where it can stand outside the circuit, as a source or a
   *  load in a testbench does, or where the sheet states no resistor or capacitor at all. */
  readonly difference: boolean;
}

/** A device of the sheet and the device that the netlist has in its place. A device is known by the
 *  name of its table on the one side, and by the name of its model on the other. */
export interface DeviceTypePair {
  /** Absent where nothing gives the table of the sheet's transistors. */
  readonly sheet?: string;
  readonly netlist: string;
  /** The transistors of this pair, by id. */
  readonly parts: { readonly sheet: readonly string[]; readonly netlist: readonly string[] };
  /** Whether the two names are one device. Absent where nothing says it. */
  readonly same?: boolean;
  /** What says it: equal names, a process that has both as two devices, or the designer. */
  readonly by: 'names' | 'process' | 'choice' | 'none';
}

export interface Comparison {
  /** `another-circuit`: too much differs, so a list of differences would be a guess. */
  readonly state: 'compared' | 'another-circuit';
  /** Whether every part of the netlist was read. Where it is false, a part that only the sheet seems
   *  to have can be one that was not read. */
  readonly read: boolean;
  /** The transistors of the sheet that name no nodes, by block path. They are not compared, so a part
   *  that only the netlist seems to have can be one of them. */
  readonly unwired: readonly string[];
  readonly sheet: readonly ComparedTransistor[];
  readonly netlist: readonly ComparedTransistor[];
  readonly components: {
    readonly sheet: readonly ComparedComponent[];
    readonly netlist: readonly ComparedComponent[];
  };
  readonly nodes: readonly ComparedNode[];
  /** The parts of the netlist that are left out or read in another way, in the order of the file. */
  readonly notes: readonly CircuitRemark[];
  /** The transistors that were found, by id. */
  readonly pairs: readonly {
    readonly sheet: string;
    readonly netlist: string;
    readonly by: 'choice' | 'circuit';
  }[];
  readonly componentPairs: readonly ComponentPair[];
  /** The node of the netlist that each node of the sheet is, by key. */
  readonly nodePairs: readonly { readonly sheet: string; readonly netlist: string }[];
  /** Transistors that fit in more than one way. */
  readonly undecided: readonly { readonly sheet: string[]; readonly netlist: string[] }[];
  /** Whether the circuits differ in a place that depends on what is not decided. */
  readonly undecidedDifference: boolean;
  readonly onlySheet: readonly string[];
  /** Transistors, and components of a type that a sheet does not have, such as a diode. */
  readonly onlyNetlist: readonly string[];
  readonly extra: readonly ExtraComponent[];
  readonly nodeDifferences: readonly NodeDifference[];
  readonly sizeDifferences: readonly SizeDifference[];
  /** One entry for each device and finger width of the sheet. */
  readonly fingerDifferences: readonly FingerDifference[];
  /** The devices of the transistors that were found, one entry for each pair of names. */
  readonly deviceTypes: readonly DeviceTypePair[];
  /** Relations of the sheet that are not compared, because a size of one of the two is not known. */
  readonly notCompared: readonly NotCompared[];
  readonly ports: readonly PortPair[];
  /** Ports whose name sits on another node, together where two or more are exchanged. */
  readonly misnamed: readonly (readonly string[])[];
}

export interface CompareOptions {
  /** Transistors that the designer paired, by id: `[sheet, netlist]`. */
  readonly parts?: readonly (readonly [string, string])[];
  /** Ports that the designer paired: `[port of the sheet, key of a node of the netlist]`. */
  readonly ports?: readonly (readonly [string, string])[];
  /** The table that a device of the sheet is sized on, by name. By default the one that its block is
   *  bound to, or none. */
  readonly table?: (d: NetlistDevice) => string | undefined;
  /** What the designer says of two device names: `[of the sheet, of the netlist, one device]`. */
  readonly devices?: readonly (readonly [string, string, boolean])[];
}

/** From how far apart two ratios are different. A layout grid of 5 nm moves a width of 0.5 µm by
 *  1 %. */
const RATIO_TOL = 0.01;
/** Where a transistor of the sheet has no partner, the share of its transistors that those without a
 *  partner on both sides may come to. Above it, the netlist is another circuit. */
const MAX_LEFT = 1 / 2;
/** Of the assignments that fit equally well, how many are read for what they have in common. */
const MAX_READ = 64;

const sizeOf = (a: Amount | undefined): Size | undefined =>
  a &&
  (a.unit === ''
    ? { value: a.n, text: String(a.n) }
    : { text: a.n === 1 ? a.unit : `${a.n}*${a.unit}` });

// ---------------------------------------------------------------------------------------------
// Preparing the two sides
// ---------------------------------------------------------------------------------------------

/** A transistor with its sizes still as amounts. */
interface Device {
  names: string[];
  polarity: 'n' | 'p';
  nodes: Record<Terminal, string>;
  W?: Amount;
  L?: Amount;
  model?: string;
  fingers: { count?: Amount; width?: Amount }[];
  /** The finger width [m] of the table that the sheet sizes it on. */
  Wf?: number;
  lines: Statement[];
}
interface Component {
  names: string[];
  kind: string;
  nodes: string[];
  value?: Amount;
  lines: Statement[];
}
interface Side {
  devices: Device[];
  components: Component[];
}

/** Transistors of one type, model and length on the same nodes are one transistor of their whole
 *  width, whichever end is drawn as the drain. A length that is not known joins nothing. */
function joinDevices(devices: readonly Device[], device: (d: Device) => string): Device[] {
  const key = (d: Device): string =>
    JSON.stringify([
      d.polarity,
      d.model?.toLowerCase(),
      d.L ? [Number(d.L.n.toPrecision(9)), d.L.unit] : device(d),
      d.nodes.g,
      d.nodes.b,
      [d.nodes.d, d.nodes.s].sort(),
    ]);
  return [...grouped(devices, key).values()].map((ds) => ({
    ...ds[0],
    names: ds.flatMap((d) => d.names),
    W: sum(ds.map((d) => d.W)),
    fingers: ds.flatMap((d) => d.fingers),
    lines: ds.flatMap((d) => d.lines),
  }));
}

/** Resistors, capacitors and current sources of one kind on the same two nodes are one component. */
function joinComponents(components: readonly Component[]): Component[] {
  const either = (c: Component): boolean => c.kind === 'R' || c.kind === 'C' || c.kind === 'L';
  const key = (c: Component): string =>
    JSON.stringify([c.kind, either(c) ? [...c.nodes].sort() : c.nodes]);
  const joined = (c: Component): boolean => 'RCI'.includes(c.kind) && c.nodes.length === 2;
  return [
    ...[...grouped(components.filter(joined), key).values()].map((cs) => ({
      ...cs[0],
      names: cs.flatMap((c) => c.names),
      value: (cs[0].kind === 'R' ? parallel : sum)(cs.map((c) => c.value)),
      lines: cs.flatMap((c) => c.lines),
    })),
    ...components.filter((c) => !joined(c)),
  ];
}

/** The block path of the device that a transistor of the sheet is a placement of. */
export const deviceOfName = (name: string): string => name.replace(/ \(\d+\)$/, '');
/** The blocks that hold a component of the sheet, outermost first, and its name in the last of them. */
export const blocksOfComponent = (name: string): { blocks: string[]; name: string } => {
  const blocks = name.split(PROVIDE_SEP);
  return { name: blocks.pop()!, blocks };
};

/** The circuit of the sheet, without the parts that do nothing, and with parallel parts joined. */
function sheetSide(net: SizedNetlist, table: NonNullable<CompareOptions['table']>): Side {
  const copies = copiesOf(net, (d) => table(d) ?? d.device ?? '');
  const drawn = (d: NetlistDevice): Device['fingers'] => {
    const m = copies.get(d);
    return m === undefined ? [] : [{ count: known(m), width: known(d.W! / m) }];
  };
  const placed = net.devices.map((d): Device => ({
    names: [d.path],
    polarity: d.polarity,
    nodes: d.on,
    model: table(d),
    W: known(d.W),
    L: known(d.L),
    fingers: drawn(d),
    ...(d.Wf === undefined ? {} : { Wf: d.Wf }),
    lines: [],
  }));
  const devices = placed.filter(({ nodes: { d, g, s } }) => !onOneNode([d, g, s]));
  const component = (e: NetlistElement): Component => ({
    names: [e.name],
    kind: e.kind,
    nodes: [...e.between],
    value: known(e.value),
    lines: [],
  });
  return {
    devices: joinDevices(devices, (d) => deviceOfName(d.names[0])),
    components: joinComponents(net.elements.filter((e) => !onOneNode(e.between)).map(component)),
  };
}

/** The netlist with the two nodes of every current probe as one, without the parts that do nothing, and
 *  with parallel parts joined. `placed` has its transistors before they are joined. */
function netlistSide(
  circuit: SpiceCircuit,
): Side & Pick<Comparison, 'nodes' | 'notes'> & { placed: Device[]; keyOf: KeyOf } {
  const { keyOf, rank } = probesJoined(circuit);
  const line = (p: Statement): Statement[] => [{ line: p.line, text: p.text }];
  const notes: CircuitRemark[] = [];
  const parts = connectedParts(circuit, keyOf, (p, reason) => {
    notes.push({ line: p.line, text: p.text, reason });
  });
  const devices = parts.transistors.flatMap((t): Device[] => {
    if (!t.polarity) return [];
    const copies = amount(t.copies);
    const fingers = amount(t.fingers);
    return [
      {
        names: [t.name],
        polarity: t.polarity,
        nodes: t.nodes,
        W: times(amount(t.W), copies),
        L: amount(t.L),
        model: t.model,
        fingers: [{ count: times(fingers, copies), width: over(amount(t.W), fingers) }],
        lines: line(t),
      },
    ];
  });
  const components = [
    ...parts.elements.map((e): Component => {
      const v = amount(e.value);
      const copies = amount(e.copies);
      return {
        names: [e.name],
        kind: e.kind,
        nodes: e.between,
        value:
          e.kind === 'R' || e.kind === 'L'
            ? over(v, copies)
            : e.kind === 'V'
              ? v
              : times(v, copies),
        lines: line(e),
      };
    }),
    ...parts.others.map((o): Component => ({
      names: [o.name],
      kind: o.kind,
      nodes: o.nodes,
      lines: line(o),
    })),
  ];
  return {
    placed: devices,
    devices: joinDevices(devices, (d) => d.names[0]),
    components: joinComponents(components),
    nodes: [...grouped(circuit.nodes, (n) => keyOf(n.key)).values()].map((ns) => ({
      key: keyOf(ns[0].key),
      name: [...ns]
        .sort((a, b) => rank(a.key) - rank(b.key))
        .map((n) => n.name)
        .join(', '),
    })),
    notes: notes.sort((a, b) => a.line - b.line),
    keyOf,
  };
}
type KeyOf = (key: string) => string;

// ---------------------------------------------------------------------------------------------
// The ports of the sheet
// ---------------------------------------------------------------------------------------------

/** A node of the sheet that something outside it can hold: a port, a node whose voltage the sheet imposes
 *  or the tool finds, one that a feedback loop holds, an open port of a block, or ground. */
interface Port {
  wire: string;
  signal: boolean;
}

function portsOf(net: SizedNetlist, devices: readonly Device[]): Port[] {
  const wires = new Set([
    ...net.levels.map((l) => l.wire),
    GROUND,
    ...net.ports.map((p) => p.wire),
    ...net.feedback.map((f) => f.wire),
    ...net.open,
  ]);
  const touched = new Set([
    ...devices.flatMap((d) => Object.values(d.nodes)),
    ...net.elements.flatMap((e) => e.between),
  ]);
  return [...wires]
    .filter((w) => touched.has(w))
    .map((wire) => ({ wire, signal: !isSupply(wire, devices) }));
}

// ---------------------------------------------------------------------------------------------
// Reading one assignment
// ---------------------------------------------------------------------------------------------

/** What both sides have, prepared once. */
interface Setup {
  sheet: Side;
  netlist: Side;
  ports: readonly Port[];
  /** `[port, node, why]` for every port that a name or the designer pairs. */
  names: readonly (readonly [string, string, 'names' | 'choice'])[];
  relations: readonly Relation[];
  /** Whether a node of the netlist can be reached from outside the circuit. */
  outside: (sheetNode: string | undefined, node: string | undefined) => boolean;
  /** Whether the circuit is the one outside every subcircuit of its file. Sources and loads of a
   *  testbench stand beside it there. */
  top: boolean;
}

/** Everything that one assignment says about the two circuits. */
interface Reading {
  homes: Map<string, string>;
  componentPairs: ComponentPair[];
  onlyNetlist: string[];
  extra: ExtraComponent[];
  nodeDifferences: NodeDifference[];
  sizeDifferences: SizeDifference[];
  /** The transistors with fingers of another width, by the index of each side. */
  otherFingers: { sheet: number; netlist: number }[];
  notCompared: NotCompared[];
}

/** The terminals at each pair of a sheet node and a netlist node. */
class Landings {
  private readonly at = new Map<string, Map<string, TerminalAt[]>>();
  add(sheetNode: string, node: string, t: TerminalAt): void {
    const to = this.at.get(sheetNode) ?? new Map<string, TerminalAt[]>();
    this.at.set(sheetNode, to);
    to.set(node, [...(to.get(node) ?? []), t]);
  }
  get(sheetNode: string, node: string): readonly TerminalAt[] {
    return this.at.get(sheetNode)?.get(node) ?? [];
  }
  all(): { from: string; to: string; terminals: TerminalAt[] }[] {
    return [...this.at].flatMap(([from, to]) =>
      [...to].map(([node, terminals]) => ({ from, to: node, terminals })),
    );
  }
}

/** The node of the netlist that each node of the sheet is: the one where most of its terminals land,
 *  and each node of the netlist is taken once. A name decides between equals. */
function homesOf(landings: Landings, names: Setup['names']): Map<string, string> {
  const named = (a: string, b: string): number =>
    names.some(([p, n]) => p === a && n === b) ? 1 : 0;
  const homes = new Map<string, string>();
  const taken = new Set<string>();
  const all = landings
    .all()
    .map((l, i) => ({ ...l, i }))
    .sort(
      (x, y) =>
        y.terminals.length - x.terminals.length ||
        named(y.from, y.to) - named(x.from, x.to) ||
        x.i - y.i,
    );
  for (const { from, to } of all)
    if (!homes.has(from) && !taken.has(to)) {
      homes.set(from, to);
      taken.add(to);
    }
  // A node that no transistor touches is known by its name only.
  for (const [w, node] of names)
    if (!homes.has(w) && !taken.has(node)) {
      homes.set(w, node);
      taken.add(node);
    }
  return homes;
}

/** A component that a sheet can have. */
const isElementKind = (kind: string): kind is NetlistElement['kind'] => /^[RCLVI]$/.test(kind);
const isPassive = (kind: string): boolean => kind === 'R' || kind === 'C';
/** The components that a testbench adds around a circuit: sources of every kind, and linear loads. */
const isTestbenchKind = (kind: string): boolean => 'RCLVIEFGHB'.includes(kind);

/** The two nodes of a component. */
type Ends = readonly [string, string];

function read(setup: Setup, match: Assignment): Reading {
  const { sheet, netlist, names } = setup;
  const landings = new Landings();
  sheet.devices.forEach((d, i) => {
    const p = match[i];
    if (!p) return;
    const to = netlist.devices[p.to].nodes;
    const at = p.swapped ? { ...to, d: to.s, s: to.d } : to;
    for (const t of ['g', 'd', 's', 'b'] as const)
      landings.add(d.nodes[t], at[t], { part: d.names[0], terminal: t });
  });
  const homes = homesOf(landings, names);
  const taken = new Map([...homes].map(([a, b]) => [b, a]));

  // The components of the sheet. One whose two nodes are known is looked for there. One with a node
  // that no transistor touches takes a component with such a node, and the two nodes then are a pair,
  // so the components after it find it. What is left takes a component that shares one node with it,
  // except where one of the two stands to ground: a load and a coupling capacitor are not one part.
  const componentPairs: ComponentPair[] = [];
  const free = new Set(netlist.components);
  const open = new Set(sheet.components);
  const settle = (c: Component, to: Component, ends: Ends): void => {
    open.delete(c);
    free.delete(to);
    componentPairs.push({ sheet: c.names[0], netlist: to.names[0] });
    c.nodes.forEach((w, k) => {
      landings.add(w, ends[k], { part: c.names[0], terminal: 'end' });
      if (!homes.has(w) && !taken.has(ends[k])) {
        homes.set(w, ends[k]);
        taken.set(ends[k], w);
      }
    });
  };
  const directions = (c: Component): Ends[] => {
    const [a, b] = c.nodes;
    return isPassive(c.kind)
      ? [
          [a, b],
          [b, a],
        ]
      : [[a, b]];
  };
  const find = (
    c: Component,
    fits: (ends: Ends) => boolean,
  ): readonly [Component, Ends] | undefined => {
    for (const to of free)
      if (to.kind === c.kind) for (const ends of directions(to)) if (fits(ends)) return [to, ends];
    return undefined;
  };
  // Where a node of the sheet is: at its home, or at any node that one of its terminals landed on.
  const isHome = (w: string, node: string): boolean => homes.get(w) === node;
  const isAt = (w: string, node: string): boolean =>
    isHome(w, node) || landings.get(w, node).length > 0;
  const isNew = (w: string, node: string): boolean => !homes.has(w) && !taken.has(node);
  const rounds: ((c: Component) => (ends: Ends) => boolean)[] = [
    (c) => (ends) => c.nodes.every((w, k) => isHome(w, ends[k])),
    (c) => (ends) => c.nodes.every((w, k) => isAt(w, ends[k])),
    (c) => (ends) =>
      c.nodes.some((w, k) => isHome(w, ends[k])) &&
      c.nodes.every((w, k) => isHome(w, ends[k]) || isNew(w, ends[k])),
    (c) => (ends) => {
      const k = c.nodes.findIndex((w, j) => isHome(w, ends[j]));
      const [w, node] = [c.nodes[1 - k], ends[1 - k]];
      return k >= 0 && homes.has(w) && w !== GROUND && !isHome(GROUND, node) && node !== '0';
    },
  ];
  // A component that is found can make a node known, so the first round starts again after each one.
  const settleOne = (): boolean => {
    for (const fits of rounds)
      for (const c of open) {
        const to = find(c, fits(c));
        if (to) {
          settle(c, ...to);
          return true;
        }
      }
    return false;
  };
  while (settleOne());

  // The nodes. Each group of terminals that is not at the home of its node is one difference.
  const usedDevices = new Set(match.flatMap((p) => (p ? [p.to] : [])));
  const loose = netlist.devices.filter((_, j) => !usedDevices.has(j));
  const lost = sheet.devices.filter((_, i) => !match[i]);
  const explained = new Set<string>();
  const connects =
    (a: string, b: string) =>
    (x: { nodes: readonly string[] }): boolean =>
      a !== b && x.nodes.includes(a) && x.nodes.includes(b);
  const channel = (d: Device): { nodes: string[] } => ({ nodes: [d.nodes.d, d.nodes.s] });
  const nodeDifferences = landings.all().flatMap(({ from, to, terminals }): NodeDifference[] => {
    if (homes.get(from) === to) return [];
    const home = homes.get(from);
    const others = (node: string, sheetNode: string): TerminalAt[] =>
      landings
        .all()
        .filter((l) => l.to === node && l.from !== sheetNode)
        .flatMap((l) => l.terminals);
    if (home !== undefined) {
      const between = [
        ...[...free].filter((c) => c.nodes.length === 2).filter(connects(home, to)),
        ...loose.filter((d) => connects(home, to)(channel(d))),
      ].map((x) => x.names[0]);
      between.forEach((x) => explained.add(x));
      return [
        {
          shared: 'sheet',
          node: from,
          groups: [
            { node: home, terminals: landings.get(from, home), beside: [] },
            { node: to, terminals, beside: others(to, from) },
          ],
          between,
        },
      ];
    }
    const other = taken.get(to)!;
    const between = [
      ...[...open].filter(connects(from, other)),
      ...lost.filter((d) => connects(from, other)(channel(d))),
    ].map((x) => x.names[0]);
    between.forEach((x) => explained.add(x));
    return [
      {
        shared: 'netlist',
        node: to,
        groups: [
          { node: other, terminals: landings.get(other, to), beside: [] },
          { node: from, terminals, beside: [] },
        ],
        between,
      },
    ];
  });

  // The components that one side has alone. Those of the netlist are taken together where they meet
  // at a node that the sheet does not have, so a testbench source behind a resistor stands outside
  // as a whole.
  const passives = sheet.components.some((c) => isPassive(c.kind));
  const rest = [...free].filter((c) => !explained.has(c.names[0]));
  const inside = new Set<Component>();
  if (setup.top) {
    const reached = new Set<string>();
    const spread = (c: Component): void => {
      if (inside.has(c)) return;
      inside.add(c);
      for (const w of c.nodes)
        if (!taken.has(w) && w !== '0' && !reached.has(w)) {
          reached.add(w);
          rest.filter((x) => x.nodes.includes(w)).forEach(spread);
        }
    };
    rest
      .filter(
        (c) =>
          !isTestbenchKind(c.kind) ||
          c.nodes.some((w) => taken.has(w) && !setup.outside(taken.get(w), w)),
      )
      .forEach(spread);
  }
  const differs = (c: Component): boolean =>
    (!setup.top || inside.has(c)) && (!isPassive(c.kind) || passives);
  const extra: ExtraComponent[] = [
    ...[...open]
      .filter((c) => !explained.has(c.names[0]))
      .map((c) => ({
        side: 'sheet' as const,
        part: c.names[0],
        difference: c.nodes.some((w) => !setup.outside(w, homes.get(w))),
      })),
    ...rest
      .filter((c) => isElementKind(c.kind) || !differs(c))
      .map((c) => ({ side: 'netlist' as const, part: c.names[0], difference: differs(c) })),
  ];
  const onlyNetlist = [
    ...loose.map((d) => d.names[0]).filter((x) => !explained.has(x)),
    ...rest.filter((c) => !isElementKind(c.kind) && differs(c)).map((c) => c.names[0]),
  ];

  const sizes = sizesOf(setup, match);
  return { homes, componentPairs, onlyNetlist, extra, nodeDifferences, ...sizes };
}

// ---------------------------------------------------------------------------------------------
// Sizes
// ---------------------------------------------------------------------------------------------

/** Two transistors of the sheet that its circuit relates by size, by index. */
interface Relation {
  kind: 'mirror' | 'pair';
  a: number;
  b: number;
}

/**
 * The relations between the sizes of a sheet. A mirror has one gate node and one source node. Two equal
 * transistors on one gate node or on one source node are a pair, for example a mirror with a resistor at each
 * source. The rest comes from the matches of the whole circuit: the two halves of a differential circuit, and
 * the cascodes on a mirror. Two transistors have one relation, the first of these.
 */
function relationsOf({ devices, components }: Side, ports: readonly string[]): Relation[] {
  const ratio = (x: Device, y: Device): number | undefined =>
    same(x.L, y.L) ? over(y.W, x.W)?.n : undefined;
  const beside = devices.flatMap((x, a) =>
    devices.slice(a + 1).flatMap((y, k): Relation[] => {
      const b = a + 1 + k;
      if (isMirror(x, y)) return [{ kind: 'mirror', a, b }];
      if (x.polarity !== y.polarity) return [];
      const shared = x.nodes.g === y.nodes.g || x.nodes.s === y.nodes.s;
      return shared && isSameRatio(ratio(x, y), 1) ? [{ kind: 'pair', a, b }] : [];
    }),
  );
  const elements = components.flatMap(({ names, kind, nodes: [a, b], value }) =>
    isElementKind(kind)
      ? [{ part: { name: names[0], kind, between: [a, b] as const }, value }]
      : [],
  );
  const parts: Part[] = [
    ...devices.map(({ names, polarity, nodes }) => ({ name: names[0], kind: polarity, ...nodes })),
    ...elements.map(({ part }) => part),
  ];
  const matches = matchesOf(parts, railsIn({ parts, ports }), (a, b) => {
    const [x, y] = [devices[a], devices[b]];
    if (x && y) return ratio(x, y);
    const [p, q] = [a, b].map((i) => elements[i - devices.length].value);
    return same(p, q) ? 1 : undefined;
  });
  const known = new Set(beside.map(({ a, b }) => `${a} ${b}`));
  return [...beside, ...matches.filter(({ a, b }) => !known.has(`${a} ${b}`))];
}

/**
 * The relations that the netlist does not keep. The transistors that are related, directly or through
 * others, form a group. The scale of a transistor is its size in the netlist over its size in the
 * sheet. Where all scales of a group are equal, every ratio is kept. Otherwise each transistor whose
 * scale differs from that of the most others is one difference, so one wrong width in a mirror of
 * four is reported once and not three times. A size that the netlist gives as a name compares only with
 * the sizes of that name.
 */
function sizesOf(
  setup: Setup,
  match: Assignment,
): Pick<Reading, 'sizeDifferences' | 'otherFingers' | 'notCompared'> {
  const { sheet, netlist, relations } = setup;
  const partner = (i: number): Device | undefined => {
    const p = match[i];
    return p && netlist.devices[p.to];
  };
  const sizeDifferences: SizeDifference[] = [];
  const live = relations.filter((r) => partner(r.a) && partner(r.b));
  const near = new Map<number, Relation[]>();
  for (const r of live) for (const i of [r.a, r.b]) near.set(i, [...(near.get(i) ?? []), r]);
  const other = (r: Relation, i: number): number => (r.a === i ? r.b : r.a);

  const groups: number[][] = [];
  const seen = new Set<number>();
  for (const i of near.keys()) {
    if (seen.has(i)) continue;
    const group = [i];
    seen.add(i);
    for (const j of group)
      for (const r of near.get(j)!) {
        const k = other(r, j);
        if (!seen.has(k)) {
          seen.add(k);
          group.push(k);
        }
      }
    groups.push(group.sort((a, b) => a - b));
  }

  const width = (d: Device): Amount | undefined => {
    const [first, ...more] = d.fingers;
    return first && more.every((f) => same(f.width, first.width, RATIO_TOL))
      ? first.width
      : undefined;
  };
  const scales: Record<SizeDifference['of'], (i: number) => Amount | undefined> = {
    W: (i) => over(partner(i)!.W, sheet.devices[i].W),
    L: (i) => over(partner(i)!.L, sheet.devices[i].L),
    fingers: (i) => width(partner(i)!),
  };
  const diode = (i: number): boolean => sheet.devices[i].nodes.g === sheet.devices[i].nodes.d;
  for (const group of groups)
    for (const of of ['L', 'W', 'fingers'] as const) {
      const scale = new Map(group.map((i) => [i, scales[of](i)]));
      const agree = (i: number, j: number): boolean =>
        same(scale.get(i), scale.get(j), RATIO_TOL + 1e-9);
      const written = group.filter((i) => scale.get(i));
      // Two names in a file may stand for one size, so only the scales of one unit compare.
      for (const sized of grouped(written, (i) => scale.get(i)!.unit).values()) {
        const votes = (i: number): number => sized.filter((j) => agree(j, i)).length;
        const [head] = [...sized].sort(
          (i, j) => votes(j) - votes(i) || Number(diode(j)) - Number(diode(i)) || i - j,
        );
        for (const i of sized) {
          // A finger as wide as a wrong width is that same difference again.
          const told = sizeDifferences.some((x) => x.part === sheet.devices[i].names[0]);
          if (agree(i, head) || (of === 'fingers' && told)) continue;
          const [r] = near
            .get(i)!
            .filter((x) => sized.includes(other(x, i)) && !agree(i, other(x, i)))
            .sort((x, y) => {
              const rank = (z: Relation): number => {
                const j = other(z, i);
                return (agree(j, head) ? 0 : 2) + (diode(j) ? 0 : 1);
              };
              return rank(x) - rank(y);
            });
          if (!r) continue;
          const j = other(r, i);
          const inNetlist = over(scale.get(i), scale.get(j))!;
          const [x, y] = [sheet.devices[i], sheet.devices[j]];
          const inSheet = of === 'fingers' ? 1 : over(x[of], y[of])!.n;
          sizeDifferences.push({
            relation: r.kind,
            of,
            part: x.names[0],
            reference: y.names[0],
            ratio: { sheet: inSheet, netlist: inSheet * inNetlist.n },
          });
        }
      }
    }

  const inAll = (d: Device): Amount | undefined => sum(d.fingers.map((f) => f.count));
  const otherFingers = sheet.devices.flatMap((d, i): Reading['otherFingers'] => {
    const [p, own] = [match[i], [...d.fingers.map((f) => f.width), known(d.Wf)]];
    const isTold = sizeDifferences.some((x) => x.of === 'fingers' && x.part === d.names[0]);
    if (!p || d.Wf === undefined || isTold) return [];
    const drawn = netlist.devices[p.to];
    // With as many fingers as the sheet, only W differs.
    if (same(inAll(drawn), inAll(d))) return [];
    const isOther = drawn.fingers.some(
      ({ width: w }) => w && !w.unit && !own.some((x) => same(w, x, FINGER_TOL)),
    );
    return isOther ? [{ sheet: i, netlist: p.to }] : [];
  });

  const notCompared = live.flatMap((r): NotCompared[] => {
    const missing = new Map<string, NotCompared['missing'][number]>();
    const miss = (side: 'sheet' | 'netlist', d: Device): void =>
      void missing.set(`${side} ${d.names[0]}`, { side, part: d.names[0] });
    for (const of of ['W', 'L'] as const) {
      const own = [sheet.devices[r.a], sheet.devices[r.b]];
      const drawn = [partner(r.a)!, partner(r.b)!];
      own.filter((d) => !d[of]).forEach((d) => miss('sheet', d));
      drawn.filter((d) => !d[of]).forEach((d) => miss('netlist', d));
      const [x, y] = drawn;
      if (x[of] && y[of] && x[of].unit !== y[of].unit)
        drawn.filter((d) => d[of]!.unit).forEach((d) => miss('netlist', d));
    }
    const [part, reference] = [r.a, r.b].map((i) => sheet.devices[i].names[0]);
    return missing.size
      ? [{ relation: r.kind, part, reference, missing: [...missing.values()] }]
      : [];
  });
  return { sizeDifferences, otherFingers, notCompared };
}

// ---------------------------------------------------------------------------------------------
// The comparison
// ---------------------------------------------------------------------------------------------

const transistor = (d: Device): ComparedTransistor => {
  const [W, L] = [sizeOf(d.W), sizeOf(d.L)];
  const fingers = d.fingers.flatMap((f) => {
    const [count, width] = [sizeOf(f.count), sizeOf(f.width)];
    return count && width ? [{ count, width }] : [];
  });
  return {
    id: d.names[0],
    names: d.names,
    polarity: d.polarity,
    nodes: d.nodes,
    ...(W ? { W } : {}),
    ...(L ? { L } : {}),
    ...(d.model !== undefined ? { model: d.model } : {}),
    ...(fingers.length ? { fingers } : {}),
    lines: d.lines,
  };
};
const component = (c: Component): ComparedComponent => {
  const value = sizeOf(c.value);
  return {
    id: c.names[0],
    names: c.names,
    kind: c.kind,
    nodes: c.nodes,
    ...(value ? { value } : {}),
    lines: c.lines,
  };
};

/** The groups of transistors that the assignments place differently: two of the sheet are in one
 *  group where they share a possible partner. */
function undecidedIn(
  matches: readonly Assignment[],
  sheet: Side,
  netlist: Side,
): { sheet: string[]; netlist: string[] }[] {
  const options = sheet.devices.map((_, i) => new Set(matches.map((m) => m[i]?.to)));
  const groups: { sheet: Set<number>; netlist: Set<number> }[] = [];
  options.forEach((to, i) => {
    if (to.size < 2) return;
    const mine = {
      sheet: new Set([i]),
      netlist: new Set([...to].filter((j): j is number => j !== undefined)),
    };
    for (const g of [...groups])
      if ([...g.netlist].some((j) => mine.netlist.has(j))) {
        g.sheet.forEach((x) => mine.sheet.add(x));
        g.netlist.forEach((x) => mine.netlist.add(x));
        groups.splice(groups.indexOf(g), 1);
      }
    groups.push(mine);
  });
  const names = (side: Side, at: Set<number>): string[] =>
    [...at].sort((a, b) => a - b).map((k) => side.devices[k].names[0]);
  return groups.map((g) => ({ sheet: names(sheet, g.sheet), netlist: names(netlist, g.netlist) }));
}

/** The pairs of device names of the transistors that were found. A transistor counts where every
 *  assignment gives it a partner of one name. `more` says that another one can differ. */
function deviceTypesIn(
  matches: readonly Assignment[],
  sheet: Side,
  netlist: Side,
  said: NonNullable<CompareOptions['devices']>,
): { in: DeviceTypePair[]; more: boolean } {
  const equal = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
  const verdict = (a: string | undefined, b: string): Pick<DeviceTypePair, 'same' | 'by'> => {
    if (a === undefined) return { by: 'none' };
    const same = sameSpiceTransistor(a, b);
    if (same !== undefined) return { same, by: same ? 'names' : 'process' };
    const choice = said.find(([x, y]) => equal(x, a) && equal(y, b));
    return choice ? { same: choice[2], by: 'choice' } : { by: 'none' };
  };
  const found = sheet.devices.map((d, i) => {
    const partners = [...new Set(matches.flatMap((m) => m[i]?.to ?? []))].sort((a, b) => a - b);
    const models = [
      ...grouped(partners, (j) => (netlist.devices[j].model ?? '').toLowerCase()).values(),
    ];
    return { d, models };
  });
  const one = found.filter((x) => x.models.length === 1);
  const pairs = [
    ...grouped(one, ({ d, models: [[j]] }) =>
      JSON.stringify([d.model, netlist.devices[j].model].map((m) => m?.toLowerCase())),
    ).values(),
  ];
  return {
    in: pairs.map((xs): DeviceTypePair => {
      const { model } = xs[0].d;
      const to = [...new Set(xs.flatMap((x) => x.models[0]))].sort((a, b) => a - b);
      const other = netlist.devices[to[0]].model ?? '';
      return {
        ...(model !== undefined ? { sheet: model } : {}),
        netlist: other,
        parts: {
          sheet: xs.map((x) => x.d.names[0]),
          netlist: to.map((j) => netlist.devices[j].names[0]),
        },
        ...verdict(model, other),
      };
    }),
    more: found.some(
      ({ d, models }) =>
        models.length > 1 &&
        models.some(([j]) => verdict(d.model, netlist.devices[j].model ?? '').same === false),
    ),
  };
}

/** The transistors with fingers of another width, together where one device and one finger width of the
 *  sheet has them. */
const fingerDifferencesIn = (
  others: Reading['otherFingers'],
  sheet: Side,
  netlist: Side,
): FingerDifference[] => {
  const onTable = ({ sheet: i }: Reading['otherFingers'][number]): string =>
    JSON.stringify([sheet.devices[i].model?.toLowerCase(), sheet.devices[i].Wf]);
  return [...grouped(others, onTable).values()].map((all) => {
    const drawn = [...new Set(all.map((x) => x.netlist))].map((j) => netlist.devices[j]);
    const widths = drawn.flatMap((d) =>
      d.fingers.flatMap(({ width: w }) => (w?.unit ? [] : (w?.n ?? []))),
    );
    return {
      sheet: sheet.devices[all[0].sheet].Wf!,
      netlist: [...new Set(widths)].sort((a, b) => a - b),
      parts: {
        sheet: all.map((x) => sheet.devices[x.sheet].names[0]),
        netlist: drawn.map((d) => d.names[0]),
      },
    };
  });
};

/** What is in every one of several lists, by content, and whether any list has more. */
function common<T>(lists: readonly (readonly T[])[]): { in: T[]; more: boolean } {
  const keys = lists.map((l) => new Set(l.map((x) => JSON.stringify(x))));
  const kept = lists[0].filter((x) => keys.every((k) => k.has(JSON.stringify(x))));
  return { in: kept, more: lists.some((l) => l.length > kept.length) };
}

/** The ports whose name sits on another node, each with the ports it is exchanged with. */
function misnamedIn(ports: readonly PortPair[]): string[][] {
  const done = new Set<string>();
  // The port that sits where the name of `p` is. One that is right there is not exchanged with it: the
  // designer then chose one node for two ports.
  const next = (p: PortPair): PortPair | undefined =>
    ports.find((q) => q.node === p.named && (q.named !== undefined || q.by === 'circuit'));
  return ports.flatMap((p) => {
    if (p.named === undefined || done.has(p.port)) return [];
    const ring = [p.port];
    for (let q = next(p); q && !ring.includes(q.port); q = q.named ? next(q) : undefined)
      ring.push(q.port);
    ring.forEach((w) => done.add(w));
    return [ring];
  });
}

/** The ports with each exchange completed: where a name or a choice puts one port on the node of
 *  another, and only the circuit pairs that other one, it gets the node that the first one leaves. */
function exchanged(ports: readonly PortPair[], misnamed: readonly string[][]): PortPair[] {
  const left = new Map(
    misnamed.flatMap((ring) => {
      const node = ports.find((p) => p.port === ring[0])?.node;
      const free = node !== undefined && !ports.some((p) => p.named === node);
      return ring.length > 1 && free ? [[ring[ring.length - 1], node] as const] : [];
    }),
  );
  return ports.map((p) => {
    const named = p.by === 'circuit' ? left.get(p.port) : undefined;
    return named === undefined ? p : { ...p, by: 'exchange', named };
  });
}

/**
 * Compares a sheet with one circuit of a netlist. `doc` is the sheet with every reference resolved,
 * and `net` its sized netlist. A sheet with open choices can be compared: its circuit is known, and
 * the ratios of the sizes that are missing are not compared.
 */
export function compareNetlist(
  doc: LinedSheet,
  net: SizedNetlist,
  circuit: SpiceCircuit,
  options: CompareOptions = {},
): Comparison {
  const sheet = sheetSide(net, options.table ?? ((d) => d.device));
  const whole = netlistSide(circuit);
  const ports = portsOf(net, sheet.devices);
  const unwired = unwiredDevices(doc).map((name) => (name === 'givens' ? '' : name));
  const top = circuit.top === true;

  const chosen = new Map(options.ports ?? []);
  const byName = new Map(circuit.nodes.map((n) => [n.key, whole.keyOf(n.key)]));
  const names = ports.flatMap(({ wire }): Setup['names'][number][] => {
    const choice = chosen.get(wire);
    if (choice !== undefined && byName.has(choice))
      return [[wire, byName.get(choice)!, 'choice'] as const];
    const equal = byName.get(wire === GROUND ? '0' : wire.toLowerCase());
    return equal !== undefined ? [[wire, equal, 'names'] as const] : [];
  });

  const indexOf = (side: Side, name: string): number =>
    side.devices.findIndex((d) => d.names.includes(name));
  const part = (d: Device): MatchPart => ({
    kind: d.polarity,
    nodes: [d.nodes.g, d.nodes.d, d.nodes.s, d.nodes.b],
  });
  const matchTo = (netlist: Side) => {
    const fixed = (options.parts ?? [])
      .map(([a, b]) => [indexOf(sheet, a), indexOf(netlist, b)] as const)
      .filter(
        ([a, b]) => a >= 0 && b >= 0 && sheet.devices[a].polarity === netlist.devices[b].polarity,
      );
    const match = matchTransistors({
      sheet: sheet.devices.map(part),
      netlist: netlist.devices.map(part),
      open: new Set(net.open),
      names: names.map(([a, b]) => [a, b] as const),
      fixed,
    });
    return { netlist, fixed, match };
  };
  let best = matchTo(whole);
  if (whole.placed.length > whole.devices.length && !(best.match && best.match.cost < 1)) {
    // Two transistors of the sheet look parallel in a netlist that joins their nodes by mistake. They
    // stay two where the circuits then agree better.
    const apart = matchTo({ ...whole, devices: whole.placed });
    if (apart.match && !(best.match && best.match.cost <= apart.match.cost)) best = apart;
  }
  const { netlist, fixed } = best;
  const matches = best.match?.found;

  const outsideSheet = new Set(ports.map((p) => p.wire));
  const outsideNetlist = new Set(['0', ...circuit.ports].map(whole.keyOf));
  const supplies = new Set(ports.filter((p) => !p.signal).map((p) => p.wire));
  const setup: Setup = {
    sheet,
    netlist,
    ports,
    names,
    relations: relationsOf(
      sheet,
      ports.map((p) => p.wire),
    ),
    top,
    outside: (w, node) =>
      top
        ? w !== undefined && outsideSheet.has(w)
        : (w !== undefined && supplies.has(w)) || (node !== undefined && outsideNetlist.has(node)),
  };

  const base = {
    read: circuit.complete && !circuit.questions.length,
    unwired,
    sheet: sheet.devices.map(transistor),
    netlist: netlist.devices.map(transistor),
    components: {
      sheet: sheet.components.map(component),
      netlist: netlist.components.map(component),
    },
    nodes: whole.nodes,
    notes: whole.notes,
  };
  const chosenSheet = new Set(fixed.map(([a]) => a));
  const pairOf = (i: number, j: number): Comparison['pairs'][number] => ({
    sheet: sheet.devices[i].names[0],
    netlist: netlist.devices[j].names[0],
    by: chosenSheet.has(i) ? 'choice' : 'circuit',
  });
  // Extra transistors alone are no other circuit, because a sheet can describe a part of a schematic.
  // A pair that the designer makes says that the netlist is the circuit.
  const without = matches?.[0].filter((p) => !p).length ?? 0;
  const left = 2 * without + netlist.devices.length - sheet.devices.length;
  const another = !fixed.length && without > 0 && left > MAX_LEFT * sheet.devices.length;
  if (!matches || !sheet.devices.length || another) {
    const taken = new Set(fixed.map(([, b]) => b));
    return {
      ...base,
      state: 'another-circuit',
      pairs: fixed.map(([a, b]) => pairOf(a, b)),
      componentPairs: [],
      nodePairs: [],
      undecided: [],
      undecidedDifference: false,
      onlySheet: sheet.devices.filter((_, i) => !chosenSheet.has(i)).map((d) => d.names[0]),
      onlyNetlist: netlist.devices.filter((_, j) => !taken.has(j)).map((d) => d.names[0]),
      extra: [],
      nodeDifferences: [],
      sizeDifferences: [],
      fingerDifferences: [],
      deviceTypes: [],
      notCompared: [],
      ports: ports.map(({ wire, signal }) => {
        const named = names.find(([p]) => p === wire);
        return {
          port: wire,
          ...(named ? { node: named[1] } : {}),
          by: named ? named[2] : ('none' as const),
          signal,
        };
      }),
      misnamed: [],
    };
  }

  const readings = matches.slice(0, MAX_READ).map((m) => read(setup, m));
  const all = <T>(of: (r: Reading) => readonly T[]): { in: T[]; more: boolean } =>
    common(readings.map(of));
  const [first] = matches;
  const decided = sheet.devices.map((_, i) => matches.every((m) => m[i]?.to === first[i]?.to));
  const nodeDifferences = all((r) => r.nodeDifferences);
  const sizeDifferences = all((r) => r.sizeDifferences);
  const otherFingers = all((r) => r.otherFingers);
  const extra = all((r) => r.extra);
  const onlyNetlist = all((r) => r.onlyNetlist);
  const deviceTypes = deviceTypesIn(matches, sheet, netlist, options.devices ?? []);
  const paired = ports.map(({ wire, signal }): PortPair => {
    const at = new Set(readings.map((r) => r.homes.get(wire)));
    const [node] = at;
    const named = names.find(([p]) => p === wire);
    if (at.size > 1) return { port: wire, by: 'undecided', signal };
    if (node === undefined) return { port: wire, by: 'none', signal };
    if (!named) return { port: wire, node, by: 'circuit', signal };
    return {
      port: wire,
      node,
      by: named[2],
      ...(named[1] !== node ? { named: named[1] } : {}),
      signal,
    };
  });
  const misnamed = misnamedIn(paired);
  return {
    ...base,
    state: 'compared',
    pairs: first.flatMap((p, i) => (p && decided[i] ? [pairOf(i, p.to)] : [])),
    componentPairs: all((r) => r.componentPairs).in,
    nodePairs: all((r) => [...r.homes].map(([a, b]) => ({ sheet: a, netlist: b }))).in,
    undecided: undecidedIn(matches, sheet, netlist),
    undecidedDifference:
      nodeDifferences.more ||
      sizeDifferences.more ||
      otherFingers.more ||
      extra.more ||
      onlyNetlist.more ||
      deviceTypes.more,
    onlySheet: sheet.devices.filter((_, i) => decided[i] && !first[i]).map((d) => d.names[0]),
    onlyNetlist: onlyNetlist.in,
    extra: extra.in,
    nodeDifferences: nodeDifferences.in,
    sizeDifferences: sizeDifferences.in,
    fingerDifferences: fingerDifferencesIn(otherFingers.in, sheet, netlist),
    deviceTypes: deviceTypes.in,
    notCompared: all((r) => r.notCompared).in,
    ports: exchanged(paired, misnamed),
    misnamed,
  };
}

/** Whether a size of a transistor differs between the two sides, by more than a layout grid moves it.
 *  Undefined where one of the two is not known. */
export function sizesDiffer(a: ComparedTransistor, b: ComparedTransistor): boolean | undefined {
  const differs = (x: Size | undefined, y: Size | undefined): boolean | undefined =>
    x?.value === undefined || y?.value === undefined
      ? undefined
      : Math.abs(x.value - y.value) > RATIO_TOL * Math.abs(x.value);
  const [W, L] = [differs(a.W, b.W), differs(a.L, b.L)];
  return W || L || (W === undefined || L === undefined ? undefined : false);
}

/** The number of differences of two circuits that were compared: what the designer has to look at. */
export const differencesIn = (c: Comparison): number =>
  c.onlySheet.length +
  c.onlyNetlist.length +
  c.extra.filter((x) => x.difference).length +
  c.nodeDifferences.length +
  c.sizeDifferences.length +
  c.fingerDifferences.length +
  c.deviceTypes.filter((d) => d.same === false).length +
  c.misnamed.length;

/** The signal ports that only the circuit pairs, so an exchange of two of them would not show. */
export const uncheckedPorts = (c: Comparison): readonly PortPair[] =>
  c.ports.filter((p) => p.signal && (p.by === 'circuit' || p.by === 'undecided'));

/** The pairs of device names that can be one device or two, because nothing says it. */
export const uncheckedDevices = (c: Comparison): readonly DeviceTypePair[] =>
  c.deviceTypes.filter((d) => d.same === undefined);

/** Whether the comparison shows that both sides are one circuit: nothing differs, nothing is
 *  undecided, both sides were read as a whole and have their sizes, every device is known to be the
 *  same one, and every signal port is checked. */
export const isSameCircuit = (c: Comparison): boolean =>
  c.state === 'compared' &&
  c.read &&
  !c.unwired.length &&
  !differencesIn(c) &&
  !c.undecided.length &&
  !c.notCompared.length &&
  c.sheet.every((d) => d.W && d.L) &&
  !uncheckedDevices(c).length &&
  !uncheckedPorts(c).length;
