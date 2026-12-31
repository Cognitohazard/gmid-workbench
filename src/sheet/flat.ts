// The circuit of a sheet as one flat list: each transistor on named nodes, and each imposed voltage
// and each component at its nodes, through the ports of the blocks that they lie in. The calculation,
// the check of the wiring, the netlist export and the comparison with a schematic read this list, so
// they agree on which node is which. It holds names and expressions, and no values. Pure; zero DOM.

import {
  idleParts,
  isSupply,
  matchesOf,
  railsIn,
  type Circuit,
  type Match,
  type Part,
  type PlacedTransistor,
  type Terminal,
} from '@gmid/circuit-drawing';
import { boxOf, otherPart } from '../netlist/otherpart';
import {
  canRest,
  isLine,
  isSwitch,
  membersOf,
  type LinedSheet,
  type PartEntry,
  type TransistorLine,
  type UnsupportedPart,
} from './lines';
import type { Level } from './meaning';
import {
  GROUND,
  IDENTIFIER,
  PATH_SEP,
  PROVIDE_SEP,
  TERMINALS,
  blockPath,
  childPath,
  nodesOn,
  regionRequirement,
  type DeviceNodes,
  type SheetElement,
} from './types';

/** How a node is spelt: an identifier, without the separator that joins a child's names to its
 *  block. */
export const wireOk = (w: unknown): w is string =>
  typeof w === 'string' && IDENTIFIER.test(w) && !w.includes(PROVIDE_SEP);

/** The reference that every imposed voltage is measured from. Spelt so that it sorts before every node
 *  and cannot be one. */
export const REF = '(ref)';

/** What the names of a level start with in the sheet at the top: `in__` for the block `in`. */
export const prefixAt = ({ path }: Pick<Level, 'path'>): string =>
  path.replaceAll(PATH_SEP, PROVIDE_SEP);

/** The block path of a level, `''` for the top sheet. */
const instOf = (lv: Level): string => lv.path.slice(0, -PATH_SEP.length);

/** The nodes of a sheet whose voltage comes from outside, also those where the tool finds it. */
const outsideIn = ({ levels = {}, toFind = [] }: LinedSheet): string[] => [
  ...Object.keys(levels),
  ...toFind,
];

/** Whether a sheet places a part of a circuit: a transistor, a component, a block or a part that is not
 *  supported. */
export const hasParts = (doc: LinedSheet): boolean =>
  !!(membersOf(doc).length || doc.elements?.length || doc.unsupported?.length);

/** Whether a sheet states wiring: a node that it imposes, a component, a part that is not supported, a
 *  transistor on nodes, or a block that it connects through ports. */
export const statesWiring = (doc: LinedSheet): boolean =>
  outsideIn(doc).length > 0 ||
  !!doc.elements?.length ||
  !!doc.unsupported?.length ||
  membersOf(doc).some((m) => (isLine(m) ? m.nodes : m.ports) !== undefined);

/**
 * Whether a child's wiring joins its parent's: wherever the child states wiring. The child's declared
 * ports are the parent's nodes that its block's port map names, and every other node of the child is
 * its own, spelt `block__node`. A parent that composes such a child states wiring itself and connects
 * it through ports, or validation refuses it (composedWiringProblems).
 */
export const flattened = (child: LinedSheet | TransistorLine | undefined): boolean =>
  !!child && !isLine(child) && statesWiring(child);

/** One transistor of a sheet tree, and the nodes it sits on as they are written. */
interface PlacedDevice {
  /** Its block path. */
  readonly name: string;
  readonly line: TransistorLine;
  /** The level of the transistor: where its report is. */
  readonly at: Level;
  /** Absent for one that names no nodes. */
  readonly nodes?: DeviceNodes;
  /** The block path of the sheet that the transistor stands in. */
  readonly placedIn: string;
}

/** Every transistor of a tree, in the order of the file. A sheet that declares `nodes: "none"` is not a
 *  circuit, so nothing below it is listed. */
export function placedDevices(levels: Iterable<Level>): PlacedDevice[] {
  const isApart = (lv: Level | undefined): boolean =>
    !!lv && ((!isLine(lv.at) && lv.at.nodes === 'none') || isApart(lv.parent));
  return [...levels].flatMap((lv): PlacedDevice[] => {
    const { line, parent } = lv;
    if (!line || !parent || isApart(parent)) return [];
    const { nodes } = line;
    const placedIn = instOf(parent);
    return [{ name: blockPath(lv.path), line, at: lv, ...(nodes && { nodes }), placedIn }];
  });
}

