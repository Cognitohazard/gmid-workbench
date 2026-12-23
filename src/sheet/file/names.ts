// How an expression of the sheet file writes a name. A quantity of a transistor has a dot, `M1.gm`,
// also where the transistor is in a block, `bias.ref.W`. The calculation writes `M1__gm` for it. The
// voltage of a node is `V(out)`.
//
// These functions change names inside the text of an expression and leave the rest of it as the
// designer wrote it. Pure; zero DOM.

import { PROVIDE_SEP, splitProvide } from '../types';

/** A name in an expression, and not the exponent of a number. */
const NAME = /(?<![\w.])[A-Za-z_]\w*/g;
const DOTTED = /(?<![\w.])[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+/g;
const NODE_VOLTAGE = /(?<![\w.])V\s*\(/;
const ONE_NODE_VOLTAGE = /^\s*V\s*\(\s*([A-Za-z_]\w*)\s*\)\s*$/;

/** The names of a text that are written as the calculation writes them, `M1__gm`. */
export const joinedNames = (text: string): string[] =>
  (text.match(NAME) ?? []).filter((name) => splitProvide(name));

/** An expression with its quantities as the file writes them, `M1.gm`. */
export const withDots = (expr: string): string =>
  expr.replace(NAME, (name) => (splitProvide(name) ? name.replaceAll(PROVIDE_SEP, '.') : name));

/** An expression with its quantities as the calculation writes them, `M1__gm`. */
export const withJoinedNames = (expr: string): string =>
  expr.replace(DOTTED, (name) => name.replaceAll('.', PROVIDE_SEP));

/** Something that stands in a longer expression without brackets: a name, a quantity, a number or the
 *  voltage of a node. */
const whole = (expr: string): boolean =>
  /^[\w.]+$/.test(expr.trim()) || nodeOfVoltage(expr) !== undefined;

/** An expression with each name replaced by what `to` gives for it, in brackets where that is longer
 *  than one term. The name of a function stays. */
export const withNames = (expr: string, to: (name: string) => string): string =>
  expr.replace(NAME, (name, at: number) => {
    if (/^\s*\(/.test(expr.slice(at + name.length))) return name;
    const by = to(name);
    return whole(by) || expr.trim() === name ? by : `(${by})`;
  });

/** An expression of an old sheet, where `log` is the natural logarithm, with its name in the new one. */
export const withNaturalLog = (expr: string): string =>
  expr.replace(/(?<![\w.])log(?=\s*\()/g, 'ln');

/** Whether an expression reads `name` itself, and not a quantity or a longer name with it. */
export const reads = (expr: string, name: string): boolean =>
  [...expr.matchAll(NAME)].some(([x]) => x === name);

/** The voltage of a node, or of `node` above the node `below`. */
export const nodeVoltage = (node: string, below?: string): string =>
  below === undefined ? `V(${node})` : `V(${node}) - V(${below})`;

/** Whether an expression reads the voltage of a node. */
export const readsNodeVoltage = (expr: string): boolean => NODE_VOLTAGE.test(expr);

/** The node of an expression that is the voltage of one node and nothing else. */
export const nodeOfVoltage = (expr: string): string | undefined => ONE_NODE_VOLTAGE.exec(expr)?.[1];
