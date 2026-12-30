// The range that a search runs over, where the netlist gives one. A param that is the voltage of a node
// is searched between the nodes that transistors join it to, because no circuit puts the node beyond
// them. Only nodes that the sheet holds or states bound it: a voltage that a transistor sets moves with
// the operating point. A param that is a length or a gm/ID is searched over what its table holds, and so is
// a voltage that no node limits. Pure; zero DOM.

import { nodeOfName } from '../expr';
import { gmIdHeld } from '../lookup';
import type { DeviceTable } from '../types';
import type { Circuit } from './circuit';
import { componentId } from './currents';
import {
  GROUND,
  PATH_SEP,
  PROVIDE_SEP,
  deviceName,
  engineSolved,
  ranged,
  type SheetVar,
  type SolveRange,
} from './types';
import { flatCircuit, type FlatCircuit } from './flat';
import { add, atomPoly, canon, type Poly } from './linear';
import { belowOf, flowsEitherWay, placeOf, type LinedSheet, type TransistorLine } from './lines';
import { quantityText, rangeText } from './quantity';
import { setBy } from './setters';
import { followersOf, pulledPast } from './sources';
import { foundInputs, supplyLimit } from './supplies';
import type { Level } from './meaning';
import { nodeId } from './voltages';
import { loopsOf, rowOf, type NodePlan } from './plan';

/** One param of a tree: its path (`bias.V_B1`), and its name in the forms of the node voltages
 *  (`bias__V_B1`). */
export interface TreeParam {
  readonly p: SheetVar;
  readonly id: string;
  readonly atom: string;
}

/** Every param of a tree, the top sheet's first, each sheet's before its blocks'. */
export function paramsOfTree(at: LinedSheet | TransistorLine, path = ''): TreeParam[] {
  const { params, members } = placeOf(at);
  const own = params.map((p) => ({
    p,
    id: `${path}${p.name}`,
    atom: `${path.replaceAll(PATH_SEP, PROVIDE_SEP)}${p.name}`,
  }));
  const below = members.flatMap((m) => {
    const sheet = belowOf(m);
    return sheet ? paramsOfTree(sheet, `${path}${m.name}${PATH_SEP}`) : [];
  });
  return [...own, ...below];
}

/** A solved param that may go without a typed range (openParams). */
interface OpenParam extends TreeParam {
  /** The quantity that it is of some transistors, where it is their length or their gm/ID. */
  readonly sets?: { readonly quantity: 'l' | 'gm_id'; readonly of: readonly Level[] };
}

/** The solved params of a tree whose range is read: a device's length or its gm/ID, whose table holds more
 *  than a typed range, and a voltage that states no range, whose range the wiring gives, or the tables where
 *  no node limits it. Anything else, such as a current, a ratio or a resistance, is the design's scale, which only
 *  its author can say where to look for. */
function openParams(sheet: LinedSheet, params: readonly TreeParam[]): readonly OpenParam[] {
  const solved = params.filter(({ p }) => p.relation);
  if (!solved.length) return [];
  const lengths = setBy(sheet, 'L');
  const gmIds = setBy(sheet, 'gm_id');
  return solved.flatMap((x): OpenParam[] => {
    const ofLength = lengths.get(x.id);
    if (ofLength) return [{ ...x, sets: { quantity: 'l', of: ofLength } }];
    const ofGmId = gmIds.get(x.id);
    if (ofGmId) return [{ ...x, sets: { quantity: 'gm_id', of: ofGmId } }];
    const isVoltage = x.p.unit === undefined || x.p.unit === 'V';
    return isVoltage && !ranged(x.p) ? [x] : [];
  });
}

/** A range read for a param: the physical one that its wiring gives a node, or the table's for a
 *  length, a gm/ID and a voltage that no node limits — or why none could be read. */
export type FoundRange =
  | (Pick<SolveRange, 'range' | 'wires' | 'wiring' | 'quantity'> & {
      from: 'wiring' | 'table';
      /** For an input (foundInputs), as far as the tables go. It is searched after `range`, because nothing in the
       *  circuit stops the node at an end of `range`. */
      beyond?: [number, number];
    })
  | { why: string; wires?: string[]; noRoom?: NoRoom };

