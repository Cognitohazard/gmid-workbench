// Why a result moves with a choice, as the list that opens at a change in the Sensitivity tab (SumList.svelte). The
// core gives the parts of the change (SheetReason), and this file only writes them.

import {
  formatQuantity,
  lengthText,
  sheetFile,
  spellUnit,
  UNIT_SPACE,
  type CalculatedValue,
  type MovedValue,
  type ReasonAsked,
  type ReasonCause,
  type ReasonPart,
  type SheetReason,
  type Side,
} from '@gmid/mostab-core';
import {
  changesOf,
  inShortHtml,
  inVolts,
  percentsText,
  percentText,
  shareText,
  voltsText,
} from './changes';
import { escapeHtml, isRatioZero, namesHtml, qLabel } from './labels';
import type { SumList } from './sumlist';

/** The key of the list at a change, and the change that it is about. */
export const reasonKey = (asked: ReasonAsked): string => JSON.stringify(asked);
export const askedBy = (key: string): ReasonAsked => JSON.parse(key) as ReasonAsked;

/** What the tab says of a change: the choice and the result in its words, with the change as the table has it. */
export interface ReasonWords {
  readonly choice: string;
  readonly side: Side;
  /** The two lengths of the step, where the choice is one. */
  readonly lengths?: readonly [from: number, to: number];
  readonly resultHtml: string;
  /** The same inside a sentence: "the gain". */
  readonly inTextHtml: string;
  /** The point that the change is at, where the head names it. */
  readonly place?: string;
  /** The change in percent. */
  readonly percent: number;
}

/** The list of a change. `reason` is undefined while it is calculated, and null where there is none. */
export function reasonList(reason: SheetReason | null | undefined, w: ReasonWords): SumList {
  const step = w.lengths
    ? w.lengths.map(lengthText).join(' to ')
    : `1${UNIT_SPACE}% ${w.side === 'more' ? 'higher' : 'lower'}`;
  const head = {
    nameHtml: w.resultHtml,
    wordsHtml: escapeHtml([w.choice, step, ...(w.place ? [`at ${w.place}`] : [])].join(', ')),
    totalHtml: percentText(w.percent / 100),
  };
  const none = { ...head, columns: [], rows: [], notes: [] };
  if (reason === undefined) return { ...none, isWaiting: true };
  if (!reason) return { ...none, notes: [{ html: 'This change was not divided into its parts.' }] };
  return { ...none, ...partsOf(reason, w) };
}

/** The sentence, the equations and the rows of a reason. */
function partsOf(reason: SheetReason, w: ReasonWords): Partial<SumList> {
  const { result, equations, inShort } = reason;
  const moves = (x: number): string => percentText(x / result.value);
  const isStill = (x: number): boolean => isRatioZero((100 * x) / result.value);
  if (reason.parts.every((p) => isStill(p.moves)))
    return {
      notes: [
        {
          html: isStill(result.change)
            ? `Nothing in ${w.inTextHtml} moves with it.`
            : `No part alone moves ${w.inTextHtml} by 0.01${UNIT_SPACE}%.`,
        },
      ],
    };
  // A larger share of the same sum says why the result moves so little.
  const isLarger = ({ share }: ReasonPart): boolean =>
    inShort?.kind === 'share' &&
    share?.in === inShort.part.share?.in &&
    (share?.of ?? 0) > (inShort.part.share?.of ?? 0);
  const parts = reason.parts.filter((p) => !isStill(p.moves) || isLarger(p));
  const [only] = parts;
  // Without an equation, the result is its own only part.
  if (!equations.length && parts.length === 1 && only.of.length === 1) {
    const { words, rows } = causesOf(only, isStill);
    return {
      columns: ['name', 'number'],
      rows: [
        [withWords(w.resultHtml, words), betweenHtml(only.of[0]) ?? changesText(only)],
        ...rows.map((row) => [row.html, moves(row.moves)]),
      ],
      under: new Set(rows.map((_, i) => i + 1)),
    };
  }
  const rows = parts.flatMap((p) => rowsOf(p, moves, isStill));
  const rest = result.change - parts.reduce((sum, p) => sum + p.moves, 0);
  const end = isStill(rest) ? [] : [{ isUnder: false, cells: ['the rest', '', '', moves(rest)] }];
  const all: readonly Row[] = [...rows, ...end];
  const hasShare = parts.some(({ share }) => share);
  const shown = <T>(cells: readonly T[]): readonly T[] =>
    hasShare ? cells : cells.filter((_, k) => k !== 1);
  // Two parts against each other are named only where both have a row.
  const hasRows = inShort?.kind !== 'against' || parts.length === 2;
  const sentenceHtml = hasRows ? inShortHtml(reason, w) : undefined;
  return {
    ...(sentenceHtml === undefined ? {} : { sentenceHtml }),
    equations: equationsOf(reason, parts).flatMap((e) =>
      'equation' in e && e.equation !== undefined
        ? sheetFile.withJoinedNames(e.name === 'value' ? e.equation : `${e.name} == ${e.equation}`)
        : [],
    ),
    columns: hasShare ? ['name', 'number', 'number', 'number'] : ['name', 'number', 'number'],
    headsHtml: shown(['', 'share of\u00a0the\u00a0sum', 'changes by', `moves ${w.inTextHtml} by`]),
    rows: all.map(({ cells }) => shown(cells)),
    under: new Set(all.flatMap(({ isUnder }, i) => (isUnder ? [i] : []))),
  };
}

