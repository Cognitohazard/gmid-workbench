// A finding of the core as the line under the title and the row of a transistor show it: its mark, its hint as the
// end of the line, and the list that opens from "why" (SumList.svelte).

import {
  isProof,
  isWithinTableError,
  lineText,
  LOAD_TABLE,
  lowerFirst,
  sheetFile,
  type Cause,
  type Line,
  type Why,
} from '@gmid/mostab-core';
import type { ItemLinks } from './ItemLine.svelte';
import { escapeHtml } from './labels';
import { MARKS } from './filerows';
import type { SumList } from './sumlist';

/** The look, the glyph and the words of a mark. */
export type FindingMark = readonly [look: string, glyph: string, words: string];

/** The mark of a finding. Without a proof, a solution can still exist. A requirement that fails needs none, and a value
 *  outside its range neither. */
export const markOf = (c: Cause): FindingMark => {
  if (isWithinTableError(c)) return MARKS.borderline;
  return isProof(c) || c.kind === 'fails' || c.kind === 'outside-range'
    ? MARKS.fail
    : ['', '?', 'not known'];
};

/** A sentence as a part of the line: "Raise V(vinp)." reads "raise V(vinp)". */
export function clauseOf(sentence: Line): Line {
  const line = lowerFirst(sentence);
  const last = line[line.length - 1];
  return last.kind === 'text'
    ? [...line.slice(0, -1), { ...last, text: last.text.replace(/\.$/, '') }]
    : line;
}

/** What stands before and after the words that ask for another table, where a hint has them. */
export function aroundLoad(hint: Line): readonly [before: Line, after: Line] | undefined {
  const k = hint.findIndex(({ kind, text }) => kind === 'text' && text.includes(LOAD_TABLE));
  if (k < 0) return undefined;
  const { text } = hint[k];
  const at = text.indexOf(LOAD_TABLE);
  return [
    [...hint.slice(0, k), { kind: 'text', text: text.slice(0, at) }],
    [{ kind: 'text', text: text.slice(at + LOAD_TABLE.length) }, ...hint.slice(k + 1)],
  ];
}

/** A line of the core as safe HTML, with the words of the panel for its names. */
const lineHtml = (line: Line, { labelOf }: Pick<ItemLinks, 'labelOf'>): string =>
  line.map((part) => labelOf(part) ?? escapeHtml(part.text)).join('');

/** The list behind a finding. */
export function whyList(why: Why, links: Pick<ItemLinks, 'labelOf'>): SumList {
  const html = (line: Line): string => lineHtml(line, links);
  return {
    nameHtml: html(why.name),
    wordsHtml: escapeHtml(why.words),
    sentenceHtml: html(why.sentence),
    ...(why.equation ? { equations: [sheetFile.withJoinedNames(why.equation.join(' == '))] } : {}),
    columns: ['name', 'words', 'number'],
    rows: why.rows.map(({ name, words, value }) => [
      html(name),
      words ? html(words) : '',
      escapeHtml(value),
    ]),
    notes: (why.notes ?? []).map((line) => ({ html: html(line) })),
  };
}

/** What a screen reader hears for the button that opens it. */
export const whyLabel = (why: Why): string => `why: ${lineText(why.sentence)}`;
