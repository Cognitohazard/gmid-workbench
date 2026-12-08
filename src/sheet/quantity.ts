// Numbers as a message quotes them: every value a finding's text carries goes through here, so a
// reader sees engineering notation with the unit and never the float the engine computed.

import { formatQuantity } from '../units';

/** A number with its unit, as a reader reads one: three significant digits, and an SI prefix
 *  joined to the unit. A value from a tenth up to one reads without a prefix (0.45 V, not
 *  450 mV), a ratio of like units takes no prefix, and a pure number from a thousandth up to ten
 *  thousand reads as itself. */
export const quantityText = (x: number, unit?: string, digits = 3): string =>
  withMinus(quantityDigits(x, unit, digits));

/** A negative number as text reads it, with the minus sign and not the hyphen. */
export const withMinus = (s: string): string => s.replace(/^-/, '−');

const quantityDigits = (x: number, unit: string | undefined, digits: number): string => {
  const a = Math.abs(Number(x.toPrecision(digits)));
  const plain = String(Number(x.toPrecision(digits)));
  if (!unit || unit === '1') {
    if (a === 0 || (a >= 1e-3 && a < 1e4)) return plain;
    return formatQuantity(x, unit, digits);
  }
  // A ratio of like units (V/V, A/A) is a pure number with its unit after it: 8090 V/V.
  if ((a >= 0.1 && a < 1) || /^(\w+)\/\1$/.test(unit)) return `${plain} ${unit}`;
  return formatQuantity(x, unit, digits);
};

/** `x` with one more digit where three read it the same as `from`: an end the search stepped in
 *  from by less than the rounding. Four at most, which the message standard allows. */
export const apartText = (x: number, from: number, unit?: string): string => {
  for (let digits = 3; digits <= 4; digits++) {
    const a = quantityText(x, unit, digits);
    if (x === from || a !== quantityText(from, unit, digits)) return a;
  }
  return quantityText(x, unit, 4);
};

/** A range as a message quotes it: "[1 µA, 100 µA]". The upper end takes a fourth digit where
 *  three would read it the same as the lower one. */
export const rangeText = (lo: number, hi: number, unit: string | undefined): string =>
  `[${quantityText(lo, unit)}, ${apartText(hi, lo, unit)}]`;

/** What a relation reads, `lhs - rhs`, as a message quotes it: a number in its relation's own
 *  units, which the message does not name. */
export const residualText = (g: number): string => quantityText(g);

/** A side of a relation as a message quotes it: a side that is a bare number (a value the engine
 *  held, written into the relation) in engineering notation; any expression as written. */
export const sideText = (side: string): string =>
  /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i.test(side) ? quantityText(Number(side)) : side;
