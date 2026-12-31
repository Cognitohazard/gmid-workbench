// The limits of the requirements after a change of their results. A designer can type `T0 >= 45 dB` before
// `T0 = dB(x)`, or make a ratio of T0 later. The limit is 45 dB each time.
//
// Pure; zero DOM.

import { at, entryOf, listOf, readsOf } from './entries';
import { RATIO, fieldAt, isRatioIn, resultsOf, unitsIn } from './fields';
import type { FileParam } from './form';
import { inDesign, inSheet, named, statedAt, withParam, type Pair } from './pair';
import { rescaled } from './scale';
import { isNamedAfter, type Refused, type UnitOf } from './typed';

/**
 * The pair after a change, with each typed limit on the scale of its result, or why a limit has no number
 * there. A limit that the designer named stays, and so do an expression and a limit that something else reads,
 * because its number would change there too.
 */
export function withLimits(before: Pair, after: Pair): Pair | Refused {
  if (before.sheet === after.sheet) return after;
  const was = resultsOf(before.sheet);
  const is = resultsOf(after.sheet);
  let next = after;
  for (const [i, { lhs }] of listOf(after.sheet, 'checks').entries()) {
    const old = was(lhs);
    const { units, scale } = is(lhs);
    if (scale === undefined || scale === old.scale) continue;
    const [check, path] = [
      ['checks', i],
      ['checks', i, 'rhs'],
    ];
    const field = fieldAt(after.sheet, path)!;
    const { by, param, paramAt, address, held } = statedAt(after, path);
    if (param ? !isNamedAfter(by, field) || readsOf(after.sheet, address) > 1 : by !== undefined)
      continue;
    const { value } = held;
    if (value !== undefined && typeof value !== 'number') continue;
    // A limit without a unit was typed for the result as it was.
    const stated = param
      ? unitsIn(param).unit
      : isRatioIn(at(before.sheet, check), old.units)
        ? RATIO
        : undefined;
    const from = stated ?? (old.scale && (old.units.unit ?? '1'));
    const to = scale === 'plain' ? (units.unit ?? RATIO) : scale;
    if (from === undefined || rescaled(1, from, to) === undefined) continue;
    const ends = Object.entries(held.operatingRange ?? {}).map(([end, x]) => [
      end,
      rescaled(x, from, to),
    ]);
    const other = value === undefined ? undefined : rescaled(value, from, to);
    const isLost = (x: unknown): boolean => x !== undefined && !Number.isFinite(x);
    if (isLost(other ?? (value === undefined ? undefined : NaN)) || ends.some(([, x]) => isLost(x)))
      return { refused: `The limit of ${String(lhs)} has no value in ${to}. Change it first.` };
    const shown: UnitOf = { unit: to, displayUnit: from === 'dB' ? 'dB' : undefined };
    const number = {
      ...held,
      value: other,
      ...(ends.length ? { operatingRange: Object.fromEntries(ends) } : {}),
    };
    // The requirement has the unit of its result, so the limit needs no name of its own there.
    const isOfResult =
      field.unit === to || (field.unit === undefined && shown.displayUnit === 'dB');
    if (isOfResult && !held.operatingRange) {
      const bare = param
        ? inDesign(inSheet(inSheet(next, path, undefined), paramAt!, undefined), address, {})
        : next;
      const own = statedAt(bare, path).address;
      next = inDesign(inSheet(bare, [...check, 'displayUnit'], shown.displayUnit), own, number);
    } else if (param) {
      const entry = entryOf(next.sheet, 'value', address)!;
      const kept = at(next.sheet, entry) as FileParam;
      next = inDesign(withParam(next, entry, { ...kept, ...shown }), address, number);
    } else next = named(inDesign(next, address, number), path, { ...field, ...shown });
  }
  return next;
}
