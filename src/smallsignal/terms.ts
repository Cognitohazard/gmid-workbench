// The small-signal circuit as one list of terms. Each term is a current that follows one voltage, with
// the name of its part and of its quantity: the gm of M1, or the load CL. The matrix of the circuit, the
// share of each quantity in a result, the nodes where a noise current enters and the sum of the currents
// at a node all read this one list. Pure; zero DOM.

import type { FallbackNote } from '../derive';
import type { DeviceNodes, Terminal } from '../sheet/types';

/** The current `(g + jωc)·(V(plus) - V(minus))`, which leaves the node `outOf` and enters the node
 *  `into`. */
export interface Term {
  /** The transistor as a message names it (`M1`, `pair[1]`), or the component. */
  readonly part: string;
  /** What gives the current: `gm`, `gds`, `gmb` or a capacitance such as `cgd` of a transistor, and `R`
   *  or `C` for a component. */
  readonly quantity: string;
  readonly outOf: string;
  readonly into: string;
  readonly plus: string;
  readonly minus: string;
  /** The conductance [S] and the capacitance [F]. */
  readonly g: number;
  readonly c: number;
}

/** What a transistor gives at its operating point and its size, by the names of the table columns. */
export type Quantities = Readonly<Record<string, number | undefined>>;

/** The finite value of a quantity, or undefined where the table does not give one. */
export function given(q: Quantities, name: string): number | undefined {
  const v = Object.hasOwn(q, name) ? q[name] : undefined;
  return v !== undefined && Number.isFinite(v) ? v : undefined;
}

/** A terminal of a transistor whose capacitances a table gives. The body takes the rest. */
type InTable = Exclude<Terminal, 'b'>;

/** A capacitance that a table can give: the total of a terminal, or the one between two terminals. */
export type TableCapacitance = `c${InTable}${InTable}`;

/** The capacitances between two terminals, which not every table has. */
export type Optional = 'cdg' | 'csg' | 'cds' | 'csd';

/** The capacitance that stands in for one that a table lacks, or none where that one counts as zero, with
 *  what that does to the capacitance of a node. */
const STAND_INS: Readonly<Record<Optional, { by?: TableCapacitance; says: string }>> = {
  cdg: { by: 'cgd', says: 'the capacitance of the node reads too high' },
  csg: { by: 'cgs', says: 'the capacitance of the node reads too low' },
  cds: { says: 'the capacitance of the node leaves it out' },
  csd: { says: 'the capacitance of the node leaves it out' },
};
/** The capacitance between the body of a transistor and what is under it. */
const WELL: FallbackNote = {
  quantity: 'the capacitance of the well',
  missing: [],
  form: '0',
  says: 'the capacitance of the node leaves it out',
  inNoTable: true,
};
const OPTIONAL = Object.keys(STAND_INS) as readonly Optional[];
const isOptional = (name: TableCapacitance): name is Optional => Object.hasOwn(STAND_INS, name);

/** Whether a capacitance can have either sign, so that the sign of `cgs` tells how the table writes it. The
 *  table's value of every other one is read as a magnitude. */
export const isSignedByCgs = (name: TableCapacitance): boolean => name === 'cds' || name === 'csd';

/**
 * One capacitance of a transistor, or undefined where its table lacks a column that nothing stands in for.
 *
 * An export writes C_xy or its negative, dQ_x/dV_y. The gate and the source always attract each other's
 * charge, so the sign of `cgs` tells which. `cds` and `csd` can have either sign themselves.
 */
function capacitanceOf(q: Quantities, name: TableCapacitance): number | undefined {
  const value = given(q, name);
  if (value === undefined) {
    if (!isOptional(name)) return undefined;
    const { by } = STAND_INS[name];
    return by === undefined ? 0 : capacitanceOf(q, by);
  }
  if (!isSignedByCgs(name)) return Math.abs(value);
  const cgs = given(q, 'cgs');
  return cgs === undefined ? undefined : cgs < 0 ? -value : value;
}

/**
 * The capacitances between the terminals of a transistor. C_xy is the charge at terminal x that follows
 * the voltage of terminal y, as `-dQ_x/dV_y`. So `cgd` and `cdg` differ: in saturation the drain hardly
 * moves the charge of the gate, and the gate still moves the charge of the drain.
 */
export interface Capacitances {
  readonly between: Readonly<Record<`c${Terminal}${Terminal}`, number>>;
  /** The columns that the table lacks. `cdg` is then taken as `cgd`, `csg` as `cgs`, and `cds` and `csd`
   *  as zero. */
  readonly assumed: readonly Optional[];
}

/**
 * The capacitances of a transistor from the totals and the mutual capacitances of its table, or the name
 * of the first column that is missing. The diagonal holds the totals, such as `cgg`. The charges of the
 * four terminals add up to zero, and equal voltages on all four move none. So each total is the sum of
 * the others in its row and in its column, and the body takes the rest.
 */
export function capacitancesOf(q: Quantities): Capacitances | { readonly missing: string } {
  const needed = ['cgg', 'cdd', 'css', 'cgd', 'cgs'] as const;
  const missing = needed.find((name) => given(q, name) === undefined);
  if (missing !== undefined) return { missing };
  const read = (name: TableCapacitance): number => capacitanceOf(q, name) as number;
  const [cgg, cdd, css, cgd, cgs] = needed.map(read);
  const [cdg, csg, cds, csd] = OPTIONAL.map(read);
  const cgb = cgg - cgd - cgs;
  const cdb = cdd - cdg - cds;
  const csb = css - csg - csd;
  const [cbg, cbd, cbs] = [cgg - cdg - csg, cdd - cgd - csd, css - cgs - cds];
  const cbb = cgb + cdb + csb;
  return {
    between: { cgg, cgd, cgs, cgb, cdg, cdd, cds, cdb, csg, csd, css, csb, cbg, cbd, cbs, cbb },
    assumed: OPTIONAL.filter((k) => given(q, k) === undefined),
  };
}

