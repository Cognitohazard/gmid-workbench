// The mismatch of a transistor in an old sheet: a call of a function with two typed coefficients and
// the size and the gm/ID of the transistor. In the new file it is a quantity of the transistor, because
// the coefficients belong to its table. Pure; zero DOM.

import type { Expression } from './form';

/** The functions of an old sheet, each with the quantity that a new one reads. */
const QUANTITY: Readonly<Record<string, string>> = {
  pelgrom_vos: 'vos_mm',
  pelgrom_irel: 'irel_mm',
};
export const MISMATCH: readonly string[] = Object.values(QUANTITY);

/** What a sheet states of the size and the gm/ID of a transistor, and the name it reads it by. */
export interface Sized {
  readonly name: string;
  readonly W?: Expression;
  readonly L?: Expression;
  readonly gm_id?: Expression;
}

/** The coefficients by the names that they have in an old sheet, with the values that a sheet states
 *  where its process gives none: 5 mV µm for V_TH, and 1 % µm for the current factor. */
export const GENERIC: ReadonlyMap<string, number> = new Map([
  ['avt', 5e-9],
  ['abeta', 1e-8],
]);

const CALL = new RegExp(`(?<![\\w.])(${Object.keys(QUANTITY).join('|')})\\s*\\(`, 'g');

/** The arguments of a call without spaces, and where it ends, or undefined where it doesn't end. */
function argumentsFrom(text: string, start: number): { args: string[]; end: number } | undefined {
  const args = [''];
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === ')' && depth === 0) return { args, end: i + 1 };
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) args.push('');
    else if (c.trim()) args[args.length - 1] += c;
  }
  return undefined;
}

/** Whether an argument is the quantity `q` of a transistor: read from it, or as its line states it. */
function isQuantity(t: Sized, q: 'W' | 'L' | 'gm_id', argument: string): boolean {
  if (argument === `${t.name}.${q}`) return true;
  const stated = t[q];
  return typeof stated === 'number'
    ? argument !== '' && Number(argument) === stated
    : argument === stated?.replace(/\s/g, '');
}

/**
 * An expression with each mismatch call replaced by the quantity of its transistor. A call stays where
 * its arguments are not those of one transistor.
 */
export function withMismatch(expr: string, transistors: readonly Sized[]): string {
  let out = '';
  let from = 0;
  for (const call of expr.matchAll(CALL)) {
    const read = argumentsFrom(expr, call.index + call[0].length);
    if (call.index < from || read?.args.length !== 5) continue;
    const [avt, abeta, W, L, gmId] = read.args;
    if (avt !== 'avt' || abeta !== 'abeta') continue;
    const of = transistors.find(
      (t) =>
        isQuantity(t, 'W', W) &&
        isQuantity(t, 'L', L) &&
        (isQuantity(t, 'gm_id', gmId) || gmId === `${t.name}.gm/${t.name}.id`),
    );
    if (!of) continue;
    out += `${expr.slice(from, call.index)}${of.name}.${QUANTITY[call[1]]}`;
    from = read.end;
  }
  return out + expr.slice(from);
}
