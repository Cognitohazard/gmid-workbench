// What the typed values and Kirchhoff's current law alone say about the values of a sheet file. No table
// is read and nothing is searched. In a differential pair, M1.id = 20 µA shows that the tail current is at
// least 20 µA, whatever the other half carries, because no transistor carries a negative current. Pure;
// zero DOM.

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
import type { LinedSheet } from './lines';
import { Relations, type Relation, type Said } from './relations';
import type { Range } from './span';
import { partsOf } from './structure';

const ANY: Range = [-Infinity, Infinity];

/** The quantities of a transistor that are never negative. A transistor whose current may flow both ways
 *  has a key that no sheet is calculated with. */
const NEVER_NEGATIVE: ReadonlySet<string> = new Set(['id', 'gm']);

/** The voltages of a transistor. A line reads one with the sign that it has in the table, and no table is
 *  read here, so nothing follows from them. */
const TERMINAL: ReadonlySet<string> = new Set(['vgs', 'vds', 'vsb']);

/** The most often that the relations are gone through. Each time, a bound can pass on to the next node. */
const MAX_PASSES = 50;

/** How much smaller than its size a change of a bound has to be to count as rounding. */
const ROUNDING = 1e-8;

const isOne = ([least, most]: Range): boolean => least === most;

/** Between which numbers each value of a sheet with its blocks must be, by its id. */
export function boundsOf(sheet: LinedSheet): (id: string) => Range {
  const all = new Relations(sheet);
  const bounds = new Map<string, Range>([...all.fixed].map(([id, x]) => [id, [x, x]]));
  const of = (id: string): Range => {
    const { kind, name } = partsOf(id);
    const isPositive = kind === 'device' && NEVER_NEGATIVE.has(name);
    return bounds.get(id) ?? (isPositive ? [0, Infinity] : ANY);
  };
  /** Narrows the bounds of a value, and says whether that changed them. */
  const narrow = (id: string, [least, most]: Range): boolean => {
    const { kind, name } = partsOf(id);
    if (kind === 'device' && TERMINAL.has(name)) return false;
    const [lo, hi] = of(id);
    const next: [number, number] = [Math.max(lo, least), Math.min(hi, most)];
    // Two statements that contradict each other are a finding of their own.
    if (!(next[0] <= next[1])) return false;
    const isSame = (a: number, b: number): boolean =>
      a === b || (Number.isFinite(b) && Math.abs(a - b) <= ROUNDING * Math.abs(b));
    if (isSame(next[0], lo)) next[0] = lo;
    if (isSame(next[1], hi)) next[1] = hi;
    if (next[0] === lo && next[1] === hi) return false;
    bounds.set(id, next);
    return true;
  };
  const numberOf = (id: string): Poly | undefined => {
    const b = of(id);
    return isOne(b) ? constPoly(b[0]) : undefined;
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

  // The relation of an empty value has no number, so it says nothing yet.
  const relations = [
    ...[...all.laws, ...all.algebra, ...all.statements].filter(({ id }) => !all.absent.has(id)),
    ...efficiencies(all),
  ];
  for (let pass = 0, moved = true; moved && pass < MAX_PASSES; pass++) {
    moved = false;
    for (const relation of relations) {
      const row = replaced(rowOf(relation), numberOf);
      for (const [term, c] of row)
        if (factorsOf(term).length === 1 && narrow(term, restOver(row, term, -c, of))) moved = true;
    }
  }
  return of;
}

/** What `sum`, which is zero, says about one of its terms: the rest of it over `c`. */
function restOver(sum: Poly, term: string, c: number, of: (id: string) => Range): Range {
  let [least, most] = [0, 0];
  for (const [key, k] of sum) {
    if (key === term) continue;
    const [a, b] = key === '' ? [1, 1] : factorsOf(key).length === 1 ? of(key) : ANY;
    least += k > 0 ? k * a : k * b;
    most += k > 0 ? k * b : k * a;
  }
  return c > 0 ? [least / c, most / c] : [most / c, least / c];
}

/** That the gm/ID of each transistor is its gm over its current. */
const efficiencies = ({ tree }: Relations): Relation[] =>
  [...tree.levels.values()].flatMap(({ line, path }) => {
    const [gm, id, ratio] = ['gm', 'id', 'gm_id'].map((q) => `d:${path}${q}`);
    const product = mul(atomPoly(ratio), atomPoly(id));
    const form = product && add(atomPoly(gm), product, -1);
    return line && form ? [{ id: gm, reads: [gm, id, ratio], form }] : [];
  });
