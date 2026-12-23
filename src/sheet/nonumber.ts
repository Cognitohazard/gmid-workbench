// Why an expression gives no number where every name it reads has one: the operation inside it that
// first gives none. Pure and DOM-free.

import { compileExpr } from '../derive';
import { parse, scalarScope, type ExprNode } from '../expr';
import { printExpr } from '../expr/print';

/** The operation that gives no number, and the operand it fails on, as the sheet writes it: a
 *  division by a zero operand, a square root of a negative one, a logarithm of one that is not
 *  positive, a fractional power of a negative one; or, for anything else, the part itself. */
export interface NoNumber {
  readonly kind: 'zero-divisor' | 'negative-root' | 'log' | 'power' | 'part';
  readonly part: string;
}

/** The parts of `n` its value is computed from: for a conditional, its test and the branch that
 *  test selects. */
function partsOf(n: ExprNode, valueOf: (n: ExprNode) => number): readonly ExprNode[] {
  switch (n.type) {
    case 'Literal':
    case 'Identifier':
      return [];
    case 'UnaryExpression':
      return [n.argument];
    case 'BinaryExpression':
      return [n.left, n.right];
    case 'CallExpression':
      return n.arguments;
    case 'ConditionalExpression':
      return [n.test, valueOf(n.test) ? n.consequent : n.alternate];
  }
}

/** Why `src` gives no finite number at `values`. Undefined where it gives one, where it does not
 *  parse, and where a name it reads has no number, which is that name's failure. */
export function noNumberIn(
  src: string,
  values: Readonly<Record<string, number>>,
): NoNumber | undefined {
  const scope = scalarScope(values);
  const valueOf = (n: ExprNode): number => {
    const v = compileExpr(printExpr(n)).eval(scope);
    return typeof v === 'number' ? v : NaN;
  };
  try {
    let at = parse(src);
    if (Number.isFinite(valueOf(at))) return undefined;
    for (;;) {
      const inside = partsOf(at, valueOf).find((n) => !Number.isFinite(valueOf(n)));
      if (!inside) break;
      at = inside;
    }
    if (at.type === 'Identifier') return undefined;
    if (at.type === 'BinaryExpression' && at.operator === '/' && valueOf(at.right) === 0)
      return { kind: 'zero-divisor', part: printExpr(at.right) };
    if (at.type === 'BinaryExpression' && at.operator === '^' && valueOf(at.left) < 0)
      return { kind: 'power', part: printExpr(at.left) };
    if (at.type === 'CallExpression' && at.arguments.length === 1) {
      const fn = printExpr(at.callee);
      const part = printExpr(at.arguments[0]);
      const x = valueOf(at.arguments[0]);
      if (fn === 'sqrt' && x < 0) return { kind: 'negative-root', part };
      const isLog = fn === 'ln' || fn === 'log10' || (fn === 'dB' && x === 0);
      if (isLog && x <= 0) return { kind: 'log', part };
    }
    return { kind: 'part', part: printExpr(at) };
  } catch {
    return undefined;
  }
}
