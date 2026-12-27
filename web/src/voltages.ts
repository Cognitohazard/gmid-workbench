// The branches of a circuit as the view Voltages shows them: each part between the voltages of its two
// nodes, and which branches stand side by side.
//
// It is data in volts, so a test reads it without a browser. `voltageplaces.ts` gives it places on the
// screen.

import {
  circuitToDraw,
  nodeVoltageName,
  type Circuit,
  type CurrentPath,
  type DrawnPart,
} from '@gmid/mostab-core';
import { noValueWords } from './filerows';
import { nodeName } from './labels';
import type { CircuitVoltages, FileValues, Saturation } from './filevalues';

/** From the first to the last slot that something covers. A slot has the width of one branch. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

/** Parts under one another. */
export interface Branch extends Span {
  /** In the direction of the current, from the upper to the lower end. */
  readonly parts: readonly (DrawnPart & Span)[];
}

/** A node of a branch that can't stand beside the branch that it joins. */
export interface Link extends Span {
  readonly node: string;
}

export interface Branches {
  readonly branches: readonly Branch[];
  /** Whether the branch of each slot only sets gate voltages. Those slots come last. */
  readonly slots: readonly { readonly isBias: boolean }[];
  readonly links: readonly Link[];
  /** The supplies and the grounds. */
  readonly rails: ReadonlySet<string>;
  /** The parts that stand in no branch, because nothing says which way current passes them. */
  readonly unplaced: readonly string[];
}

const last = <T>(xs: readonly T[]): T => xs[xs.length - 1];
const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

/** A branch while the slots are given out. */
interface Placing {
  readonly parts: (DrawnPart & { from: number; to: number })[];
  readonly between: readonly Placing[];
  readonly isBias: boolean;
  /** Where the canvas has it. */
  readonly x: number;
}

/**
 * The branches in the order of the canvas, those that only set gate voltages last. `xOf` gives the place
 * that a part has there. Two branches that share a part stand side by side, where a branch has at most two
 * such neighbours. The shared part then stands across both.
 */
export function branchesOf(circuit: Circuit, xOf: (part: string) => number | undefined): Branches {
  // A current for a mirror comes in at a diode-connected transistor. With its source among the parts, the
  // port would look like an output, and the branch would not count as bias.
  const isMirrorInput = (port: string): boolean =>
    circuit.parts.some((p) => p.kind === 'I' && 'between' in p && p.between.includes(port)) &&
    circuit.parts.some((p) => 'g' in p && p.g === port && p.d === port);
  const ports = circuit.ports.filter((port) => !isMirrorInput(port));
  const { columns, bridges, boxes, supplies, grounds } = circuitToDraw({ ...circuit, ports });
  const rails = new Set([...supplies, ...grounds]);
  const placing = placingOf(columns, bridges, xOf);
  /** The branches of their own slots that a branch stands over or under, or itself. */
  const slotsUnder = (b: Placing): Placing[] =>
    b.between.length ? b.between.flatMap(slotsUnder) : [b];

  const joins = joinsOf(placing, rails);
  const chains = chainsOf(placing.filter((b) => !b.between.length));
  for (const { between } of placing)
    [...between]
      .sort((a, b) => a.x - b.x)
      .forEach((b, i, all) => i > 0 && chains.join(slotsUnder(all[i - 1]), slotsUnder(b)));
  for (const { branch, into } of joins) chains.join(slotsUnder(branch), slotsUnder(into));
  const order = chains.inOrder();
  const slotOf = new Map(order.map((b, i) => [b, i]));

  const links: Link[] = [];
  const link = (node: string, a: number, b: number): void =>
    void links.push({ node, from: Math.min(a, b), to: Math.max(a, b) });
  for (const b of placing) {
    const slots = [...new Set(slotsUnder(b).map((s) => slotOf.get(s)!))].sort((x, y) => x - y);
    const [first, ...apart] = runsIn(slots);
    for (const p of b.parts) [p.from, p.to] = [first[0], last(first)];
    const node = b.between.some((s) => last(s.parts).lower === b.parts[0].upper)
      ? b.parts[0].upper
      : last(b.parts).lower;
    for (const run of apart) link(node, last(first), run[0]);
  }
  for (const { branch, into, node, starts } of joins) {
    const own = starts ? branch.parts[0] : last(branch.parts);
    const at = into.parts.findIndex((p) => (starts ? p.lower : p.upper) === node);
    // The parts on this side of the node carry the current of both branches.
    const shared = starts ? into.parts.slice(0, at + 1) : into.parts.slice(at);
    const { from, to } = into.parts[at];
    if (own.from !== to + 1 && own.to !== from - 1) {
      if (own.from > to) link(node, to, own.from);
      else if (own.to < from) link(node, own.to, from);
      continue;
    }
    for (const p of shared) [p.from, p.to] = [Math.min(p.from, own.from), Math.max(p.to, own.to)];
  }
  return {
    branches: placing.map(({ parts }) => ({
      parts,
      from: Math.min(...parts.map((p) => p.from)),
      to: Math.max(...parts.map((p) => p.to)),
    })),
    slots: order.map(({ isBias }) => ({ isBias })),
    links,
    rails,
    unplaced: boxes.map(({ name }) => name),
  };
}

