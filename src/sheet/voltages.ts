// What gives each node of a circuit its voltage. A netlist and the voltages that a sheet writes are
// statements about pairs of nodes: a source holds a node, a transistor's V_DS puts its drain above its
// source. One statement gives each node its voltage, in the order that a designer uses: a source, a
// node voltage that the sheet names, the V_GS of a sized transistor above a source that is known, and
// then any other voltage that the sheet types for a transistor. V_DS, V_SB and V_GS of each transistor
// are then differences of node voltages. A statement that gives no node is left over, and the check of
// the wiring compares it with the two nodes.
//
// The choice reads what depends on what and no values, so it is made once for each structure. A
// statement that needs the node itself gives it only where no other statement can. The graph then has a
// loop, which its check reports. Pure; zero DOM.

import { REF, prefixAt, type FlatCircuit, type FlatDevice } from './flat';
import { axisPoly, givenPlace, sourceOf, type Forms } from './forms';
import { add, atomPoly, factorsOf, scale, type Poly } from './linear';
import type { Level } from './structure';
import { GROUND, PROVIDE_SEP } from './types';

/** The canonical order of the kinds of statement: the reference first. */
export const STATEMENT_KINDS = { ground: 0, placement: 1, element: 2, anchor: 3 } as const;

/** The terminal pairs of a transistor that a sheet states a voltage of. */
export type TerminalPair = 'gs' | 'ds' | 'bs';

/** The signs that turn the voltages of a transistor, as its table states them, into differences above
 *  its source: `m` for the gate and the drain, `k` for the body. `axis` is the direction of its vgs
 *  axis. */
export interface TerminalSigns {
  readonly m: 1 | -1;
  readonly k: 1 | -1;
  readonly axis: 1 | -1 | undefined;
}

/** One statement: V(a) - V(b) is `sign` times what it says. */
export interface VoltageStatement {
  readonly a: string;
  readonly b: string;
  readonly sign: 1 | -1;
  /** The expression that says it, and where the sheet writes it. Without one, the statement is the
   *  V_GS that the sizing gives a transistor (`gate`), or zero. */
  readonly expr?: {
    readonly src: string;
    readonly at: Level;
    readonly post: boolean;
    readonly place: string;
  };
  /** The level of the transistor whose V_GS the sizing gives. */
  readonly gate?: Level;
  /** V(a) - V(b), as a form. */
  readonly form: Poly;
  readonly kind: number;
  /** The path of the sheet that declares it. */
  readonly inst: string;
  /** What parts it from the other statements of the sheet about the two nodes. */
  readonly tie: string;
  readonly label: string;
  /** For a transistor's voltage: whose, which, and the direction of its table's vgs axis. */
  readonly terminal?: {
    readonly device: string;
    readonly path: string;
    readonly pair: TerminalPair;
    readonly axis: TerminalSigns['axis'];
  };
}

const cmp = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

/** The two nodes of a statement in the order of their names. */
const pairOf = ({ a, b }: VoltageStatement): [string, string] => (cmp(a, b) <= 0 ? [a, b] : [b, a]);

/** An order of statements that does not follow the order of the file. */
export function byStatement(x: VoltageStatement, y: VoltageStatement): number {
  const [xa, xb] = pairOf(x);
  const [ya, yb] = pairOf(y);
  return cmp(xa, ya) || cmp(xb, yb) || x.kind - y.kind || cmp(x.inst, y.inst) || cmp(x.tie, y.tie);
}

/** What a statement says, as a form that `sym` reads: V(a) - V(b). */
export function formOf(
  { expr, gate, sign, terminal }: Omit<VoltageStatement, 'form'>,
  sym: Forms,
): Poly {
  if (gate) return scale(atomPoly(`${prefixAt(gate)}vgs`), sign);
  if (!expr) return new Map();
  const { src, at, place } = expr;
  const said = terminal
    ? axisPoly(sym, terminal.axis, sourceOf(src, at, place))
    : sym.srcIn(src, at, place);
  return scale(said, sign);
}

