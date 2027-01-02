// Two transistors of one table in one calculation, such as a matched pair or the two sides of a mirror. Each one is a mix
// of table points by itself, so alone they could take different sides of the table at the same gate voltage. The
// difference of their current densities follows from the differences of their voltages: gm/ID for V_GS, and gds/ID for
// V_DS. The table gives the least and the greatest of these slopes, so two lines hold the difference. Pure; zero DOM.

import type { Range } from '../span';
import { isNumber, numberLine, plusLine, timesLine, type Line, type Lines } from './lines';
import type { Mix } from './transistor';

const GATE = [{ of: new Map([['vgs', 1]]) }];
const SATURATED = [{ of: new Map([['vdsat', 1]]) }];

/** A step of V_DS inside which a transistor counts as saturated at both ends where it is so at one. */
const NEAR = 1e-3;

const hull = (a: Range, b: Range): Range => [Math.min(a[0], b[0]), Math.max(a[1], b[1])];

/** The steps of an axis that a range touches. */
function stepsIn(axis: ArrayLike<number>, [low, high]: Range): [from: number, to: number] {
  let from = 0;
  while (from + 2 < axis.length && axis[from + 1] <= low) from++;
  let to = from + 1;
  while (to + 1 < axis.length && axis[to] < high) to++;
  return [from, Math.min(to, axis.length - 1)];
}

/** How many parts the range of V_GS has, to add up what V_DS changes at each V_GS. */
const GATES = 64;

/** How ln(I/W) changes with V_GS, V_DS and V_SB, and how far a read is off at most. */
interface Slopes {
  readonly of: readonly [gate: Range, drain: Range, body: Range];
  /** The most that it changes with V_DS alone, over the whole range. */
  readonly drain: number;
  readonly off: number;
}

/** The slopes between the operating points of two transistors. On the way from one to the other, V_GS, V_DS and V_SB stay
 *  between those of the two. Where both are saturated, so is each place on the way, because V_dsat rises with V_GS and
 *  V_DS can change where V_GS is the lower one. A transistor whose gate is at its drain has V_DS at V_GS, and the same
 *  holds for it. */
