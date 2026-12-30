// How each quantity of a transistor grows with its width. Fingers in parallel add up, so a current, a gm or a
// capacitance grows in proportion to the width, and a voltage or a ratio of two of these does not. It is read off the
// definition of the quantity in the namespace, and so is whether the quantity keeps its sign. Pure; zero DOM.

import { namesOf, parse, type ExprNode } from '../expr';
import {
  BASE_KEYS,
  DERIVED_QUANTITIES,
  MAGNITUDE_KEYS,
  PER_WIDTH_KEYS,
  SIZING_SCALARS,
} from '../namespace';
import { CONSTANTS } from '../constants';

/** The power of the width in an expression over the base namespace: products add, quotients subtract, and a sum of
 *  unlike powers has none. */
function powerIn(n: ExprNode): number | undefined {
  switch (n.type) {
    case 'Literal':
      return 0;
    case 'Identifier':
      return PER_WIDTH_KEYS.has(n.name) ? 1 : 0;
    case 'UnaryExpression':
      return powerIn(n.argument);
    case 'BinaryExpression': {
      const a = powerIn(n.left);
      const b = powerIn(n.right);
      if (a === undefined || b === undefined) return undefined;
      switch (n.operator) {
        case '*':
          return a + b;
        case '/':
          return a - b;
        case '+':
        case '-':
          return a === b ? a : undefined;
        case '^':
          if (n.right.type === 'Literal' && typeof n.right.value === 'number')
            return a * n.right.value;
          return a === 0 && b === 0 ? 0 : undefined;
        default:
          return a === 0 && b === 0 ? 0 : undefined;
      }
    }
    case 'CallExpression': {
      const [first, ...more] = n.arguments.map(powerIn);
      if (first === undefined || more.includes(undefined)) return undefined;
      const name = n.callee.type === 'Identifier' ? n.callee.name : '';
      if (name === 'sqrt') return first / 2;
      const isSame = more.every((d) => d === first);
      if (['abs', 'min', 'max', 'par'].includes(name)) return isSame ? first : undefined;
      return isSame && first === 0 ? 0 : undefined;
    }
    case 'ConditionalExpression': {
      const a = powerIn(n.consequent);
      return a === powerIn(n.alternate) ? a : undefined;
    }
  }
}

const definitionOf = (q: string) => DERIVED_QUANTITIES.find((d) => d.key === q);

const POWERS = new Map<string, number | undefined>();

/**
 * The power of the width that a quantity of a transistor grows with: 1 for its current, −1 for its on-resistance, 0 for
 * a voltage or a ratio such as gm/ID. A quantity that is added to the namespace needs no entry here. A name that the
 * namespace does not know, such as an unknown column of a table, has none.
 */
export function widthPower(q: string): number | undefined {
  if (POWERS.has(q)) return POWERS.get(q);
  const definition = definitionOf(q);
  const isFixed =
    BASE_KEYS.has(q) ||
    (SIZING_SCALARS as readonly string[]).includes(q) ||
    Object.hasOwn(CONSTANTS, q);
  const power =
    q === 'W' || PER_WIDTH_KEYS.has(q)
      ? 1
      : isFixed
        ? 0
        : definition && powerIn(parse(definition.expr));
  POWERS.set(q, power);
  return power;
}

/** Whether a quantity stays the same when the width changes. One that the namespace does not know is taken to change
 *  with it, so a loop through it is reported and not missed. */
export const widthInvariant = (q: string): boolean => widthPower(q) === 0;

/** The quantities of a transistor that the definition of `q` reads. Empty for one that a table stores. */
export function quantitiesIn(q: string): readonly string[] {
  const definition = BASE_KEYS.has(q) ? undefined : definitionOf(q);
  const isQuantity = (name: string): boolean => BASE_KEYS.has(name) || !!definitionOf(name);
  return definition ? namesOf(definition.expr).filter(isQuantity) : [];
}

/** The stored quantities that are positive: the magnitudes, the two noise powers and the noise coefficient. */
const POSITIVE: ReadonlySet<string> = new Set([
  ...MAGNITUDE_KEYS,
  ...['W', 'w', 'sth', 'sfl', 'gamma'],
]);

/** Whether a quantity is positive at each point of a table. The slope of gm, a capacitance between two terminals or a
 *  charge can be negative, and can change its sign along the gate voltage. */
export const isPositive = (q: string): boolean => {
  const reads = quantitiesIn(q);
  return reads.length ? reads.every(isPositive) : POSITIVE.has(q);
};
