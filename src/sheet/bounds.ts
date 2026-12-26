// What the typed values and Kirchhoff's current law alone say about the values of a sheet file. No table
// is read and nothing is searched. In a differential pair, M1.id = 20 µA shows that the tail current is at
// least 20 µA, whatever the other half carries, because no transistor carries a negative current. A tail
// current that is typed at 10 µA contradicts it, because the other half would need −10 µA. Pure; zero DOM.

import { nodeVoltageName } from '../expr';
import { namespaceUnit } from '../namespace';
import {
  add,
  atomPoly,
  constPoly,
  constantOf,
  factorsOf,
  mul,
  normalizeSrc,
  replaced,
  type Poly,
} from './linear';
import { flowsEitherWay, isLine, type LinedSheet } from './lines';
import { Relations, type Relation, type Said } from './relations';
import type { Range } from './span';
import type { TypedValue } from './states';
import { partsOf } from './meaning';
import { ELEMENT_UNITS } from './types';

const ANY: Range = [-Infinity, Infinity];

/** The quantities of a transistor that are never negative. The reader leaves out that a current may flow
 *  both ways, and nothing is proved of a sheet with a line left out. The current of a switch that is off is the
 *  exception. */
const NEVER_NEGATIVE: ReadonlySet<string> = new Set(['id', 'gm']);

/** The voltages of a transistor. A line reads one with the sign that it has in the table, and no table is
 *  read here, so nothing follows from them. */
const TERMINAL: ReadonlySet<string> = new Set(['vgs', 'vds', 'vsb']);

/** The most often that the relations are gone through. Each time, a bound can pass on to the next node. */
const MAX_PASSES = 50;

/** How much smaller than its size a change of a bound has to be to count as rounding. */
const ROUNDING = 1e-8;

const isOne = ([least, most]: Range): boolean => least === most;

/** What is known of a value. */
interface Known {
  readonly range: Range;
  /** The typed values that its low end and its high end follow from. */
  readonly from: readonly [low: ReadonlySet<string>, high: ReadonlySet<string>];
}

const NONE: ReadonlySet<string> = new Set();
const UNKNOWN: Known = { range: ANY, from: [NONE, NONE] };
const POSITIVE: Known = { ...UNKNOWN, range: [0, Infinity] };
const ONE: Known = { ...UNKNOWN, range: [1, 1] };

/** A transistor that the typed values give a negative current. */
export interface Contradiction {
  /** The path of the transistor. */
  readonly path: string;
  /** The most that its current can be. */
  readonly most: number;
  /** The typed values that it follows from, two or more. */
  readonly typed: readonly TypedValue[];
}

/** What the typed values say of the values of a sheet with its blocks, by their ids. */
export interface Bounds {
  /** Between which numbers a value must be. */
  of(id: string): Range;
  /** The first contradiction found. */
  readonly contradiction?: Contradiction;
}