/** The level where what a sheet states is read: its own or, for a second copy of a block, that of the
 *  first (LinedSheet.from). */
export const statedAt = (lv: Level): Level => (isLine(lv.at) ? undefined : firstOf(lv)) ?? lv;

/** The level at a path in the circuit that `lv` stands in. */
function levelOf(lv: Level, path: string): Level | undefined {
  let at: Level | undefined = lv;
  while (at.parent) at = at.parent;
  for (const name of path.split(PATH_SEP).slice(0, -1)) at = at?.kids.get(name);
  return at;
}

/** The level that a second placement of a transistor or of a block takes its sizes from, or undefined
 *  for a placement that states its own. */
function firstOf(lv: Level): Level | undefined {
  const { at, line, parent } = lv;
  if (!isLine(at)) return at.from === undefined ? undefined : levelOf(lv, at.from);
  if (line?.placed === undefined || !parent) return undefined;
  return levelOf(lv, `${line.states.L?.at ?? parent.path}${line.placed}${PATH_SEP}`);
}

/** The level of the transistor that states the width and the length of the one at `lv`: that one itself,
 *  or the first one of a transistor that stands in the circuit more than once. */
export function sizedAt(lv: Level): Level {
  const first = firstOf(lv);
  return first ? sizedAt(first) : lv;
}

/** The nodes with a typed voltage that no expression of the sheet reads. Another number for the voltage of such a node
 *  moves no other typed voltage. */
export const ownVoltages = ({ levels }: Pick<FlatCircuit, 'levels'>): string[] =>
  levels.flatMap(({ sheet, written, wire }) =>
    sheet.doc.voltagesRead?.includes(written) ? [] : [wire],
  );

/** One sheet of the flat circuit: the top one, or one whose wiring joins it (flattened). */
export interface FlatSheet {
  readonly at: Level;
  /** The level where its component values and its imposed voltages are read (statedAt). */
  readonly statedAt: Level;
  readonly doc: LinedSheet;
  /** The path of the sheet, dots between blocks; `''` for the top one. */
  readonly inst: string;
  /** A node of this sheet as the flat circuit names it. */
  readonly rename: (w: string) => string;
  /** The ports of this sheet that its parent leaves open, as the flat circuit names them. */
  readonly open: readonly string[];
}

/** The ports of a sheet, as the flat circuit names them. */
export const portsOf = ({ doc, rename }: FlatSheet): string[] => (doc.ports ?? []).map(rename);

/** One transistor of the flat circuit. */
export interface FlatDevice {
  /** The block path, dots between blocks. */
  readonly name: string;
  readonly line: TransistorLine;
  /** The level that sizes it: where the names of its statements resolve. */
  readonly at: Level;
  /** Its nodes, as the flat circuit names them. */
  readonly on: DeviceNodes;
  /** The path of the sheet that declares its nodes. */
  readonly inst: string;
  /** Whether it carries no direct current because of how the circuit is connected (partsAtRest). Its drain
   *  is then at the voltage of its source. */
  readonly idle: boolean;
}

/** The channel type of a transistor. */
export const polarityOf = ({ line }: FlatDevice): 'n' | 'p' => (line.polarity === 'p' ? 'p' : 'n');

/** A node whose voltage comes from outside. */
export interface FlatNode {
  readonly sheet: FlatSheet;
  /** The node as its sheet writes it, and as the flat circuit names it. */
  readonly written: string;
  readonly wire: string;
}

/** A voltage that a sheet imposes on a node (`levels`). */
export interface FlatLevel extends FlatNode {
  readonly expr: string;
}

/** A component between two nodes of the flat circuit. */
export interface FlatElement {
  readonly sheet: FlatSheet;
  readonly element: SheetElement;
  readonly from: string;
  readonly to: string;
  /** A resistor that carries no direct current because of how the circuit is connected (partsAtRest). */
  readonly idle: boolean;
}