/** Every statement about the voltages of a flat circuit. `signsAt` gives the signs of a transistor,
 *  or undefined for one that relates no nodes. */
export function statementsOf(
  flat: FlatCircuit,
  sym: Forms,
  ids: Map<string, string>,
  signsAt: (dev: FlatDevice) => TerminalSigns | undefined,
): VoltageStatement[] {
  const out: VoltageStatement[] = [];
  const say = (s: Omit<VoltageStatement, 'form'>): void => {
    out.push({ ...s, form: formOf(s, sym) });
  };
  for (const dev of flat.devices) {
    const { line, at, name } = dev;
    const { states } = line;
    const signs = signsAt(dev);
    if (!signs) continue;
    const { m, k, axis } = signs;
    ids.set(`${prefixAt(at)}vgs`, `d:${at.path}vgs`);
    // The drain of a transistor connected as a diode is at the voltage of its gate.
    const drain = line.diode === true ? 'vgs' : 'vds';
    dev.wires.forEach((n, i) => {
      const tag = dev.wires.length > 1 ? `[${i}]` : '';
      const state = (a: string, pair: TerminalPair, key: string, sign: 1 | -1): void => {
        const src = states[key]?.written;
        say({
          a,
          b: n.s,
          sign,
          ...(src !== undefined
            ? { expr: { src, at, post: false, place: givenPlace(at, key) } }
            : key === 'vgs'
              ? { gate: at }
              : {}),
          kind: STATEMENT_KINDS.placement,
          inst: dev.inst,
          tie: `${name}#${String(i).padStart(4, '0')}:${pair}`,
          label: `${name}${tag}.${pair}`,
          terminal: { device: name, path: at.path, pair, axis },
        });
      };
      state(n.g, 'gs', 'vgs', m);
      state(n.d, 'ds', drain, m);
      state(n.b, 'bs', 'vsb', k);
    });
  }
  const source = (
    a: string,
    b: string,
    src: unknown,
    sheet: FlatCircuit['sheets'][number],
    rest: Pick<VoltageStatement, 'kind' | 'tie' | 'label'>,
  ): void => {
    const at = sheet.at;
    const text = typeof src === 'number' ? String(src) : src;
    if (typeof text !== 'string') return;
    const place = `${rest.kind === STATEMENT_KINDS.anchor ? 'level' : 'element'} ${at.path}${rest.tie}`;
    const expr = { src: text, at, post: true, place };
    say({ a, b, sign: 1, expr, inst: sheet.inst, ...rest });
  };
  const where = (inst: string, x: string): string => (inst ? `${inst}.${x}` : x);
  for (const { sheet, written, wire, expr } of flat.levels)
    source(wire, REF, expr, sheet, {
      kind: STATEMENT_KINDS.anchor,
      tie: written,
      label: where(sheet.inst, `levels.${written}`),
    });
  for (const { sheet, element, from, to, idle } of flat.elements) {
    const { name, kind, value } = element;
    if (kind !== 'V' && !idle) continue;
    source(from, to, kind === 'V' ? value : 0, sheet, {
      kind: STATEMENT_KINDS.element,
      tie: String(name),
      label: where(sheet.inst, String(name)),
    });
  }
  const placed = flat.devices.flatMap(({ wires }) => wires.flatMap((n) => Object.values(n)));
  if (placed.includes(GROUND) || out.some((s) => s.a === GROUND || s.b === GROUND))
    say({
      a: GROUND,
      b: REF,
      sign: 1,
      kind: STATEMENT_KINDS.ground,
      inst: '',
      tie: '',
      label: GROUND,
    });
  return out;
}

/** An expression with the unknown that each of its names stands for. */
export interface Written {
  readonly expr: string;
  /** The level that the other names of the expression are read at. */
  readonly at: string;
  readonly binds: Readonly<Record<string, string>>;
  readonly scalars?: Readonly<Record<string, { level: string; name: string }>>;
  readonly unplaced?: readonly string[];
}

