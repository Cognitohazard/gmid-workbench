// The words for a mistake in a typed line, and the words on the buttons that correct it. A message
// is one short sentence, because it stands under the field while the designer types.
import { functionNames, type Fix, type Mistake, type TextSpan } from '@gmid/mostab-core';
import type { TypedName } from './ExpressionField.svelte';

/** A message at a field: what is wrong, where, and the lines that a button puts in. */
export interface MistakeWords {
  /** Two lines with the same mistake have the same one. */
  readonly kind: string;
  readonly at: readonly TextSpan[];
  readonly text: string;
  readonly fixes: readonly { readonly say: string; readonly line: string }[];
}

const TEXT: Readonly<Record<Mistake['kind'], (word: string) => string>> = {
  'missing-times': () => 'A * is missing.',
  'function-input': (fn) => `Put what ${fn} reads in brackets.`,
  'unknown-name': (name) => `${name} is not defined.`,
  syntax: (problem) => `${problem}.`,
  log: () => 'log has two meanings.',
  kelvin: (number) => `${number} has two meanings.`,
  prefix: (number) => `${number} has two meanings.`,
  unit: () => 'A number has no unit here.',
  'operator-name': (word) => `${word} is a logical operator here.`,
  and: () => '&& has no meaning here.',
  or: () => '|| means in parallel.',
  not: () => '! has no meaning here.',
  mixed: () => 'Put the parallel part in brackets.',
  capacitances: () => 'Capacitors in parallel add.',
  conductances: () => 'Conductances in parallel add.',
  'not-resistance': () => '|| is for resistances only.',
};

/** A reason as a sentence. A name at its start keeps its letters. */
export const sentence = (why: string): string => `${why.replace(/^the /, 'The ')}.`;

const buttonText = (kind: Mistake['kind'], fix: Fix): string =>
  kind === 'missing-times' ? 'add it' : `use ${fix.use}`;

export const mistakeWords = (m: Mistake): MistakeWords => ({
  kind: m.kind,
  at: m.at,
  text: TEXT[m.kind](m.word),
  fixes: m.fixes.map((f) => ({ say: buttonText(m.kind, f), line: f.line })),
});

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