/** A part of the flat circuit whose currents are not known (UnsupportedPart). */
export interface FlatUnknown {
  /** Its name with the path of its sheet, dots between blocks. */
  readonly name: string;
  readonly nodes: readonly string[];
  /** The nodes where it can carry a direct current. A part that is left out carries none at the gate and
   *  the body of a transistor, and none at a capacitor. */
  readonly currentAt: readonly string[];
  /** The nodes where a voltage can follow from it: those of a part that is left out, as at the gate of a
   *  transistor with a typed gm/ID. No voltage follows from a capacitor or from a part that is not
   *  supported. */
  readonly voltageAt: readonly string[];
  readonly leftOut: UnsupportedPart['leftOut'];
  /** Its entry, where it is left out. */
  readonly entry?: PartEntry;
}

/** Why the currents of a part are not known, as a clause. */
export const whyUnknown = ({ name, leftOut }: FlatUnknown): string =>
  leftOut ? `${name} has a mistake` : `${name} is not supported`;

/** The flat circuit of a sheet tree. Each list is in the order of the file. */
export interface FlatCircuit {
  readonly sheets: readonly FlatSheet[];
  readonly devices: readonly FlatDevice[];
  /** The transistors of its sheets that name no nodes, by block path. */
  readonly unwired: readonly string[];
  /** Those that name some of their four nodes and not all, by block path. */
  readonly halfWired: readonly string[];
  readonly levels: readonly FlatLevel[];
  /** The nodes whose voltage the tool finds (`toFind`). The mark of a block at a port that the sheet
   *  around it joins is left out, because that sheet sets the node. */
  readonly toFind: readonly FlatNode[];
  readonly elements: readonly FlatElement[];
  readonly unsupported: readonly FlatUnknown[];
  /** The nodes that the sheet or a block in it names as supplies. Undefined where none of them has the list. */
  readonly supplies?: ReadonlySet<string>;
  /** The nodes that something outside the parts can bring a current to. In a part of the circuit without
   *  such a node, it is the one whose voltage gives the others, because no current flows between them. */
  readonly feeds: ReadonlySet<string>;
  /** Behind switches that are off, the nodes whose voltage has to be set. No other part holds them, so they keep
   *  the charge that they had. */
  readonly unheld: ReadonlySet<string>;
}

/** Whether a transistor or a component of the circuit names a node. */
export const namesNodes = ({ devices, halfWired, elements, unsupported }: FlatCircuit): boolean =>
  devices.length + halfWired.length + elements.length > 0 ||
  unsupported.some(({ nodes }) => nodes.length > 0);

/** Whether only the drains of transistors in saturation meet at a node, beside parts that carry no current and ideal
 *  current sources. Only output resistances then hold its voltage. */
export const isDrainsOnly = ({ devices, elements }: FlatCircuit, wire: string): boolean => {
  const at = devices.filter(
    ({ line, on: { d, g, s } }) => !line.capacitor && !line.off && [d, g, s].includes(wire),
  );
  return (
    at.length > 0 &&
    at.every(({ on, line }) => {
      const isDrainAlone = on.d === wire && on.g !== wire && on.s !== wire;
      return isDrainAlone && regionRequirement(line)?.region === 'saturation';
    }) &&
    elements.every(
      ({ element, from, to }) =>
        (from !== wire && to !== wire) || element.kind === 'I' || element.kind === 'C',
    )
  );
};

/** The blocks whose sheet is missing, by path, each with the nodes that its ports are on. */
export const blocksWithoutSheet = (levels: Iterable<Level>): { path: string; nodes: string[] }[] =>
  [...levels].flatMap((lv) =>
    (isLine(lv.at) ? [] : lv.at.blocks).flatMap(({ doc, name, ports }) =>
      doc
        ? []
        : [
            {
              path: `${lv.path}${name}${PATH_SEP}`,
              nodes: Object.values(ports ?? {}).flatMap((w) =>
                w !== null && w !== GROUND ? [wireAt(lv, w)] : [],
              ),
            },
          ],
    ),
  );

const NODES = new WeakMap<LinedSheet, ReadonlySet<string>>();

/** Every node that a sheet names, as it writes them. */
export function nodesIn(doc: LinedSheet): ReadonlySet<string> {
  let nodes = NODES.get(doc);
  if (!nodes) {
    const named = [
      ...(doc.ports ?? []),
      ...outsideIn(doc),
      ...doc.transistors.flatMap((m) => Object.values(m.nodes ?? {})),
      ...doc.blocks.flatMap((b) => Object.values(b.ports ?? {})),
      ...(doc.elements ?? []).flatMap((e) => e.between),
      ...(doc.unsupported ?? []).flatMap(({ nodes }) => Object.values(nodes)),
    ];
    NODES.set(doc, (nodes = new Set(named.filter(wireOk))));
  }
  return nodes;
}

