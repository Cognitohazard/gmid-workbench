// The netlist of a sheet: which node each terminal of each transistor sits on, and which nodes the sheet
// holds. This file has the lints of the netlist itself, such as a misspelt node or a short. Validation
// raises them. flat.ts opens the netlist of a whole tree, voltages.ts gives each node its voltage, and
// wiring.ts checks the result. Pure and deterministic; zero DOM.

import { treeOf } from './structure';
import { type Level } from './meaning';
import type { NetlistAbout, QAWarning } from '../types';
import { GROUND, PROVIDE_SEP, TERMINALS, deviceName, parses } from './types';
import { isLine, membersOf, type LinedSheet, type Member, type TransistorLine } from './lines';
import { DEFAULT_SETTINGS } from './settings';
import { nodesIn, nodesOfPart, placedDevices, statesWiring, wireOk } from './flat';

/** How large a wire's current residual may be, as a fraction of the largest current meeting there,
 *  before it is raised as a warning: the default of Settings.kclTolRel, which says why. */
export const KCL_TOL_REL = DEFAULT_SETTINGS.kclTolRel;

// ---------------------------------------------------------------------------------------------
// The structural lints
// ---------------------------------------------------------------------------------------------

/** What the lints of one document share: where they report, and every wire the document names. */
interface LintContext {
  doc: LinedSheet;
  members: readonly Member[];
  say: (
    severity: 'error' | 'warning',
    message: string,
    location: string,
    about?: NetlistAbout,
  ) => void;
  err: (message: string, location: string, about?: NetlistAbout) => void;
  /** Every wire named at this level, with what names it. The incidence rule counts terminals, element
   *  ends and a block's port map, and exempts imposed wires and ports. */
  touches: Map<string, string[]>;
  touch: (w: string, by: string) => void;
  /** Reports a misspelt wire and says so; false for a wire spelt as one. */
  badWire: (w: unknown, where: string, location: string, device?: string) => boolean;
  imposed: Set<string>;
  ports: Set<string>;
}

/** The nodes of one transistor: spelling, a missing terminal and a short. */
function placementProblems(ctx: LintContext, { name, nodes, capacitor }: TransistorLine): void {
  if (!nodes) return;
  const who = `block "${name}"`;
  for (const t of TERMINALS) {
    if (nodes[t] === undefined)
      ctx.err(`${who}: nodes names no ${t} — every terminal sits on a node`, name, {
        problem: 'no-terminal',
        devices: [name],
        terminal: t,
      });
    else if (!ctx.badWire(nodes[t], who, name, name)) ctx.touch(nodes[t], `${who} ${t}`);
  }
  if (nodes.d !== undefined && nodes.d === nodes.s && !capacitor)
    ctx.err(`${who}: drain and source are both on node ${nodes.d}, which shorts the device`, name, {
      problem: 'short',
      wires: [nodes.d],
      devices: [name],
    });
  if (nodes.g !== undefined && nodes.g === nodes.s)
    ctx.say(
      'warning',
      `${who}: gate and source are both on node ${nodes.g}, which holds vgs at 0, so the device is off`,
      name,
    );
}

/** The nodes of each transistor, and the ports of each block that is a circuit. */
function memberWiringProblems(ctx: LintContext): void {
  const { doc, err } = ctx;
  for (const b of ctx.members) {
    if (isLine(b)) {
      placementProblems(ctx, b);
      continue;
    }
    // A child that is a circuit joins this sheet's walk through its ports, and must say where each goes.
    // A sheet that states no wiring of its own, or declares "none", is refused for composing such a
    // child by composedWiringProblems, which names the ports itself.
    const theirs = b.doc?.ports ?? [];
    if (!b.ports && isCircuit(doc) && isCircuit(b.doc) && theirs.length)
      err(
        `block "${b.name}": the child connects itself and declares ports ${theirs.map((w) => `"${w}"`).join(', ')}, ` +
          `so its wiring joins this sheet's — map each port in ports, to a node here or to null for ` +
          `one left open`,
        b.name,
      );
  }
}

/** Whether a sheet states the wiring of a circuit. */
const isCircuit = (sheet: LinedSheet | undefined): boolean =>
  !!sheet && statesWiring(sheet) && sheet.nodes !== 'none';

/** Components: each end is a terminal for the incidence rule, and a value that is a number can be
 *  impossible. */