/** Why a node has no voltage: one node above it is below another one that is below it, as the sheet draws the
 *  transistors between them. */
export interface NoRoom {
  /** The transistors that say so. */
  readonly devices: readonly string[];
  readonly below: NodeBound;
  readonly above: NodeBound;
}

/** A node that a transistor's channel joins another one to, and the transistor. */
interface ChannelNeighbour {
  readonly wire: string;
  readonly device: string;
}

/** One param that is the voltage of a node. */
export interface SolvedWire {
  /** The nodes whose voltage it is, in name order. */
  readonly wires: string[];
  /** The nodes that the channels of the transistors on them join them to, from below and from above:
   *  the source of an n device whose drain is on the node and the drain of a p device whose source is
   *  on it are below it, and the other way round. In name order. */
  readonly below: readonly ChannelNeighbour[];
  readonly above: readonly ChannelNeighbour[];
}

/** What the netlist says about the params that the engine finds. */
export interface Wiring {
  /** Each param that is the voltage of a node, by its name in the tree. */
  readonly wires: ReadonlyMap<string, SolvedWire>;
  /** What the sheet says a node is at, as forms: along the statements that give the nodes their
   *  voltages first, and then with a difference that a statement left over says is zero. */
  readonly forms: (wire: string) => readonly Poly[];
  /** Ground and the nodes that sources hold. They bound a node on a side where nothing nearer does. */
  readonly outer: readonly string[];
  /** The two ends of each voltage source that has a voltage. An end that the sources give bounds a node as the
   *  nodes of `outer` do. Any other end can lie beyond them. */
  readonly ends: readonly string[];
  readonly flat: FlatCircuit;
  /** The nodes that sources hold and that a channel or a component is on. */
  readonly drives: ReadonlySet<string>;
}

/** What a plan of the nodes says each node is at (Wiring.forms), and the nodes that each form is
 *  said of, by its canonical spelling. */
interface NodeForms {
  readonly forms: ReadonlyMap<string, readonly Poly[]>;
  readonly at: ReadonlyMap<string, readonly string[]>;
}
const FORMS = new WeakMap<NodePlan, NodeForms>();

function formsIn(plan: NodePlan): NodeForms {
  const known = FORMS.get(plan);
  if (known) return known;
  // Zero, as each statement left over says it, where the others do not say the same already.
  const zeros = new Map(
    loopsOf(plan).flatMap((l) => {
      const row = rowOf(l);
      return row.size ? [[canon(row), row] as const] : [];
    }),
  );
  const forms = new Map(
    [...plan.givers].map(([w, { form }]): [string, readonly Poly[]] => [
      w,
      [form, ...[...zeros.values()].flatMap((z) => [add(form, z), add(form, z, -1)])],
    ]),
  );
  const at = new Map<string, string[]>();
  for (const [w, said] of forms)
    for (const f of new Set(said.map(canon))) at.set(f, [...(at.get(f) ?? []), w]);
  const out = { forms, at };
  FORMS.set(plan, out);
  return out;
}

/** What the netlist of a circuit says about the params `solved`, by their names in the tree. Undefined
 *  for a sheet with no netlist. */