/** What gives one node its voltage. */
export interface NodeGiver extends Written {
  readonly wire: string;
  /** The statement that gives it, from the voltage of `from`. A node of a part of the circuit with no
   *  ground and no source can have neither: it is the reference of that part. */
  readonly by?: VoltageStatement;
  readonly from?: string;
  /** The node that its voltage is measured from: REF, or the reference of its part. */
  readonly root: string;
  /** Its voltage, as a form. */
  readonly form: Poly;
}

/** What gives each node its voltage, and what is left over. */
export interface NodePlan {
  readonly givers: ReadonlyMap<string, NodeGiver>;
  /** The statements of the sheet that give no node, in the order of byStatement. */
  readonly left: readonly VoltageStatement[];
  /** The unknown that each plain term of a form stands for. */
  readonly ids: ReadonlyMap<string, string>;
}

/** The unknown that stands for the voltage of a node. */
export const nodeId = (wire: string): string => `n:${wire}`;

/** The name that an expression reads an unknown by: a quantity of a block as its parent reads it, and
 *  the voltage of a node as V_ and its name. `taken` holds the names that stand for something else. */
export function nameFor(id: string, taken: { has(name: string): boolean }): string {
  const own = id.slice(2);
  let name = id.startsWith('n:')
    ? `V_${own.replace(/\W/g, '_')}`
    : own.split('.').join(PROVIDE_SEP);
  while (taken.has(name)) name += '_';
  return name;
}

/** A voltage as an expression over the plain terms of its form, or undefined where a term
 *  is not plain. A term that cancels is then not read. */
export function plainVoltage(form: Poly, ids: ReadonlyMap<string, string>): Written | undefined {
  const names = new Map<string, string>();
  const binds: Record<string, string> = {};
  const terms: { readonly text: string; readonly c: number }[] = [];
  for (const [key, c] of [...form].sort(([x], [y]) => cmp(x, y))) {
    const product: string[] = [];
    for (const f of factorsOf(key)) {
      const id = ids.get(f);
      if (id === undefined) return undefined;
      let name = names.get(id);
      if (name === undefined) {
        names.set(id, (name = nameFor(id, new Set(names.values()))));
        binds[name] = id;
      }
      product.push(name);
    }
    const k = Math.abs(c);
    terms.push({ text: [...(k === 1 && product.length ? [] : [k]), ...product].join('*'), c });
  }
  // What is added comes first, so that a difference reads as a designer writes it.
  const [plus, minus] = [terms.filter(({ c }) => c > 0), terms.filter(({ c }) => c <= 0)];
  const sum = plus.map(({ text }) => text).join(' + ');
  const less = minus.map(({ text }) => `- ${text}`).join(' ');
  return { expr: [sum, less].filter(Boolean).join(' ') || '0', at: '', binds };
}

/** What a statement says, as an expression: V(a) - V(b), without its sign. */
export function saidBy(
  { expr, gate }: VoltageStatement,
  read: (src: string, at: Level, post: boolean) => Written,
): Written {
  if (expr) return read(expr.src, expr.at, expr.post);
  return gate
    ? { expr: 'vgs', at: '', binds: { vgs: `d:${gate.path}vgs` } }
    : { expr: '0', at: '', binds: {} };
}

/** Whether `x` comes before `y` at the first place where they differ. */
const earlier = (x: readonly number[], y: readonly number[]): boolean => {
  const i = x.findIndex((v, k) => v !== y[k]);
  return i >= 0 && x[i] < y[i];
};

/** Whether the sheet does not make a statement: a body at the voltage of its source, where it states
 *  no V_SB. It can give a node, and nothing compares it with the nodes. */
const assumed = ({ expr, gate, kind }: VoltageStatement): boolean =>
  !expr && !gate && kind === STATEMENT_KINDS.placement;

