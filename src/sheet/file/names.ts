// How an expression of the sheet file writes a name. A quantity of a transistor has a dot, `M1.gm`,
// also where the transistor is in a block, `bias.ref.W`. The calculation writes `M1__gm` for it. The
// voltage of a node is `V(out)`, and its capacitance is `C(out)`.
//
// These functions change names inside the text of an expression and leave the rest of it as the
// designer wrote it. The way back to the dots is in the types, because each message needs it. Pure; zero DOM.

import { LOGIC_WORDS, nodeVoltageName } from '../../expr';
import { PROVIDE_SEP } from '../types';

const DOTTED = /(?<![\w.])[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+/g;
const ONE_NODE_READ = /^\s*([VC])\s*\(\s*([A-Za-z_]\w*)\s*\)\s*$/;

/** The voltage or the capacitance of a node, or a name with the quantity that is read of it. No function,
 *  and no letters after a number. */
const READ =
  /(?<![\w.\u00a1-\uffff])(?:([VC]\s*\(\s*)([A-Za-z_]\w*)(?=\s*\))|([A-Za-z_]\w*)((?:\.[A-Za-z_]\w*)*)(?![\w.])(?!\s*\())/g;

/** An expression with its quantities as the calculation writes them, `M1__gm`. */
export const withJoinedNames = (expr: string): string =>
  expr.replace(DOTTED, (name) => name.replaceAll('.', PROVIDE_SEP));

/** The name of a quantity with the letters that the file has for the length and the width of a transistor,
 *  `L` and `W`. The old form also reads them by the names of the table, `l` and `w`. */
export const withSizes = (name: string): string =>
  name.replace(/(?<![^.])[lw]$/, (size) => size.toUpperCase());

/** A text in the letters that a name can have, so that an expression can read it. `lead` goes before one
 *  that starts with a digit or that is a word such as `or`. */
export function legalName(text: string, lead: string): string {
  const plain = text
    .replace(/\+$/, '_p')
    .replace(/-$/, '_n')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return /^[A-Za-z]/.test(plain) && !LOGIC_WORDS.has(plain) ? plain : lead + plain;
}

/** What a name in an expression stands for: a value or an equation, a part of the circuit (a transistor,
 *  a component or a block), or a node. One name can be all three in one sheet. */
export type NameKind = 'value' | 'part' | 'node';

/**
 * An expression with each name in it replaced by what `to` gives for it. A name is that of a node in
 * `V(out)` or `C(out)`, of a part in `M1.gm` or `bias.ref.W`, and else of a value or an equation. `quantity` is
 * what the expression reads of a part, such as `.ref.W`. The words `and`, `or` and `not` are no names.
 */
export const withReads = (
  expr: string,
  to: (name: string, of: NameKind, quantity: string) => string,
): string =>
  expr.replace(READ, (text, read?: string, node?: string, name?: string, quantity = '') => {
    if (node) return `${read}${to(node, 'node', '')}`;
    if (LOGIC_WORDS.has(name!)) return text;
    return `${to(name!, quantity ? 'part' : 'value', quantity)}${quantity}`;
  });

/** Something that stands in a longer expression without brackets: a name, a quantity, a number, or the
 *  voltage or the capacitance of a node. */
const whole = (expr: string): boolean =>
  /^[\w.]+$/.test(expr.trim()) || nodeRead(expr) !== undefined;

/** An expression with each name replaced by what `to` gives for it, in brackets where that is longer
 *  than one term. The name of a function stays. */
export const withNames = (expr: string, to: (name: string) => string): string =>
  withReads(expr, (name) => {
    const by = to(name);
    return whole(by) || expr.trim() === name ? by : `(${by})`;
  });

/** Whether an expression reads the value `name` itself, and not a quantity of a part. With another `kind`, it
 *  is whether the expression reads the node or a quantity of the part. */
export function reads(expr: string, name: string, kind: NameKind = 'value'): boolean {
  let isRead = false;
  withReads(expr, (read, of) => {
    isRead ||= of === kind && read === name;
    return read;
  });
  return isRead;
}

/** Whether an expression reads anything, and not only numbers. */
export function readsAny(expr: string): boolean {
  let isRead = false;
  withReads(expr, (read) => {
    isRead = true;
    return read;
  });
  return isRead;
}

/** The voltage of a node, or of `node` above the node `below`. */
export const nodeVoltage = (node: string, below?: string): string =>
  nodeVoltageName(node) + (below === undefined ? '' : ` - ${nodeVoltageName(below)}`);

/** The node of an expression that is the voltage or the capacitance of one node and nothing else, with the
 *  letter of what it reads. */
export function nodeRead(expr: string): { letter: 'V' | 'C'; node: string } | undefined {
  const [, letter, node] = ONE_NODE_READ.exec(expr) ?? [];
  return node === undefined ? undefined : { letter: letter as 'V' | 'C', node };
}

/** The node of an expression that is the voltage of one node and nothing else. */
export function nodeOfVoltage(expr: string): string | undefined {
  const read = nodeRead(expr);
  return read?.letter === 'V' ? read.node : undefined;
}

/** An expression with what `to` gives for the voltage of each node in it. One that it gives nothing for
 *  stays. */
export function withVoltages(expr: string, to: (node: string) => string | undefined): string {
  const only = nodeOfVoltage(expr);
  if (only !== undefined) return to(only) ?? expr;
  return expr.replace(READ, (text, read?: string, node?: string) => {
    const by = node && read!.startsWith('V') ? to(node) : undefined;
    // The bracket behind the node is no part of the text that is replaced.
    return by === undefined ? text : `(${by}`;
  });
}

/** The voltage of one node, or the mean voltage of two. */
export const meanVoltage = ([node, second]: readonly string[]): string =>
  second === undefined ? nodeVoltage(node) : `(${nodeVoltage(node)} + ${nodeVoltage(second)})/2`;