function elementProblems(ctx: LintContext): void {
  for (const { name, kind, between, value } of ctx.doc.elements ?? []) {
    const where = `component "${name}"`;
    const err = (message: string): void => ctx.err(`${where}: ${message}`, 'elements');
    for (const w of between) if (!ctx.badWire(w, where, 'elements')) ctx.touch(w, where);
    const isBelow = (least: number): boolean => typeof value === 'number' && !(value > least);
    if (typeof value === 'string' && !parses(value))
      err('value must be a number or an expression that parses');
    else if (kind === 'R' && isBelow(0)) err('a resistance must be greater than 0');
    else if (kind === 'C' && isBelow(-Number.MIN_VALUE)) err('a capacitance must not be negative');
  }
}

/** Parts that are not supported: each terminal joins its node, as that of a component does. */
function unsupportedProblems(ctx: LintContext): void {
  for (const { name, nodes } of ctx.doc.unsupported ?? []) {
    const where = `part "${name}"`;
    for (const w of Object.values(nodes))
      if (!ctx.badWire(w, where, 'elements')) ctx.touch(w, where);
  }
}

/** Ports — the wires a parent may connect, exempt from incidence since the other end is outside —
 *  and each block's port map, which is exact: every port the child declares, mapped to a wire here
 *  or to null. */
function portProblems(ctx: LintContext): void {
  const { err } = ctx;
  for (const w of ctx.doc.ports ?? []) {
    if (ctx.badWire(w, 'ports', 'ports')) continue;
    if (ctx.ports.has(w)) err(`ports: "${w}" is listed twice`, 'ports');
    ctx.ports.add(w);
  }
  for (const b of ctx.members) {
    if (isLine(b) || !b.ports) continue;
    const who = `block "${b.name}"`;
    const map = b.ports;
    for (const v of Object.values(map))
      if (v !== null && !ctx.badWire(v, who, b.name)) ctx.touch(v, `${who} port`);
    if (!b.doc) continue; // a second copy: the first one has the sheet
    const theirs = new Set(b.doc.ports ?? []);
    for (const k of Object.keys(map))
      if (!theirs.has(k))
        err(`${who}: ports maps "${k}", which the child does not declare as a port`, b.name);
    for (const k of theirs)
      if (!Object.hasOwn(map, k))
        err(
          `${who}: ports does not map the child's port "${k}" — every port is mapped, to a node or to ` +
            `null for one left open`,
          b.name,
        );
  }
}

/** Imposed wires: spelt, not gnd, and named by something on the sheet. */
function levelProblems(ctx: LintContext): void {
  const { err } = ctx;
  const { levels = {}, toFind = [], voltagesRead } = ctx.doc;
  const found = toFind.map((w): [string, undefined] => [w, undefined]);
  for (const [w, e] of [...Object.entries(levels), ...found]) {
    if (w === GROUND) {
      err(`levels: "${GROUND}" is the reference at 0 and is not listed`, 'levels');
      continue;
    }
    if (ctx.badWire(w, 'levels', 'levels')) continue;
    ctx.imposed.add(w);
    if (e !== undefined && !parses(e))
      err(`levels "${w}": the node voltage must be an expression that parses`, 'levels');
    if (!ctx.touches.has(w) && !ctx.ports.has(w) && !voltagesRead?.includes(w))
      // The supply can come before the first part on it, and every number is right without it.
      ctx.say(
        'warning',
        `Nothing connects to node ${w}, so its voltage has no effect. Connect a part to the node, ` +
          `correct the name ${w}, or remove its voltage.`,
        'levels',
        { problem: 'level-unnamed', wires: [w] },
      );
  }
}

/** Supplies: each entry is another node of the sheet. Ground is there in any case. */
function supplyProblems({ doc, badWire, err }: LintContext): void {
  const { supplies = [] } = doc;
  for (const [i, w] of supplies.entries()) {
    if (badWire(w, 'supplies', 'supplies')) continue;
    if (w === GROUND) err(`${GROUND} is no supply, because it is at 0 V.`, 'supplies');
    else if (!nodesIn(doc).has(w))
      err(`The sheet has no node ${w}, so it can't be a supply.`, 'supplies');
    else if (supplies.indexOf(w) !== i)
      err(`The supply ${w} is there twice. Remove one.`, 'supplies');
  }
}

