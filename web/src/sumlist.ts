// The list of what adds up to a number that the tool calculates by itself, as data for SumList.svelte.

import { formatDisplay, type CalculatedValue, type FallbackNote } from '@gmid/mostab-core';
import { APPROX } from './approx';
import { escapeHtml, qLabel } from './labels';
import { equationHtml } from './mathml';

/** How the cells of a column stand: a name in bold, words in grey, a typeset sum, or a number at the
 *  right. */
export type SumColumn = 'name' | 'words' | 'sum' | 'number';

/** A list with a head and one row for each part. Every text is safe HTML. */
export interface SumList {
  /** What the list is about, in its head: a name, words about it, and its number. */
  readonly nameHtml: string;
  readonly wordsHtml: string;
  readonly totalHtml: string;
  readonly columns: readonly SumColumn[];
  /** One cell for each column. */
  readonly rows: readonly (readonly string[])[];
  /** What the numbers marked ≈ rest on. */
  readonly notes: readonly string[];
}

const TERMINAL_WORDS = [
  ['g', 'gate'],
  ['d', 'drain'],
  ['s', 'source'],
  ['b', 'body'],
] as const;

/** What stands in the place of a capacitance that no column gives. */
const noteHtml = ({ quantity, form, inNoTable }: FallbackNote): string => {
  if (inNoTable) return `No table has ${escapeHtml(quantity)}. The sum leaves it out.`;
  const lacks = `The table has no ${qLabel(quantity)}.`;
  return form === '0'
    ? `${lacks} The sum leaves it out.`
    : `${lacks} ${qLabel(form)} stands in its place.`;
};

/** Whether a number rests on a lesser form of one of its parts. With a table, only a part on it counts. */
export const hasLesserForm = ({ parts }: CalculatedValue, table?: string): boolean =>
  parts.some((p) => p.fallbacks?.length && (table === undefined || p.table === table));

/** What each part of the circuit adds to the capacitance of a node, the largest first. None for a value that
 *  is no sum of capacitances. */
export function capacitanceList(calculated: CalculatedValue): SumList | undefined {
  const { kind, name, unit = 'F', value, parts } = calculated;
  if (kind !== 'sum' || value === undefined) return undefined;
  // Femto is the smallest prefix that a value takes by itself, and a small transistor adds less than 1 fF.
  const number = (v: number, isLesser: boolean): string =>
    (isLesser ? APPROX : '') +
    escapeHtml(
      formatDisplay(v, unit, Math.abs(v) < 1e-15 ? `f${unit}` : undefined, false, true, true),
    );
  const size = (v = 0): number => Math.abs(v);
  const lesser = parts.flatMap((p) => p.fallbacks ?? []);
  return {
    nameHtml: qLabel(name),
    wordsHtml: 'other nodes at AC ground',
    totalHtml: number(value, lesser.length > 0),
    columns: ['name', 'words', 'sum', 'number'],
    rows: [...parts]
      .sort((a, b) => size(b.value) - size(a.value))
      .map(({ name: of, terminals, term, value: v, fallbacks }) => [
        escapeHtml(of),
        TERMINAL_WORDS.flatMap(([t, word]) => (terminals?.includes(t) ? [word] : [])).join(', '),
        // A drawn capacitor adds its own value, so it needs no sum.
        terminals && term ? equationHtml(term) : '',
        v === undefined ? '' : number(v, !!fallbacks?.length),
      ]),
    notes: [...new Set(lesser.map(noteHtml))].map((note) => APPROX + note),
  };
}