/** The columns of the drawing without the parts that carry no direct current. */
function placingOf(
  columns: ReturnType<typeof circuitToDraw>['columns'],
  bridges: ReturnType<typeof circuitToDraw>['bridges'],
  xOf: (part: string) => number | undefined,
): Placing[] {
  const placing = new Map<(typeof columns)[number], Placing>();
  const isIdle = (p: DrawnPart): boolean => p.kind === 'C' || p.upper === p.lower;
  /** A test bench holds a node with a voltage source, which is no branch of the circuit. */
  const isBranch = (parts: readonly DrawnPart[]): boolean =>
    parts.length > 0 && !parts.some(isIdle) && !parts.every((p) => p.kind === 'V');
  const place = (parts: readonly DrawnPart[], between: Placing[], isBias: boolean): Placing => {
    const xs = parts.flatMap(({ name }) => xOf(name) ?? []);
    return {
      parts: parts.map((p) => ({ ...p, from: 0, to: 0 })),
      between: between.length > 1 ? between : [],
      isBias,
      x: xs.length ? mean(xs) : Infinity,
    };
  };
  const visit = (c: (typeof columns)[number]): Placing | undefined => {
    if (!isBranch(c.parts)) return undefined;
    let own = placing.get(c);
    if (!own)
      placing.set(
        c,
        (own = place(
          c.parts,
          c.between.flatMap((b) => visit(b) ?? []),
          c.bias,
        )),
      );
    return own;
  };
  for (const c of columns) visit(c);
  return [...placing.values(), ...bridges.filter(isBranch).map((parts) => place(parts, [], false))];
}

/** A branch that starts or ends at a node inside another one, as at the folding node of a folded cascode. */
interface Join {
  readonly branch: Placing;
  readonly into: Placing;
  readonly node: string;
  /** Whether the branch starts there. */
  readonly starts: boolean;
}

function joinsOf(placing: readonly Placing[], rails: ReadonlySet<string>): Join[] {
  const isAround = (outer: Placing, b: Placing): boolean =>
    outer.between.some((s) => s === b || isAround(s, b));
  return placing.flatMap((branch) =>
    [true, false].flatMap((starts): Join[] => {
      const node = starts ? branch.parts[0].upper : last(branch.parts).lower;
      if (rails.has(node)) return [];
      const others = placing.filter((b) => b !== branch);
      // A branch that stands in the middle of others has its place already.
      if (others.some((b) => (isAround(b, branch) || isAround(branch, b)) && touches(b, node)))
        return [];
      const into = others.find((b) => b.parts.some((p) => (starts ? p.lower : p.upper) === node));
      return into ? [{ branch, into, node, starts }] : [];
    }),
  );
}
const touches = ({ parts }: Placing, node: string): boolean =>
  parts.some((p) => p.upper === node || p.lower === node);