/** Feedback: each entry names a node this sheet holds and a port of it, the input the loop drives. One
 *  loop drives an input, and it can hold two nodes where one requirement reads both, such as the mean of
 *  two outputs. */
function feedbackProblems(ctx: LintContext): void {
  const fb = ctx.doc.feedback;
  if (!fb) return;
  // The nodes whose voltage each requirement reads.
  const reached = Object.keys(ctx.doc.required ?? {}).map((left) =>
    treeOf(ctx.doc).nodesRead(left),
  );
  const isReached = (...nodes: string[]): boolean =>
    reached.some((read) => nodes.every((w) => read.includes(w)));
  const drivenBy = new Map<string, string>();
  for (const [w, input] of Object.entries(fb)) {
    if (!ctx.imposed.has(w) && !isReached(w))
      ctx.err(
        `feedback: no statement gives the voltage of node "${w}", which the loop holds — ` +
          `impose V(${w}), or add a requirement that reads it`,
        'feedback',
      );
    if (!ctx.ports.has(input))
      ctx.err(
        `feedback "${w}": the loop drives an input, which is one of this sheet's ports, got ` +
          JSON.stringify(input),
        'feedback',
      );
    else if (input === w)
      ctx.err(`feedback "${w}": the loop drives another port than the node it holds`, 'feedback');
    else if (drivenBy.has(input) && !isReached(drivenBy.get(input)!, w))
      ctx.err(
        `feedback: "${drivenBy.get(input)}" and "${w}" both name ${input} — one loop drives an input`,
        'feedback',
      );
    else drivenBy.set(input, w);
  }
}

/** Incidence: a wire joins two terminals, or is held, or is a port — one terminal on a wire of its
 *  own is nearly always a misspelt name. What a part that is not supported needs at its nodes is not
 *  known, so the rule reads no node of one. */
function incidenceProblems(ctx: LintContext): void {
  const onPart = new Set(
    ctx.doc.unsupported?.flatMap((part) => nodesOfPart(ctx.doc, part).map(({ node }) => node)),
  );
  const open = (w: string): boolean =>
    w !== GROUND && !ctx.imposed.has(w) && !ctx.ports.has(w) && !onPart.has(w);
  for (const [w, by] of ctx.touches)
    if (open(w) && by.length < 2)
      ctx.err(
        `node ${w} is named by one terminal only (${by[0]}) — a node joins two terminals or ` +
          `more, or has an imposed voltage in levels, or is a port; a misspelt name is the usual cause`,
        'nodes',
        { problem: 'one-terminal', wires: [w] },
      );
}

/** The findings of the netlist check on the nodes that only one terminal names, through a whole tree. A
 *  node inside a block has the path of the block in its name. */
export const oneTerminalNodes = (levels: Iterable<Level>): NetlistAbout[] =>
  [...levels].flatMap(({ at, path, member }) =>
    isLine(at) || member?.placed !== undefined
      ? []
      : nodesProblems(at).flatMap(({ about }) =>
          about?.kind === 'netlist' && about.problem === 'one-terminal'
            ? [{ problem: about.problem, wires: about.wires!.map((w) => `${path}${w}`) }]
            : [],
        ),
  );

/**
 * The structural lints on the netlist of one sheet; validation recurses into children. Shapes and
 * spelling only — every wire named, nothing misspelt, no short — so a sheet is never reported as
 * wiring-checked when its wiring could not be read. Whether a voltage may be imposed at all is a
 * question about the whole tree and is asked by validation; everything that needs numbers is the
 * DC walk's.
 */
export function nodesProblems(doc: LinedSheet): QAWarning[] {
  const out: QAWarning[] = [];
  const say: LintContext['say'] = (severity, message, location, about) =>
    void out.push({
      rule: 'sheet-nodes',
      severity,
      message,
      location,
      ...(about ? { about: { kind: 'netlist', ...about } } : {}),
    });
  const err: LintContext['err'] = (message, location, about) =>
    say('error', message, location, about);
  const touches: LintContext['touches'] = new Map();
  const ctx: LintContext = {
    doc,
    members: membersOf(doc),
    say,
    err,
    touches,
    touch: (w, by) => void touches.set(w, [...(touches.get(w) ?? []), by]),
    badWire: (w, where, location, device) => {
      if (wireOk(w)) return false;
      err(
        typeof w === 'string' && w.includes(PROVIDE_SEP)
          ? `${where}: node ${w} contains "${PROVIDE_SEP}", which joins a child's names to its block`
          : `${where}: a node is named by an identifier (letters, digits, _), got ${JSON.stringify(w)}`,
        location,
        {
          problem: 'wire-name',
          wires: [typeof w === 'string' ? w : (JSON.stringify(w) ?? String(w))],
          ...(device ? { devices: [device] } : {}),
        },
      );
      return true;
    },
    imposed: new Set(),
    ports: new Set(),
  };
  memberWiringProblems(ctx);
  elementProblems(ctx);
  unsupportedProblems(ctx);
  portProblems(ctx);
  levelProblems(ctx);
  supplyProblems(ctx);
  feedbackProblems(ctx);
  incidenceProblems(ctx);
  return out;
}

