// The circuit of a sheet as one flat list: each transistor on named nodes, and each imposed voltage
// and each component at its nodes, through the ports of the blocks that they lie in. The calculation,
// the check of the wiring, the netlist export and the comparison with a schematic read this list, so
// they agree on which node is which. It holds names and expressions, and no values. Pure; zero DOM.

import {
  idleResistors,
  type Circuit,
  type Part,
  type PlacedTransistor,
  type Terminal,
} from '@gmid/circuit-drawing';
import { boxOf, otherPart } from '../netlist/otherpart';
import {
  isLine,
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
  /** A resistor with no DC current (resistorsWithoutDcCurrent). */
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
}

/** Whether a transistor or a component of the circuit names a node. */
export const namesNodes = ({ devices, halfWired, elements, unsupported }: FlatCircuit): boolean =>
  devices.length + halfWired.length + elements.length > 0 ||
  unsupported.some(({ nodes }) => nodes.length > 0);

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
    devices.push({ name, line, at, on: { d, g, s, b }, inst: placedIn });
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
    const idle = resistorsWithoutDcCurrent(doc);
    for (const element of doc.elements ?? []) {
      const [a, b] = element.between;
      if (!wireOk(a) || !wireOk(b)) continue;
      const isIdle = element.kind === 'R' && idle.has(element.name);
      elements.push({
        sheet,
        // Ohm's law gives no current for 0 Ω, so the current follows from the nodes, as in a source of 0 V.
        element:
          !isIdle && at.wires?.has(element.name) ? { ...element, kind: 'V', value: 0 } : element,
        from: rename(a),
        to: rename(b),
        idle: isIdle,
      });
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
  return { sheets, devices, unwired, halfWired, levels, toFind, elements, unsupported };
}

/** The transistors of a circuit whose type is known. */
export const transistorsOf = ({ devices }: FlatCircuit): PlacedTransistor[] =>
  devices.flatMap(({ line: { polarity }, on }) => (polarity ? [{ polarity, nodes: on }] : []));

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

/**
 * The names of the resistors of `doc` that carry no DC current because of how they are wired, such as
 * a nulling resistor in series with a compensation capacitor (idleResistors). The node between the two is
 * no port, has no imposed voltage, and touches no transistor, no block and no part that is not supported.
 */
export function resistorsWithoutDcCurrent(doc: LinedSheet): Set<string> {
  const out = new Set<string>();
  const { elements = [] } = doc;
  if (!elements.some((e) => e.kind === 'R')) return out;
  const parts = doc.unsupported ?? [];
  const isCapacitor = ({ leftOut }: UnsupportedPart): boolean => leftOut === 'capacitor';
  const outside = new Set<unknown>([
    ...[GROUND, ...(doc.ports ?? []), ...outsideIn(doc)],
    ...doc.transistors.flatMap((m) => Object.values(m.nodes ?? {})),
    ...doc.blocks.flatMap((b) => Object.values(b.ports ?? {})),
  ]);
  for (const part of parts)
    if (!isCapacitor(part)) for (const { node } of nodesOfPart(doc, part)) outside.add(node);
  // One entry for each node, because such a capacitor can name one node, or none.
  const capacitors = parts.filter(isCapacitor).flatMap((part) =>
    nodesOfPart(doc, part).map(({ node }) => {
      return { name: part.name, kind: 'C' as const, between: [node, node] as const };
    }),
  );
  for (const { name } of idleResistors([...elements, ...capacitors], outside)) out.add(name);
  return out;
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
