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

import {
  FlowSystem,
  type Balance,
  type CurrentStatement,
  type Row,
  type SizedLine,
} from './currents';
import { REF, type FlatCircuit } from './flat';
import type { Forms } from './forms';
import { lawOf, quantityLaw } from './laws';
import { add, atomPoly, factorsOf, replaced, scale, type Poly } from './linear';
import { productOf, times, type Product, type Sums } from './products';
import type { Law } from './states';
import type { Level } from './structure';
import {
  STATEMENT_KINDS,
  nameFor,
  namer,
  nodeId,
  plainVoltage,
  saidBy,
  statementOrder,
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

/** A statement of the sheet that two expressions are equal, about neither one voltage nor one current. */
export interface EqualStatement {
  readonly sides: readonly [Written, Written];
  /** The first less the second, over the plain terms of the circuit. */
  readonly form: Poly;
  readonly law: Law;
}

/** A statement of the sheet about a voltage, a current or another quantity. */
export type Statement = VoltageStatement | CurrentStatement | EqualStatement;

/** Whether a statement is about a voltage. */
export const isVoltage = (s: Statement): s is VoltageStatement => 'kind' in s;

/** Two expressions that are equal at the solution of a search. */
export interface Equality extends Pick<Written, 'at' | 'binds' | 'scalars'> {
  readonly lhs: string;
  readonly rhs: string;
  /** The left side, where it is a ratio that can't be zero or negative and the right side is one. */
  readonly ratio?: Product;
  /** What says it. Where this is absent, it is Kirchhoff's current law. */
  readonly law?: Law;
  /** For a balance: the unknowns of its currents, and one of those on the left side where that side has
   *  only currents that all arrive or all leave. */
  readonly currents?: readonly string[];
  readonly over?: string;
}

/** What gives each node its voltage and each branch its current, and what is left over. */
export interface NodePlan {
  readonly givers: ReadonlyMap<string, NodeGiver>;
  /** What gives each current that a line states, the current of each resistor, and each current density
   *  that other ones give, by its unknown. */
  readonly currents: ReadonlyMap<string, Written>;
  /** What gives each share that the currents say (Share), by its unknown. */
  readonly shares: ReadonlyMap<string, Written & Pick<Equality, 'law' | 'currents'>>;
  /** The statements of the sheet that give nothing: those about voltages in the order of statementOrder,
   *  then those about currents. */
  readonly left: readonly Statement[];
  /** The unknown that each plain term of a form stands for. */
  readonly ids: ReadonlyMap<string, string>;
  /** The nodes and the values that a search finds, where the choice leaves this to the circuit. */
  readonly searched: readonly string[];
  /** What such a search has to meet: what the sheet and Kirchhoff's current law say of the values, and
   *  what gives none of them. */
  readonly unmet: readonly Equality[];
  /** The sums that stand in the ratios of `unmet`. */
  readonly sums: Sums;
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
  /** Absent for a sheet that says itself what is searched for. */
  readonly open?: Open;
}

/** What a sheet leaves to the choice. */
export interface Open {
  /** The values that the tool finds, each as a share, and whether it can search for one: a search needs
   *  a range. */
  readonly finds: readonly (Share & { readonly hasRange: boolean })[];
  readonly equal: readonly EqualStatement[];
  /** The value that a search gives a node. */
  readonly searchOf: (wire: string) => Share;
  /** The nodes that something in the circuit reads. */
  readonly nodes: readonly string[];
  /** The unknowns that have no value before the designer sets something more. Nothing is searched for one
   *  of them. */
  readonly waiting: ReadonlySet<string>;
  /** What two unknowns, or two relations, are compared by where either would do: their places in the
   *  circuit (ranksOf). */
  readonly rankOf: (id: string) => string;
  readonly flat: FlatCircuit;
}

/** The unknowns that have a value so far. */
export interface Known {
  has(id: string): boolean;
  add(id: string): void;
  /** The relation that gave an unknown its value, by its id. */
  by(id: string): string | undefined;
  readonly size: number;
}

const cmp = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);