/** The nodes that a part can be on, each with the terminal where the entry names one. */
export const nodesOfPart = (
  doc: LinedSheet,
  { nodes, anywhere }: UnsupportedPart,
): { readonly terminal?: string; readonly node: string }[] =>
  anywhere
    ? [...nodesIn(doc)].map((node) => ({ node }))
    : Object.entries(nodes).map(([terminal, node]) => ({ terminal, node }));

/** The entry of a part of the sheet at `lv` that is left out for a mistake. A second copy of a block has
 *  the entry of the first one. */
export function entryLeftOut(lv: Level, part: UnsupportedPart): PartEntry | undefined {
  const { name, leftOut, unnamed } = part;
  if (!leftOut) return undefined;
  const list =
    leftOut === 'transistor' ? 'transistors' : leftOut === 'block' ? 'blocks' : 'elements';
  return { sheet: statedAt(lv).path, list, name: unnamed ? '' : name };
}

/** A node of the sheet at a level, as the flat circuit names it. A port is the node that the block
 *  joins it to in the sheet above, and every other node has the name of the block before its own. */
export function wireAt({ at, member, parent, path }: Level, w: string): string {
  if (w === GROUND || !parent) return w;
  const map = member && !isLine(member) && !isLine(at) && at.ports?.includes(w) && member.ports;
  const to = map ? map[w] : undefined;
  return typeof to === 'string' ? wireAt(parent, to) : `${prefixAt({ path })}${w}`;
}

const FLAT = new WeakMap<Level, FlatCircuit>();

/** The flat circuit of the tree whose top is the first of `levels`, which lists each level after the
 *  one above it. */
export function flatCircuit(levels: Iterable<Level>): FlatCircuit {
  const all = [...levels];
  let flat = FLAT.get(all[0]);
  if (!flat) FLAT.set(all[0], (flat = read(all)));
  return flat;
}

function read(all: readonly Level[]): FlatCircuit {
  const sheets: FlatSheet[] = [];
  const enroll = (at: Level, open: readonly string[]): void => {
    const rename = (w: string): string => wireAt(at, w);
    const doc = at.at as LinedSheet;
    sheets.push({ at, statedAt: statedAt(at), doc, inst: instOf(at), rename, open });
    for (const kid of at.kids.values()) {
      const { at: child, member } = kid;
      if (isLine(child) || !flattened(child) || !member || isLine(member)) continue;
      const open = [...new Set(child.ports)].filter((w) => typeof member.ports?.[w] !== 'string');
      enroll(
        kid,
        open.map((w) => wireAt(kid, w)),
      );
    }
  };
  enroll(all[0], []);

  const byInst = new Map(sheets.map((s) => [s.inst, s]));
  const devices: FlatDevice[] = [];
  const unwired: string[] = [];
  const halfWired: string[] = [];
  for (const { name, line, at, nodes, placedIn } of placedDevices(all)) {
    // Placed in a sheet this circuit does not read: one that states no wiring under a parent that
    // does, which composedWiringProblems or wiringRefusal refuses.
    const sheet = byInst.get(placedIn);
    if (!sheet) continue;
    if (!nodes) {
      unwired.push(name);
      continue;
    }
    // One that does not name its four nodes is its own finding.
    if (!TERMINALS.every((t) => typeof nodes[t] === 'string')) {
      halfWired.push(name);
      continue;
    }
    const [d, g, s, b] = TERMINALS.map((t) => sheet.rename(nodes[t]));
    devices.push({ name, line, at, on: { d, g, s, b }, inst: placedIn, idle: false });
  }

  const levels: FlatLevel[] = [];
  const toFind: FlatNode[] = [];
  const elements: FlatElement[] = [];
  const unsupported: FlatUnknown[] = [];
  for (const sheet of sheets) {
    const { at, doc, rename } = sheet;
    for (const [w, expr] of Object.entries(doc.levels ?? {}))
      if (w !== GROUND && wireOk(w)) levels.push({ sheet, written: w, wire: rename(w), expr });
    for (const w of doc.toFind ?? [])
      if (wireOk(w) && rename(w) === `${prefixAt(at)}${w}`)
        toFind.push({ sheet, written: w, wire: rename(w) });
    for (const element of doc.elements ?? []) {
      const [a, b] = element.between;
      if (wireOk(a) && wireOk(b))
        elements.push({ sheet, element, from: rename(a), to: rename(b), idle: false });
    }
    for (const part of doc.unsupported ?? []) {
      const { name, leftOut } = part;
      const carries = (terminal?: string): boolean =>
        leftOut === 'transistor' ? terminal !== 'g' && terminal !== 'b' : leftOut !== 'capacitor';
      const at = nodesOfPart(doc, part).map((x) => ({ ...x, node: rename(x.node) }));
      const on = [...new Set(at.map(({ node }) => node))];
      const currentAt = [...new Set(at.flatMap((x) => (carries(x.terminal) ? [x.node] : [])))];
      unsupported.push({
        name: childPath(sheet.inst, name),
        nodes: on,
        currentAt,
        voltageAt: leftOut && leftOut !== 'capacitor' ? on : [],
        leftOut,
        entry: entryLeftOut(sheet.at, part),
      });
    }
  }
  // An empty list in a block says nothing of the sheet around it.
  const named = sheets.flatMap(({ doc, rename }) => (doc.supplies ?? []).map(rename));
  const supplies = named.length || sheets[0]?.doc.supplies ? new Set(named) : undefined;
  const flat = {
    ...{ sheets, devices, unwired, halfWired, levels, toFind, elements, unsupported },
    ...(supplies ? { supplies } : {}),
  };
  const { idle, feeds, unheld } = partsAtRest(flat, all);
  return {
    ...flat,
    devices: devices.map((d) => (idle.has(d) ? { ...d, idle: true } : d)),
    elements: elements.map((e) => {
      if (idle.has(e)) return { ...e, idle: true };
      // Ohm's law gives no current for 0 Ω, so the current follows from the nodes, as in a source of 0 V.
      const isWire = e.element.kind === 'R' && e.sheet.at.wires?.has(e.element.name);
      return isWire ? { ...e, element: { ...e.element, kind: 'V', value: 0 } } : e;
    }),
    feeds,
    unheld,
  };
}

