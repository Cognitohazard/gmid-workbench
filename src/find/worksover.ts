// How far a value from outside the circuit can go, such as a supply, an input or a load, while the design
// keeps its sizes. The search is that of the feasible range of a choice. Only the design differs: it is
// sized once, with the number that the sheet has for the value, and each trial evaluates it at another one.
//
// Pure; zero DOM.

import {
  pointProbe,
  type CharacterizedDevice,
  type DeviceLookup,
  type PointProbe,
} from '../corners';
import type { HeldOptions } from '../corners/held';
import { scalarScope } from '../expr';
import { nameIn } from '../sheet';
import { NO_WARN, evalFinite } from '../sheet/scalar';
import { placeBetween, searchedIn, type Steps } from './places';
import { rangeAround, type FeasibleRange } from './range';
import { Readings } from './readings';
import type { Limit } from './result';
import type { LinedSheet } from '../sheet/lines';
import type { ConditionKey } from '../types';

/** The numbers of one value from outside at which the sized design passes every hard requirement. */
export interface WorksOver extends FeasibleRange {
  /** The range that the design must work over, with its numbers at the design point. */
  readonly asked?: readonly [number, number];
  /** Whether the design stops passing before the lower and the upper end of that range. Absent without the
   *  range, or where no value that was tried passes. */
  readonly isShort?: readonly [boolean, boolean];
  /** Where no value that was tried passes: the requirements that fail at each one that gives an operating
   *  point, or that none of them gives one. */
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

/** The requirements that fail at every value tried. A value where a point has no answer counts only where
 *  every one is like that, and the missing answer is then what fails. */
function failingAtAll(name: string, readings: Readings, { stops, value }: Steps): Limit[] {
  let left: Limit[] | undefined;
  let unanswered: Limit | undefined;
  for (const n of stops) {
    const here = new Map<string, Limit>();
    const isAnswered = readings.deciding.every((point) => {
      const { answered, margins, corner, reason } = readings.at({ [name]: value(n) }, point);
      const at = readings.probe.points[point];
      if (!answered)
        unanswered ??= { at, ...(corner ? { corner } : {}), ...(reason ? { reason } : {}) };
      for (const [id, { marginPct }] of margins)
        if (marginPct < 0 && !here.has(id)) here.set(id, { id, at, ...(corner ? { corner } : {}) });
      return answered;
    });
    if (isAnswered) left = left ? left.filter(({ id }) => here.has(id!)) : [...here.values()];
  }
  return left ?? (unanswered ? [unanswered] : []);
}

/**
 * The numbers of the value `at` of `doc`, a sheet from a file, at which the design with its present sizes
 * passes every hard requirement. It is checked at every condition, and at the ends of the operating range
 * of every other value. An end of one of those that is written with it, such as `VDD - 0.45`, moves
 * with it. What the result says of the two ends is what a feasible range says. The search has no span, and
 * the result only the name, where the value is no number, or is zero with no range to work over. `at` names
 * the value as in feasibleRange. `runs` is what runConditions returned for these arguments. Give it where you have it,
 * because the search then keeps the sizes of that design, and it calculates the design one time less.
 */
export function worksOver(
  at: string,
  doc: LinedSheet,
  device: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  base?: ConditionKey,
  opts: Pick<HeldOptions, 'settings' | 'runs'> = {},
): WorksOver {
  const name = nameIn(doc, at);
  const probe = pointProbe(doc, device, keys, deviceOf, base, opts, name);
  const p = probe.doc.params.find((q) => q.name === name);
  if (!p || !Number.isFinite(p.value)) return { name: at };

  const values = { ...probe.at({}, probe.points[0]).run.result?.values };
  const scope = scalarScope(values);
  const { operatingAxes = [] }: Pick<LinedSheet, 'operatingAxes'> = doc;
  const axis = operatingAxes.find(({ param }) => param === name);
  const ends = (axis ? [axis.lo, axis.hi] : []).flatMap(
    (end) => evalFinite(end, values, scope, NO_WARN, end) ?? [],
  );
  const span = spanOf(p.value, p.unit, ends);
  const range = ends.length === 2 ? { asked: [ends[0], ends[1]] as const } : {};
  if (!(span[0] < span[1])) return { name: at, ...range };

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
  const place = { ...range, searched: searchedIn({ steps, scale, ends: ['sweep', 'sweep'] }) };
  if (!got.ends) return { name: at, ...place, ...got, fails: failingAtAll(name, readings, steps) };
  // The value one step beyond an end fails. An asked end closer than that step can have more digits.
  const [lo, hi] = got.ends.map(({ by, at }, k) => {
    const beyond = k === 0 ? steps.at(at) - 1 : steps.at(at) + 1;
    const end = ends[k];
    return (
      !!by && end !== undefined && (k === 0 ? steps.at(end) <= beyond : steps.at(end) >= beyond)
    );
  });
  return { name: at, ...place, ...got, ...(range.asked ? { isShort: [lo, hi] as const } : {}) };
}
