// The words for a mistake in a typed line, and the words on the buttons that correct it. A message
// is one short sentence, because it stands under the field while the designer types.
import { functionNames, mistakeIn, type Fix, type Mistake, type TextSpan } from '@gmid/mostab-core';
import type { TypedName } from './ExpressionField.svelte';

/** A message at a field: what is wrong, where, and the lines that a button puts in. */
export interface MistakeWords {
  /** Two lines with the same mistake have the same one. */
  readonly kind: string;
  readonly at: readonly TextSpan[];
  /** Empty where the message stands at another line that has a part in the mistake. */
  readonly text: string;
  readonly fixes: readonly LineFix[];
}

/** A button of a message. */
export interface LineFix {
  readonly say: string;
  /** The whole line that it puts in. */
  readonly line: string;
  /** Makes the correction at once, for one that is more than another line. */
  readonly take?: () => void;
}

const TEXT: Readonly<Record<Mistake['kind'], (word: string) => string>> = {
  'missing-times': () => 'A * is missing.',
  'function-input': (fn) => `Put what ${fn} reads in brackets.`,
  'unknown-name': (name) => `${name} is not defined.`,
  'decimal-comma': () => 'A decimal has a point.',
  power: () => 'A power is written ^.',
  sign: (sign) => `${sign} can't be used here.`,
  syntax: (problem) => `${problem}.`,
  log: () => 'log has two meanings.',
  kelvin: (number) => `${number} has two meanings.`,
  prefix: (number) => `${number} has two meanings.`,
  unit: () => 'A number has no unit here.',
  'operator-name': (word) => `${word} is a logical operator here.`,
  function: (word) => `The tool has no function ${word}.`,
  and: () => '&& has no meaning here.',
  or: () => '|| means in parallel.',
  not: () => '! has no meaning here.',
  mixed: () => 'Put the parallel part in brackets.',
  capacitances: () => 'Capacitors in parallel add.',
  conductances: () => 'Conductances in parallel add.',
  'not-resistance': () => '|| is for resistances only.',
  'unknown-quantity': (name) => {
    const dot = name.lastIndexOf('.');
    return `${name.slice(0, dot)} has no ${name.slice(dot + 1)}.`;
  },
  part: (name) => `${name.split('.')[0]} needs a quantity, such as ${name}.`,
  'not-number': (text) => `${text} is not a number.`,
  'not-typed': (name) => `The tool calculates ${name}, so only a typed value can stand here.`,
  loop: (names) => names && `${names}.`,
};

/** A reason as a sentence. A name at its start keeps its letters. */
export const sentence = (why: string): string => `${why.replace(/^the /, 'The ')}.`;

const buttonText = (kind: Mistake['kind'], fix: Fix): string =>
  kind === 'missing-times' ? 'add it' : `use ${fix.use}`;

/** The words for a mistake. A line of a sheet can be a single number with its unit, so its message says
 *  more of a unit elsewhere (`isLine`). */
export const mistakeWords = (m: Mistake, isLine = false): MistakeWords => ({
  kind: m.kind,
  at: m.at,
  text:
    isLine && m.kind === 'unit'
      ? 'A unit stands only beside a single number.'
      : TEXT[m.kind](m.word),
  fixes: m.fixes.map((f) => ({ say: buttonText(m.kind, f), line: f.line })),
});

/** The words for a text that is refused as a whole. */
export const refusedWords = (text: string, fixes: readonly LineFix[] = []): MistakeWords => ({
  kind: 'refused',
  at: [],
  text,
  fixes,
});

/** What is wrong with an expression that is typed for a chart. `unitOf` gives the unit of a name, and
 *  `refuse` the reason why an expression without a mistake can't be drawn. */
export function expressionCheck(
  names: readonly TypedName[],
  unitOf: (name: string) => string | undefined,
  refuse: (text: string) => string | undefined,
): (text: string) => MistakeWords | undefined {
  const quantities = names.flatMap((n) => (n.unavailable === undefined && !n.call ? n.name : []));
  const reasons = new Map(names.map((n) => [n.name, n.unavailable]));
  return (text) => {
    const m = mistakeIn(text, quantities, unitOf);
    const why = m ? m.kind === 'unknown-name' && reasons.get(m.word) : refuse(text);
    if (why) return { ...refusedWords(sentence(why)), kind: m?.kind ?? 'refused', at: m?.at ?? [] };
    return m && mistakeWords(m);
  };
}

const FUNCTION_MEANINGS: Readonly<Record<string, string>> = {
  sqrt: 'square root',
  ln: 'natural logarithm',
  log10: 'logarithm to base 10',
  dB: 'ratio in decibels, 20 log10',
  exp: 'exponential',
  abs: 'absolute value',
  atan: 'arctangent, in radians',
  deg: 'radians in degrees',
  sign: 'sign, as 1, 0 or −1',
  min: 'smallest of its values',
  max: 'largest of its values',
  par: 'resistances in parallel, as ||',
};

/** The functions that work on a column of a table and on one value alike, for the list. */
export const FUNCTIONS: readonly TypedName[] = functionNames()
  .filter((name) => Object.hasOwn(FUNCTION_MEANINGS, name))
  .map((name) => ({ name, meaning: FUNCTION_MEANINGS[name], call: true }));