/** Rows of branches that stand side by side. */
function chainsOf(branches: readonly Placing[]) {
  let chains = branches.map((b) => [b]);
  const chainOf = (b: Placing): Placing[] => chains.find((c) => c.includes(b))!;
  return {
    /** Puts one of `a` beside one of `b`, where each still has a free side. */
    join(a: readonly Placing[], b: readonly Placing[]): void {
      const isEnd = (x: Placing): boolean => [chainOf(x)[0], last(chainOf(x))].includes(x);
      for (const x of a.filter(isEnd))
        for (const y of b.filter(isEnd)) {
          const [left, right] = [chainOf(x), chainOf(y)];
          if (left === right) return;
          const both = [
            ...(last(left) === x ? left : left.toReversed()),
            ...(right[0] === y ? right : right.toReversed()),
          ];
          chains = [...chains.filter((c) => c !== left && c !== right), both];
          return;
        }
    },
    /** Every branch from the left to the right, as close to the order of the canvas as the rows allow. */
    inOrder(): Placing[] {
      const turned = chains.map((c) => {
        const back = c.toReversed();
        const less = swapsIn(back) - swapsIn(c);
        return less < 0 || (less === 0 && back[0].x < c[0].x) ? back : c;
      });
      const isBias = (c: Placing[]): boolean => c.every((b) => b.isBias);
      const place = (c: Placing[]): number => mean(c.map((b) => b.x));
      return turned
        .sort((a, b) => Number(isBias(a)) - Number(isBias(b)) || (place(a) < place(b) ? -1 : 1))
        .flat();
    },
  };
}
/** How many pairs stand the other way round than on the canvas. */
const swapsIn = (c: readonly Placing[]): number =>
  c.reduce((n, a, i) => n + c.slice(i + 1).filter((b) => b.x < a.x).length, 0);

/** Numbers in order, as runs without a gap, the longest first. */
function runsIn(slots: readonly number[]): number[][] {
  const runs: number[][] = [];
  for (const s of slots)
    if (runs.length && last(last(runs)) === s - 1) last(runs).push(s);
    else runs.push([s]);
  return runs.sort((a, b) => b.length - a.length);
}

// ---------------------------------------------------------------------------------------------
// The boxes in volts
// ---------------------------------------------------------------------------------------------

interface AnyBox extends Span {
  /** The voltage at the end where the current enters, and at the other end [V]. The second one is the
   *  higher one where the voltage across the part is negative. An end that is not known is infinite. */
  readonly upper: number;
  readonly lower: number;
}

export interface TransistorBox extends AnyBox {
  readonly kind: 'transistor';
  readonly name: string;
  /** Whether its source is at the upper end, as in a p-channel transistor. */
  readonly isSourceUp: boolean;
  /** Between which nodes its current flows, where that is against the drawing. */
  readonly flows?: CurrentPath;
  /** Absent where the calculation has no size for it. */
  readonly saturation?: Saturation;
}
export interface DiodeBox extends AnyBox {
  readonly kind: 'diode';
  readonly name: string;
  /** What it is for, such as "diode, gate bias of M5". */
  readonly words: string;
}
export interface SourceBox extends AnyBox {
  readonly kind: 'source';
  readonly name: string;
  /** The size of its current [A]. */
  readonly current?: number;
}
export interface PlainBox extends AnyBox {
  readonly kind: 'plain';
  readonly name: string;
}
/** Parts in series between two voltages, with a node in it whose voltage is not known. */
export interface UnknownBox extends AnyBox {
  readonly kind: 'unknown';
  readonly names: readonly string[];
  readonly nodes: readonly string[];
}
export type VoltageBox = TransistorBox | DiodeBox | SourceBox | PlainBox | UnknownBox;