export function wiringOf(
  { tree }: Pick<Circuit, 'tree'>,
  solved: readonly string[],
): Wiring | undefined {
  const plan = tree.nodes;
  if (!plan) return undefined;
  const flat = flatCircuit(tree.levels.values());
  const { forms, at } = formsIn(plan);
  const channels = flat.devices.flatMap(({ name: device, line, on: { d, s } }) => {
    if (d === s || flowsEitherWay(line)) return [];
    const [high, low] = line.polarity === 'p' ? [s, d] : [d, s];
    return [{ device, high, low }];
  });
  const listed = (all: readonly ChannelNeighbour[]): ChannelNeighbour[] =>
    [...new Map(all.map((n) => [`${n.wire}|${n.device}`, n]))]
      .sort(([x], [y]) => cmp(x, y))
      .map(([, n]) => n);
  const wires = new Map<string, SolvedWire>();
  for (const q of solved) {
    const own = nodeOfName(q);
    const on = [...(at.get(canon(atomPoly(q))) ?? [])].sort(
      (x, y) => Number(y === own) - Number(x === own) || cmp(x, y),
    );
    if (!on.length) continue;
    const to = (from: 'high' | 'low', wire: 'high' | 'low'): ChannelNeighbour[] =>
      listed(
        channels.flatMap((c) =>
          on.includes(c[from]) && !on.includes(c[wire])
            ? [{ wire: c[wire], device: c.device }]
            : [],
        ),
      );
    wires.set(q, { wires: on, below: to('high', 'low'), above: to('low', 'high') });
  }
  const outer = [GROUND, ...flat.levels.map(({ wire }) => wire)];
  const carries = new Set([
    ...channels.flatMap(({ high, low }) => [high, low]),
    ...flat.elements.flatMap(({ from, to }) => [from, to]),
  ]);
  const drives = new Set(outer.filter((w) => w !== GROUND && carries.has(w)));
  return {
    ...{ wires, outer, drives, flat },
    forms: (w) => forms.get(w) ?? [],
    ends: flat.elements.flatMap(({ element: { kind, value }, from, to }) =>
      kind === 'V' && value !== 0 ? [from, to] : [],
    ),
  };
}

const cmp = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

/** A wire's name as a message quotes it. */
const wireName = (w: string): string => `node ${w}`;

/** The value of a linear form whose every atom `valueOf` can read, or undefined where it reads one
 *  it cannot (or the form is not linear). */
function linearValue(p: Poly, valueOf: (atom: string) => number | undefined): number | undefined {
  let sum = 0;
  for (const [m, c] of p) {
    if (m === '') {
      sum += c;
      continue;
    }
    const v = m.startsWith('[') ? undefined : valueOf(m);
    if (v === undefined || !Number.isFinite(v)) return undefined;
    sum += c * v;
  }
  return sum;
}

/** How far a solved node can be from below and to above, as far as each end is known. */
type Reach = readonly [number | undefined, number | undefined];

/** The node that bounds another one on one side, with its voltage, or why there is none. */
type Bound = NodeBound | { readonly why: string };
export type NodeBound = {
  readonly v: number;
  readonly wire: string;
  /** Whether a voltage source can take the node past it. */
  readonly isPassed?: true;
  /** For an input that no node around it holds on this side, the voltage where the tables end. */
  readonly past?: number;
  /** The designer states the end of the voltages of this input (supplies.ts). */
  readonly isStated?: true;
};

/** The voltage of a wire that the values of the params fix. */
function levelOf(
  wiring: Wiring,
  wire: string,
  valueOf: (atom: string) => number | undefined,
): number | undefined {
  for (const f of wiring.forms(wire)) {
    const v = linearValue(f, valueOf);
    if (v !== undefined) return v;
  }
  return undefined;
}

/** Whether nothing holds an input on one side, and nothing states an end of its limit there. */
const isOpen = (b: Bound): b is NodeBound & { readonly past: number } =>
  'v' in b && b.past !== undefined && !b.isStated;

/** Whether a node can have a voltage between the two that bound it. Between two nodes at one voltage, it has that
 *  voltage. One node alone bounds nothing. */
const hasRoom = (lo: NodeBound, hi: NodeBound): boolean =>
  lo.v < hi.v || (lo.v === hi.v && lo.wire !== hi.wire);

/** A wire-level param's reading of the wiring: its range between the wires around it, or why none
 *  was read. */
type WiringRead =
  | (NonNullable<SolveRange['wiring']> & { readonly beyond?: [number, number] })
  | {
      why: string;
      wires: readonly string[];
      /** The two nodes that limit it and leave it no room. */
      noRoom?: NoRoom;
    };

/**
 * The wiring range of each of `names` that is the level of a wire (wiringOf), read from the
 * wires around it: a neighbour held or fixed by the params' values (rule 1), or the outer
 * end of a solved neighbour's current reach, starting at `reach` and widened round by round as each
 * neighbour's own range is read (rule 2). Undefined for a name that is no wire's level.
 */