/** How early a statement is used to give a node. */
const RANK = { ground: 0, source: 1, named: 2, sized: 3, typed: 4, assumed: 5 } as const;

/**
 * Chooses what gives each node its voltage. `known` holds the unknowns that have a value so far, and
 * works out what follows when a node is added. A statement can give a node when it has the other
 * one of its two nodes and all that it reads is known.
 */
export function chooseGivers(
  statements: readonly VoltageStatement[],
  ids: ReadonlyMap<string, string>,
  read: (src: string, at: Level, post: boolean) => Written,
  known: { has(id: string): boolean; add(id: string): void },
): NodePlan {
  const all = [...statements].sort(byStatement);
  const givers = new Map<string, NodeGiver>();
  const used = new Set<VoltageStatement>();
  const held = new Set(all.flatMap((s) => (s.kind === STATEMENT_KINDS.anchor ? [s.a] : [])));
  const at = (w: string): Pick<NodeGiver, 'form' | 'root'> | undefined =>
    w === REF ? { form: new Map(), root: REF } : givers.get(w);

  interface Choice {
    readonly giver: NodeGiver;
    readonly by: VoltageStatement;
    /** Its rank, how many quantities it reads, and how many statements lead to the node. */
    readonly order: readonly number[];
  }
  const choices = new Map<VoltageStatement, Choice>();
  const joints: VoltageStatement[] = [];
  /** What gives one node of a statement from the other one, `from`. */
  const giverOf = (s: VoltageStatement, from: string): NodeGiver => {
    const base = at(from) as Pick<NodeGiver, 'form' | 'root'>;
    const [wire, k] = from === s.a ? [s.b, -1] : [s.a, 1];
    const form = add(base.form, s.form, k);
    const rest = { wire, by: s, from, root: base.root, form };
    const plain = plainVoltage(form, ids);
    if (plain) return { ...plain, ...rest };
    const said = saidBy(s, read);
    const plus = k * s.sign === 1;
    const taken = new Set([...Object.keys(said.binds), ...Object.keys(said.scalars ?? {})]);
    const other = from === REF ? '' : nameFor(nodeId(from), taken);
    const own = plus ? said.expr : `-(${said.expr})`;
    return {
      ...said,
      expr: other ? `${other} ${plus ? '+' : '-'} (${said.expr})` : own,
      binds: { ...said.binds, ...(other && { [other]: nodeId(from) }) },
      ...rest,
    };
  };
  /** The node that a statement can give now, or undefined. */
  const choiceOf = (s: VoltageStatement): Choice | undefined => {
    const [pa, pb] = [at(s.a), at(s.b)];
    if (!pa === !pb || (s.gate && pa)) return undefined;
    let choice = choices.get(s);
    if (choice) return choice;
    const giver = giverOf(s, pa ? s.a : s.b);
    const reads = Object.values(giver.binds);
    const named = giver.expr === reads[0]?.slice(2) && reads[0].startsWith('p:');
    const rank =
      s.kind === STATEMENT_KINDS.ground
        ? RANK.ground
        : s.kind !== STATEMENT_KINDS.placement
          ? RANK.source
          : named
            ? RANK.named
            : s.gate && s.terminal?.pair === 'gs'
              ? RANK.sized
              : assumed(s)
                ? RANK.assumed
                : RANK.typed;
    const order = [rank, reads.length, giversAbove(givers, giver.from as string).length];
    choices.set(s, (choice = { giver, by: s, order }));
    return choice;
  };
  const place = (giver: NodeGiver): void => {
    if (giver.by) used.add(giver.by);
    givers.set(giver.wire, giver);
    known.add(nodeId(giver.wire));
  };
  /** The first of the choices in the order that they are used. */
  const first = (cs: readonly Choice[]): Choice | undefined =>
    cs.reduce<Choice | undefined>(
      (best, c) => (best && !earlier(c.order, best.order) ? best : c),
      undefined,
    );

  const wires = [...new Set(all.flatMap((s) => [s.a, s.b]))].filter((w) => w !== REF).sort(cmp);
  for (;;) {
    const open = all.flatMap((s) => (used.has(s) ? [] : (choiceOf(s) ?? [])));
    const ready = open.filter(
      ({ giver, by }) =>
        !giver.unplaced?.length &&
        (by.kind === STATEMENT_KINDS.anchor || !held.has(giver.wire)) &&
        Object.values(giver.binds).every((id) => known.has(id)),
    );
    const next = first(ready);
    if (next) {
      place(next.giver);
      continue;
    }
    const without = wires.filter((w) => !givers.has(w));
    if (!without.length) break;
    // What is left either waits on itself, which the check of the graph reports as a loop, or
    // belongs to a part of the circuit that no source holds.
    const forced = first(open);
    if (forced) {
      place(forced.giver);
      continue;
    }
    // The V_GS of a sized transistor can be all that joins a part to the rest. Its source is then
    // the reference of the part until the nodes that its V_DS and V_SB lie between are given.
    const joint = all.find((s) => s.gate && at(s.a) && !at(s.b));
    if (joint) joints.push(joint);
    const gates = new Set(all.flatMap((s) => (s.gate ? [s.a] : [])));
    const wire = joint?.b ?? without.find((w) => !gates.has(w)) ?? without[0];
    place({ wire, expr: '0', at: '', binds: {}, root: wire, form: new Map() });
  }
  for (const s of joints) {
    used.add(s);
    const source = giverOf(s, s.a);
    for (const [wire, g] of givers) {
      if (g.root !== s.b) continue;
      const form = add(source.form, g.form);
      const { root } = source;
      givers.set(
        wire,
        wire === s.b ? source : { ...g, ...plainVoltage(form, ids), wire, root, form },
      );
    }
  }
  return { givers, left: all.filter((s) => !used.has(s) && !assumed(s)), ids };
}