/** The ports of the top sheet that a feedback loop outside the sheet drives. */
export const drivenPorts = ({ sheets }: Pick<FlatCircuit, 'sheets'>): ReadonlySet<string> =>
  new Set(Object.values(sheets[0].doc.feedback ?? {}));

/** A part that direct current can pass between two nodes. */
interface Way<P = FlatDevice | FlatElement> {
  readonly part: P;
  readonly between: readonly [string, string];
}

/** The two nodes of each part. */
export const nodesOf = (ways: readonly Way[]): string[] => ways.flatMap(({ between }) => between);

/** Every node that some parts join to a node, with that node. */
export function joinedTo(w: string, ways: readonly Way[]): ReadonlySet<string> {
  const joined = new Set([w]);
  // A set gives what is added to it while it is read.
  for (const x of joined)
    for (const { between } of ways) if (between.includes(x)) for (const y of between) joined.add(y);
  return joined;
}

/** The parts that a direct current can pass: each resistor, and each transistor that is no capacitor and no
 *  open switch. */
const waysIn = ({ devices, elements }: Pick<FlatCircuit, 'devices' | 'elements'>): Way[] => [
  ...elements.flatMap((part): Way[] =>
    part.element.kind === 'R' ? [{ part, between: [part.from, part.to] }] : [],
  ),
  ...channelsIn(devices),
];

/** Those of some parts that can hold a node at a voltage, so each one but a switch that is off. */
const holding = (ways: readonly Way[]): Way[] =>
  ways.filter(({ part }) => !('line' in part && part.line.off));

const channelsIn = (devices: readonly FlatDevice[]): Way<FlatDevice>[] =>
  devices.flatMap((part): Way<FlatDevice>[] =>
    part.line.capacitor || part.line.off?.isOpen ? [] : [{ part, between: [part.on.d, part.on.s] }],
  );

/** The switches that are off and that the node `w` is behind: resistors and other transistors join it to one of
 *  their two ends. */
export function openSwitchesAt(flat: FlatCircuit, w: string): FlatDevice[] {
  const joined = joinedTo(w, holding(waysIn(flat)));
  return flat.devices.filter(
    ({ line, on }) => line.off && on.d !== on.s && (joined.has(on.d) || joined.has(on.s)),
  );
}