export function readWiringRanges(
  wiring: Wiring | undefined,
  names: readonly string[],
  reach0: ReadonlyMap<string, [number, number]>,
  valueOf: (atom: string) => number | undefined,
  unitOf: (name: string) => string | undefined,
  {
    once = false,
    inputs = new Set(),
    most = 0,
    typedOf = () => undefined,
  }: {
    /** Read each param's range once, from the others' ranges as given, with no widening rounds. */
    readonly once?: boolean;
    /** The nodes that are inputs (foundInputs), and the largest voltage of the tables. */
    readonly inputs?: ReadonlySet<string>;
    readonly most?: number;
    /** The values that the designer accepts for a param. */
    readonly typedOf?: (name: string) => SheetVar['range'];
  } = {},
): Map<string, WiringRead | undefined> {
  const fixed = (w: string): number | undefined =>
    wiring &&
    ((wiring.outer.includes(w) || wiring.ends.includes(w) ? valueOf(nodeId(w)) : undefined) ??
      levelOf(wiring, w, valueOf));
  const voltageOf = (w: string): number | undefined => (w === GROUND ? 0 : fixed(w));
  /** Whether a node is one of some nodes, or can follow one of them. */
  const followsOneOf = (nodes: readonly string[]): ((w: string) => boolean) => {
    const all = wiring && followersOf(wiring.flat, nodes, (w) => voltageOf(w) !== undefined);
    return (w) => !!all?.has(w);
  };
  const isPulledUp = followsOneOf(
    wiring ? pulledPast('up', wiring.flat, (e) => valueOf(componentId(e)), voltageOf) : [],
  );
  const isApart = followsOneOf(wiring?.ends ?? []);
  const limit = wiring && inputs.size ? supplyLimit(wiring.flat, voltageOf) : {};
  const known = [...(wiring?.outer ?? []), ...(wiring?.ends ?? [])].flatMap(
    (w) => voltageOf(w) ?? [],
  );
  /** Where the tables end for an input that no channel holds on this side. Nothing in the circuit stops it there. */
  const pastOf = (wire: string, side: 'below' | 'above'): number | undefined => {
    if (!inputs.has(wire) || holds(wire, side)) return undefined;
    return side === 'below' ? Math.min(...known) - most : Math.max(...known) + most;
  };
  const holds = (wire: string, side: 'below' | 'above'): boolean =>
    [...(wiring?.wires.values() ?? [])].some((x) => x.wires.includes(wire) && x[side].length > 0);
  /** The node that bounds one param on each side, or why none does, from the outer ends of the
   *  others' current ranges (rule 2). */
  const bounds = (name: string, sw: SolvedWire, reach: ReadonlyMap<string, Reach>) => {
    const bound = (side: 'below' | 'above'): Bound => {
      /** The voltage of a node, or the outer end of the range where it is another value to find. */
      const reaches = (wire: string): number | undefined => {
        const v = voltageOf(wire);
        if (v !== undefined) return v;
        const [q] =
          [...(wiring?.wires ?? [])].find(([q, x]) => q !== name && x.wires.includes(wire)) ?? [];
        return q === undefined ? undefined : reach.get(q)?.[side === 'below' ? 0 : 1];
      };
      const ns = sw[side];
      let best: { v: number; wire: string } | undefined;
      const isNearer = (v: number): boolean =>
        !best || (side === 'below' ? v > best.v : v < best.v);
      for (const n of ns) {
        const v = voltageOf(n.wire) ?? pastOf(n.wire, side) ?? reaches(n.wire);
        if (v !== undefined && isNearer(v)) best = { v, wire: n.wire };
      }
      const end = side === 'below' ? 'min' : 'max';
      const supply = sw.wires.some((w) => inputs.has(w)) ? limit[end] : undefined;
      if (supply && isNearer(supply.volts)) best = { v: supply.volts, wire: supply.supply! };
      /** The bound of an input that nothing in the circuit holds on this side: the end of its limit, if one is stated. */
      const statedAt = (b: NodeBound): NodeBound => {
        const past = sw.wires.map((w) => pastOf(w, side)).find((v) => v !== undefined);
        if (past === undefined) return b;
        const typed = typedOf(name)?.[end];
        if (typed !== undefined) return { v: typed, wire: '', past, isStated: true };
        return { ...b, past, ...(supply ? { isStated: true } : {}) };
      };
      if (best) return statedAt(best);
      // A source takes the node that it holds past every other one. Only a node with nothing but gates
      // on it lies between ground and the supply.
      const on = nodeOfName(name) === undefined && sw.wires.find((w) => wiring?.drives.has(w));
      if (on && !ns.length)
        return { why: `a source holds ${wireName(on)}, and nothing joins it to a node ${side} it` };
      const free = side === 'above' && sw.wires.find(isPulledUp);
      if (free)
        return { why: `a current source outside the circuit can pull ${wireName(free)} up` };
      const outer = [
        ...(wiring?.outer ?? []).map((wire) => ({ v: reaches(wire), wire })),
        ...(wiring?.ends ?? []).map((wire) => ({ v: fixed(wire), wire })),
      ].flatMap(({ v, wire }) => (v === undefined ? [] : [{ v, wire }]));
      if (outer.length) {
        const last = outer.reduce((a, b) => ((side === 'below' ? b.v < a.v : b.v > a.v) ? b : a));
        return statedAt({ ...last, ...(sw.wires.some(isApart) ? { isPassed: true } : {}) });
      }
      if (!ns.length) return { why: `no device's channel joins it to a node ${side} it` };
      const many = ns.length > 1;
      const list = ns.map((n) => `${n.wire} (through ${deviceName(n.device)})`);
      const named = `${list.length > 1 ? `${list.slice(0, -1).join(', ')} and ` : ''}${list[list.length - 1]}`;
      return {
        why:
          `the ${many ? 'nodes' : 'node'} ${side} it, ${named}, ` +
          `${many ? 'are set by devices and move' : 'is set by a device and moves'} with the ` +
          `operating point, so the walk places ${many ? 'them' : 'it'} only once the design is ` +
          `solved`,
      };
    };
    const [lo, hi] = [bound('below'), bound('above')];
    const isLimited = [lo, hi].some((b) => 'v' in b && b.isStated);
    /** Where one end of a limit is stated, the limit is open at the other one, and goes on as far as the tables. */
    const openAt = (b: Bound): Bound =>
      isLimited && isOpen(b) ? { v: b.past, wire: '', past: b.past } : b;
    return { lo: openAt(lo), hi: openAt(hi), isLimited };
  };
  /** One param's wiring range. */
  const read = (name: string, reach: ReadonlyMap<string, Reach>): WiringRead | undefined => {
    const sw = wiring?.wires.get(name);
    if (!sw) return undefined;
    const { lo, hi, isLimited } = bounds(name, sw, reach);
    if ('why' in lo || 'why' in hi)
      return {
        why: [lo, hi].flatMap((b) => ('why' in b ? [b.why] : [])).join('; '),
        wires: sw.wires,
      };
    const isInput = (lo.past ?? hi.past) !== undefined;
    const beyond: [number, number] = [lo.past ?? lo.v, hi.past ?? hi.v];
    const isEmpty = !hasRoom(lo, hi);
    if (isEmpty && !isInput)
      return {
        why:
          `${wireName(lo.wire)}, below it, is placed at ${quantityText(lo.v, unitOf(name))}, not ` +
          `below ${wireName(hi.wire)}, above it, at ${quantityText(hi.v, unitOf(name))}`,
        wires: sw.wires,
        // The end of a typed range is no voltage of the node there, so it says nothing of the current.
        ...([lo, hi].every(({ wire }) => voltageOf(wire) !== undefined)
          ? {
              noRoom: {
                devices: [
                  ...new Set(
                    [
                      ...sw.below.filter(({ wire }) => wire === lo.wire),
                      ...sw.above.filter(({ wire }) => wire === hi.wire),
                    ].map(({ device }) => device),
                  ),
                ].sort(cmp),
                below: lo,
                above: hi,
              },
            }
          : {}),
      };
    return {
      ...{ range: isEmpty ? beyond : [lo.v, hi.v], below: lo.wire, above: hi.wire },
      ...(lo.isPassed || hi.isPassed ? { isPassed: true } : {}),
      ...(isLimited && !isEmpty
        ? { limit: { ...(isOpen(lo) ? {} : { min: lo.v }), ...(isOpen(hi) ? {} : { max: hi.v }) } }
        : {}),
      ...(isInput ? { beyond } : {}),
    };
  };

  if (once) return new Map(names.map((n) => [n, read(n, reach0)]));
  // The rounds (rule 2): each param's reach is its author's range, widened to its wiring range. One end
  // can be known before the other, because each comes from the nodes on its own side.
  const reach = new Map<string, Reach>(reach0);
  let widened = true;
  // Each round carries a range end at least one solved neighbour further, so 2n + 2 rounds cover
  // every chain; the cap is a backstop, and a reading it cut short is not used (below).
  for (let round = 0; widened && round <= 2 * names.length + 2; round++) {
    widened = false;
    for (const n of names) {
      const sw = wiring?.wires.get(n);
      if (!sw) continue;
      const { lo, hi } = bounds(n, sw, reach);
      if ('v' in lo && 'v' in hi && !hasRoom(lo, hi)) continue;
      const [from, to] = reach.get(n) ?? [];
      const next: Reach = [
        'v' in lo ? Math.min(from ?? lo.v, lo.v) : from,
        'v' in hi ? Math.max(to ?? hi.v, hi.v) : to,
      ];
      if (next[0] !== from || next[1] !== to) {
        reach.set(n, next);
        widened = true;
      }
    }
  }
  const reads = new Map(names.map((n) => [n, read(n, reach)]));
  // A reading still widening when the rounds stopped could bound a wire by a neighbour's range
  // before it widened: none of it is used.
  if (widened)
    for (const n of names)
      if (reads.get(n))
        reads.set(n, {
          why: 'the ranges of the solved nodes around it did not stop widening, so none is read',
          wires: (wiring?.wires.get(n) as SolvedWire).wires,
        });
  return reads;
}

