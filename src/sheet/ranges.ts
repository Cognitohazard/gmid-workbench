// The range that a search runs over, where the netlist gives one. A param that is the voltage of a node
// is searched between the nodes that transistors join it to, because no circuit puts the node beyond
// them. Only nodes that the sheet holds or states bound it: a voltage that a transistor sets moves with
// the operating point. A param that is a length is searched over the lengths of its table. Pure; zero
// DOM.

import type { Circuit } from './circuit';
import {
  GROUND,
  deviceName,
  engineSolved,
  ranged,
  regionRequirement,
  type SheetVar,
  type SolveRange,
} from './types';
import { REF, flatCircuit } from './flat';
import { add, atomPoly, canon, type Poly } from './linear';
import { formsOf, givenPlace } from './forms';
import { solvedRelation, type LinedSheet } from './lines';
import { quantityText, rangeText } from './quantity';
import { relationsOf, type Level } from './structure';
import { openRanges, paramsOfTree, spelled } from './validate';
import { loopsOf, rowOf, type NodePlan } from './plan';
import { sizeTransistor } from './transistor';

/** A range read for a param: the physical one that its wiring gives a node, or the table's for a
 *  length — or why none could be read. */
export type FoundRange =
  | (Pick<SolveRange, 'range' | 'wires' | 'wiring' | 'first'> & { from: 'wiring' | 'table' })
  | { why: string; wires?: string[] };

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
  /** Each node that a `hold` keeps at a value in a corner check, with that value. */
  readonly held: ReadonlyMap<string, number>;
  /** For a sheet from a file, which gives no range for a node: ground and the nodes that sources hold.
   *  They bound a node on a side where nothing nearer does. */
  readonly outer: readonly string[];
  /** The channel of each transistor, from its higher node to its lower one. */
  readonly channels: readonly Channel[];
}

