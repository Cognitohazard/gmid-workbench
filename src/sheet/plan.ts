// What gives each node of a circuit its voltage, and each branch its current. The netlist, Kirchhoff's
// current law and what the sheet writes are statements about these values. One statement gives each
// value, in the order that a designer uses: the voltage of a source, then Kirchhoff's current law and
// Ohm's law, a node voltage that the sheet names, the V_GS of a sized transistor above a source that is
// known, a typed current, a current that the sheet copies from another one, and at last any other
// voltage that the sheet types for a transistor. The currents come first, so a resistor in series with
// a transistor has its voltage drop. A statement that gives nothing is left over, and the check of the
// wiring compares it with the calculated circuit.
//
// The choice reads what depends on what and no values, so it is made once for each structure. A
// statement that needs the value itself gives it only where no other statement can. The graph then has
// a loop, which its check reports. Pure; zero DOM.

import { FlowSystem, type CurrentStatement, type Row, type SizedLine } from './currents';
import { REF } from './flat';
import type { Forms } from './forms';
import { add, atomPoly, factorsOf, mul, scale, type Poly } from './linear';
import { productOf, type Product } from './products';
import type { Level } from './structure';
import {
  STATEMENT_KINDS,
  byStatement,
  nameFor,
  namer,
  nodeId,
  plainVoltage,
  saidBy,
  zeroOf,
  type VoltageStatement,
  type Written,
} from './voltages';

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

/** A statement of the sheet about a voltage or a current. */
export type Statement = VoltageStatement | CurrentStatement;

/** Whether a statement is about a voltage. */
export const isVoltage = (s: Statement): s is VoltageStatement => 'kind' in s;

/** What gives each node its voltage and each branch its current, and what is left over. */
export interface NodePlan {
  readonly givers: ReadonlyMap<string, NodeGiver>;
  /** What gives each current that a line states, the current of each resistor, and each current density
   *  that other ones give, by its unknown. */
  readonly currents: ReadonlyMap<string, Written>;
  /** What gives each share that the currents say (Share), by its unknown. */
  readonly shares: ReadonlyMap<string, Written>;
  /** The statements of the sheet that give nothing: those about voltages in the order of byStatement,
   *  then those about currents. */
  readonly left: readonly Statement[];
  /** The unknown that each plain term of a form stands for. */
  readonly ids: ReadonlyMap<string, string>;
}

/** A value that a sheet searches for, so that a sum of currents is zero, and that a typed current reads.
 *  An example is the error of a mirror, `m1__id == mpm__id`, in the current `mpd__id*(1 + mir_err)`. The
 *  sum can be zero whatever the value is, because Kirchhoff's current law gives the currents. The value
 *  then follows from the typed current. */
export interface Share {
  /** The value, by its unknown and by its term in a form. */
  readonly id: string;
  readonly term: string;
}

/** What the statements of a circuit are chosen from. */
export interface Stated {
  readonly voltages: readonly VoltageStatement[];
  readonly currents: readonly CurrentStatement[];
  /** The current and the width of each transistor. */
  readonly lines: readonly SizedLine[];
  /** The values to be read from the currents. None of them is known, and the sum of each is one of
   *  `laws`. */
  readonly shares: readonly Share[];
  /** Kirchhoff's current law (currentLaws). */
  readonly laws: readonly Poly[];
  /** The unknown that each plain term of a form stands for. */
  readonly ids: ReadonlyMap<string, string>;
  /** The current of each current source as a form, by its unknown. */
  readonly amounts: ReadonlyMap<string, Poly>;
  readonly sym: Forms;
}

const cmp = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

/** Whether `x` comes before `y` at the first place where they differ. */
const earlier = (x: readonly number[], y: readonly number[]): boolean => {
  const i = x.findIndex((v, k) => v !== y[k]);
  return i >= 0 && x[i] < y[i];
};

/** Whether the sheet does not make a statement: a body at the voltage of its source, where it states
 *  no V_SB. It can give a node, and nothing compares it with the nodes. */
const assumed = ({ expr, gate, kind }: VoltageStatement): boolean =>
  !expr && !gate && kind === STATEMENT_KINDS.placement;

/** How early a statement is used. */
const RANK = {
  ground: 0,
  source: 1,
  law: 2,
  named: 3,
  sized: 4,
  share: 5,
  current: 6,
  copied: 7,
  typed: 8,
  assumed: 9,
} as const;