/** The switches that count as off although their gate is on a node that holds its charge. Its voltage is still to
 *  be set, so nothing tells yet whether they are off. */
export function switchesInDoubt(flat: FlatCircuit): FlatDevice[] {
  const held = holding(waysIn(flat));
  return flat.devices.filter(
    ({ line, on }) => line.off && [...joinedTo(on.g, held)].some((w) => flat.unheld.has(w)),
  );
}

/** The node where the circuit has no load for the transistor at `path`, which is the end of the parts that carry
 *  no current with it. Undefined where it has a current. */
export function nodeWithoutLoad(flat: FlatCircuit, path: string): string | undefined {
  const device = flat.devices.find((d) => d.at.path === path);
  if (!device?.idle || device.line.capacitor) return undefined;
  const others = waysIn(flat).filter(({ part }) => part.idle && part !== device);
  const { d, s } = device.on;
  const isFed = (w: string): boolean => [...joinedTo(w, others)].some((x) => flat.feeds.has(x));
  const open = [s, d].find((w) => !isFed(w)) ?? d;
  // The last node that the walk reaches is the farthest one.
  return [...joinedTo(open, others)].pop();
}

/** The parts that put two nodes at one voltage, because they carry no current. A part that closes a loop of them
 *  says nothing new, so it is left out. */
export function voltagesJoined({
  devices,
  elements,
}: Pick<FlatCircuit, 'devices' | 'elements'>): Way[] {
  const out: Way[] = [];
  for (const { part, between } of [
    ...devices.map((part): Way => ({ part, between: [part.on.d, part.on.s] })),
    ...elements.map((part): Way => ({ part, between: [part.from, part.to] })),
  ])
    if (part.idle && !joinedTo(between[0], out).has(between[1])) out.push({ part, between });
  return out;
}

/** The node that gives its voltage to each node which no current flows into, by that node. The parts between the two
 *  carry no current, and the giving one has a source or a part that conducts on it. */
export function voltageGivers(flat: FlatCircuit): ReadonlyMap<string, string> {
  const joined = voltagesJoined(flat);
  const conducting = new Set([
    ...flat.feeds,
    ...nodesOf(waysIn(flat).filter(({ part }) => !part.idle)),
  ]);
  return new Map(
    nodesOf(joined).flatMap((w): [string, string][] => {
      if (conducting.has(w)) return [];
      const giver = [...joinedTo(w, joined)].find((x) => conducting.has(x));
      return giver === undefined ? [] : [[w, giver]];
    }),
  );
}

/**
 * The nodes that only something outside can feed, among those of transistors that have to conduct. They are
 * the supply on their bodies and the node that only their load resistors join. The source of a follower is
 * none, because a load is missing there.
 */
function fedOutside(
  { levels }: Pick<FlatCircuit, 'levels'>,
  conducting: readonly Way<FlatDevice>[],
  resistors: readonly Way[],
  taken: ReadonlySet<string>,
): string[] {
  const held = new Set([GROUND, ...levels.map(({ wire }) => wire)]);
  const on = transistorsOf({ devices: conducting.map(({ part }) => part) });
  const nodes = [...new Set(nodesOf(conducting))];
  const isLoad = (w: string): boolean => {
    const ends = resistors.filter(({ between }) => between.includes(w)).flatMap((r) => r.between);
    return ends.length > 2 && ends.every((x) => x === w || nodes.includes(x));
  };
  return [
    ...nodes.filter(
      (w) => isSupply(w, on) && on.some(({ nodes: x }) => x.s === w && !held.has(x.d)),
    ),
    ...nodesOf(resistors).filter((w) => !taken.has(w) && isLoad(w)),
  ];
}

/**
 * The resistors and the transistors of a circuit that carry no direct current because of how they are
 * connected (idleParts), whatever their values are, and the nodes that can bring a current.
 *
 * A node can bring one where a source, a part with unknown currents or something outside is on it, and
 * where a transistor is on it that can't stand without a current (canRest). A port counts as open, and
 * brings none, where the circuit reaches it only through a switch and a capacitor or another switch stands
 * on it.
 */