interface Channel {
  readonly device: string;
  readonly at: Level;
  readonly high: string;
  readonly low: string;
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
    [...plan.givers].flatMap(([w, { root, form }]): [string, readonly Poly[]][] =>
      root === REF || w === REF
        ? [[w, [form, ...[...zeros.values()].flatMap((z) => [add(form, z), add(form, z, -1)])]]]
        : [],
    ),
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
  const isOpen = tree.isFromFile;
  const { forms, at } = formsIn(plan);
  const channels = flat.devices.flatMap(({ name: device, at, line, wires }) =>
    wires.flatMap(({ d, s }) => {
      if (d === s) return [];
      const [high, low] = line.polarity === 'p' ? [s, d] : [d, s];
      return [{ device, at, high, low }];
    }),
  );
  const listed = (all: readonly ChannelNeighbour[]): ChannelNeighbour[] =>
    [...new Map(all.map((n) => [`${n.wire}|${n.device}`, n]))]
      .sort(([x], [y]) => cmp(x, y))
      .map(([, n]) => n);
  const wires = new Map<string, SolvedWire>();
  for (const q of solved) {
    const on = [...(at.get(canon(atomPoly(q))) ?? [])].sort(cmp);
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
  const held = new Map<string, number>();
  for (const { sheet, wire, expr } of flat.levels) {
    if (typeof expr !== 'string' || held.has(wire)) continue;
    const gate = sheet.at.params
      .map(solvedRelation)
      .find((r) => r?.field === 'hold' && spelled(r.lhs) === spelled(expr));
    const v = Number(gate?.rhs ?? NaN);
    if (Number.isFinite(v)) held.set(wire, v);
  }
  const outer = isOpen ? [GROUND, ...flat.levels.map(({ wire }) => wire)] : [];
  return { wires, forms: (w) => forms.get(w) ?? [], held, outer, channels };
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
type Bound = { readonly v: number; readonly wire: string } | { readonly why: string };

/** The voltage of a wire that the values of the params fix, or that a corner check holds. */
function levelOf(
  wiring: Wiring,
  wire: string,
  valueOf: (atom: string) => number | undefined,
): number | undefined {
  for (const f of wiring.forms(wire)) {
    const v = linearValue(f, valueOf);
    if (v !== undefined) return v;
  }
  return wiring.held.get(wire);
}

/** A wire-level param's reading of the wiring: its range between the wires around it, or why none
 *  was read. */
type WiringRead =
  | { range: [number, number]; below: string; above: string }
  | { why: string; wires: readonly string[] };

/**
 * The wiring range of each of `names` that is the level of a wire (wiringOf), read from the
 * wires around it: a neighbour held or fixed by the params' values (rules 1 and 2), or the outer
 * end of a solved neighbour's current reach, starting at `reach` and widened round by round as each
 * neighbour's own range is read (rule 3). Undefined for a name that is no wire's level.
 */
export function readWiringRanges(
  wiring: Wiring | undefined,
  names: readonly string[],
  reach0: ReadonlyMap<string, [number, number]>,
  valueOf: (atom: string) => number | undefined,
  unitOf: (name: string) => string | undefined,
  /** Read each param's range once, from the others' ranges as given, with no widening rounds. */
  once = false,
): Map<string, WiringRead | undefined> {
  const fixed = (w: string): number | undefined => wiring && levelOf(wiring, w, valueOf);
  /** The node that bounds one param on each side, or why none does, from the outer ends of the
   *  others' current ranges (rule 3). */
  const bounds = (name: string, sw: SolvedWire, reach: ReadonlyMap<string, Reach>) => {
    const bound = (side: 'below' | 'above'): Bound => {
      const ns = sw[side];
      let best: { v: number; wire: string } | undefined;
      const isNearer = (v: number): boolean =>
        !best || (side === 'below' ? v > best.v : v < best.v);
      for (const n of ns) {
        let v = fixed(n.wire);
        if (v === undefined)
          for (const [q, other] of wiring?.wires ?? [])
            if (q !== name && other.wires.includes(n.wire)) {
              v = reach.get(q)?.[side === 'below' ? 0 : 1];
            }
        if (v !== undefined && isNearer(v)) best = { v, wire: n.wire };
      }
      if (best) return best;
      const outer = (wiring?.outer ?? []).flatMap((wire) => {
        const v = wire === GROUND ? 0 : fixed(wire);
        return v === undefined ? [] : [{ v, wire }];
      });
      if (outer.length)
        return outer.reduce((a, b) => ((side === 'below' ? b.v < a.v : b.v > a.v) ? b : a));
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
    return { lo: bound('below'), hi: bound('above') };
  };
  /** One param's wiring range. */
  const read = (name: string, reach: ReadonlyMap<string, Reach>): WiringRead | undefined => {
    const sw = wiring?.wires.get(name);
    if (!sw) return undefined;
    const { lo, hi } = bounds(name, sw, reach);
    if ('why' in lo || 'why' in hi)
      return {
        why: [lo, hi].flatMap((b) => ('why' in b ? [b.why] : [])).join('; '),
        wires: sw.wires,
      };
    if (!(lo.v < hi.v))
      return {
        why:
          `${wireName(lo.wire)}, below it, is placed at ${quantityText(lo.v, unitOf(name))}, not ` +
          `below ${wireName(hi.wire)}, above it, at ${quantityText(hi.v, unitOf(name))}`,
        wires: sw.wires,
      };
    return { range: [lo.v, hi.v], below: lo.wire, above: hi.wire };
  };

  if (once) return new Map(names.map((n) => [n, read(n, reach0)]));
  // The rounds (rule 3): each param's reach is its author's range, widened to its wiring range. One end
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
      if ('v' in lo && 'v' in hi && !(lo.v < hi.v)) continue;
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
 * The part of a node's range where each transistor between it and the nodes with a known voltage is in
 * saturation: from below, the known voltage and the saturation voltage of each transistor on the way,
 * and the same from above. Undefined where no voltage is left.
 */
function saturatedPart(
  wiring: Wiring,
  wires: readonly string[],
  valueOf: (atom: string) => number | undefined,
  saturation: (channel: Channel) => number,
): [number, number] | undefined {
  const end = (wire: string, side: 'low' | 'high', passed: readonly string[]): number[] => {
    const known = wire === GROUND ? 0 : levelOf(wiring, wire, valueOf);
    if (known !== undefined) return [known];
    const sign = side === 'low' ? 1 : -1;
    const from = side === 'low' ? 'high' : 'low';
    return wiring.channels.flatMap((c) =>
      c[from] === wire && !passed.includes(c[side])
        ? end(c[side], side, [...passed, wire]).map((v) => v + sign * saturation(c))
        : [],
    );
  };
  const lo = Math.max(...wires.flatMap((w) => end(w, 'low', [])));
  const hi = Math.min(...wires.flatMap((w) => end(w, 'high', [])));
  return Number.isFinite(lo) && Number.isFinite(hi) && lo < hi ? [lo, hi] : undefined;
}

/**
 * The saturation voltage of a transistor before its circuit is calculated, or zero where nothing says it.
 * The table gives it at the gm/ID that the line types, or at that of the transistor whose width the line
 * takes. The drain-source voltage is in the middle of the table.
 */
function saturationOf(
  { tree, levels }: Circuit,
  typed: (quantity: string, at: Level) => number | undefined,
): (channel: Channel) => number {
  const relations = relationsOf(tree.graph);
  const inversionOf = (at: Level, passed = 0): number | undefined => {
    if (at.line?.states.gm_id) return typed('gm_id', at);
    const width = relations
      .get(`d:${at.path}W`)
      ?.reads.find((id) => /^d:.+[.]W$/.test(id) && id !== `d:${at.path}W`);
    const from = width && tree.levels.get(width.slice('d:'.length, -1));
    return from && passed < levels.size ? inversionOf(from, passed + 1) : undefined;
  };
  const known = new Map<string, number>();
  const read = ({ at }: Channel): number => {
    const { line, table } = levels.get(at.path) ?? {};
    if (!line || !table || regionRequirement(line)?.region !== 'saturation') return 0;
    const drain = table.grid.axes.find((a) => a.name === 'vds')?.values ?? [0];
    const states = new Map([
      ['L', typed('L', at)],
      ['gm_id', inversionOf(at)],
      ['id', 1e-6],
      ['vds', (drain[0] + drain[drain.length - 1]) / 2],
    ]);
    if ([...states.values()].some((v) => v === undefined)) return 0;
    const { quantities } = sizeTransistor(line, { table, states, stated: (q) => states.get(q) });
    return Math.abs(quantities?.vdsat ?? 0);
  };
  return (channel) => {
    const { path } = channel.at;
    if (!known.has(path)) known.set(path, read(channel));
    return known.get(path)!;
  };
}

/**
 * The range that is read for each solved param of the tree, by its path, and for each held one that
 * states no range. It is read once at the top of the tree, where the whole netlist is. A param that is
 * the voltage of a node gets the range that the nodes around it permit, wherever in the tree it is
 * declared. A param with no range of its own (openRanges) that is the length of a device gets the
 * lengths that its tables hold. `imposed` holds the params that the run sets, by path.
 *
 * The range of a node runs from the highest of the nodes below it to the lowest of those above it.
 * Every bound is one that the node cannot cross wherever the design is asked about, so each neighbour
 * is placed only by what holds it there:
 *  1. a voltage that the wiring states through params that nothing solves: gnd, an imposed node, or a
 *     node one statement away from those. Its value at this point;
 *  2. a gate held at a hold's value in a corner check (`"vbn": "V_a + casc_n__vgs"`, the hold's
 *     design constraint `held`): that value, which the run holds it at;
 *  3. a node whose voltage is another solved param: the outer end of where that param can land, which
 *     is its own range, widened to the one that is read for it;
 *  4. otherwise it cannot be placed: a device sets its voltage, which moves with the operating point.
 * A side is bounded by the nodes on it that can be placed. One with none leaves no range to read, and
 * so does a node placed below another placed above it.
 *
 * Rule 3 reads a range that is still being read, so the ranges are read together (readWiringRanges).
 * Each end is one of finitely many numbers and the ranges only widen, so the rounds end.
 */
export function rangesOfTree(
  circuit: Circuit,
  imposed: Readonly<Record<string, number>> = {},
): ReadonlyMap<string, FoundRange> {
  const sheet = circuit.top.at as LinedSheet;
  const params = paramsOfTree(sheet);
  const open = new Map(openRanges(sheet, params).map((x) => [x.id, x]));
  const values = new Map<string, number>();
  const reach = new Map<string, [number, number]>();
  const asked = params.filter(({ p, id, atom }) => {
    const solved = engineSolved(p) && !Object.hasOwn(imposed, id);
    if (!solved) values.set(atom, imposed[id] ?? p.value);
    else if (ranged(p)) reach.set(atom, [p.min, p.max]);
    return open.has(id) || (solved && ranged(p));
  });
  if (!asked.length) return new Map();
  const names = asked.map((x) => x.atom);
  const units = new Map(asked.map(({ p, atom }) => [atom, p.unit]));
  const wiring = wiringOf(circuit, names);
  const valueOf = (atom: string): number | undefined => values.get(atom);
  const sym = formsOf(circuit.tree);
  const saturation = sheet.fromFile
    ? saturationOf(circuit, (q, at) => {
        const typed = at.line?.states[q]?.written;
        const form = typed && sym.srcIn(typed, at, givenPlace(at, q), false);
        return form ? linearValue(form, valueOf) : undefined;
      })
    : undefined;
  const reads = readWiringRanges(wiring, names, reach, valueOf, (a) => units.get(a));
  return new Map(
    asked.map(({ id, atom }): [string, FoundRange] => {
      const r = reads.get(atom);
      const wires = wiring?.wires.get(atom)?.wires;
      if (r && 'range' in r && wires) {
        const first = saturation && saturatedPart(wiring!, wires, valueOf, saturation);
        const part = first && { first };
        return [id, { from: 'wiring', wires, range: r.range, wiring: r, ...part }];
      }
      if (r && 'why' in r) return [id, { why: r.why, wires }];
      const lengths = open.get(id)?.lengths;
      if (lengths) return [id, lengthsHeld(circuit, lengths)];
      if (!open.has(id))
        return [
          id,
          { why: wiring ? 'it is not the voltage of any node' : 'the sheet names no wiring' },
        ];
      return [id, { why: "it is not the voltage of any node, and it sets no device's length" }];
    }),
  );
}

/** The lengths that the tables of every one of some devices hold. */
function lengthsHeld(circuit: Circuit, devices: readonly Level[]): FoundRange {
  const axes = devices.map(
    ({ path }) => circuit.levels.get(path)?.table?.grid.axes.find((a) => a.name === 'l')?.values,
  );
  if (axes.some((v) => !v || v.length < 2))
    return {
      why: 'a table it is read on holds one length or none, so it gives no range of lengths',
    };
  const ends = axes as ArrayLike<number>[];
  const lo = Math.max(...ends.map((v) => v[0]));
  const hi = Math.min(...ends.map((v) => v[v.length - 1]));
  if (!(lo < hi)) return { why: 'the tables it is read on hold no length in common' };
  return { range: [lo, hi], from: 'table' };
}

/**
 * The range that a search of the param `p` runs over, and where it came from. The range that its author
 * types is searched first, and then, at the top of the tree, the one that is read for it. A search in
 * a block keeps to the range of its author. One whose author's range lies wholly outside the wiring's
 * is not searched (refuseOutside), and its note says why. `what` is what a message calls the param.
 */
export function searchRangeOf(
  p: SheetVar,
  what: string,
  read: FoundRange | undefined,
  top: boolean,
): SolveRange {
  const param = p.name;
  const span = ([lo, hi]: readonly [number, number]): string => rangeText(lo, hi, p.unit);
  const on = (read?.wires ?? []).map(wireName).join(' and ');
  const found = read && 'range' in read ? read : undefined;
  const between =
    found?.wiring &&
    `${span(found.range)} between ${wireName(found.wiring.below)} below and ` +
      `${wireName(found.wiring.above)} above`;
  if (!ranged(p) && found)
    return {
      ...found,
      param,
      note:
        `${what}: it states no range, and is searched ` +
        (between
          ? `in the range ${on} can take, ${between}`
          : `over the lengths its table holds, ${span(found.range)}: from the shortest, the ` +
            `process's own minimum, to the longest the table reaches`),
    };
  const author: [number, number] = [p.min as number, p.max as number];
  const own = { param, range: author, from: 'author' as const, author };
  const first = `${what} is searched in the author's range`;
  if (!top || !read) return { ...own, note: first };
  const wires = read.wires ? { wires: read.wires } : {};
  if ('why' in read) {
    const { why } = read;
    const none = on && `no range is read from the wiring for ${on} — `;
    return { ...own, ...wires, why, note: `${first} ${span(author)}: ${none}${why}` };
  }
  const { range, wiring } = read;
  if (author[1] < range[0] || author[0] > range[1])
    return {
      ...own,
      ...wires,
      wiring,
      note:
        `${what}: its range ${span(author)} lies outside the range ${on} can take, ${between} — the ` +
        `circuit cannot put the node at any voltage that range allows. Move min/max inside the ` +
        `wiring's range`,
    };
  return {
    ...own,
    ...read,
    note:
      `${first} ${span(author)}, then — where that holds no root the circuit allows — in the range ` +
      `${on} can take, ${between}`,
  };
}