/** A list in the order of what `by` gives for each part. */
export const inOrder = <T>(xs: readonly T[], by: (x: T) => string): T[] =>
  xs
    .map((x) => [by(x), x] as const)
    .sort(([x], [y]) => cmp(x, y))
    .map(([, x]) => x);

/** The statements of a circuit in the order of what they are about (Open.rankOf). The first of equal choices
 *  is taken, so neither the order of the file nor a name changes a result. */
function ordered(stated: Stated & { readonly open: Open }): Stated & { readonly open: Open } {
  const { voltages, currents, lines, laws, amounts, ids, open } = stated;
  const { rankOf } = open;
  const rowOf = (row: Poly, idOf = (x: string): string => x): string =>
    [...row]
      .map(([x, c]) => `${factorsOf(x).map((f) => rankOf(idOf(f)))} ${c}`)
      .sort()
      .join();
  return {
    ...stated,
    voltages: [...voltages].sort(statementOrder(rankOf)),
    currents: inOrder(currents, (s) => rankOf(s.id)),
    lines: inOrder(lines, (l) => rankOf(l.id)),
    laws: inOrder(laws, (row) => `${row.size} ${rowOf(row)}`).map(
      (row) => new Map(inOrder([...row], ([id]) => rankOf(id))),
    ),
    amounts: new Map(inOrder([...amounts], ([id]) => rankOf(id))),
    open: {
      ...open,
      finds: inOrder(open.finds, (f) => rankOf(f.id)),
      equal: inOrder(open.equal, ({ form }) => rowOf(form, (x) => ids.get(x) ?? x)),
      nodes: inOrder(open.nodes, (w) => rankOf(nodeId(w))),
    },
  };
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

/** What is zero and can give a value that the tool finds, with the statement that says it. */
interface ValueLaw {
  readonly form: Poly;
  readonly s?: Statement;
  readonly sides?: EqualStatement['sides'];
  readonly law?: Law;
  readonly currents?: readonly string[];
  /** Notes that the choice meets a law that is no statement. */
  readonly meet?: () => void;
}

/** What one choice gives, and the nodes and values that still wait for one. */
interface Choices extends NodePlan {
  readonly waits: readonly string[];
}

/** The statement that a node is at the value that a search gives it. */
function searchFor(id: string, { searchOf }: Open): VoltageStatement[] {
  if (!id.startsWith('n:')) return [];
  const wire = id.slice('n:'.length);
  const value = searchOf(wire);
  return [
    {
      a: wire,
      b: REF,
      sign: 1,
      form: atomPoly(value.term),
      kind: STATEMENT_KINDS.anchor,
      inst: '',
      tie: value.term,
      label: value.term,
    },
  ];
}

/** One way to choose what gives each value and what is searched for. */
export interface Way {
  /** Whether Kirchhoff's current law gives the currents of the transistors that state their widths before
   *  those of the others. */
  readonly isWidthFirst: boolean;
  /** Whether a gm/ID that follows from a needed gm waits for the current of its transistor, so that a search
   *  finds another value in its place. */
  readonly isPointLast: boolean;
}

/**
 * Chooses the givers of a circuit whose sheet leaves the searches to the tool (chooseGivers). Where
 * nothing more follows from what is known, one value is searched for: the one that the most follows from.
 * That is mostly the voltage at the sources of some transistors.
 */
export function chooseWithSearches(
  given: Stated & { readonly open: Open },
  read: (src: string, at: Level, post: boolean) => Written,
  known: () => Known,
  { isWidthFirst, isPointLast }: Way,
): { readonly plan: NodePlan; readonly known: Known } {
  const stated = ordered(given);
  const { rankOf, waiting } = stated.open;
  /** How many transistors have their source on each node. */
  const sources = new Map<string, number>();
  for (const { gate, b } of stated.voltages)
    if (gate) sources.set(nodeId(b), (sources.get(nodeId(b)) ?? 0) + 1);
  /** Each node that a source holds at a value to find, with that value. The two are one voltage,
   *  and the range of the value says where to search it. */
  const typedAt = new Map<string, string>();
  for (const { a, b, kind, form } of stated.voltages) {
    const [[term, c] = ['', 0], ...more] = form;
    const value = stated.open.finds.find((x) => x.term === term);
    if (kind === STATEMENT_KINDS.anchor && b === REF && value && c === 1 && !more.length)
      typedAt.set(nodeId(a), value.id);
  }
  const points = isPointLast ? pointsByGm(stated) : new Set();
  const attempt = (sets: SearchSets): Attempt => {
    const has = known();
    const plan = chooseGivers(stated, read, has, sets, isWidthFirst)!;
    return { plan, known: has, sets, waits: plan.waits.filter((id) => !waiting.has(id)) };
  };
  let best = attempt([]);
  while (best.waits.length) {
    // The search after a closed set starts another one, so that the closed set stays as it is.
    const [before, last] = isClosed(best)
      ? [best.sets, []]
      : [best.sets.slice(0, -1), best.sets.at(-1)!];
    const tries = best.waits
      .filter((id) => !best.waits.includes(typedAt.get(id) ?? ''))
      .sort((x, y) => (sources.get(y) ?? 0) - (sources.get(x) ?? 0) || cmp(rankOf(x), rankOf(y)))
      .map((id) => attempt([...before, [...last, id]]));
    const whole = tries.filter(isClosed);
    const others = tries.filter(({ sets }) => !points.has(sets.at(-1)!.at(-1)!));
    best = whole.length
      ? whole.reduce((a, b) => (b.known.size < a.known.size ? b : a))
      : (others.length ? others : tries).reduce((a, b) => (isFurther(b, a) ? b : a));
  }
  return best;
}

/** The ways to choose. The last two differ from the first two only where a needed gm gives a gm/ID. */
export function waysOf(stated: Pick<Stated, 'currents'> & { readonly open: Open }): readonly Way[] {
  const ways = [true, false].map((isWidthFirst) => ({ isWidthFirst, isPointLast: false }));
  const last = pointsByGm(stated).size ? ways.map((w) => ({ ...w, isPointLast: true })) : [];
  return [...ways, ...last];
}

/** The values that a needed gm gives once the current of its transistor is known, by their unknowns. */
const pointsByGm = ({
  currents,
  open,
}: Pick<Stated, 'currents'> & { readonly open: Open }): ReadonlySet<string> => {
  const read = new Set(
    currents.flatMap(({ gm }) => (gm ? [...gm.form.keys()].flatMap(factorsOf) : [])),
  );
  return new Set(open.finds.flatMap(({ id, term }) => (read.has(term) ? [id] : [])));
};

/** The nodes and the values that a search finds, by their unknowns, in sets that are searched one after the
 *  other. */
type SearchSets = readonly (readonly string[])[];

/** One choice, with what is known at the end of it. */
interface Attempt {
  readonly plan: Choices;
  readonly known: Known;
  readonly sets: SearchSets;
  /** The nodes and the values that still need a giver, without those that wait for the designer. */
  readonly waits: readonly string[];
}

/** Whether each value that is searched for has a statement to meet that reads known values alone. The
 *  search then waits on nothing that comes after it. A quantity of a transistor is known with its current,
 *  because a transistor is sized as a whole. */
const isClosed = ({ plan, known }: Attempt): boolean => {
  const isKnown = (id: string): boolean =>
    known.has(id) && (!id.startsWith('d:') || known.has(`${id.slice(0, id.lastIndexOf('.'))}.id`));
  return (
    plan.unmet.filter(({ binds }) => Object.values(binds).every(isKnown)).length >=
    plan.searched.length
  );
};

/** Whether one attempt leaves fewer values without a giver than another. */
const isFurther = (a: Attempt, b: Attempt): boolean =>
  !a.waits.length === !b.waits.length ? a.known.size > b.known.size : !a.waits.length;

/**
 * Chooses what gives each node its voltage and each branch its current. `known` holds the unknowns that
 * have a value so far, and works out what follows when one is added. A statement can give a value when
 * all that it reads is known. For a voltage between two nodes, this includes the other node.
 *
 * The result is undefined where the currents don't give each of `shares`.
 */
export function chooseGivers(
  { voltages, currents, lines, shares, laws, ids, amounts: fixed, sym, open: left }: Stated,
  read: (src: string, at: Level, post: boolean) => Written,
  known: Known,
  sets: SearchSets = [],
  isWidthFirst = false,
): Choices | undefined {
  const { finds = [], equal = [], rankOf = (id: string): string => id } = left ?? {};
  const searched = sets.flat();
  /** The sets whose values are not known yet. What follows from one set comes before the next one, so a
   *  search reads nothing that a later set finds. */
  const later = [...sets];
  const all = [...voltages, ...searched.flatMap((id) => searchFor(id, left!))].sort(
    statementOrder(left?.rankOf),
  );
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
  /** A form with the current of a resistor as what gives it. */
  const withAmount = (form: Poly, id: string): Poly =>
    replaced(form, (f) => (f === terms.get(id) ? amountOf(id) : undefined));
  const typed = [...currents]
    .sort((x, y) => cmp(rankOf(x.id), rankOf(y.id)))
    .map((s) => {
      const { src, at } = s.expr;
      const how = read(src, at, false);
      return { s, how, order: [has(how) ? RANK.current : RANK.copied, reads(how)] };
    });
  const resistors = all.filter((s) => s.through !== undefined);
  const asked = new Set([
    ...typed.map(({ s }) => s.id),
    ...resistors.map((s) => s.through!),
    // The circuit gives the current of each transistor that its line leaves open.
    ...lines.flatMap((l) => (l.isAsked ? [l.id] : [])),
  ]);
  const flows = new FlowSystem(laws, lines, ids, rankOf);
  /** The currents that Kirchhoff's current law gives first (chooseWithSearches). Once the width of such a
   *  transistor is known, its table gives the current too, and one more value has to balance the two. */
  const scaled = new Set(isWidthFirst ? lines.flatMap((l) => (l.isScaled ? [l.id] : [])) : []);
  /** What Kirchhoff's current law and ratios of current densities say about each current that they give. */
  const said = new Map<string, Row>();
  const { sums } = flows;
  const product = (p: Product): Written => writtenAs(p, sums);
  /** What a search has to meet, as an equality. The size of a transistor goes to zero with its current,
   *  so two sizes are compared as a ratio. */
  const balanced = (x: Balance): Equality | undefined => {
    if ('currents' in x) return balanceOf(x.currents);
    if ('ratio' in x) return isOne(x.ratio, sums);
    const said = plainVoltage(x.width.form, ids);
    if (!said) return undefined;
    const { expr, ...rest } = said;
    const own = nameFor(x.width.W, new Set(Object.keys(rest.binds)));
    return {
      ...rest,
      lhs: `${own}/(${expr})`,
      rhs: '1',
      binds: { ...rest.binds, [own]: x.width.W },
      ...(x.width.typed && { law: { ...x.width.typed, isRatio: true } }),
    };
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
      if (!asked.has(id) || branches.has(id) || known.has(id)) return [];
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
      return [{ how, order: [RANK.law, scaled.has(id) ? 0 : 1, sum.size], use }];
    }),
    ...typed.flatMap(({ s, how, order }): Choice[] => {
      if (branches.has(s.id) || (left && used.has(s))) return [];
      const { src, at, place } = s.expr;
      const use = (): void => {
        used.add(s);
        // A current that is no sum of known currents stands for itself.
        const form = sym.srcIn(src, at, place, false);
        carry(s.id, how, plainVoltage(form, ids) ? form : atomPoly(terms.get(s.id)!));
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

  /** Whether the nodes of a transistor and the width on its line give its current. */
  const isByNodes = ({ id, W, placed, isScaled }: SizedLine): boolean => {
    const vgs = `${id.slice(0, -'id'.length)}vgs`;
    const own = placed === 'open' ? [W, vgs] : [vgs];
    return !!isScaled && own.every((x) => known.by(x)?.startsWith('g:'));
  };
  /** The transistors that wait for their current density. */
  const waiting = (): SizedLine[] =>
    lines.filter((l) => l.placed !== 'point' && !known.has(l.density));
  /** What the currents and the widths give together from what is known now: each current that is asked
   *  for, and each current density that a current and a width place. */
  const shareChoices = (): Choice[] => {
    if (!waiting().length && ![...asked].some((id) => !branches.has(id))) return [];
    const { currents: found, densities } = flows.given(known, amounts, said);
    // Where the nodes give the V_GS, the table gives the density as soon as the V_DS is known. The search
    // for that V_DS then has to meet what the currents say of the density.
    const tabled = new Set(left ? lines.filter(isByNodes).map((l) => l.density) : []);
    return [...found, ...densities].flatMap(([id, row]): Choice[] => {
      if (branches.has(id) || known.has(id) || tabled.has(id)) return [];
      if (!asked.has(id) && !densities.has(id)) return [];
      const by = flows.valueOf(row);
      const how = product(by);
      const use = (): void => {
        if (densities.has(id)) {
          flows.placeBySize(id, by);
          return give(id, how);
        }
        said.set(id, row);
        carry(id, how, atomPoly(terms.get(id)!));
      };
      return [{ how, order: [RANK.share, reads(how)], use }];
    });
  };
  /** Gives each transistor whose current and width are known its current density: from the current
   *  densities of others where it can be, and else as the ratio of the two, which its sizing reads. */
  const placeSized = (): boolean => {
    const now = waiting().filter((l) => known.has(l.id) && known.has(l.W) && !isByNodes(l));
    if (!now.length) return false;
    const { densities } = flows.given(known, amounts, said);
    for (const { density } of now) {
      const row = densities.get(density);
      const by = row ? flows.valueOf(row) : null;
      flows.placeBySize(density, by);
      if (by) give(density, product(by));
      else known.add(density);
    }
    return true;
  };

  /** Each statement about a current or a value, with its two sides. */
  const equalities = [
    ...typed.map(({ s, how }): { s: Statement } & EqualStatement => {
      if (s.gm) return { s, ...s.gm };
      const { src, at, place } = s.expr;
      const own = atomPoly(terms.get(s.id)!);
      const form = add(own, sym.srcIn(src, at, place, false), -1);
      const law = quantityLaw(s.id, src, at.path);
      return { s, sides: [plainVoltage(own, ids, namesIn(how))!, how], form, law };
    }),
    ...equal.map((s) => ({ s, ...s })),
  ];
  const shareBy = new Map<string, Written & Pick<Equality, 'law' | 'currents'>>();
  const wires = [...new Set([...all.flatMap((s) => [s.a, s.b]), ...(left?.nodes ?? [])])]
    .filter((w) => w !== REF)
    .sort((x, y) => cmp(rankOf(nodeId(x)), rankOf(nodeId(y))));
  /** What each value that the tool finds is, where one statement reads it beside known values alone. A
   *  statement about several node voltages, as about their mean, gives one of them in the same way. */
  const valueChoices = (): Choice[] => {
    const isOpen = ({ id }: { readonly id: string }): boolean => !known.has(id);
    const nodes = equal.length ? wires.filter((w) => !givers.has(w)) : [];
    const ofNodes = nodes.map((wire) => ({
      id: nodeId(wire),
      term: terms.get(nodeId(wire))!,
      wire,
    }));
    const laws = finds.some((x) => !x.hasRange && isOpen(x)) ? componentLaws() : [];
    return [
      ...[...finds, ...ofNodes].filter(isOpen).map((x) => ({ ...x, by: equalities })),
      ...finds.filter((x) => !x.hasRange && isOpen(x)).map((x) => ({ ...x, by: laws })),
    ].flatMap(({ id, term, by, ...of }) =>
      by.flatMap(({ s, sides, form, meet, law, currents }: ValueLaw): Choice[] => {
        if (s && used.has(s)) return [];
        const how =
          sides?.find((_, i) => sides[1 - i].binds[sides[1 - i].expr.trim()] === id) ??
          zeroOf(form, term, ids);
        if (!how || !isRead(how)) return [];
        const use = (): void => {
          if (s) used.add(s);
          meet?.();
          if ('wire' in of)
            return place({ ...how, wire: of.wire, from: REF, root: REF, form: atomPoly(term) });
          shareBy.set(id, { ...how, law, currents });
          known.add(id);
        };
        return [{ how, order: [RANK.share, reads(how)], use }];
      }),
    );
  };
  /** What Ohm's law says of each resistor whose voltage and current are known, and Kirchhoff's current law
   *  of each source whose current follows from others. */
  const componentLaws = (): ValueLaw[] => [
    ...resistors.flatMap((s): ValueLaw[] => {
      const [x, y] = [at(s.a), at(s.b)];
      if (!x || !y || x.root !== y.root || !known.has(s.through!)) return [];
      const drop = withAmount(s.form, s.through!);
      return [{ s, form: add(add(x.form, y.form, -1), drop, -1), law: lawOf(s) }];
    }),
    ...[...flows.sumsFrom(known)].flatMap(([id, sum]): ValueLaw[] => {
      const amount = fixed.get(id);
      if (!amount || said.has(id)) return [];
      const form = [...sum].reduce<Poly>((f, [by, c]) => add(f, amountOf(by), -c), amount);
      const meet = (): void =>
        void said.set(id, new Map([...sum].map(([by, c]) => [by, productOf([], c)])));
      return [{ form, meet, currents: [id, ...sum.keys()] }];
    }),
  ];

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
    if (!pa === !pb || (s.gate && pa && !left)) return undefined;
    if (s.through !== undefined && !known.has(s.through)) return undefined;
    const found = choices.get(s);
    if (found && !(found.order[0] === RANK.named && namesUsed.has(paramOf(found.giver)!)))
      return found;
    const by = s.through === undefined ? s : { ...s, form: withAmount(s.form, s.through) };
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
  for (;;) {
    if (!left) placeSized();
    const flowing = [...currentChoices(), ...valueChoices()];
    const nodes = all.flatMap((s) => (used.has(s) ? [] : (choiceOf(s) ?? [])));
    const possible = [
      ...flowing.filter(({ how }) => has(how)),
      ...nodes.filter(
        ({ giver }) =>
          has(giver) && (giver.by?.kind === STATEMENT_KINDS.anchor || !held.has(giver.wire)),
      ),
    ];
    const ready = first(possible);
    // The gate voltages that the typed gm/ID of transistors give come before those that currents give.
    if (left && !possible.some((c) => c.order[0] === RANK.sized) && placeSized()) continue;
    const isLate = !ready || ready.order[0] > RANK.share;
    const next = (isLate && first(shareChoices())) || ready;
    if (next) {
      next.use();
      continue;
    }
    const now = later.shift();
    if (now) {
      for (const id of now)
        known.add(id.startsWith('n:') ? left!.searchOf(id.slice('n:'.length)).id : id);
      continue;
    }
    if (left) break;
    // What is left reads a name that nothing defines, or it waits on itself, which the check of the
    // graph reports as a loop, or it belongs to a part of the circuit that no source holds.
    // The currents then don't give the shares.
    const waits = [...nodes, ...flowing];
    if (waits.length && shares.length) return undefined;
    const forced = first(waits.filter(({ how }) => isRead(how))) ?? first(waits);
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
  if (left) {
    // The table then gives such a current, and a search has to meet what the circuit says about it. Other
    // currents can follow from what the circuit says, so the balances alone don't show it.
    const tabled = new Map<string, Row>();
    const hasNodes = ({ id }: SizedLine): boolean =>
      ['vds', 'vsb'].every((q) => known.has(`${id.slice(0, -'id'.length)}${q}`));
    for (const line of lines.filter(isByNodes)) {
      const { id, density } = line;
      const own = hasNodes(line) ? said.get(id) : undefined;
      if (!own || sums.termsOf(flows.valueOf(own)).has(density)) continue;
      tabled.set(id, own);
      for (const of of [amounts, said, branches]) of.delete(id);
    }
    // The nodes give the V_GS of such a transistor, so its statement gives nothing more.
    const isMet = ({ gate }: VoltageStatement): boolean =>
      gate !== undefined && known.by(`d:${gate.path}vgs`) === `g:${gate.path}vgs`;
    const over = all.filter((s) => !used.has(s) && !isMet(s));
    return {
      givers,
      currents: branches,
      shares: shareBy,
      left: over,
      ids,
      searched,
      unmet: [
        ...over.map((s) => {
          const said = saidBy(s, read);
          const expr = s.sign === 1 ? said.expr : `-(${said.expr})`;
          return { ...equalityOf(differenceOf(s, said), { ...said, expr }), law: lawOf(s) };
        }),
        ...equalities.flatMap(({ s, sides, law }) =>
          used.has(s) ? [] : [{ ...equalityOf(...sides), law }],
        ),
        ...flows.unmet(known, amounts, said, tabled).flatMap((x) => balanced(x) ?? []),
      ],
      sums,
      waits: [
        ...wires.filter((w) => !givers.has(w)).map(nodeId),
        ...finds.flatMap(({ id }) => (known.has(id) ? [] : [id])),
      ],
    };
  }
  const over = typed.flatMap(({ s }) => (used.has(s) ? [] : [s]));
  const rest = [...all.filter((s) => !used.has(s) && !assumed(s)), ...over];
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
  const open = { searched: [], unmet: [], sums, waits: [] };
  return { givers, currents: branches, shares: sharesBy, left: rest, ids, ...open };
}

const writtenAs = (p: Product, sums: Sums): Written => {
  const { binds, nameOf } = namer();
  return { expr: sums.write(p, nameOf), at: '', binds };
};

/** That a ratio is one. */
export const isOne = (ratio: Product, sums: Sums): Equality => {
  const { expr, ...rest } = writtenAs(ratio, sums);
  const [over] = Object.values(rest.binds);
  return { ...rest, lhs: expr, rhs: '1', over, ...(sums.isPositive(ratio) && { ratio }) };
};

/** The voltage between the two nodes of a statement, beside what the statement says. */
function differenceOf({ a, b }: VoltageStatement, beside: Written): Written {
  const { binds, nameOf } = namer(namesIn(beside));
  const [x, y] = [a, b].map((w) => (w === REF ? '' : nameOf(nodeId(w))));
  return { expr: y ? `${x} - ${y}` : x, at: '', binds };
}

const namesIn = ({ binds, scalars = {} }: Written): string[] => [
  ...Object.keys(binds),
  ...Object.keys(scalars),
];

/** Two expressions as one equality, where no name stands for two unknowns. */
const equalityOf = (x: Written, y: Written): Equality => ({
  lhs: x.expr,
  rhs: y.expr,
  at: y.at || x.at,
  binds: { ...y.binds, ...x.binds },
  scalars: { ...y.scalars, ...x.scalars },
});

/**
 * The balance of a node as a ratio of currents, which is one where they balance. A balance as a
 * difference is also met where no current flows. The currents of transistors that leave are never
 * negative, so these are below the line, and the others are above it.
 */
function balanceOf(row: Poly): Equality {
  const isOfDevice = (id: string): boolean => id.startsWith('d:');
  const all = [...row];
  const sign = all.some(([id, c]) => isOfDevice(id) && c < 0) ? 1 : -1;
  const { binds, nameOf } = namer();
  const sum = (of: readonly (readonly [string, number])[]): string =>
    of.map(([id, c]) => (Math.abs(c) === 1 ? '' : `${Math.abs(c)}*`) + nameOf(id)).join(' + ');
  const under = all.filter(([id, c]) => isOfDevice(id) && c * sign < 0);
  const over = all.filter((x) => !under.includes(x));
  const [plus, minus] = [1, -1].map((k) => sum(over.filter(([, c]) => c * sign * k > 0)));
  const top = minus ? `${plus || 0} - (${minus})` : plus;
  const currents = [...row.keys()];
  if (!under.length) return { lhs: top, rhs: '0', at: '', binds, currents };
  const [[x, a], [y, b]] = [over[0] ?? ['', 0], under[0]];
  const isPair = all.length === 2 && isOfDevice(x);
  const ratio = isPair && times(productOf([x], Math.abs(a)), productOf([y], Math.abs(b)), -1);
  const sides = { lhs: `(${top})/(${sum(under)})`, rhs: '1' };
  const left = !minus && over.length ? { over: over[0][0] } : {};
  return { ...sides, at: '', binds, currents, ...left, ...(ratio && { ratio }) };
}

/** How many quantities an expression reads. */
const reads = (how: Written): number => Object.values(how.binds).length;

/** The unknown of the parameter that an expression is, where it is one parameter and nothing more. */
const paramOf = ({ expr, binds }: Written): string | undefined => {
  const [id] = Object.values(binds);
  return id === `p:${expr}` ? id : undefined;
};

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
