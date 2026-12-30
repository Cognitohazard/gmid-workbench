// Which quantities of a transistor follow from which others. Its length, its drain, body and gate voltages, and its
// width fix a transistor, so each other quantity changes with these five. A quantity follows from some others where
// its change is known as soon as theirs are. The definitions in the namespace tell that a gm/ID follows from a gm and
// a current, and no table is read. Pure; zero DOM.

import { createEngine, scalarScope } from '../expr';
import { BASE_KEYS, DERIVED_QUANTITIES } from '../namespace';
import { quantitiesIn, widthInvariant } from './width';

/** The coordinate that another name stands for: a sheet writes the length as L, and a table the width as w. */
const COORDINATE_OF: Readonly<Record<string, string>> = { L: 'l', w: 'W' };

const ENGINE = createEngine();
/** The step of a coordinate that shows how a quantity changes with it. */
const STEP = 1e-4;
/** What is left of a change that the others explain, from the rounding alone. */
const ROUNDING = 1e-6;

/** A number from 0.5 to 1.5 for a stored quantity and a coordinate. It stands for how the one changes with the other,
 *  so no two of them change alike by accident. */
function slopeOf(quantity: string, coordinate: string): number {
  let h = 2166136261;
  for (const c of `${quantity} ${coordinate}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return 0.5 + (h >>> 0) / 2 ** 32;
}

type Point = Readonly<Record<string, number>>;

/** A quantity of a made-up transistor. */
function valueAt(q: string, at: Point): number {
  const coordinate = COORDINATE_OF[q] ?? q;
  if (coordinate in at) return at[coordinate];
  const definition = BASE_KEYS.has(q) ? undefined : DERIVED_QUANTITIES.find((d) => d.key === q);
  if (!definition) {
    const { W, ...place } = at;
    const sum = Object.entries(place).reduce((s, [x, v]) => s + slopeOf(q, x) * v, 0);
    return Math.exp(sum) * (widthInvariant(q) ? 1 : W);
  }
  const read = Object.fromEntries(quantitiesIn(q).map((x) => [x, valueAt(x, at)]));
  return ENGINE.compile(definition.expr).eval(scalarScope(read)) as number;
}

/** How a quantity changes with each coordinate. */
function changesOf(q: string, coordinates: readonly string[]): number[] {
  const at: Point = Object.fromEntries(coordinates.map((x) => [x, 1]));
  const changes = coordinates.map((x) => {
    const [up, down] = [1 + STEP, 1 - STEP].map((v) => valueAt(q, { ...at, [x]: v }));
    return (up - down) / (up + down) / STEP;
  });
  const size = Math.hypot(...changes);
  return changes.map((v) => (size ? v / size : 0));
}

/** The quantities of a list that do not follow from the ones before them. A table has only some of the `axes` l, vds
 *  and vsb, and the transistor has fixed values of the others. Two more quantities than axes fix a transistor, so the
 *  answer has at most that many. */
export function independentOf(quantities: readonly string[], axes: readonly string[]): string[] {
  const coordinates = [...axes, 'vgs', 'W'];
  const known: number[][] = [];
  return quantities.filter((q) => {
    // What is left of its change after the change along each known direction is taken away.
    let left = changesOf(q, coordinates);
    for (const direction of [...known, ...known]) {
      const along = left.reduce((s, v, i) => s + v * direction[i], 0);
      left = left.map((v, i) => v - along * direction[i]);
    }
    const size = Math.hypot(...left);
    if (size < ROUNDING) return false;
    known.push(left.map((v) => v / size));
    return true;
  });
}
