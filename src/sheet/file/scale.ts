// Whether a number is in decibels, in degrees or in radians. All three are pure numbers to the check of
// the units, so 45 dB beside a ratio, or 60 degrees beside radians, gives no warning. A requirement
// compares the digits, so its limit has to be in the scale of its result.
//
// Pure; zero DOM.

import { nodeOfCapacitance, nodeOfName, parse, type ExprNode } from '../../expr';
import { displayConversion, isPureNumberUnit } from '../../units';
import { isConstantName } from '../types';
import { withJoinedNames } from './names';

/** A scale by its unit. `plain` is every other number, such as a ratio or a voltage. */
export type Scale = 'dB' | 'deg' | 'rad' | 'plain';

const SCALE_OF_CALL: ReadonlyMap<string, Scale> = new Map([
  ['dB', 'dB'],
  ['deg', 'deg'],
  ['atan', 'rad'],
]);
/** The functions that give one of their arguments. */
const PASSES: ReadonlySet<string> = new Set(['min', 'max', 'abs']);

/** The scale of a value that states its unit. */
export const scaleOfUnit = (unit: string | undefined): Scale =>
  unit === 'dB' || unit === 'deg' || unit === 'rad' ? unit : 'plain';

/** The scale of a sum of values: that of the one kind in it which is not plain. */
function together(scales: readonly (Scale | undefined)[]): Scale | undefined {
  const special = new Set(scales.filter((s) => s !== undefined && s !== 'plain'));
  if (special.size) return special.size === 1 ? [...special][0] : undefined;
  return scales.includes(undefined) ? undefined : 'plain';
}

/** Whether an expression is made of typed numbers and constants alone. */
function isNumber(n: ExprNode): boolean {
  if (n.type === 'Literal') return true;
  if (n.type === 'Identifier') return isConstantName(n.name);
  if (n.type === 'UnaryExpression') return isNumber(n.argument);
  return n.type === 'BinaryExpression' && isNumber(n.left) && isNumber(n.right);
}

/** Whether a product is a value in decibels, `20*log10(x)`, or `10*log10(x)` for a ratio of powers. */
function isDecibels(factor: ExprNode, log: ExprNode): boolean {
  if (factor.type === 'UnaryExpression') return isDecibels(factor.argument, log);
  return (
    factor.type === 'Literal' &&
    (factor.value === 20 || factor.value === 10) &&
    log.type === 'CallExpression' &&
    log.callee.type === 'Identifier' &&
    log.callee.name === 'log10'
  );
}

/**
 * The scale of the result of an expression: decibels for `dB(x)`, `20*log10(x)` and `A0 - 3` where A0
 * is in decibels. `of` gives the scale of a name. It is undefined for a name that nothing defines yet,
 * and then the scale of the result can be open too.
 */
export function scaleOf(expr: string, of: (name: string) => Scale | undefined): Scale | undefined {
  const read = (n: ExprNode): Scale | undefined => {
    switch (n.type) {
      case 'Literal':
        return 'plain';
      case 'Identifier':
        if (
          (nodeOfName(n.name) ?? nodeOfCapacitance(n.name)) !== undefined ||
          isConstantName(n.name)
        )
          return of(n.name) ?? 'plain';
        return of(n.name);
      case 'UnaryExpression':
        return n.operator === 'not' ? 'plain' : read(n.argument);
      case 'ConditionalExpression':
        return together([read(n.consequent), read(n.alternate)]);
      case 'CallExpression': {
        const name = n.callee.type === 'Identifier' ? n.callee.name : '';
        return PASSES.has(name)
          ? together(n.arguments.map(read))
          : (SCALE_OF_CALL.get(name) ?? 'plain');
      }
      case 'BinaryExpression':
        return ofTwo(n.operator, n.left, n.right);
    }
  };
  const ofTwo = (operator: string, left: ExprNode, right: ExprNode): Scale | undefined => {
    if (operator === '+' || operator === '-') return together([read(left), read(right)]);
    if (operator === '^') return read(left) === 'plain' ? 'plain' : undefined;
    if (operator !== '*' && operator !== '/') return 'plain';
    const isProduct = operator === '*';
    if (isProduct && (isDecibels(left, right) || isDecibels(right, left))) return 'dB';
    const other = isNumber(right) ? left : isProduct && isNumber(left) ? right : undefined;
    if (other && read(other) === 'dB') return 'dB';
    return read(left) === 'plain' && read(right) === 'plain' ? 'plain' : undefined;
  };
  try {
    return read(parse(withJoinedNames(expr)));
  } catch {
    return undefined;
  }
}

/** A product without the last digits that the calculation adds, so 150 nm is 1.5e-7 m in the file. */
export const rounded = (x: number): number => Number(x.toPrecision(15));

const DECIBELS = displayConversion('1', 'dB')!;
const IN_RADIANS: ReadonlyMap<string, number> = new Map([
  ['deg', Math.PI / 180],
  ['rad', 1],
]);

/**
 * A number in one unit as a number in another one, where the two differ by their scale: decibels and a
 * ratio of voltages or currents, or degrees and radians. Undefined for two other units. The number is
 * not finite where there is none, such as the decibels of 0.
 */
export function rescaled(x: number, from: string, to: string): number | undefined {
  if (from === 'dB' && isPureNumberUnit(to)) return rounded(DECIBELS.from(x));
  if (to === 'dB' && isPureNumberUnit(from)) return rounded(DECIBELS.to(x));
  const [a, b] = [IN_RADIANS.get(from), IN_RADIANS.get(to)];
  return a === undefined || b === undefined ? undefined : rounded((x * a) / b);
}