/** The bounds of the values of `sheet`. A current that others leave can be off by `rounding` [A]. */
export function boundsOf(sheet: LinedSheet, rounding: number): Bounds {
  const all = new Relations(sheet);
  const known = new Map<string, Known>();
  const turning = new Set(
    [...all.placed.keys()].flatMap(({ at, path }) =>
      isLine(at) && flowsEitherWay(at) ? [`d:${path}id`] : [],
    ),
  );
  const isPositive = (id: string): boolean => {
    const { kind, name } = partsOf(id);
    return kind === 'device' && NEVER_NEGATIVE.has(name) && !turning.has(id);
  };
  for (const [id, x] of all.fixed) {
    const from = new Set([id]);
    known.set(id, { range: [x, x], from: [from, from] });
  }
  const at = (id: string): Known => known.get(id) ?? (isPositive(id) ? POSITIVE : UNKNOWN);
  let contradiction: Contradiction | undefined;

  /** Narrows the bounds of a value, and says whether that changed them. */
  const narrow = (id: string, next: Known): boolean => {
    const { kind, path, name } = partsOf(id);
    if (kind === 'device' && TERMINAL.has(name)) return false;
    const was = at(id);
    const [least, most] = next.range;
    if (most < 0 && isPositive(id)) {
      const typed = [...next.from[1]];
      if (name === 'id' && most < -rounding && typed.length > 1)
        contradiction ??= {
          path,
          most,
          typed: typed.map((x) => typedValue(all, x, at(x).range[0])),
        };
      return false;
    }
    const isSame = (a: number, b: number): boolean =>
      a === b || (Number.isFinite(b) && Math.abs(a - b) <= ROUNDING * Math.abs(b));
    const isLow = least > was.range[0] && !isSame(least, was.range[0]);
    const isHigh = most < was.range[1] && !isSame(most, was.range[1]);
    if (!isLow && !isHigh) return false;
    const range: Range = [isLow ? least : was.range[0], isHigh ? most : was.range[1]];
    if (range[0] <= range[1]) {
      const from = [(isLow ? next : was).from[0], (isHigh ? next : was).from[1]] as const;
      known.set(id, { range, from });
      return true;
    }
    // Two numbers for one value are one statement too many, which the count of the statements reports. A
    // number takes the place of a limit. The contradiction then shows where the limit came from.
    if (isOne(was.range) || !isOne(next.range)) return false;
    known.set(id, next);
    return true;
  };
  const numberOf = (id: string): Poly | undefined => {
    const { range } = at(id);
    return isOne(range) ? constPoly(range[0]) : undefined;
  };
  /** An expression, with a number for each value that has only one. */
  const said = ({ expr, binds }: Said): Poly =>
    normalizeSrc(expr, (name) =>
      Object.hasOwn(binds, name) ? (numberOf(binds[name]) ?? atomPoly(binds[name])) : undefined,
    );
  /** What a relation says, as a sum that is zero. */
  const rowOf = ({ id, form, across, gives, said: [a, b] = [] }: Relation): Poly => {
    if (across) {
      const ohms = constantOf(said(a));
      return ohms ? add(across, atomPoly(id), -ohms) : new Map();
    }
    if (b) return add(said(a), said(b), -1);
    return a && gives ? add(atomPoly(gives[0]), said(a), -1) : (form ?? new Map());
  };
  /** The typed values behind the numbers that a relation reads, with the one that its line types. */
  const numbersIn = (relation: Relation): ReadonlySet<string> => {
    const own = typedIn(relation);
    const numbers = relation.reads.map(at).filter(({ range }) => isOne(range));
    return new Set([
      ...(own ? [own] : []),
      ...numbers.flatMap(({ from }) => from.flatMap((ids) => [...ids])),
    ]);
  };
  /** What `row`, which is zero, says about one of its terms: the rest over the factor of that term. */
  const restOf = (row: Poly, term: string, numbers: ReadonlySet<string>): Known => {
    const c = -row.get(term)!;
    const from = [new Set(numbers), new Set(numbers)] as const;
    let [least, most] = [0, 0];
    for (const [key, k] of row) {
      if (key === term) continue;
      const x = key === '' ? ONE : factorsOf(key).length === 1 ? at(key) : UNKNOWN;
      const [low, high] = k > 0 ? [0, 1] : [1, 0];
      least += k * x.range[low];
      most += k * x.range[high];
      for (const id of x.from[low]) from[c > 0 ? 0 : 1].add(id);
      for (const id of x.from[high]) from[c > 0 ? 1 : 0].add(id);
    }
    return { range: c > 0 ? [least / c, most / c] : [most / c, least / c], from };
  };

  // The relation of an empty value has no number, so it says nothing yet.
  const relations = [
    ...[...all.laws, ...all.algebra, ...all.statements].filter(({ id }) => !all.absent.has(id)),
    ...efficiencies(all),
  ];
  for (let pass = 0, moved = true; moved && pass < MAX_PASSES; pass++) {
    moved = false;
    for (const relation of relations) {
      const row = replaced(rowOf(relation), numberOf);
      const numbers = numbersIn(relation);
      for (const term of row.keys())
        if (factorsOf(term).length === 1 && narrow(term, restOf(row, term, numbers))) moved = true;
    }
  }
  return {
    of: (id) => at(id).range,
    contradiction,
  };
}

/** The value that the line of a relation types itself, by the id of what it is typed for. The value of a
 *  resistor has the id of the current through it. */
const typedIn = ({ id, at, reads, said }: Relation): string | undefined =>
  at?.list === 'elements' ? id : said && new Set(reads).size === 1 ? reads[0] : undefined;

/** A typed value as a message names it, by its id. `number` is what the unknown with that id is. */
function typedValue({ tree, nodes }: Relations, id: string, number: number): TypedValue {
  const { kind, path, name } = partsOf(id);
  const own = id.slice(2);
  const sheet = tree.levels.get(path)?.at;
  if (kind === 'node') {
    const node = nodes.get(own);
    return { name: nodeVoltageName(node ? node.sheet + node.name : own), value: number, unit: 'V' };
  }
  if (kind === 'device') return { name: own, value: number, unit: namespaceUnit(name) };
  if (!sheet || isLine(sheet)) return { name: own, value: number };
  if (kind === 'component') {
    const element = sheet.elements?.find((e) => e.name === name);
    return element
      ? { name: own, value: Number(element.value), unit: ELEMENT_UNITS[element.kind] }
      : { name: own, value: number };
  }
  const { unit } = [...sheet.params, ...sheet.equations].find((x) => x.name === name) ?? {};
  return { name: own, value: number, unit };
}

/** That the gm/ID of each transistor is its gm over its current. */
const efficiencies = ({ tree }: Relations): Relation[] =>
  [...tree.levels.values()].flatMap(({ line, path }) => {
    const [gm, id, ratio] = ['gm', 'id', 'gm_id'].map((q) => `d:${path}${q}`);
    const product = mul(atomPoly(ratio), atomPoly(id));
    const form = product && add(atomPoly(gm), product, -1);
    return line && form ? [{ id: gm, reads: [gm, id, ratio], form }] : [];
  });