export interface NodeLabel {
  readonly node: string;
  readonly volts: number;
  readonly slot: number;
}

export interface VoltagePicture {
  readonly slots: Branches['slots'];
  /** One branch after the other, and each from its upper to its lower end. A part that several branches
   *  share is in the first one. */
  readonly boxes: readonly VoltageBox[];
  readonly labels: readonly NodeLabel[];
  readonly links: readonly (Link & { readonly volts: number })[];
  /** The lowest and the highest voltage that is known [V]. The two are equal where only ground is. */
  readonly low: number;
  readonly high: number;
}

/** The voltages at the upper and the lower edge of a box. */
export const top = (b: VoltageBox): number => Math.max(b.upper, b.lower);
export const bottom = (b: VoltageBox): number => Math.min(b.upper, b.lower);

/** Whether a MOS transistor has its gate on its drain. */
const isDiode = (p: DrawnPart): boolean =>
  (p.kind === 'n' && p.gate === p.upper) || (p.kind === 'p' && p.gate === p.lower);

/** The most transistors that the words of a diode name. */
const MOST_NAMES = 2;

/** What a diode-connected transistor is for, read from the connections. */
function diodeWords(p: DrawnPart, column: readonly DrawnPart[], all: readonly DrawnPart[]): string {
  const gates = all.filter((q) => q.name !== p.name && q.gate === p.gate).map((q) => q.name);
  if (gates.length) {
    const more = gates.length - MOST_NAMES;
    const names = more > 1 ? gates.slice(0, MOST_NAMES) : gates;
    return `diode, gate bias of ${names.join(', ')}${more > 1 ? ` and ${more} more` : ''}`;
  }
  const at = column.findIndex((q) => q.name === p.name);
  const next = column[p.kind === 'n' ? at - 1 : at + 1];
  return next && isDiode(next)
    ? `diode, in series ${p.kind === 'n' ? 'under' : 'over'} ${next.name}`
    : 'diode';
}