/** The equations without those in which only parts without a row stand. The first of several is that of the result. */
function equationsOf(
  { equations, parts }: SheetReason,
  shown: readonly ReasonPart[],
): readonly CalculatedValue[] {
  const namesIn = (of: readonly ReasonPart[]): Set<string> =>
    new Set(of.flatMap((p) => p.of.map(({ name }) => name)));
  const [listed, others] = [shown, parts.filter((p) => !shown.includes(p))].map(namesIn);
  const reads = (e: CalculatedValue, names: Set<string>): boolean =>
    'parts' in e && e.parts.some(({ name }) => names.has(name));
  return equations.filter((e, i) => i === 0 || !reads(e, others) || reads(e, listed));
}

type Cell = SumList['rows'][number][number];

interface Row {
  readonly isUnder: boolean;
  readonly cells: readonly Cell[];
}

/** The row of a part, with what moves it: one cause stands in the row, and several have rows of their own. */
function rowsOf(
  p: ReasonPart,
  moves: (x: number) => string,
  isStill: (x: number) => boolean,
): Row[] {
  const { share } = p;
  const { words, rows } = causesOf(p, isStill);
  const name = withWords(partHtml(p), words);
  return [
    {
      isUnder: false,
      cells: [name, share ? shareText(share.of) : '', changesText(p), moves(p.moves)],
    },
    ...rows.map((row) => ({
      isUnder: true,
      cells: [row.html, '', changesText(p, row.changes), moves(row.moves)],
    })),
  ];
}

const withWords = (html: string, wordsHtml: string | undefined): Cell =>
  wordsHtml === undefined ? html : { html, wordsHtml };

interface CauseRow {
  readonly html: string;
  readonly changes: readonly number[];
  readonly moves: number;
}

/** What moves a part. One cause is a few words, which say `mostly` where it leaves a rest. With several, or where the
 *  one leaves more than it gives, each has a row, and so has the rest. */
function causesOf(
  { of, moves, causes: all = [] }: ReasonPart,
  isStill: (x: number) => boolean,
): { readonly words?: string; readonly rows: readonly CauseRow[] } {
  const causes = all.filter((c) => !isStill(c.moves));
  if (!causes.length) return { rows: [] };
  const rest = moves - causes.reduce((sum, c) => sum + c.moves, 0);
  const [first, ...others] = causes;
  if (!others.length && Math.abs(rest) <= Math.abs(first.moves))
    return { words: `${isStill(rest) ? '' : 'mostly '}${causeHtml(first)}`, rows: [] };
  const left = of.map(({ change }, i) => causes.reduce((sum, c) => sum - c.changes[i], change));
  return {
    rows: [
      ...causes.map((c) => ({ html: causeHtml(c), changes: c.changes, moves: c.moves })),
      ...(isStill(rest) ? [] : [{ html: 'the rest', changes: left, moves: rest }]),
    ],
  };
}

const partHtml = ({ of }: ReasonPart): string => namesHtml(of.map(({ name }) => name));

/** How far the quantities of a part move, as `changes` or by its own ones: in percent, or in mV for a voltage. */
const changesText = (
  { of }: ReasonPart,
  changes: readonly number[] = of.map(({ change }) => change),
): string => {
  const moved = changesOf(of.map((x, i) => ({ ...x, change: changes[i] })));
  return inVolts(of) ? voltsText(moved) : percentsText(moved);
};

/** What moves a part: "from its V_DS, 540 to 538 mV". */
function causeHtml({ key, of }: ReasonCause): string {
  const whose = of.length > 1 ? 'their' : 'its';
  const symbol = qLabel(key === 'L' ? 'l' : key);
  if (key === 'gm_id') return `from ${whose} own ${symbol}`;
  const [values, ...others] = key === 'id' ? [] : of.map(betweenHtml);
  const hasValues = values !== undefined && others.every((x) => x === values);
  return `from ${whose} ${symbol}${hasValues ? `, ${values}` : ''}`;
}

/** The two values of a quantity, with as many digits as tell them apart: "540 to 538 mV". Undefined where they are
 *  the same to the last digit that means something. */
function betweenHtml({ value, change, unit }: MovedValue): string | undefined {
  for (let digits = 3; digits <= 6; digits++) {
    const [from, to] = [value, value + change].map((v) =>
      formatQuantity(v, unit === undefined ? undefined : spellUnit(unit), digits, true),
    );
    if (from === to) continue;
    const [number, ...end] = from.split(UNIT_SPACE);
    const isOneUnit = end.length && to.endsWith(UNIT_SPACE + end.join(UNIT_SPACE));
    return escapeHtml(`${isOneUnit ? number : from} to ${to}`);
  }
  return undefined;
}
