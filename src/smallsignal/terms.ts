// The small-signal circuit as one list of terms. Each term is a current that follows one voltage, with
// the name of its part and of its quantity: the gm of M1, or the load CL. The matrix of the circuit, the
// share of each quantity in a result, the nodes where a noise current enters and the sum of the currents
// at a node all read this one list. Pure; zero DOM.

import type { DeviceNodes } from '../sheet/types';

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

/** The capacitances between two terminals, which not every table has. */
export type Optional = 'cdg' | 'csg' | 'cds' | 'csd';

/**
 * The capacitances between the terminals of a transistor. C_xy is the charge at terminal x that follows
 * the voltage of terminal y, as `-dQ_x/dV_y`. So `cgd` and `cdg` differ: in saturation the drain hardly
 * moves the charge of the gate, and the gate still moves the charge of the drain.
 */
export interface Capacitances {
  readonly between: Readonly<Record<`c${'d' | 'g' | 's' | 'b'}${'d' | 'g' | 's' | 'b'}`, number>>;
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
  const missing = ['cgg', 'cdd', 'css', 'cgd', 'cgs'].find((name) => given(q, name) === undefined);
  if (missing !== undefined) return { missing };
  const read = (name: string): number => given(q, name) as number;
  const assumed = (['cdg', 'csg', 'cds', 'csd'] as const).filter((k) => given(q, k) === undefined);
  // An export writes C_xy or its negative, dQ_x/dV_y. The gate and the source always attract each other's
  // charge, so the sign of `cgs` tells which. `cds` and `csd` can have either sign themselves.
  const sign = read('cgs') < 0 ? -1 : 1;
  const [cgg, cdd, css] = ['cgg', 'cdd', 'css'].map((name) => Math.abs(read(name)));
  const [cgd, cgs] = ['cgd', 'cgs'].map((name) => Math.abs(read(name)));
  const cdg = Math.abs(given(q, 'cdg') ?? cgd);
  const csg = Math.abs(given(q, 'csg') ?? cgs);
  const [cds, csd] = ['cds', 'csd'].map((name) => sign * (given(q, name) ?? 0));
  const cgb = cgg - cgd - cgs;
  const cdb = cdd - cdg - cds;
  const csb = css - csg - csd;
  const [cbg, cbd, cbs] = [cgg - cdg - csg, cdd - cgd - csd, css - cgs - cds];
  const cbb = cgb + cdb + csb;
  return {
    between: { cgg, cgd, cgs, cgb, cdg, cdd, cds, cdb, csg, csd, css, csb, cbg, cbd, cbs, cbb },
    assumed,
  };
}

/** The terms of a transistor on its nodes. An n-channel and a p-channel one have the same. The body
 *  returns the current of every capacitance, because the currents into the four terminals add up to
 *  zero. A conductance that the table does not give is NaN. Without `caps`, the terms hold for direct
 *  current alone. */
export function transistorTerms(
  part: string,
  on: DeviceNodes,
  q: Quantities,
  caps?: Capacitances['between'],
): Term[] {
  const terms = (
    [
      ['gm', 'g'],
      ['gds', 'd'],
      ['gmb', 'b'],
    ] as const
  ).map(([quantity, y]): Term => {
    const channel = { outOf: on.d, into: on.s, plus: on[y], minus: on.s };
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
