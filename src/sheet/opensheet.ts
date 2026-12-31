// A sheet with some of its typed values open. Its equations then say, for any numbers of these values and of the node
// voltages, how much is missing until the circuit is at an operating point. Every expression of the sheet can be read at
// the same numbers. Each of them comes with its slope along every value, so one reading says how fast it moves with every
// choice. Nothing is searched here. Pure; zero DOM.

import { widthPower } from '../derive';
import { asStated, type Circuit } from './circuit';
import { conditionsOf, type Conditions, type NoConditions } from './conditions';
import type { Problem, Terms } from './cut';
import { VOLTAGES } from './devicespan';
import type { LinedSheet } from './lines';
import { partsOf } from './meaning';
import { relationsIn, type Relations } from './relations';
import { fixedIn } from './sizedvoltages';
import { sourceRange } from './sources';
import type { Range } from './span';
import { expressionsIn, type SaidAt } from './unknowns';

/** A number with its slope along each value of a place. Where a table bends exactly at the place, the slope is that on one
 *  side of it. */
export interface Sloped {
  readonly value: number;
  readonly slopes: Float64Array;
}

/**
 * The equations of a sheet with some typed values open.
 *
 * A place is a list of numbers, one for each value. A voltage has its own number there. A width, a current and another
 * positive value have a multiple of their logarithm, so that a step of one size matters about as much for each of them.
 */
export interface OpenSheet extends Pick<Conditions, 'placeOf' | 'valueAt'> {
  /** The values of a place, by their ids: first the typed values that are open, and then what the equations give. */
  readonly values: readonly string[];
  /** What each equation misses at a place, one for each value that the equations give. All are zero at an operating
   *  point. Undefined where a table gives no number or no slope. */
  readonly missesAt: (place: Float64Array) => readonly Sloped[] | undefined;
  /** Reads expressions of the sheet at a place. */
  readonly expressionsAt: (place: Float64Array) => (said: SaidAt) => Sloped | NoConditions;
}

/** The equations behind some expressions, with the typed values `opened` open, by their ids and with the ranges that they
 *  can have. Gives the reason where an equation can't be written. */
export function openSheet(
  circuit: Circuit,
  said: readonly SaidAt[],
  opened: ReadonlyMap<string, Range>,
): OpenSheet | NoConditions {
  const { flat, numberOf } = fixedIn(circuit, [...opened.keys()]);
  const range = sourceRange(circuit, flat, numberOf);
  if (!range) return { why: 'a voltage source has no value' };
  const { low, high, past } = range;
  const all = relationsIn(asStated(circuit.top.at as LinedSheet));
  const typed = typedRanges(all);
  const isGiven = (id: string): boolean => numberOf(id) !== undefined || opened.has(id);
  const conditions = conditionsOf(circuit, behind(all, said, isGiven), {
    numberOf,
    isOut: () => false,
    opened: new Set(opened.keys()),
    rangeOf: (id) => opened.get(id) ?? typed.get(id),
    nodeRange: (isGate) => (isGate ? [low - past, high + past] : [low, high]),
  });
  if ('why' in conditions) return conditions;
  const { names, problem, placeOf, valueAt } = conditions;
  const setBy = problem.setBy.slice(opened.size);
  const free = setBy.indexOf(-1);
  if (free >= 0) return { why: `nothing gives ${names[opened.size + free]}` };
  return {
    ...{ values: names, placeOf, valueAt },
    missesAt: (place) => missesAt(problem, setBy, place),
    expressionsAt: (place) => {
      const read = conditions.expressionsAt(place);
      return (one) => {
        const at = read(one);
        return 'why' in at ? at : slopedOf(at.value, at.slope, names.length);
      };
    },
  };
}

/** The quantities of a transistor that the circuit gives. The table gives the others at its voltages. */
const OF_CIRCUIT: ReadonlySet<string> = new Set([...VOLTAGES, 'id', 'W', 'L']);

/** The ranges that the designer types for the values that the tool finds. */
const typedRanges = ({ open }: Relations): ReadonlyMap<string, Range> =>
  new Map(
    open.flatMap(({ id, p: { range: { min, max } = {} } }): [string, Range][] =>
      min === undefined || max === undefined ? [] : [[id, [min, max]]],
    ),
  );

/** What some expressions follow from and nothing gives yet: node voltages, and the voltages, the width and the current of
 *  each transistor that they are about. A value that is an expression, and a quantity that the table gives, are read from
 *  these. */
function behind(
  all: Relations,
  said: readonly SaidAt[],
  isGiven: (id: string) => boolean,
): string[] {
  const expressions = expressionsIn(all);
  const reads = new Set(said.flatMap(({ binds }) => Object.values(binds)));
  const roots: string[] = [];
  for (const id of reads) {
    if (isGiven(id)) continue;
    const { kind, path, name } = partsOf(id);
    const isOfTable = kind === 'device' && !OF_CIRCUIT.has(name);
    const by = isOfTable
      ? [...VOLTAGES, ...(widthPower(name) ? ['W'] : [])].map((q) => `d:${path}${q}`)
      : expressions.has(id)
        ? Object.values(expressions.get(id)!.binds)
        : undefined;
    if (!by) roots.push(id);
    for (const x of by ?? []) reads.add(x);
  }
  return roots;
}

/** What each equation misses, by its place among the sums of a problem. */
function missesAt(
  { sums, terms, values }: Problem,
  equations: readonly number[],
  place: Float64Array,
): readonly Sloped[] | undefined {
  const known = new Map<number, Float64Array | undefined>();
  const termAt = (i: number): Float64Array | undefined => {
    if (!known.has(i)) {
      const out = new Float64Array(2 * terms[i].reads.length + 2);
      known.set(i, terms[i].line(place, place, out) ? out : undefined);
    }
    return known.get(i);
  };
  const missOf = (of: Terms): Sloped | undefined => {
    const slopes = new Float64Array(values.length);
    let value = 0;
    for (const { term, times } of of) {
      const at = termAt(term);
      if (!at) return undefined;
      value += (times * (at[0] + at[1])) / 2;
      for (const [i, x] of terms[term].reads.entries())
        slopes[x] += (times * (at[2 * i + 2] + at[2 * i + 3])) / 2;
    }
    return { value, slopes };
  };
  const all = equations.map((i) => missOf(sums[i].terms) ?? missOf(sums[i].other ?? []));
  return all.every((x) => x !== undefined) ? all : undefined;
}

/** A middle of two limits, with the slopes from the least and the greatest one along each value. */
function slopedOf([low, high]: Range, limits: ArrayLike<number>, size: number): Sloped {
  const slopes = Float64Array.from(
    { length: size },
    (_, i) => ((limits[2 * i] ?? 0) + (limits[2 * i + 1] ?? 0)) / 2,
  );
  return { value: (low + high) / 2, slopes };
}