function slopesBetween(a: Mix, b: Mix): Slopes | undefined {
  const { densities, vds, vsb } = a.points;
  const gates = hull(a.gates, b.gates);
  const [d0, d1] = stepsIn(vds, hull(a.rangeOf(1), b.rangeOf(1)));
  const [s0, s1] = vsb.length > 1 ? stepsIn(vsb, hull(a.rangeOf(2), b.rangeOf(2))) : [0, 0];
  const isSated = [a, b].some(({ asked }) => asked.region === 'saturation');
  const isFree = [a, b].some(
    ({ asked, apart }) => asked.region !== 'saturation' && apart === undefined,
  );
  const aparts = [a, b]
    .filter(({ asked }) => asked.region !== 'saturation')
    .map((x) => x.apart ?? 0);
  const [gate] = a.points.over(GATE, s0, s1);
  const [vdsat] = isSated && !isFree ? a.points.over(SATURATED, s0, s1) : [undefined];
  if (!gate) return undefined;
  /** Whether a transistor can be at a point of the table, or on the way between the two. */
  const canBeAt = (k: number, i: number): boolean => {
    if (isFree || (isSated && !vdsat)) return true;
    const drain = vds[i % vds.length] + NEAR;
    return (
      (!!vdsat && drain + vdsat.marginAt(k, i) >= vdsat.values[k][i]) ||
      aparts.some((apart) => drain + gate.marginAt(k, i) >= gate.values[k][i] - apart)
    );
  };
  const of: [Range, Range, Range] = [
    [Infinity, -Infinity],
    [Infinity, -Infinity],
    [Infinity, -Infinity],
  ];
  const n = vds.length;
  let off = 0;
  let drain = 0;
  const lastBody = Math.max(s1, s0 + 1);
  const part = (gates[1] - gates[0]) / GATES || 1;
  const partOf = (v: number): number =>
    Math.min(Math.max(Math.floor((v - gates[0]) / part), 0), GATES - 1);
  for (let s = s0; s < lastBody; s++) {
    const bodies = s1 > s0 ? [s - s0, s - s0 + 1] : [0];
    const changes = new Float64Array(GATES);
    for (let d = d0; d < d1; d++) {
      const steepest = new Float64Array(GATES);
      const width = vds[d + 1] - vds[d];
      for (let j = 0; j + 1 < densities.length; j++) {
        const at = j * n + d;
        const corners = [at, at + 1, at + n, at + n + 1];
        let [low, high, margin] = [Infinity, -Infinity, 0];
        let isReached = false;
        for (const k of bodies)
          for (const i of corners) {
            const v = gate.values[k][i];
            if (v < low) low = v;
            if (v > high) high = v;
            margin = Math.max(margin, gate.marginAt(k, i));
            isReached ||= canBeAt(k, i);
          }
        if (!isReached || !(high + margin >= gates[0]) || !(low - margin <= gates[1])) continue;
        const step = densities[j + 1] - densities[j];
        let [least, most] = [Infinity, 0];
        for (const k of bodies)
          for (const i of [at, at + 1]) {
            const rise = (gate.values[k][i + n] - gate.values[k][i]) / step;
            least = Math.min(least, rise);
            most = Math.max(most, rise);
          }
        if (!(least > 0)) return undefined;
        const add = (axis: number, drop: number): number => {
          const ends = [drop / least, drop / most];
          of[axis] = hull(of[axis], [Math.min(...ends), Math.max(...ends)]);
          return Math.max(...ends.map(Math.abs));
        };
        add(0, 1);
        let steep = 0;
        for (const k of bodies)
          for (const i of [at, at + n])
            steep = Math.max(steep, add(1, (gate.values[k][i] - gate.values[k][i + 1]) / width));
        for (let g = partOf(low - margin); g <= partOf(high + margin); g++)
          steepest[g] = Math.max(steepest[g], steep);
        if (bodies.length > 1)
          for (const i of corners)
            add(2, (gate.values[bodies[0]][i] - gate.values[bodies[1]][i]) / (vsb[s + 1] - vsb[s]));
        off = Math.max(off, margin / least);
      }
      for (let g = 0; g < GATES; g++) changes[g] += steepest[g] * width;
    }
    drain = Math.max(drain, ...changes);
  }
  return of[0][0] === Infinity ? undefined : { of, drain, off };
}

/** The line that a slope times a difference is never above, or never below with `side` -1. The slope is inside a range. */
function beside(lines: Lines, difference: Line, [least, most]: Range, side: 1 | -1): Line {
  const [low, high] = lines.rangeOf(difference);
  if (!(high > low)) return timesLine(difference, side > 0 === difference.k > 0 ? most : least);
  const at = (x: number): number => (side > 0 === x > 0 ? most : least) * x;
  const slope = (at(high) - at(low)) / (high - low);
  return plusLine(numberLine(at(low) - slope * low), difference, slope);
}

/** Says by how much the current densities of two transistors can differ. They have to read the same table. */
export function tie(lines: Lines, a: Mix, b: Mix): void {
  const slopes = slopesBetween(a, b);
  if (!slopes) return;
  const [vds, vsb, vgs] = [0, 1, 2].map((i) => plusLine(a.asked.volts[i], b.asked.volts[i], -1));
  const apart = plusLine(a.density, b.density, -1);
  const isNone = (x: Line): boolean => isNumber(x) && Math.abs(x.k) < 1e-12;
  for (const side of [1, -1] as const) {
    const [gate, drain, body] = [vgs, vds, vsb].map((difference, i) =>
      isNone(difference) ? numberLine(0) : beside(lines, difference, slopes.of[i], side),
    );
    const drains = isNone(vsb) && !isNone(vds) ? [drain, numberLine(side * slopes.drain)] : [drain];
    for (const by of drains) {
      const most = [gate, by, body].reduce((sum, line) => plusLine(sum, line));
      lines.atMost(
        plusLine(timesLine(plusLine(apart, most, -1), side), numberLine(-2 * slopes.off)),
      );
    }
  }
}
