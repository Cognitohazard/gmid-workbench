// A finding of the core as the line under the title and the row of a transistor show it: its mark, its hint as the
// end of the line, and the list that opens from "why" (SumList.svelte).

import {
  findingLines,
  isProof,
  isWithinTableError,
  lineText,
  LOAD_TABLE,
  lowerFirst,
  sheetFile,
  PATH_SEP,
  pathOfItem,
  type Brief,
  type Cause,
  type FindingText,
  type ItemRef,
  type Line,
  type WarningMark,
  type Why,
} from '@gmid/mostab-core';
import type { ItemLinks } from './ItemLine.svelte';
import { escapeHtml, markNames } from './labels';
import { MARKS } from './filerows';
import type { SumLink, SumList } from './sumlist';

/** The look, the glyph and the words of a mark. */
export type FindingMark = readonly [look: string, glyph: string, words: string];

/** What stands under a row: a finding that the verdict rests on, or a warning. */
export interface RowMark {
  readonly look: FindingMark;
  readonly text: FindingText;
  /** The condition of the finding, where the panel shows several. */
  readonly where?: string;
  /** The line under the title says why for a finding, and nothing for a warning. */
  readonly isWarning?: true;
}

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

/** The mark of a warning. A value that a warning leaves without a number has the mark of its finding. */
export const markOfWarning = ({ failed }: WarningMark): FindingMark =>
  failed?.status === 'failed' ? markOf(failed.cause) : ['near', '!', 'warning'];

/** How many warnings there are. */
export const warningsText = (count: number): string => `${count} warning${count > 1 ? 's' : ''}`;

/** What a value is the value of, where its line stands under the row of a transistor or of a block: "V_DS" under the
 *  row of M1, and "V_DS of ref" under the row of the block that has it. */
export function nameInRow({ name, row }: Brief): Line {
  if (!row) return name;
  const [part, ...inside] = row.device.split(PATH_SEP);
  if (!inside.length) return row.name;
  const above = part + PATH_SEP;
  return name.map((s) =>
    s.kind === 'name' && s.text.startsWith(above) ? { ...s, text: s.text.slice(above.length) } : s,
  );
}

const SPACE: Line[number] = { kind: 'text', text: ' ' };

/** The list of the warnings: what each one is about, with its value and its limit. Under them stand the warnings about
 *  the whole sheet, and once each what the values mean and what to change. */
export function warningList(
  marks: readonly WarningMark[],
  links: Pick<ItemLinks, 'labelOf' | 'openItem'>,
  /** The names of the sheet, which a warning about units has. */
  names: readonly string[],
): SumList {
  const html = (line: Line): string => lineHtml(line, links);
  const sentenceHtml = ({ warning, text }: WarningMark): string =>
    warning.rule === 'sheet-units'
      ? markNames(warning.message, names, [])
      : findingLines(text).map(html).join(' ');
  const nameOf = (ref: ItemRef): string =>
    escapeHtml([...ref.path, ref.name].filter(Boolean).join(PATH_SEP));
  /** A name that leads to its row, with what is said of it. Each other name in the same words leads to its own row. */
  const cellOf = ([ref, ...others]: readonly ItemRef[], saidHtml: string): string | SumLink => {
    const html = nameOf(ref);
    const restHtml = saidHtml.startsWith(`${html} `) ? saidHtml.slice(html.length + 1) : saidHtml;
    const open = links.openItem(ref);
    if (!open) return `${html} ${restHtml}`;
    const at = others.length
      ? restHtml.search(new RegExp(`(?<![\\w.])${nameOf(others[0]).replaceAll('.', '\\.')}(?!\\w)`))
      : -1;
    return at < 0
      ? { html, open, restHtml }
      : { html, open, restHtml: restHtml.slice(0, at), next: cellOf(others, restHtml.slice(at)) };
  };
  /** The sentences of a warning with a link on the first name of what they are about. */
  const linkedIn = ({ items: [ref], text }: WarningMark): SumLink | undefined => {
    const line = findingLines(text).flatMap((l, k): Line => (k ? [SPACE, ...l] : l));
    const isIt = ({ ref: of }: Line[number]): boolean =>
      of?.kind === ref.kind && pathOfItem(of) === pathOfItem(ref);
    const at = line.findIndex(isIt);
    const open = links.openItem(ref);
    if (at < 0 || !open) return undefined;
    const [beforeHtml, name, restHtml] = [line.slice(0, at), [line[at]], line.slice(at + 1)].map(
      html,
    );
    return { beforeHtml, html: name, open, restHtml };
  };
  const placed = marks.filter(({ items }) => items.length);
  const said = placed.flatMap(({ text: { brief, why, fix } }) =>
    brief && why ? [[why.sentence, ...(fix ? [fix] : [])].map(html).join(' ')] : [],
  );
  const ofSheet = marks.flatMap(({ items, text }) =>
    items.length ? [] : [text.segments.map(html).join(' ')],
  );
  return {
    nameHtml: warningsText(marks.length),
    columns: ['words', 'number'],
    rows: placed.map((mark) => {
      const { items, text } = mark;
      const { brief } = text;
      if (!brief) return [linkedIn(mark) ?? cellOf(items, sentenceHtml(mark)), ''];
      // The name of a value is the link before it.
      const { name = [] } = brief.row ?? {};
      const own = lineText(name) === items[0].name ? [] : name;
      const said = [html(own), escapeHtml(brief.limitIs ?? '')];
      const { value, limit } = brief;
      return [
        cellOf(items, said.filter(Boolean).join(', ')),
        escapeHtml(limit ? `${value} / ${limit}` : value),
      ];
    }),
    notes: [...new Set([...ofSheet, ...said])].map((text) => ({ html: text })),
  };
}