function partsAtRest(
  flat: Omit<FlatCircuit, 'feeds' | 'unheld'>,
  all: readonly Level[],
): Pick<FlatCircuit, 'feeds' | 'unheld'> & {
  readonly idle: ReadonlySet<FlatDevice | FlatElement>;
} {
  const { sheets, devices, elements, unsupported } = flat;
  const ofKind = (...kinds: SheetElement['kind'][]): Way<FlatElement>[] =>
    elements.flatMap((part) =>
      kinds.includes(part.element.kind) ? [{ part, between: [part.from, part.to] }] : [],
    );
  const channels = channelsIn(devices);
  const resistors = ofKind('R');
  const resting = channels.filter(({ part }) => canRest(part.line));
  const switches = resting.filter(({ part }) => isSwitch(part.line));
  const saturated = resting.filter((way) => !switches.includes(way));
  const ways = [...resistors, ...resting];

  const feeds = new Set([
    ...[GROUND, ...flat.levels.map(({ wire }) => wire), ...flat.toFind.map(({ wire }) => wire)],
    ...drivenPorts(flat),
    ...(flat.supplies ?? []),
    ...nodesOf(ofKind('V', 'I')),
    ...unsupported.flatMap(({ currentAt }) => currentAt),
    ...blocksWithoutSheet(all).flatMap(({ nodes }) => nodes),
    ...nodesOf(channels.filter((way) => !resting.includes(way))),
  ]);
  const capacitors = new Set([
    ...nodesOf(ofKind('C')),
    ...devices.flatMap(({ line, on }) => (line.capacitor ? nodesOn(on) : [])),
    ...unsupported.flatMap(({ leftOut, nodes }) => (leftOut === 'capacitor' ? nodes : [])),
  ]);
  const gates = new Set(devices.map(({ on }) => on.g));
  const behindOff = new Set(devices.flatMap(({ on, line }) => (line.off ? [on.d, on.s] : [])));
  const others = new Set([...capacitors, ...gates, ...behindOff]);
  const taken = new Set([...feeds, ...others]);
  for (const w of fedOutside(flat, saturated, resistors, taken)) feeds.add(w);

  const ports = portsOf(sheets[0]);
  const isOn = (of: readonly Way[], w: string): boolean => nodesOf(of).includes(w);
  const canBeOpen = (w: string): boolean =>
    !isOn(saturated, w) &&
    (capacitors.has(w) ||
      (isOn(switches, w) && ways.filter(({ between }) => between.includes(w)).length > 1));
  for (const w of ports) if (!canBeOpen(w)) feeds.add(w);
  for (const w of ports) {
    // Without the switches, nothing brings a current to an open port.
    const joined = [...joinedTo(w, [...resistors, ...saturated])];
    if (joined.some((x) => feeds.has(x)) || !joined.some((x) => isOn(switches, x))) feeds.add(w);
  }

  /** The node of a part of the circuit whose voltage gives the others there, where nothing brings a current to it.
   *  Where the part holds its charge, it is the node of a capacitor. Else it is an input. */
  const firstOf = (w: string, among: readonly Way[], holdsCharge: boolean): string[] => {
    const joined = [...joinedTo(w, among)];
    if (joined.some((x) => feeds.has(x))) return [];
    const rank = (x: string): number =>
      4 * Number(ports.includes(x)) +
      2 * Number(capacitors.has(x) === holdsCharge) +
      Number(!gates.has(x));
    return joined.sort((a, b) => rank(b) - rank(a)).slice(0, 1);
  };
  const unheld = new Set<string>();
  for (const w of behindOff)
    for (const x of firstOf(w, holding(ways), true)) {
      unheld.add(x);
      feeds.add(x);
    }
  const idle = idleParts(ways, feeds, others);
  for (const w of new Set(nodesOf([...idle])))
    for (const x of firstOf(w, ways, false)) feeds.add(x);
  return {
    idle: new Set([
      ...[...idle].map(({ part }) => part),
      ...devices.filter((d) => d.line.capacitor),
    ]),
    feeds,
    unheld,
  };
}

/** The transistors of a circuit whose type is known. */
export const transistorsOf = ({ devices }: Pick<FlatCircuit, 'devices'>): PlacedTransistor[] =>
  devices.flatMap(({ line: { polarity }, on }) => (polarity ? [{ polarity, nodes: on }] : []));

/** Tells which nodes supply a circuit, with ground: those that its sheets name, and else those that the bodies
 *  of the transistors tell (isSupply). What only they tell is a guess, so it can't make a design fail. */