/** What gives a node its voltage, and then what gives each node on the way up to the first one. */
function giversAbove(givers: NodePlan['givers'], wire: string): NodeGiver[] {
  const out: NodeGiver[] = [];
  for (let g = givers.get(wire); g?.by; g = givers.get(g.from as string)) out.push(g);
  return out;
}

/** A statement that is left over, with the statements that give its two nodes: together they make a
 *  loop. Each of `around` counts with its sign in V(a) - V(b), where `a` and `b` are the nodes of
 *  `by`. */
export interface VoltageLoop {
  readonly by: VoltageStatement;
  readonly around: ReadonlyMap<VoltageStatement, 1 | -1>;
}

/** The loop that each statement left over makes. One between two parts of the circuit that no other
 *  statement joins makes none. */
export function loopsOf({ givers, left }: NodePlan): VoltageLoop[] {
  return left.flatMap((by) => {
    if (givers.get(by.a)?.root !== givers.get(by.b)?.root && by.b !== REF) return [];
    const [x, y] = [giversAbove(givers, by.a), giversAbove(givers, by.b)];
    const around = new Map<VoltageStatement, 1 | -1>();
    for (const [own, other, k] of [
      [x, y, 1],
      [y, x, -1],
    ] as const)
      for (const g of own)
        if (g.by && !other.includes(g)) around.set(g.by, (g.wire === g.by.a ? k : -k) as 1 | -1);
    return [{ by, around }];
  });
}

/** What a loop says is zero, as a form: nothing where its statements repeat each other. */
export function rowOf(
  { by, around }: VoltageLoop,
  form: (s: VoltageStatement) => Poly = (s) => s.form,
): Poly {
  let row = scale(form(by), -1);
  for (const [s, k] of around) row = add(row, form(s), k);
  // What rounding left of a cancellation is not a term.
  for (const [m, c] of row) if (Math.abs(c) < ZERO) row.delete(m);
  return row;
}

const ZERO = 1e-12;