/**
 * The range that is read for each solved param of the tree, by its path. It is read once at the top of
 * the tree, where the whole netlist is. A param that is the voltage of a node gets the range that the
 * nodes around it permit, wherever in the tree it is declared. One that is the length or the gm/ID of a
 * device (openParams) gets the values that its tables hold. A voltage with no range of its own that no
 * node limits runs from
 * 0 V to the largest V_DS that a table of the circuit holds. `imposed` holds the params that the run sets,
 * by path. `valueOf` gives the value of a param or of a node at this point, by its unknown, where no search
 * is behind it.
 *
 * The range of a node runs from the highest of the nodes below it to the lowest of those above it.
 * Every bound is one that the node cannot cross wherever the design is asked about, so each neighbour
 * is placed only by what holds it there:
 *  1. a voltage that the wiring states through params that nothing solves: gnd, an imposed node, or a
 *     node one statement away from those. Its value at this point, also where an expression gives it;
 *  2. a node whose voltage is another solved param: the outer end of where that param can land, which
 *     is its own range, widened to the one that is read for it;
 *  3. otherwise it cannot be placed: a device sets its voltage, which moves with the operating point.
 * A side is bounded by the nodes on it that can be placed. One with none leaves no range to read from the
 * wiring, and so does a node placed below another placed above it. So does a node that a source can pull up
 * without a limit (pulledPast), because no node bounds it from above.
 *
 * Rule 2 reads a range that is still being read, so the ranges are read together (readWiringRanges).
 * Each end is one of finitely many numbers and the ranges only widen, so the rounds end.
 */
