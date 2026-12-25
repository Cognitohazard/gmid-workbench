// The statements that only repeat Kirchhoff's laws, Ohm's law and the equations of the sheet, or that
// contradict them. In two transistors in series, `m1.id/m2.id = 1` repeats Kirchhoff's current law, and
// `m1.id = 1.02*m2.id` contradicts it. Neither one sets anything, so another statement would be missing
// and the count (count.ts) would not show it.
//
// Both sides of each statement are calculated in a few made-up states of the circuit that follow these
// laws. Where one side is the same multiple of the other in every state, the statement sets nothing. The
// states have the same numbers each time, and no table is read. Pure; zero DOM.

import { scalarScope } from '../expr';
import { namespaceUnit } from '../namespace';
import { valueIn } from './forms';
import { add, atomPoly, constPoly, factorsOf, rankOf, type Poly } from './linear';
import type { Relation, Relations, Said } from './relations';
import { partsOf } from './structure';

/** What holds in every state. */
interface Facts extends Pick<Relations, 'algebra' | 'open' | 'fixed'> {
  /** The laws of the circuit, and the voltages that come from outside it. */
  readonly laws: readonly Relation[];
}

/** How many states each statement is calculated in. */
const STATES = 3;

/** The relative difference between two multiples that is rounding. */
const TOLERANCE = 1e-9;

/** Each statement that sets nothing. After it come the numbers of the sheet and the current balances
 *  without which it would set something, such as the value of a resistor or an imposed voltage. */
export function repeatsOf({ algebra, open, fixed, ...all }: Relations): Relation[][] {
  const [imposed, others] = [true, false].map((isImposed) =>
    // A statement that is not read has no expressions here.
    all.statements.filter((r) => r.said && (r.at?.list === 'imposed') === isImposed),
  );
  const facts: Facts = { algebra, open, fixed, laws: [...all.laws, ...imposed] };
  const repeats = settingNothing(facts, others);
  if (!repeats.length) return [];
  /** Those of `parts` without which each statement would set something. */
  const neededOf = (parts: readonly Relation[]): ((r: Relation) => Relation[]) => {
    // A statement that needs none of them is found in one step.
    const always = settingNothing(facts, repeats, parts);
    const needing = repeats.filter((r) => !always.includes(r));
    const needed = parts.map((part) => {
      const still = needing.length ? settingNothing(facts, needing, [part]) : [];
      return needing.filter((r) => !still.includes(r));
    });
    return (r) => parts.filter((_, i) => needed[i].includes(r));
  };
  const numbers = neededOf([...facts.laws, ...algebra].filter((r) => r.at));
  const balances = neededOf(all.laws.filter((law) => law.node !== undefined));
  return repeats.map((r) => [r, ...numbers(r), ...balances(r)]);
}

/** Those of `statements` that set nothing in a circuit without the relations in `without`. */
function settingNothing(
  facts: Facts,
  statements: readonly Relation[],
  without: readonly Relation[] = [],
): Relation[] {
  const states = Array.from({ length: STATES }, (_, i) => stateOf(facts, i + 1, without));
  const lawless = stateOf({ ...facts, laws: [] }, 1, without);
  return statements.filter((r) => {
    const [size] = lawless(r);
    const [first, ...others] = states.map((sidesOf) => {
      const [left, right] = sidesOf(r);
      if (right !== 0) return left / right;
      // What the laws make zero is only rounding beside the same side without them.
      return Math.abs(left) < TOLERANCE * Math.abs(size) ? 0 : NaN;
    });
    return others.every((x) => Math.abs(x - first) <= TOLERANCE * Math.abs(first));
  });
}

/** About how large a quantity is, by its unit. A sheet adds its own numbers to it, such as 10 fF to the gate
 *  capacitance of a transistor. Beside 1 F, that number would be rounding. */
const SIZE = new Map([
  ['F', 1e-14],
  ['A', 1e-5],
  ['S', 1e-4],
  ['m', 1e-6],
]);
function sizeOf(id: string): number {
  const { kind, name } = partsOf(id);
  const unit =
    kind === 'capacitance' ? 'F' : kind === 'component' ? 'A' : (namespaceUnit(name) ?? '');
  return SIZE.get(unit) ?? 1;
}

/** Numbers from 0.2 to 1 that look random and are the same for one `seed`. */
function numbersFrom(seed: number): () => number {
  let x = 7919 * seed;
  return () => {
    x = (x * 48271) % 2147483647;
    return 0.2 + (0.8 * x) / 2147483647;
  };
}

/** A made-up state of the circuit, as the values of the two sides that a statement has there. A side
 *  without a value is no number. */
function stateOf(
  { laws, algebra, open, fixed }: Facts,
  seed: number,
  without: readonly Relation[],
): (statement: Relation) => [left: number, right: number] {
  const drawn = numbersFrom(seed);
  const own = new Map(algebra.filter((r) => !without.includes(r)).map((r) => [r.id, r]));
  const ofSheet = new Set([...algebra, ...open].map((r) => r.id));
  const ranges = new Map(open.map(({ id, p }) => [id, p.range]));
  /** A number for a value: one in its typed range, so that it is as large as the numbers beside it. */
  const made = (id: string): number => {
    const [lo, hi] = [ranges.get(id)?.min, ranges.get(id)?.max].map(Number);
    return hi > lo ? lo + (hi - lo) * drawn() : drawn() * sizeOf(id);
  };
  const values = new Map<string, number>();
  const valueOf = (id: string): number => {
    const known = values.get(id);
    if (known !== undefined) return known;
    // An expression that reads itself reads this number.
    values.set(id, made(id));
    const said = own.get(id)?.said?.[0];
    const value = said ? calc(said) : own.has(id) ? fixed.get(id) : undefined;
    if (value !== undefined) values.set(id, value);
    return values.get(id)!;
  };
  const calc = ({ expr, binds }: Said): number | undefined => {
    const scope = Object.entries(binds).map(([name, id]) => [name, valueOf(id)]);
    return valueIn(expr, scalarScope(Object.fromEntries(scope)));
  };

  /** A law with a number for each value of the sheet, or nothing where it is not linear in the rest. */
  const rowOf = ({ id, reads, form, across, said }: Relation): Poly[] => {
    if (across) {
      const ohms = calc(said![0]);
      return ohms ? [add(across, atomPoly(id), -ohms)] : [];
    }
    let row: Poly = new Map();
    for (const [term, c] of form ?? []) {
      const factors = factorsOf(term);
      if (factors.every((x) => ofSheet.has(x)))
        row = add(row, constPoly(factors.reduce((product, x) => product * valueOf(x), c)));
      else if (reads.includes(term)) row = add(row, atomPoly(term), c);
      else return [];
    }
    return row.size ? [row] : [];
  };
  const { basis } = rankOf(laws.flatMap((law) => (without.includes(law) ? [] : rowOf(law))));
  // The last row has only unknowns that are free, and each row before it has those and later pivots.
  for (const { pivot, row } of [...basis].reverse()) {
    if (!pivot) continue;
    let sum = 0;
    for (const [term, c] of row) if (term !== pivot) sum += c * (term === '' ? 1 : valueOf(term));
    values.set(pivot, -sum / row.get(pivot)!);
  }
  // An equation can read a voltage or a current, so it is calculated again in the state.
  for (const { id, said } of algebra) if (said) values.delete(id);

  return ({ said = [], gives }) => {
    const [left, right] = said.length === 2 ? said.map(calc) : [valueOf(gives![0]), calc(said[0])];
    return [left ?? NaN, right ?? NaN];
  };
}