/** The capacitance of some terminals of a transistor that are on one node, to every other node. */
export interface TerminalCapacitance {
  /** The sum as it is calculated, by the names of the table: `cgg + cdd - 2*cgd`. */
  readonly text: string;
  /** Each column of the sum, with how many times it counts. */
  readonly terms: readonly (readonly [column: TableCapacitance, times: number])[];
  /** The columns that it reads. That includes `cgs` where its sign is read (isSignedByCgs). */
  readonly columns: readonly TableCapacitance[];
  /** What stands in for each column that the table lacks, and for the well of a body on the node. */
  readonly fallbacks: readonly FallbackNote[];
  /** Its value, or undefined where a column that it reads has none. */
  readonly of: (q: Quantities) => number | undefined;
}

/**
 * The capacitance of the terminals `on` together: the total of each one, less what lies between each two
 * of them. The charges of all four terminals add up to zero, so the terminals that are left have the same
 * capacitance together. Where the body is one of `on`, the sum is that of the others, because a table has
 * no column of the body. `has` tells the columns that the table has.
 */
export function capacitanceOn(
  on: readonly Terminal[],
  has: (column: string) => boolean,
): TerminalCapacitance {
  const counted = (['g', 'd', 's'] as const).filter((t) => on.includes(t) !== on.includes('b'));
  const needed = counted.flatMap((x) => counted.map((y): TableCapacitance => `c${x}${y}`));
  const lacks = (name: TableCapacitance): name is Optional => isOptional(name) && !has(name);
  const times = new Map<TableCapacitance, number>();
  for (const name of [...needed].sort((a, b) => Number(isTotal(b)) - Number(isTotal(a)))) {
    const by = lacks(name) ? STAND_INS[name].by : name;
    if (by !== undefined) times.set(by, (times.get(by) ?? 0) + (isTotal(name) ? 1 : -1));
  }
  const terms = [...times];
  const isSigned = [...times.keys()].some(isSignedByCgs);
  const columns = [...new Set([...times.keys(), ...(isSigned ? (['cgs'] as const) : [])])];
  return {
    text: terms
      .map(([name, n], i) => {
        const size = Math.abs(n) === 1 ? name : `${Math.abs(n)}*${name}`;
        return i ? `${n < 0 ? '-' : '+'} ${size}` : size;
      })
      .join(' '),
    terms,
    columns,
    fallbacks: [
      ...needed.filter(lacks).map((name): FallbackNote => {
        const { by = '0', says } = STAND_INS[name];
        return { quantity: name, missing: [name], form: by, says };
      }),
      ...(on.includes('b') && counted.length ? [WELL] : []),
    ],
    of: (q) =>
      columns.some((name) => given(q, name) === undefined)
        ? undefined
        : terms.reduce((sum, [name, n]) => sum + n * (capacitanceOf(q, name) as number), 0),
  };
}

const isTotal = (name: TableCapacitance): boolean => name[1] === name[2];

/** The terms of a transistor on its nodes. An n-channel and a p-channel one have the same. The body
 *  returns the current of every capacitance, because the currents into the four terminals add up to
 *  zero. A conductance that the table does not give is NaN. Without `caps`, the terms hold for direct
 *  current alone. The channel has its source at the drain of the drawing where the transistor `isExchanged`
 *  (SizingReport.channel). The capacitances are those of the terminals as drawn. */
export function transistorTerms(
  part: string,
  on: DeviceNodes,
  q: Quantities,
  caps?: Capacitances['between'],
  isExchanged = false,
): Term[] {
  const [drain, source] = isExchanged ? [on.s, on.d] : [on.d, on.s];
  const terms = (
    [
      ['gm', on.g],
      ['gds', drain],
      ['gmb', on.b],
    ] as const
  ).map(([quantity, plus]): Term => {
    const channel = { outOf: drain, into: source, plus, minus: source };
    return { part, quantity, ...channel, g: given(q, quantity) ?? NaN, c: 0 };
  });
  if (caps)
    for (const x of ['g', 'd', 's'] as const)
      for (const y of ['g', 'd', 's', 'b'] as const) {
        const quantity = `c${x}${y}` as const;
        const charge = { outOf: on[x], into: on.b, plus: on[x], minus: on[y] };
        if (x !== y) terms.push({ part, quantity, ...charge, g: 0, c: caps[quantity] });
      }
  return terms.filter(flows);
}

/** The term of a resistor or a capacitor, or none where both of its ends are on one node. */
export function componentTerms(
  part: string,
  kind: 'R' | 'C',
  [from, to]: readonly [string, string],
  value: number,
): Term[] {
  const at = { part, quantity: kind, outOf: from, into: to, plus: from, minus: to };
  return [kind === 'R' ? { ...at, g: 1 / value, c: 0 } : { ...at, g: 0, c: value }].filter(flows);
}

/** Whether the wiring lets a term carry a current from one node to another. The gds of a transistor that
 *  is a capacitor doesn't, and neither does the gmb of one with its body on its source. */
const flows = ({ outOf, into, plus, minus }: Term): boolean => outOf !== into && plus !== minus;
