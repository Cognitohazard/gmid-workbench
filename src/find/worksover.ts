// How far a value from outside the circuit can go, such as a supply, an input or a load, while the design
// keeps its sizes. The search is that of the feasible range of a choice. Only the design differs: it is
// sized once, with the number that the sheet has for the value, and each trial evaluates it at another one.
//
// Pure; zero DOM.

import { pointProbe, type PointProbe } from '../corners';
import { scalarScope } from '../expr';
import type { SheetDoc } from '../sheet';
import { NO_WARN, evalFinite } from '../sheet/scalar';
import { placeBetween, searchedIn, type Steps } from './places';
import { rangeAround, type FeasibleRange, type SheetAsked } from './range';
import { Readings } from './readings';
import type { Limit } from './result';

/** The numbers of one value from outside at which the sized design passes every hard requirement. */
export interface WorksOver extends FeasibleRange {
  /** The range that the design must work over, with its numbers at the design point. */
  readonly asked?: readonly [number, number];
  /** Where no value that was tried passes: the requirements that fail at each one that gives an operating
   *  point. */
  readonly fails?: readonly Limit[];
}

/** Two numbers that differ by no more than this part are the same quantity, found in two ways. */
const SAME = 1e-4;
const isSame = (a: number, b: number): boolean =>
  Math.abs(a - b) <= SAME * Math.max(Math.abs(a), Math.abs(b));

/** Where the search looks: a voltage from half of its value to one and a half times it, and anything else
 *  a decade each way. The range that the design must work over is always inside. */
function spanOf(value: number, unit: string | undefined, asked: readonly number[]) {
  const [lo, hi] = [Math.min(value, ...asked), Math.max(value, ...asked)];
  if (unit !== 'V') return [lo > 0 ? lo / 10 : lo * 10, hi > 0 ? hi * 10 : hi / 10] as const;
  const half = Math.abs(value) / 2;
  return [Math.min(lo, value - half), Math.max(hi, value + half)] as const;
}

/** The requirements that only repeat the range that `name` must work over: one side is the value itself,
 *  and the other is an end of that range. With them, the search would stop at that end. */
function repeating(
  probe: PointProbe,
  name: string,
  value: number,
  asked: readonly number[],
): ReadonlySet<string> {
  const tried = [...new Set([value, ...asked])];
  if (tried.length < 2) return new Set();
  const [first, ...others] = tried.map((x) => {
    const { checks } = probe.at({ [name]: x }, probe.points[0]);
    return asked.map((end) => {
      const repeats = [...checks].filter(([, { lhsValue: a, rhsValue: b }]) =>
        isSame(a, x) ? isSame(b, end) : isSame(b, x) && isSame(a, end),
      );
      return new Set(repeats.map(([id]) => id));
    });
  });
  return new Set(
    first.flatMap((ids, end) => [...ids].filter((id) => others.every((at) => at[end].has(id)))),
  );
}

/** The requirements that fail at every value tried. A value where a point has no answer names none. */
function failingAtAll(name: string, readings: Readings, { stops, value }: Steps): Limit[] {
  let left: Limit[] | undefined;
  for (const n of stops) {
    const here = new Map<string, Limit>();
    const isAnswered = readings.deciding.every((point) => {
      const { answered, margins, corner } = readings.at({ [name]: value(n) }, point);
      const at = readings.probe.points[point];
      for (const [id, { marginPct }] of margins)
        if (marginPct < 0 && !here.has(id)) here.set(id, { id, at, ...(corner ? { corner } : {}) });
      return answered;
    });
    if (isAnswered) left = left ? left.filter(({ id }) => here.has(id!)) : [...here.values()];
  }
  return left ?? [];
}

/**
 * The numbers of the value `name` of `doc`, a sheet from a file, at which the design with its present sizes
 * passes every hard requirement. It is checked at every condition, and at the ends of the operating range
 * of every other value. An end of one of those that is written with `name`, such as `VDD - 0.45`, moves
 * with it. What the result says of the two ends is what a feasible range says. The search has no span, and
 * the result only the name, where the value is no number, or is zero with no range to work over.
 */
export function worksOver(name: string, ...asked: SheetAsked): WorksOver {
  const [doc, device, keys, deviceOf, refs, base, opts] = asked;
  const probe = pointProbe(doc, device, keys, deviceOf, refs, base, opts, name);
  const p = probe.doc.params.find((q) => q.name === name);
  if (!probe.doc.fromFile || !p || !Number.isFinite(p.value)) return { name };

  const values = { ...probe.at({}, probe.points[0]).run.result?.values };
  const scope = scalarScope(values);
  const { operatingAxes = [] }: Pick<SheetDoc, 'operatingAxes'> = doc;
  const axis = operatingAxes.find(({ param }) => param === name);
  const ends = (axis ? [axis.lo, axis.hi] : []).flatMap(
    (end) => evalFinite(end, values, scope, NO_WARN, end) ?? [],
  );
  const span = spanOf(p.value, p.unit, ends);
  const range = ends.length === 2 ? { asked: [ends[0], ends[1]] as const } : {};
  if (!(span[0] < span[1])) return { name, ...range };

  const { steps, scale } = placeBetween(...span, p.value);
  const repeats = repeating(probe, name, p.value, ends);
  const counted: PointProbe = {
    ...probe,
    at: (set, point) => {
      const got = probe.at(set, point);
      const checks = [...got.checks].filter(([id]) => !repeats.has(id));
      return repeats.size ? { ...got, checks: new Map(checks) } : got;
    },
  };
  const readings = new Readings(counted, { [name]: p.value });
  const got = rangeAround(p, readings, steps, 'nearest');
  return {
    name,
    ...range,
    searched: searchedIn({ steps, scale, ends: ['sweep', 'sweep'] }),
    ...got,
    ...(got.none ? { fails: failingAtAll(name, readings, steps) } : {}),
  };
}