export function rangesOfTree(
  circuit: Circuit,
  imposed: Readonly<Record<string, number>>,
  valueOf: (id: string) => number | undefined,
): ReadonlyMap<string, FoundRange> {
  const sheet = circuit.top.at as LinedSheet;
  const params = paramsOfTree(circuit.top.at);
  const open = new Map(openParams(sheet, params).map((x) => [x.id, x]));
  const typed = new Map<string, string>();
  const reach = new Map<string, [number, number]>();
  const asked = params.filter(({ p, id, atom }) => {
    const solved = engineSolved(p) && !Object.hasOwn(imposed, id);
    if (!solved) typed.set(atom, `p:${id}`);
    else if (ranged(p)) reach.set(atom, [p.min, p.max]);
    return open.has(id) || (solved && ranged(p));
  });
  if (!asked.length) return new Map();
  const names = asked.map((x) => x.atom);
  const units = new Map(asked.map(({ p, atom }) => [atom, p.unit]));
  const wiring = wiringOf(circuit, names);
  const known = (atom: string): number | undefined => valueOf(typed.get(atom) ?? atom);
  const inputs = new Set(foundInputs(sheet).map(({ wire }) => wire));
  const most = Math.max(
    0,
    ...[...circuit.levels.values()].map(({ table }) => largestVoltageOf(table)),
  );
  const unitOf = (atom: string): string | undefined => units.get(atom);
  const typedOf = (atom: string): SheetVar['range'] => asked.find((x) => x.atom === atom)?.p.range;
  const reads = readWiringRanges(wiring, names, reach, known, unitOf, { inputs, most, typedOf });
  return new Map(
    asked.map(({ id, atom }): [string, FoundRange] => {
      const r = reads.get(atom);
      const wires = wiring?.wires.get(atom)?.wires;
      if (r && 'range' in r && wires) {
        const { beyond, ...read } = r;
        const past = beyond ? { beyond } : {};
        return [id, { from: 'wiring', wires, range: r.range, wiring: read, ...past }];
      }
      const none = r && 'why' in r ? r : undefined;
      const { sets } = open.get(id) ?? {};
      if (sets) return [id, valuesHeld(circuit, sets)];
      // A voltage that no node limits is a supply, for example, or a drop between two nodes.
      const isVoltage = open.has(id) && (!!wires || units.get(atom) === 'V');
      const across = isVoltage && !none?.noRoom ? voltagesHeld(circuit) : undefined;
      if (across) {
        const isInput = wires?.some((w) => inputs.has(w));
        return [id, { ...across, ...(isInput ? { beyond: [-most, most] } : {}) }];
      }
      if (none) {
        const { why, noRoom } = none;
        return [id, { why, wires, ...(noRoom ? { noRoom } : {}) }];
      }
      if (!open.has(id))
        return [
          id,
          { why: wiring ? 'it is not the voltage of any node' : 'the sheet names no wiring' },
        ];
      return [id, { why: "it is no voltage, and it sets no device's length or gm/ID" }];
    }),
  );
}

