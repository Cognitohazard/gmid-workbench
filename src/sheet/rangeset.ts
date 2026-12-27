// The values that the axes of an operating range take at one of its ends, by the values of the design point, and why
// an end has none. Pure; zero DOM.

import { CONSTANTS } from '../constants';
import { namesOf, scalarScope } from '../expr';
import type { LinedSheet } from './lines';
import { quantityText } from './quantity';
import { NO_WARN, evalFinite } from './scalar';
import type { Cause } from './states';
import { treeOf } from './structure';
import type { EndOfRange } from './turnround';
import { addressOf, axisEndName, withAddresses, withDots, type RangePoint } from './types';
import { expressionProblem } from './units';

/** Why a range end's `set` expression gives no number against the design run, by the withholding
 *  rule: an expression that is not read (expressionProblem); a name that no entry declares; else a
 *  number that is not finite. */
function rangeEndCause(
  doc: LinedSheet,
  end: string,
  param: string,
  expr: unknown,
  values: Readonly<Record<string, number>>,
): Cause {
  const read = String(expr);
  const expression = withDots(read);
  const rangeEnd = { name: end, param, expression };
  const reason = 'did not evaluate to a finite number against the base result';
  const syntax = expressionProblem(doc, read);
  if (syntax)
    return {
      kind: 'cannot-evaluate',
      data: {
        why: 'syntax',
        name: expression,
        reason,
        syntax,
        rangeEnd,
      },
    };
  const undeclared = namesOf(read).find(
    (n) =>
      !Object.prototype.hasOwnProperty.call(values, n) &&
      !Object.prototype.hasOwnProperty.call(CONSTANTS, n),
  );
  return {
    kind: 'cannot-evaluate',
    data:
      undeclared !== undefined
        ? {
            why: 'not-defined',
            name: undeclared,
            reason,
            rangeEnd,
            ...treeOf(doc).noMeaningIn([undeclared], ''),
          }
        : { why: 'not-finite', name: expression, reason, rangeEnd },
  };
}

/** The values that the axes take at a point of the operating range, by the values of the design point. Where one of
 *  its entries gives none, it is the failure of that entry. */
export function setAt(
  rangeEnd: RangePoint,
  doc: LinedSheet,
  base: Readonly<Record<string, number>>,
): {
  readonly set: Record<string, number>;
  /** The value of each axis param here and at the design point. */
  readonly ends: readonly EndOfRange[];
  readonly failed?: { error: string; cause: Cause };
} {
  const set: Record<string, number> = {};
  const ends: EndOfRange[] = [];
  const failed = (error: string, cause: Cause) => ({ set, ends, failed: { error, cause } });
  // Each expression reads the base result, with each axis param at its value at this corner. They are set
  // in the order the axes read each other: an axis param not yet set is no value at all, never its design
  // value.
  const values: Record<string, number> = { ...base };
  for (const { param } of rangeEnd.corner) delete values[param];
  const scope = scalarScope(values);
  const evalAt = (expr: string): number | undefined =>
    expressionProblem(doc, expr)
      ? undefined
      : evalFinite(expr, values, scope, NO_WARN, `range end ${rangeEnd.name}`);
  const axes = new Map((doc.operatingAxes ?? []).map((a) => [a.param, a]));
  for (const [param, expr] of Object.entries(rangeEnd.set)) {
    const v = evalAt(expr);
    if (v === undefined)
      return failed(
        `range end "${rangeEnd.name}": set ${addressOf(param)} = "${withAddresses(expr)}" did not evaluate to a finite ` +
          `number against the base result`,
        rangeEndCause(doc, rangeEnd.name, param, expr, values),
      );
    // At a corner the axis's two ends are read together: an axis whose low end lies above its high
    // end here claims no range at this corner, and the corner is not asked.
    const axis = axes.get(param)!;
    const atLo = rangeEnd.corner.some((c) => c.param === param && c.end === 'lo');
    const other = atLo ? axis.hi : axis.lo;
    const w = evalAt(other);
    if (w === undefined)
      return failed(
        `range end "${rangeEnd.name}": the ${addressOf(param)} axis's ${atLo ? 'high' : 'low'} end "${withAddresses(other)}" ` +
          `did not evaluate to a finite number against the base result`,
        rangeEndCause(doc, axisEndName({ param, end: atLo ? 'hi' : 'lo' }), param, other, values),
      );
    const [lo, hi] = atLo ? [v, w] : [w, v];
    const unit = doc.params.find((p) => p.name === param)?.unit;
    // A sheet file claims the design point as a point of its range. An end that it leaves out is at the
    // design point, so there the other end is the wrong one, whatever the order of the two.
    const value = base[param];
    const reversed = lo > hi && value !== lo && value !== hi;
    if (!reversed && (value < lo || value > hi)) {
      const message = `the operating range of ${addressOf(param)} does not hold its value, ${quantityText(value, unit)}`;
      return failed(`range end "${rangeEnd.name}": ${message}`, {
        kind: 'not-determined',
        data: {
          why: 'operating-range',
          names: [rangeEnd.name],
          message,
          outside: { param, ...(unit ? { unit } : {}), value },
        },
      });
    }
    if (lo > hi) {
      const message = `the ${addressOf(param)} axis runs from ${quantityText(lo)} down to ${quantityText(hi)} at this corner: its low end lies above its high end`;
      return failed(`range end "${rangeEnd.name}": ${message}`, {
        kind: 'not-determined',
        data: {
          why: 'operating-range',
          names: [rangeEnd.name],
          message,
          reversed: {
            param,
            ...(unit ? { unit } : {}),
            lo: { expression: axis.lo, value: lo },
            hi: { expression: axis.hi, value: hi },
          },
        },
      });
    }
    set[param] = v;
    ends.push({ param, ...(unit ? { unit } : {}), design: value, end: v, size: hi - lo });
    // A later axis reads this one's value at the corner.
    values[param] = v;
  }
  return { set, ends };
}