/** A value that a statement can give. */
interface Choice {
  readonly how: Written;
  /** Its rank, how many quantities it reads, and how many statements lead to a node. */
  readonly order: readonly number[];
  readonly use: () => void;
}

/**
 * Chooses what gives each node its voltage and each branch its current. `known` holds the unknowns that
 * have a value so far, and works out what follows when one is added. A statement can give a value when
 * all that it reads is known. For a voltage between two nodes, this includes the other node.
 *
 * The result is undefined where the currents don't give each of `shares`.
 */
export function chooseGivers(
  { voltages, currents, lines, shares, laws, ids, amounts: fixed, sym }: Stated,
  read: (src: string, at: Level, post: boolean) => Written,
  known: { has(id: string): boolean; add(id: string): void },
): NodePlan | undefined {
  const all = [...voltages].sort(byStatement);
  const givers = new Map<string, NodeGiver>();
  const branches = new Map<string, Written>();
  const used = new Set<Statement>();
  const held = new Set(all.flatMap((s) => (s.kind === STATEMENT_KINDS.anchor ? [s.a] : [])));
  const at = (w: string): Pick<NodeGiver, 'form' | 'root'> | undefined =>
    w === REF ? { form: new Map(), root: REF } : givers.get(w);
  const isRead = (how: Written): boolean => Object.values(how.binds).every((id) => known.has(id));
  const has = (how: Written): boolean => !how.unplaced?.length && isRead(how);

  // The currents ----------------------------------------------------------------------------------

  const terms = new Map([...ids].map(([term, id]) => [id, term]));
  const amounts = new Map(fixed);
  /** A current as a form: what gives it, or itself. */
  const amountOf = (id: string): Poly => amounts.get(id) ?? atomPoly(terms.get(id) ?? id);
  const typed = [...currents]
    .sort((x, y) => cmp(x.id, y.id))
    .map((s) => {
      const { src, at } = s.expr;
      const how = read(src, at, false);
      return { s, how, order: [has(how) ? RANK.current : RANK.copied, reads(how)] };
    });
  const resistors = all.filter((s) => s.through !== undefined);
  const asked = new Set([...typed.map(({ s }) => s.id), ...resistors.map((s) => s.through!)]);
  const flows = new FlowSystem(laws, lines, ids);
  /** What Kirchhoff's current law and ratios of current densities say about each current that they give. */
  const said = new Map<string, Row>();
  const product = (p: Product): Written => {
    const { binds, nameOf } = namer();
    return { expr: flows.sums.write(p, nameOf), at: '', binds };
  };
  const give = (id: string, how: Written): void => {
    branches.set(id, how);
    known.add(id);
  };
  const carry = (id: string, how: Written, form: Poly): void => {
    amounts.set(id, form);
    give(id, how);
  };
  const currentChoices = (): Choice[] => [
    ...resistors.flatMap((s): Choice[] => {
      const [id, x, y] = [s.through!, at(s.a), at(s.b)];
      if (branches.has(id) || !x || !y) return [];
      const apart = x.root === y.root ? add(x.form, y.form, -1) : undefined;
      const how = currentIn(s, apart);
      const use = (): void => {
        used.add(s);
        carry(id, how, atomPoly(terms.get(id)!));
      };
      // Two nodes that the sheet puts at one voltage leave out the voltage drop, so they give no current.
      return [{ how, order: [apart?.size === 0 ? RANK.assumed : RANK.ground], use }];
    }),
    ...[...flows.sumsFrom(known)].flatMap(([id, sum]): Choice[] => {
      if (!asked.has(id) || branches.has(id)) return [];
      // The sum is written over what gives its currents, so it has a number also where a transistor that
      // carries one of them is outside its table.
      const form = [...sum].reduce<Poly>((f, [by, c]) => add(f, amountOf(by), c), new Map());
      const plain = new Map([...sum].map(([by, c]) => [terms.get(by)!, c]));
      const full = plainVoltage(form, ids);
      // What gives one of its currents can read the current itself, which makes a loop of the two.
      const isLoop = !!full && Object.values(full.binds).includes(id);
      const how = full && !isLoop ? full : (plainVoltage(plain, ids) as Written);
      const use = (): void => {
        said.set(id, new Map([...sum].map(([by, c]) => [by, productOf([], c)])));
        carry(id, how, isLoop ? plain : form);
      };
      return [{ how, order: [RANK.law, sum.size], use }];
    }),
    ...typed.flatMap(({ s, how, order }): Choice[] => {
      if (branches.has(s.id)) return [];
      const { src, at, place } = s.expr;
      const use = (): void => {
        used.add(s);
        carry(s.id, how, sym.srcIn(src, at, place, false));
      };
      return [{ how, order, use }];
    }),
  ];
  /** The current of a resistor from its two nodes. `apart` is their difference as a form. */
  const currentIn = (s: VoltageStatement, apart: Poly | undefined): Written => {
    const { src, at, post } = s.expr!;
    const ohms = read(src, at, post);
    const taken = new Set([...Object.keys(ohms.binds), ...Object.keys(ohms.scalars ?? {})]);
    let volts = apart && plainVoltage(apart, ids, taken);
    if (!volts) {
      const binds: Record<string, string> = {};
      for (const w of [s.a, s.b]) binds[nameFor(nodeId(w), taken)] = nodeId(w);
      volts = { expr: Object.keys(binds).join(' - '), at: '', binds };
    }
    return {
      ...ohms,
      expr: `(${volts.expr})/(${ohms.expr})`,
      binds: { ...ohms.binds, ...volts.binds },
    };
  };

  /** The transistors that wait for their current density. */
  const waiting = (): SizedLine[] => lines.filter((l) => l.isPlaced && !known.has(l.density));
  /** What the currents and the widths give together from what is known now: each current that is asked
   *  for, and each current density that a current and a width place. */
  const shareChoices = (): Choice[] => {
    if (!waiting().length && ![...asked].some((id) => !branches.has(id))) return [];
    const { currents: found, densities } = flows.given(known, amounts, said);
    return [...found, ...densities].flatMap(([id, row]): Choice[] => {
      if (branches.has(id) || !(asked.has(id) || densities.has(id))) return [];
      const how = product(flows.valueOf(row));
      const use = (): void => {
        if (densities.has(id)) return give(id, how);
        said.set(id, row);
        carry(id, how, atomPoly(terms.get(id)!));
      };
      return [{ how, order: [RANK.share, reads(how)], use }];
    });
  };
  /** Gives each transistor whose current and width are known its current density: from the current
   *  densities of others where it can be, and else as the ratio of the two, which its sizing reads. */
  const placeSized = (): void => {
    const now = waiting().filter(({ id, W }) => known.has(id) && known.has(W));
    if (!now.length) return;
    const { densities } = flows.given(known, amounts, said);
    for (const { density } of now) {
      const row = densities.get(density);
      if (row) give(density, product(flows.valueOf(row)));
      else known.add(density);
    }
  };

  // The voltages ----------------------------------------------------------------------------------

  const choices = new Map<VoltageStatement, Choice & { readonly giver: NodeGiver }>();
  /** The parameters that a node is at already, by their unknowns. Where a line puts a second node at one
   *  of them, there is usually a resistor between the two, and the line leaves out its voltage drop. */
  const namesUsed = new Set<string>();
  const joints: VoltageStatement[] = [];
  /** What gives one node of a statement from the other one, `from`. */
  const giverOf = (by: VoltageStatement, from: string): NodeGiver => {
    const base = at(from) as Pick<NodeGiver, 'form' | 'root'>;
    const [wire, k] = from === by.a ? [by.b, -1] : [by.a, 1];
    const form = add(base.form, by.form, k);
    const rest = { wire, by, from, root: base.root, form };
    const plain = plainVoltage(form, ids);
    if (plain) return { ...plain, ...rest };
    const said = saidBy(by, read);
    const plus = k * by.sign === 1;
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
  const choiceOf = (s: VoltageStatement): (Choice & { readonly giver: NodeGiver }) | undefined => {
    const [pa, pb] = [at(s.a), at(s.b)];
    if (!pa === !pb || (s.gate && pa)) return undefined;
    if (s.through !== undefined && !known.has(s.through)) return undefined;
    const found = choices.get(s);
    if (found && !(found.order[0] === RANK.named && namesUsed.has(paramOf(found.giver)!)))
      return found;
    const by =
      s.through === undefined
        ? s
        : { ...s, form: put(s.form, terms.get(s.through)!, amountOf(s.through)) };
    const giver = giverOf(by, pa ? s.a : s.b);
    const param = paramOf(giver);
    const rank =
      s.kind === STATEMENT_KINDS.ground
        ? RANK.ground
        : s.through !== undefined
          ? RANK.law
          : s.kind !== STATEMENT_KINDS.placement
            ? RANK.source
            : param && !namesUsed.has(param)
              ? RANK.named
              : s.gate && s.terminal?.pair === 'gs'
                ? RANK.sized
                : assumed(s)
                  ? RANK.assumed
                  : RANK.typed;
    const order = [rank, reads(giver), giversAbove(givers, giver.from as string).length];
    const use = (): void => {
      used.add(s);
      place(giver);
    };
    const choice = { how: giver, giver, order, use };
    choices.set(s, choice);
    return choice;
  };
  const place = (giver: NodeGiver): void => {
    givers.set(giver.wire, giver);
    const param = paramOf(giver);
    if (param) namesUsed.add(param);
    known.add(nodeId(giver.wire));
  };

  // The choice ------------------------------------------------------------------------------------

  /** The first of the choices in the order that they are used. */
  const first = (cs: readonly Choice[]): Choice | undefined =>
    cs.reduce<Choice | undefined>(
      (best, c) => (best && !earlier(c.order, best.order) ? best : c),
      undefined,
    );
  const wires = [...new Set(all.flatMap((s) => [s.a, s.b]))].filter((w) => w !== REF).sort(cmp);
  for (;;) {
    placeSized();
    const flowing = currentChoices();
    const nodes = all.flatMap((s) => (used.has(s) ? [] : (choiceOf(s) ?? [])));
    const ready = first([
      ...flowing.filter(({ how }) => has(how)),
      ...nodes.filter(
        ({ giver }) =>
          has(giver) && (giver.by?.kind === STATEMENT_KINDS.anchor || !held.has(giver.wire)),
      ),
    ]);
    const isLate = !ready || ready.order[0] > RANK.share;
    const next = (isLate && first(shareChoices())) || ready;
    if (next) {
      next.use();
      continue;
    }
    // What is left reads a name that nothing defines, or it waits on itself, which the check of the
    // graph reports as a loop, or it belongs to a part of the circuit that no source holds.
    // The currents then don't give the shares.
    const open = [...nodes, ...flowing];
    if (open.length && shares.length) return undefined;
    const forced = first(open.filter(({ how }) => isRead(how))) ?? first(open);
    if (forced) {
      forced.use();
      continue;
    }
    const without = wires.filter((w) => !givers.has(w));
    if (!without.length) break;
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
  const over = typed.flatMap(({ s }) => (used.has(s) ? [] : [s]));
  const left = [...all.filter((s) => !used.has(s) && !assumed(s)), ...over];
  const sharesBy = new Map<string, Written>();
  if (shares.length && !flows.isBalanced(amounts, said)) return undefined;
  for (const { id, term } of shares) {
    for (const { id: of, expr } of over) {
      const form = add(
        sym.srcIn(expr.src, expr.at, expr.place, false),
        atomPoly(terms.get(of)!),
        -1,
      );
      const how = zeroOf(form, term, ids);
      if (!how || !has(how) || sharesBy.has(id)) continue;
      sharesBy.set(id, how);
      known.add(id);
    }
  }
  if (sharesBy.size < shares.length) return undefined;
  return { givers, currents: branches, shares: sharesBy, left, ids };
}

/** How many quantities an expression reads. */
const reads = (how: Written): number => Object.values(how.binds).length;

/** The unknown of the parameter that an expression is, where it is one parameter and nothing more. */
const paramOf = ({ expr, binds }: Written): string | undefined => {
  const [id] = Object.values(binds);
  return id === `p:${expr}` ? id : undefined;
};

/** `form` with `value` in the place of the factor `term`. */
function put(form: Poly, term: string, value: Poly): Poly {
  let out: Poly = new Map();
  for (const [key, c] of form) {
    const factors = factorsOf(key);
    const i = factors.indexOf(term);
    const others = factors.filter((_, k) => k !== i).map(atomPoly);
    const product = others.reduce<Poly | undefined>((p, f) => p && mul(p, f), value);
    out = add(out, i < 0 || !product ? new Map([[key, 1]]) : product, c);
  }
  return out;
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
  return left.filter(isVoltage).flatMap((by) => {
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