/** The lowest and the highest value of a quantity that a table holds. */
const endsIn = (
  table: DeviceTable | undefined,
  quantity: 'l' | 'gm_id' | 'vds',
): readonly [number, number] | undefined => {
  if (quantity === 'gm_id') return table && gmIdHeld(table);
  const v = table?.grid.axes.find((a) => a.name === quantity)?.values;
  return v && v.length > 1 ? [v[0], v[v.length - 1]] : undefined;
};

/** The largest voltage of a table, 0 without one. */
export const largestVoltageOf = (table: DeviceTable | undefined): number =>
  Math.max(
    0,
    ...(table?.grid.axes ?? []).flatMap(({ name, values }) =>
      name === 'l' ? [] : [values[0], values[values.length - 1]].map(Math.abs),
    ),
  );

/** The lengths or the gm/IDs that the tables of every one of some transistors hold. */
function valuesHeld(
  circuit: Circuit,
  { quantity, of }: NonNullable<OpenParam['sets']>,
): FoundRange {
  const what = quantity === 'l' ? 'length' : 'gm/ID';
  const held = of.flatMap(({ path }) => {
    const ends = endsIn(circuit.levels.get(path)?.table, quantity);
    return ends ? [ends] : [];
  });
  if (held.length < of.length)
    return { why: `a table it is read on holds no two values of ${what}, so it gives no range` };
  const lo = Math.max(...held.map(([x]) => x));
  const hi = Math.min(...held.map(([, x]) => x));
  if (!(lo < hi)) return { why: `the tables it is read on hold no ${what} in common` };
  return { range: [lo, hi], from: 'table', quantity };
}

/** From ground to the largest V_DS that a table of the circuit holds. */
function voltagesHeld(circuit: Circuit): Extract<FoundRange, { range: unknown }> | undefined {
  const ends = [...circuit.levels.values()].flatMap(({ table }) => endsIn(table, 'vds') ?? []);
  const hi = Math.max(0, ...ends.map(Math.abs));
  return hi > 0 ? { range: [0, hi], from: 'table', quantity: 'vds' } : undefined;
}

