// What the typed values and Kirchhoff's current law alone say about the values of a sheet file, where it is
// known which way the current of some transistors flows (directions.ts). No table is read and nothing is
// searched. In a differential pair, M1.id = 20 µA shows that the tail current is at least 20 µA, whatever the
// other half carries, because that half can only add to it. A tail current that is typed at 10 µA contradicts
// it, because the other half would need −10 µA. Pure; zero DOM.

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
import { isLine } from './lines';
import {
  isRequired,
  type Relation,
  type Relations,
  type Said,
  type StatementPlace,
} from './relations';
import type { Range } from './span';
import type { TypedValue } from './states';
import { partsOf } from './meaning';
import { ELEMENT_UNITS } from './types';

const ANY: Range = [-Infinity, Infinity];

/** Which way a current flows: 1 the way that the sheet draws its transistor, or from the first node of its
 *  component to the second one, and -1 the other way. */
export type Direction = 1 | -1;

/** The direction of each current that is known, by its id. */
export type Directions = ReadonlyMap<string, Direction>;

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
const NEGATIVE: Known = { ...UNKNOWN, range: [-Infinity, 0] };
const ONE: Known = { ...UNKNOWN, range: [1, 1] };

/** A transistor that the typed values give a current against its direction. */
export interface Contradiction {
  /** The path of the transistor. */
  readonly path: string;
  /** The current that is the nearest one to its direction. */
  readonly nearest: number;
  /** The typed values that it follows from. For a transistor that conducts only as it is drawn, two or more. */
  readonly typed: readonly TypedValue[];
}

/** What the typed values say of the values of a sheet with its blocks, by their ids. */
export interface Bounds {
  /** Between which numbers a value must be. */
  of(id: string): Range;
  /** The first contradiction found. */
  readonly contradiction?: Contradiction;
  /** What an expression says, with a number for each value that has only one. */
  readonly said: (of: Pick<Said, 'expr' | 'binds'>) => Poly;
  /** What a relation says in the same way, as a sum that is zero. */
  readonly rowOf: (relation: Relation) => Poly;
}

/** The bounds of the values of a sheet. A current that others leave can be off by `rounding` [A]. They rest on
 *  no statement of the lists `without`, where `required` is what a circuit has to give (isRequired). */
export function typedBounds(
  all: Relations,
  {
    rounding,
    directions,
    without = [],
  }: {
    readonly rounding: number;
    readonly directions: Directions;
    readonly without?: readonly StatementPlace['list'][];
  },
): Bounds {
  const known = new Map<string, Known>();
  for (const [id, x] of all.fixed) {
    const from = new Set([id]);
    known.set(id, { range: [x, x], from: [from, from] });
  }
  const conductsBothWays = (path: string): boolean => !!all.tree.levels.get(path)?.line?.bothWays;
  /** The direction of a current. A transistor that conducts the way it is drawn has a positive gm too, and so has
   *  one that conducts both ways, whichever way that is. */
  const directionOf = (id: string): Direction | undefined => {
    const { kind, path, name } = partsOf(id);
    if (kind !== 'device' || name !== 'gm') return directions.get(id);
    const way = directions.get(`d:${path}id`);
    return way === 1 || (way && conductsBothWays(path)) ? 1 : undefined;
  };
  const BY_DIRECTION = { [1]: POSITIVE, [-1]: NEGATIVE };
  const at = (id: string): Known => {
    const own = known.get(id);
    if (own) return own;
    const direction = directionOf(id);
    return direction ? BY_DIRECTION[direction] : UNKNOWN;
  };
  let contradiction: Contradiction | undefined;

  /** Narrows the bounds of a value, and says whether that changed them. */
  const narrow = (id: string, next: Known): boolean => {
    const { kind, path, name } = partsOf(id);
    if (kind === 'device' && TERMINAL.has(name)) return false;
    const was = at(id);
    const [least, most] = next.range;
    const way = kind === 'device' ? directionOf(id) : undefined;
    const isBothWays = conductsBothWays(path);
    if (way && (way === 1 ? most < 0 : isBothWays && least > 0)) {
      const end = way === 1 ? 1 : 0;
      const nearest = next.range[end];
      const typed = [...next.from[end]];
      // Where one conducts both ways, the circuit alone gives its direction, so one typed current can contradict it.
      if (name === 'id' && Math.abs(nearest) > rounding && (typed.length > 1 || isBothWays))
        contradiction ??= {
          path,
          nearest,
          typed: typed.map((x) => typedValue(all, x, x === id ? nearest : at(x).range[0])),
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
  const said: Bounds['said'] = ({ expr, binds }) =>
    normalizeSrc(expr, (name) =>
      Object.hasOwn(binds, name) ? (numberOf(binds[name]) ?? atomPoly(binds[name])) : undefined,
    );
  /** What a relation says, as a sum that is zero. */
  const rowOf: Bounds['rowOf'] = ({ id, form = new Map(), across, gives, said: [a, b] = [] }) => {
    let row: Poly = form;
    if (across) {
      const ohms = constantOf(said(a));
      row = ohms ? add(across, atomPoly(id), -ohms) : new Map();
    } else if (b) row = add(said(a), said(b), -1);
    else if (a && gives) row = add(atomPoly(gives[0]), said(a), -1);
    return replaced(row, numberOf);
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
  const isLeftOut = (r: Relation): boolean =>
    without.some((list) => (list === 'required' ? isRequired(r) : list === r.at?.list));
  const statements = all.statements.filter((r) => !isLeftOut(r));
  const relations = [
    ...[...all.laws, ...all.algebra, ...statements].filter(({ id }) => !all.absent.has(id)),
    ...efficiencies(all, directions),
  ];
  for (let pass = 0, moved = true; moved && pass < MAX_PASSES; pass++) {
    moved = false;
    for (const relation of relations) {
      const row = rowOf(relation);
      const numbers = numbersIn(relation);
      for (const term of row.keys())
        if (factorsOf(term).length === 1 && narrow(term, restOf(row, term, numbers))) moved = true;
    }
  }
  return {
    of: (id) => at(id).range,
    contradiction,
    said,
    rowOf,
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

/** That the gm/ID of each transistor is its gm over its current. The gm and the gm/ID of one that conducts both ways
 *  are positive in both directions, so its direction has to be known. */
const efficiencies = ({ tree }: Relations, directions: Directions): Relation[] =>
  [...tree.levels.values()].flatMap(({ line, path }) => {
    const [gm, id, ratio] = ['gm', 'id', 'gm_id'].map((q) => `d:${path}${q}`);
    const way = line?.bothWays ? directions.get(id) : 1;
    const product = mul(atomPoly(ratio), atomPoly(id));
    const form = way && product && add(atomPoly(gm), product, -way);
    return line && form ? [{ id: gm, reads: [gm, id, ratio], form }] : [];
  });