export function supplyTest(flat: FlatCircuit): (node: string) => boolean {
  const { supplies } = flat;
  if (supplies) return (w) => w === GROUND || supplies.has(w);
  const transistors = transistorsOf(flat);
  return (w) => isSupply(w, transistors);
}

/** Whether a level is a second placement of another member of its sheet. A line in the second copy of a
 *  block names the sheet of the first copy, and stands there as in that one. */
const isSecondPlacement = ({ member }: Level): boolean =>
  member?.placed !== undefined && !(isLine(member) && member.states.L?.at !== undefined);

/** The circuit with each transistor and each component after the one that it takes its sizes or its value
 *  from, as in a file that lists the second placements of each sheet last. */
export function firstPlacementsFirst(flat: FlatCircuit): FlatCircuit {
  const rankOf = (lv: Level): string =>
    `${lv.parent ? rankOf(lv.parent) : ''}${Number(isSecondPlacement(lv))}`;
  const inOrder = <T>(parts: readonly T[], levelIn: (part: T) => Level): T[] =>
    parts
      .map((part) => ({ part, rank: rankOf(levelIn(part)) }))
      .sort((x, y) => (x.rank < y.rank ? -1 : Number(x.rank > y.rank)))
      .map(({ part }) => part);
  return {
    ...flat,
    devices: inOrder(flat.devices, ({ at }) => at),
    elements: inOrder(flat.elements, ({ sheet }) => sheet.at),
  };
}

/** A flat circuit as the plain list that a drawing is made from. */
export interface CircuitOfSheet extends Circuit {
  /** The transistors that name too few nodes, and the other parts that name none. They are not in the
   *  list. */
  readonly undrawn: readonly string[];
}

/** The parts of a sheet that are not in the flat circuit: those that are not supported, and the blocks whose
 *  own sheet is not there, each as a box with its ports. */
function othersOf({ at, doc, inst, rename }: FlatSheet): Part[] {
  const terminalsIn = (nodes: Readonly<Record<string, string | null>> = {}): Terminal[] =>
    Object.entries(nodes).flatMap(([name, node]) =>
      wireOk(node) ? [{ name, node: rename(node) }] : [],
    );
  return [
    ...(doc.unsupported ?? []).map(({ name, nodes, model }) =>
      otherPart(childPath(inst, name), terminalsIn(nodes), model),
    ),
    ...doc.blocks
      .filter((b) => !at.kids.has(b.name))
      .map((b) => boxOf(childPath(inst, b.name), terminalsIn(b.ports), b.ref ?? b.placed)),
  ];
}

export function circuitOfSheet(flat: FlatCircuit): CircuitOfSheet {
  const { sheets, devices, elements, levels, toFind, unwired, halfWired } = flat;
  const parts: Part[] = [];
  for (const { name, line, on } of devices)
    parts.push({ name, kind: line.polarity ?? 'mos', ...on });
  for (const { sheet, element, from, to } of elements)
    parts.push({
      name: childPath(sheet.inst, element.name),
      kind: element.kind,
      between: [from, to],
    });
  const others = sheets.flatMap(othersOf);
  const isBare = (p: Part): boolean => 'terminals' in p && !p.terminals.length;
  parts.push(...others.filter((p) => !isBare(p)));
  const open = sheets.flatMap((s) => s.open);
  return {
    parts,
    ports: [...portsOf(sheets[0]), ...open, ...[...levels, ...toFind].map((n) => n.wire)],
    undrawn: [...unwired, ...halfWired, ...others.filter(isBare).map((p) => p.name)],
  };
}

/** Every two transistors of a circuit that are drawn to match (matchesOf), by their places in its devices.
 *  `polarityAt` gives the channel type of a device by its place, and `ratio` compares two parts, the devices first
 *  and then the components. */
export function matchesIn(
  flat: FlatCircuit,
  polarityAt: (device: number) => 'n' | 'p' | undefined,
  ratio: (a: number, b: number) => number | undefined,
): Match[] {
  const { ports, ...circuit } = circuitOfSheet(flat);
  const parts = circuit.parts.map((p, i): Part =>
    'g' in p ? { ...p, kind: polarityAt(i) ?? p.kind } : p,
  );
  return matchesOf(parts, railsIn({ parts, ports }), ratio);
}