/** The words for what a search without a typed range ran over. */
const HELD = {
  l: 'the lengths its table holds',
  gm_id: 'the values of gm/ID its table holds',
  vds: 'the drain-source voltages the tables hold',
} as const;

/** How far beyond an end of its range a found value still counts as that end. */
const FOUND_AT_END = 1e-4;

/** The end of a typed range that a found value misses, if it misses one. A search ends beside its root, so a
 *  value at an end of the range is inside. `rounding` is what more the value can be off by. */
export function endMissed(
  { min = -Infinity, max = Infinity }: { readonly min?: number; readonly max?: number },
  x: number,
  rounding = 0,
): 'min' | 'max' | undefined {
  const slack = (end: number, other: number): number =>
    Math.max(rounding, FOUND_AT_END * Math.abs(end || (Number.isFinite(other) ? other : 0)));
  return x > max + slack(max, min) ? 'max' : x < min - slack(min, max) ? 'min' : undefined;
}

/**
 * The range that a search of the param `p` runs over, and where it came from. The range that its author
 * types is searched first, and then the one that is read for it. `what` is what a message calls the param.
 */
export function searchRangeOf(p: SheetVar, what: string, read: FoundRange | undefined): SolveRange {
  if (!read || !('beyond' in read)) return rangeWithEnds(withBothEnds(p, read), what, read);
  const { beyond: _beyond, ...first } = read;
  return rangeWithEnds(withBothEnds(p, first), what, first);
}

/** The param with a range of two ends where its author gives one: the range that is read has the other one.
 *  An end beyond all of that range leaves nothing to search, so the param stays as it is. */
function withBothEnds(p: SheetVar, read: FoundRange | undefined): SheetVar {
  if (ranged(p) || (p.min ?? p.max) === undefined || !read || !('range' in read)) return p;
  const [min, max] = [p.min ?? read.range[0], p.max ?? read.range[1]];
  return min < max ? { ...p, min, max } : p;
}

function rangeWithEnds(p: SheetVar, what: string, read: FoundRange | undefined): SolveRange {
  const param = p.name;
  const span = ([lo, hi]: readonly [number, number]): string => rangeText(lo, hi, p.unit);
  const on = (read?.wires ?? []).map(wireName).join(' and ');
  const found = read && 'range' in read ? read : undefined;
  const between =
    found?.wiring &&
    span(found.range) +
      (found.wiring.below && found.wiring.above
        ? ` between ${wireName(found.wiring.below)} below and ${wireName(found.wiring.above)} above`
        : '');
  if (!ranged(p) && found)
    return {
      ...found,
      param,
      note:
        `${what}: it states no range, and is searched ` +
        (between
          ? `in the range ${on} can take, ${between}`
          : `over ${HELD[found.quantity ?? 'l']}, ${span(found.range)}`),
    };
  const author: [number, number] = [p.min as number, p.max as number];
  const own = { param, range: author, from: 'author' as const, author };
  const first = `${what} is searched in the author's range`;
  if (!read) return { ...own, note: first };
  if (found?.from === 'table') {
    const whole = `${HELD[found.quantity ?? 'l']}, ${span(found.range)}`;
    const isApart = author[1] <= found.range[0] || author[0] >= found.range[1];
    return isApart
      ? { ...found, param, note: `${what}: its range ${span(author)} lies outside ${whole}` }
      : { ...own, ...found, note: `${first} ${span(author)}, and then over ${whole}` };
  }
  const wires = read.wires ? { wires: read.wires } : {};
  if ('why' in read) {
    const { why } = read;
    const none = on && `no range is read from the wiring for ${on} — `;
    return { ...own, ...wires, why, note: `${first} ${span(author)}: ${none}${why}` };
  }
  if (span(read.range) === span(author))
    return { ...own, ...read, note: `${first} ${span(author)}` };
  return {
    ...own,
    ...read,
    note:
      `${first} ${span(author)}, then — where that holds no root the circuit allows — in the range ` +
      `${on} can take, ${between}`,
  };
}
