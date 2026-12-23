// An expression written back as source. Pure, deterministic, zero DOM.

import { isParallel, type ExprNode } from './index';

const PRECEDENCE: Readonly<Record<string, number>> = {
  or: 1,
  and: 2,
  '==': 6,
  '!=': 6,
  '<': 7,
  '>': 7,
  '<=': 7,
  '>=': 7,
  '+': 9,
  '-': 9,
  '*': 10,
  '/': 10,
  '^': 11,
};
/** `not a > b` is not (a > b). */
const NOT = 3;
/** A sign binds looser than a power and tighter than a product: `-a ^ 2` is -(a ^ 2). */
const SIGN = 10.5;

/** How tightly the top of an expression binds. A part that binds less than its place needs gets
 *  parentheses. */
function binding(n: ExprNode): number {
  if (n.type === 'ConditionalExpression' || isParallel(n)) return 0;
  if (n.type === 'UnaryExpression' && n.operator === 'not') return NOT;
  return n.type === 'BinaryExpression' ? (PRECEDENCE[n.operator] ?? 0) : 99;
}

/** `n` written back as source, with only the parentheses its structure needs. */
export function printExpr(n: ExprNode): string {
  const wrap = (child: ExprNode, min: number): string =>
    binding(child) < min ? `(${printExpr(child)})` : printExpr(child);
  switch (n.type) {
    case 'Literal':
      return n.raw;
    case 'Identifier':
      return n.name;
    case 'UnaryExpression':
      return n.operator === 'not'
        ? `not ${wrap(n.argument, NOT)}`
        : `${n.operator}${wrap(n.argument, SIGN)}`;
    case 'BinaryExpression': {
      const p = PRECEDENCE[n.operator] ?? 0;
      // A power groups from the right (2 ^ 3 ^ 2 is 512) and every other operator from the left, so
      // the operand on the other side needs parentheses at equal precedence. A sign in front of the
      // base of a power would apply to the whole power.
      if (n.operator !== '^') return `${wrap(n.left, p)} ${n.operator} ${wrap(n.right, p + 1)}`;
      const base =
        n.left.type === 'UnaryExpression' ? `(${printExpr(n.left)})` : wrap(n.left, p + 1);
      return `${base} ^ ${wrap(n.right, p)}`;
    }
    case 'CallExpression':
      return n.infix
        ? n.arguments.map(printSingle).join(' || ')
        : `${printExpr(n.callee)}(${n.arguments.map(printExpr).join(', ')})`;
    case 'ConditionalExpression':
      return `${wrap(n.test, 2)} ? ${printExpr(n.consequent)} : ${printExpr(n.alternate)}`;
  }
}

/** One side of `||`, which takes no other operator without parentheses. */
const printSingle = (n: ExprNode): string =>
  n.type === 'UnaryExpression' || binding(n) < PRECEDENCE['^'] ? `(${printExpr(n)})` : printExpr(n);
