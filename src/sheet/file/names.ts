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

/** Whether an expression reads the voltage of a node. */
export const readsNodeVoltage = (expr: string): boolean => NODE_VOLTAGE.test(expr);

/** The node of an expression that is the voltage of one node and nothing else. */
export const nodeOfVoltage = (expr: string): string | undefined => ONE_NODE_VOLTAGE.exec(expr)?.[1];