// ---------------------------------------------------------------------------------------------
// The devices of a tree, and the refusal of a tree that names no wiring
// ---------------------------------------------------------------------------------------------

/** Every transistor in `doc`'s tree that names no nodes, by its path. */
export const unwiredDevices = (doc: LinedSheet): string[] =>
  placedDevices(treeOf(doc).levels.values())
    .filter((d) => !d.nodes)
    .map((d) => d.name);

/**
 * The refusal of a sheet that names no wiring, raised at the top of a tree. A sheet either names
 * the wires every sized device sits on, or declares `nodes: "none"` when it is not a circuit; there
 * is no third state in which wiring is simply not checked, and the rule has no off switch.
 */
export function wiringRefusal(doc: LinedSheet): QAWarning[] {
  const unwired = unwiredDevices(doc);
  if (!unwired.length) return [];
  return [
    {
      rule: 'sheet-nodes',
      severity: 'error',
      message:
        `this sheet names no wiring for ${unwired.map(deviceName).join(', ')} — every sized device ` +
        `names the nodes it sits on, or the sheet declares nodes: "none" when it is not a ` +
        `circuit`,
      location: 'nodes',
      about: { kind: 'netlist', problem: 'unwired', devices: unwired },
    },
  ];
}

/**
 * The refusal of a sheet that composes a child stating wiring without stating its own. A child's
 * wiring is checked only as part of its parent's walk, through the port map that says which wire
 * of the parent each of its ports is. A parent that states no wiring, or declares `nodes: "none"`,
 * leaves that check with nothing to read. One error per such block, naming the child and the ports
 * left unmapped.
 */
export function composedWiringProblems(doc: LinedSheet): QAWarning[] {
  if (isCircuit(doc)) return [];
  return doc.blocks.flatMap((b): QAWarning[] => {
    if (!b.doc || !statesWiring(b.doc)) return [];
    const unmapped = (b.doc.ports ?? []).filter((w) => !Object.hasOwn(b.ports ?? {}, w));
    // How to connect the child, where its block does not yet: every port it declares mapped, or
    // an empty map for a child that declares none. Nothing to add where its ports are all mapped.
    const many = unmapped.length > 1;
    const connect = unmapped.length
      ? `: connect it through the block's ports, mapping its ${many ? 'ports' : 'port'} ` +
        `${unmapped.map((w) => `"${w}"`).join(', ')} to ${many ? 'nodes' : 'a node'} here ` +
        `(or to null for one left open)`
      : !b.ports
        ? `: connect it through the block's ports (an empty map, {}, where it declares none)`
        : '';
    return [
      {
        rule: 'sheet-nodes',
        severity: 'error',
        message:
          doc.nodes === 'none'
            ? `block "${b.name}": the child states wiring, so this sheet contains a circuit and ` +
              `cannot declare nodes: "none" — state this sheet's wiring instead${connect}`
            : `block "${b.name}": the child states wiring and this sheet states none, so the child's ` +
              `wiring would be checked against nothing — a child's wiring is checked as part of its ` +
              `parent's${connect}`,
        location: b.name,
      },
    ];
  });
}

/** A union-find over string keys: each key's representative, and the join of two sets. */
export function unionFind(): {
  find: (x: string) => string;
  union: (x: string, y: string) => void;
} {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while ((parent.get(r) ?? r) !== r) r = parent.get(r) as string;
    for (let y = x; y !== r;) {
      const next = parent.get(y) as string;
      parent.set(y, r);
      y = next;
    }
    return r;
  };
  const union = (x: string, y: string): void => {
    const rx = find(x);
    const ry = find(y);
    if (rx !== ry) parent.set(ry, rx);
  };
  return { find, union };
}
