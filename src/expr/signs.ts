// The signs of logic and the logarithm of a SPICE netlist and of a sheet of an earlier format, in the
// words of the expression engine. Pure, and it imports nothing.

/** What `!` applies to: a name, a call or brackets, with one more level of brackets inside. */
const NEGATED = /!\s*((?:[A-Za-z_$][\w$]*\s*)?\((?:[^()]|\([^()]*\))*\)|[A-Za-z_$][\w$]*)/g;

/** Each pass writes the outer `!` of a nested one, as in `!(!a > b)`, and the next pass the inner one. */
function withNot(expr: string): string {
  const next = expr.replace(NEGATED, '(not $1)');
  return next === expr ? expr : withNot(next);
}

/** An expression with `not` and `and` for `!` and `&&`, and `ln` for `log`, which is the natural
 *  logarithm in both. `!a > b` means (!a) > b there. The sign `||` stays, because the engine also
 *  reads it, as in parallel. */
export const withWords = (expr: string): string =>
  withNot(expr)
    .replace(/\s*&&\s*/g, ' and ')
    .replace(/(?<![\w.$])log(?=\s*\()/g, 'ln');

/** An expression with `or` for each `||`. */
export const withLogicalOr = (expr: string): string => expr.replace(/\s*\|\|\s*/g, ' or ');
