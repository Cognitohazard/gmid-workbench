// The points at which a search reads its relation to find each solution in a range. Nothing says that a relation moves
// one way across a typed range, so its two ends can show no solution although several lie between them. Pure; zero DOM.

import type { Probe, Unknown } from './solvecontext';
import type { Range } from './span';

/** How a search reads its relation. */
interface Reader {
  /** The unknown's tolerance at `x`, in its own units (tolAt). */
  tol(x: number): number;
  /** The circuit calculated with the unknown at `x`; undefined when the budget ran out. */
  probe(x: number): Probe | undefined;
}

/** How close a search comes to its value where the relation does not hold yet, as a part of its tolerance: 1e-13 of
 *  the value, or of the range where that reaches zero (tolAt). A slope that is read across less than this is mostly
 *  rounding. */
export const FINEST = 1e-7;

/** Whether the relation changes sign between two points that evaluate, or is zero at the first. */
export const crosses = (p: Probe, q: Probe): boolean =>
  p.g === 0 || (p.g as number) > 0 !== (q.g as number) > 0;

/** The number of equal parts of a range whose ends are read to find each solution in it. */
export const EQUAL_PARTS = 16;

/** How many points are read around one where a relation comes closer to its target and turns away. */
const TURN_STEPS = 10;
/** How far beside a known solution, or beside the end of the numbers, a relation is read, in the tolerance of the
 *  search. */
const BESIDE = 4;
/** The last part of the way to the end of the numbers, as a part of the whole way (towardEnd). With 16 parts of a
 *  range of 1.8 V, it is the last 2 mV. */
const NEAR_END = 1 / 64;

/**
 * The relation of `u` read at the ends of the equal parts of its range: in equal steps for a voltage and where the
 * range reaches zero, and in equal ratios otherwise. Two solutions can lie in one part, and one can lie close to where
 * the numbers end. At a supply, for example, the current of a transistor goes to zero, and a node can be a few
 * microvolts away from it. So the relation is also read beside a known solution, where its numbers end (towardEnd) and
 * where it turns (aroundTurn). A point where it gives no number is left out. Nothing where the budget ran out.
 *
 * With `around`, the points are read outward from a known solution, as far as `goesOn` says.
 */
export function equalPoints(
  s: Reader,
  { lo, hi, p: { unit }, range }: Unknown,
  around?: { readonly x: number; readonly goesOn: (p: Probe) => boolean },
): (Probe | undefined)[] | undefined {
  const hasSteps = lo <= 0 || unit === 'V' || range.from === 'wiring';
  const equal = Array.from({ length: EQUAL_PARTS + 1 }, (_, i) => {
    const part = i / EQUAL_PARTS;
    if (i === EQUAL_PARTS) return hi;
    return hasSteps ? lo + (hi - lo) * part : lo * (hi / lo) ** part;
  });
  const inOrder = (all: readonly Probe[]): Probe[] => [...new Set(all)].sort((p, q) => p.x - q.x);
  const { x: at = lo, goesOn = () => true } = around ?? {};
  const by = around ? BESIDE * s.tol(at) : 0;
  const found: Probe[] = [];
  for (const way of [-1, 1]) {
    const further = equal.filter((x) => (x - at) * way >= by);
    const xs = [at + way * by, ...further].filter((x) => x >= lo && x <= hi);
    for (const x of xs.sort((a, b) => (a - b) * way)) {
      const p = s.probe(x);
      if (!p) return undefined;
      found.push(p);
      if (!goesOn(p)) break;
    }
  }
  const read = inOrder(found);
  const ends = read.slice(1).flatMap((q, i) => towardEnd(s, read[i], q));
  const points = inOrder([...read, ...ends]);
  const turns = points.slice(2).flatMap((r, i) => aroundTurn(s, points[i], points[i + 1], r));
  return inOrder([...points, ...turns]).map((p) => (p.g === undefined ? undefined : p));
}

/**
 * The points with a number on the way from one of two points to the other one, if only one of the two has a number. At
 * a supply, the numbers end at the supply itself. In all other cases, the search halves its way to their end. It goes
 * closer than its tolerance only where the relation comes closer to its target there.
 *
 * A transistor close to its supply carries less current the closer it comes. So a solution can still lie there after
 * the relation has moved away from its target. In the last part of the way (NEAR_END), the search ends where the
 * relation still moves away. It can miss a solution behind such a stretch.
 */
function towardEnd(s: Reader, p: Probe, q: Probe): Probe[] {
  if ((p.g === undefined) === (q.g === undefined)) return [];
  let [known, without] = q.g === undefined ? [p, q] : [q, p];
  const left = (): number => Math.abs(known.x - without.x);
  const besideOf = (x: number, by: number): Probe | undefined =>
    s.probe(x + Math.sign(known.x - without.x) * by * s.tol(x));
  const last = besideOf(without.x, FINEST);
  if (last?.g !== undefined) return [last];
  const found: Probe[] = [];
  const near = left() * NEAR_END;
  // A point can itself be the end of a table.
  const next = besideOf(known.x, -1);
  if (next && next.g === undefined) without = next;
  const comeTo = (edge: number): void => {
    while (left() > edge * s.tol(known.x)) {
      const m = s.probe((known.x + without.x) / 2);
      // No number lies between two neighbours, so the middle is one of the two.
      if (!m || m === known || m === without) return;
      if (m.g === undefined) without = m;
      else {
        const isAway = missOf(m) >= missOf(known);
        found.push((known = m));
        if (isAway && left() < near) return;
      }
    }
  };
  comeTo(1);
  const before = besideOf(known.x, BESIDE);
  if (before && missOf(known) < missOf(before)) comeTo(FINEST);
  return found;
}

/** How far a relation is from its target at a point. */
export const missOf = ({ g = 0 }: Probe): number => Math.abs(g);

/** A point where a relation is past its target, although it is not at three points next to each other. It is looked
 *  for only where the relation comes the closest to the target at the middle one, `q`. */
function aroundTurn(s: Reader, p: Probe, q: Probe, r: Probe): Probe[] {
  if (!p.g || !q.g || !r.g || crosses(p, q) || crosses(q, r)) return [];
  if (missOf(q) >= Math.min(missOf(p), missOf(r))) return [];
  let [low, closest, high] = [p, q, r];
  for (let i = 0; i < TURN_STEPS; i++) {
    const isLow = closest.x - low.x > high.x - closest.x;
    const m = s.probe((closest.x + (isLow ? low : high).x) / 2);
    if (m?.g === undefined) break;
    if (m.g === 0 || crosses(m, closest)) return [m];
    if (missOf(m) < missOf(closest))
      [low, closest, high] = isLow ? [low, m, closest] : [closest, m, high];
    else if (isLow) low = m;
    else high = m;
  }
  return [];
}

/** Each part between two of these points that the relation crosses its target in, from the low end up. */
export const crossedParts = (points: readonly (Probe | undefined)[]): Range[] =>
  points.flatMap((q, i): Range[] => {
    const p = points[i - 1];
    // A root at a point belongs to the part below it.
    const isBelow = p?.g === 0 && !!points[i - 2];
    return p && q && !isBelow && (q.g === 0 || crosses(p, q)) ? [[p.x, q.x]] : [];
  });