/** The boxes of the branches at the voltages of a design. Every number is one that `values` gives. */
export function pictureOf(at: Branches, values: CircuitVoltages): VoltagePicture {
  const { branches, slots, links, rails } = at;
  const all = branches.flatMap((b) => b.parts);
  const nodes = [...new Set(all.flatMap((p) => [p.upper, p.lower]))];
  const volts = new Map(
    nodes.flatMap((w) => {
      const v = values.voltageOf(w);
      return v === undefined ? [] : [[w, v] as const];
    }),
  );
  // Ground is on the scale too, also where no branch ends there.
  const [low, high] = [Math.min(0, ...volts.values()), Math.max(0, ...volts.values())];

  const boxOf = (p: DrawnPart & Span, column: readonly DrawnPart[]): VoltageBox => {
    const { name, from, to } = p;
    const span = { name, from, to, upper: volts.get(p.upper)!, lower: volts.get(p.lower)! };
    if (p.kind === 'I') return { ...span, kind: 'source', current: values.currentOf(name) };
    if (p.kind !== 'n' && p.kind !== 'p') return { ...span, kind: 'plain' };
    if (isDiode(p)) return { ...span, kind: 'diode', words: diodeWords(p, column, all) };
    const saturation = values.saturationOf(name);
    const flows = saturation?.isAgainst && { from: p.lower, to: p.upper };
    return {
      ...span,
      ...(flows ? { flows, upper: span.lower, lower: span.upper } : {}),
      kind: 'transistor',
      isSourceUp: p.kind === 'p',
      ...(saturation ? { saturation } : {}),
    };
  };

  /** The parts that follow from `node` into the other branches, up to the next voltage that is known. */
  const beyond = (own: Branch, node: string, isDown: boolean): (DrawnPart & Span)[] => {
    const out: (DrawnPart & Span)[] = [];
    const seen = new Set<string>();
    for (let w = node; !volts.has(w) && !seen.has(w);) {
      seen.add(w);
      const next = branches
        .filter((b) => b !== own)
        .flatMap((b) => b.parts)
        .find((p) => (isDown ? p.upper : p.lower) === w);
      if (!next) break;
      out[isDown ? 'push' : 'unshift'](next);
      w = isDown ? next.lower : next.upper;
    }
    return out;
  };

  const drawn = new Set<string>();
  const boxes: VoltageBox[] = [];
  /** A branch in its own slot comes first, because it takes the unknown parts of a shared branch along. */
  const inOrder = [...branches].sort((a, b) => a.from - b.from || a.to - b.to);
  const isShared = (b: Branch): boolean => b.parts.every((p) => p.from !== p.to);
  for (const b of [...inOrder.filter((x) => !isShared(x)), ...inOrder.filter(isShared)]) {
    for (let i = 0; i < b.parts.length; i++) {
      const first = b.parts[i];
      let end = i;
      while (!volts.has(b.parts[end].lower) && end + 1 < b.parts.length) end++;
      const run = b.parts.slice(i, end + 1);
      i = end;
      const isKnown = [first.upper, last(run).lower].every((w) => volts.has(w));
      if (isKnown && run.length === 1) {
        boxes.push(boxOf(first, b.parts));
        continue;
      }
      if (run.every((p) => drawn.has(p.name))) continue;
      const whole = [...beyond(b, first.upper, false), ...run, ...beyond(b, last(run).lower, true)];
      for (const p of whole) drawn.add(p.name);
      boxes.push({
        kind: 'unknown',
        from: Math.max(...run.map((p) => p.from)),
        to: Math.min(...run.map((p) => p.to)),
        names: whole.map((p) => p.name),
        nodes: [...new Set(whole.flatMap((p) => [p.upper, p.lower]))].filter((w) => !volts.has(w)),
        upper: volts.get(whole[0].upper) ?? Infinity,
        lower: volts.get(last(whole).lower) ?? -Infinity,
      });
    }
  }

  // The ends of the scale say the voltage of a rail, unless there are several.
  const needsName = (w: string): boolean => !rails.has(w) || ![low, high].includes(volts.get(w)!);
  const labels = nodes
    .filter((w) => volts.has(w) && needsName(w))
    .map((node): NodeLabel => {
      /** The branch that passes the node, else the first one that ends there. */
      const passes = (b: Branch): boolean =>
        b.parts.some((p) => p.upper === node) && b.parts.some((p) => p.lower === node);
      const own = [...inOrder].sort((a, b) => Number(passes(b)) - Number(passes(a)));
      const parts = own.flatMap((b) => b.parts).filter((p) => p.lower === node || p.upper === node);
      const one = parts.find((p) => p.lower === node) ?? parts[0];
      // Under a part across several branches, the name stands where the branch goes on.
      return { node, volts: volts.get(node)!, slot: Math.max(one.from, parts[0].from) };
    });
  return {
    slots,
    boxes: boxes.sort((a, b) => a.from - b.from || top(b) - top(a) || bottom(b) - bottom(a)),
    labels,
    links: links.flatMap((l) => {
      const v = volts.get(l.node);
      return v === undefined ? [] : [{ ...l, volts: v }];
    }),
    low,
    high,
  };
}

/** Why nodes have no voltage, such as "V(tail): waits for V(inn)". Those with one reason stand together. */
export function reasonsOf(
  nodes: readonly string[],
  { valueFor }: Pick<FileValues, 'valueFor'>,
): string[] {
  const byReason = new Map<string, string[]>();
  for (const node of nodes) {
    const why = noValueWords(valueFor(nodeVoltageName(node)));
    byReason.set(why, [...(byReason.get(why) ?? []), nodeVoltageName(nodeName(node))]);
  }
  return [...byReason].map(([why, names]) => `${names.join(', ')}: ${why}`);
}
