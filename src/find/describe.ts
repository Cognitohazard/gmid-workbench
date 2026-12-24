// The words for what a search found: what sets the length, the claim the result makes, why there is
// none, and what each requirement allows. Built from the search's own data (LengthFound), with the
// names the sheet gives its checks and params, and the conditions as every other text names them.
//
// A length is written with every digit it has, because it is a whole number of steps of the drawing
// grid: 1.035 µm rounded to three digits is a length that fails.
//
// Pure; zero DOM.

import type { ConditionKey } from '../types';
import { UNIT_SPACE, formatDisplay } from '../units';
import { conditionWords } from '../corners/describe';
import type { CharacterizedDevice } from '../corners';
import {
  andLines,
  checkLabelOf,
  checkMarginText,
  nm,
  paramLabelOf,
  quantityText,
  rangeEndNames,
  t,
  upperFirst,
  voltsOf,
  type CheckMargin,
  type Line,
  type LinedSheet,
  type SheetDoc,
  type SheetVar,
} from '../sheet';
import {
  findOrderOf,
  type AllowedBy,
  type FeasibleRange,
  type FindRange,
  type LengthFound,
  type Limit,
  type MarginSpan,
  type NoValue,
} from './index';

/** What the words of a result name their items from. */
export interface FindWords {
  /** The sheet the lengths were found for. */
  readonly doc: SheetDoc | LinedSheet;
  /** The checked conditions: a place names its condition where there is more than one. */
  readonly keys: readonly ConditionKey[];
  /** The device whose conditions name the place (conditionWords). */
  readonly device?: CharacterizedDevice;
  /** The sheet a block includes by reference, for the labels of its checks. */
  readonly resolve?: (ref: string) => SheetDoc | undefined;
}

/** A requirement whose margin moves by less than this over the whole range is not one that the
 *  length can cure. */
const HARDLY_MOVES = 0.05;

const hardlyMoves = ([low, high]: MarginSpan): boolean =>
  high.marginPct - low.marginPct < HARDLY_MOVES;

/** A length with every digit it has: "505 nm", "1.035 µm". */
export const lengthText = (l: number): string => quantityText(l, 'm', 9);

const other = { min: 'longer', max: 'shorter' } as const;
const wanted = { min: 'shorter', max: 'longer' } as const;
/** The end a length was asked for, as the list beside it says it. */
export const PREFERRED = { min: 'shortest', max: 'longest' } as const;

const ORDINAL = ['1st', '2nd', '3rd'];
/** A place in an order: "1st", "2nd", "4th", "21st". */
export const ordinal = (n: number): string =>
  n % 100 > 10 && n % 100 < 14
    ? `${n}th`
    : (ORDINAL[(n % 10) - 1]?.replace(/^\d/, String(n)) ?? `${n}th`);

/** A name that opens a sentence: a label that starts with a plain word takes a capital, and a symbol
 *  or an id stays as the sheet writes it. */
export const opening = (l: Line): Line => {
  const [first, ...rest] = l;
  return first?.kind === 'name' && /^[a-z]{3,}(\s|$)/.test(first.text)
    ? [{ ...first, text: first.text[0].toUpperCase() + first.text.slice(1) }, ...rest]
    : upperFirst(l);
};

/** A margin of a requirement that the length hardly moves, with the digit that shows how little. */
const fineMargin = (m: CheckMargin): string =>
  voltsOf(m) === undefined && Math.abs(m.marginPct) < 0.1
    ? `${m.marginPct < 0 ? '−' : '+'}${Math.abs(m.marginPct * 100).toFixed(1)}${UNIT_SPACE}%`
    : checkMarginText(m);

/** A requirement by the name the sheet gives it. */
export const limitName = (l: Limit, w: FindWords): Line =>
  l.id === undefined ? t`no answer` : [nm(checkLabelOf(w.doc, l.id, w.resolve))];

/** Where a limit applies, after "at": "ff · 125 °C, CM_dc = 1.25 V". The condition is named only
 *  where several are checked, and the design's own values are named only where nothing else is. */
export function limitPlace(l: Limit, w: FindWords): Line {
  const { key, rangeEnd } = l.at;
  const parts: Line[] = [
    ...(w.keys.length > 1 ? [conditionWords(w.device, key)] : []),
    ...(rangeEnd === undefined ? [] : [[nm(rangeEndNames(w.doc).get(rangeEnd) ?? rangeEnd)]]),
  ];
  return parts.length ? parts.reduce((a, b) => t`${a}, ${b}`) : t`the design point`;
}
const atPlace = (l: Limit, w: FindWords): Line => t`at ${limitPlace(l, w)}`;

/** Whether a length that no requirement limits is an end of the table, and not of a typed range. */
const endsAtTable = ({ value, range, prefer }: LengthFound): boolean =>
  !range || Math.abs((value ?? NaN) - range.table[prefer === 'min' ? 0 : 1]) < range.grid;

/** What sets a length, or why there is none, in the few words under its bar: "gain sets it at ff ·
 *  125 °C", "gain and saturation of inr conflict", "your range sets it". */
export function setByText(l: LengthFound, w: FindWords): Line {
  const n = l.none;
  if (!n) {
    if (!l.by) return endsAtTable(l) ? t`no requirement limits it` : t`your range sets it`;
    const at = w.keys.length > 1 ? t` at ${conditionWords(w.device, l.by.at.key)}` : [];
    return l.by.id === undefined
      ? t`the lengths before it have no answer${at}`
      : t`${limitName(l.by, w)} sets it${at}`;
  }
  switch (n.why) {
    case 'conflict':
      return n.near.id === undefined || n.far.id === undefined
        ? t`no length passes`
        : t`${limitName(n.near, w)} and ${limitName(n.far, w)} conflict`;
    case 'never':
      return t`${limitName(n.by, w)} fails at every length`;
    case 'no-answer':
      return t`no length has an answer`;
    case 'no-length':
      return n.table ? t`the range holds no length of the table` : t`the table holds no lengths`;
    case 'waits':
      return t`waits for ${nm(paramLabelOf(w.doc, n.on))}`;
  }
}

/** Why a design has no value for a length, as the end of a sentence about it: "no tried L of ld
 *  meets both gain and saturation of inr". */
export function noLengthClause(l: LengthFound, w: FindWords): Line {
  const n = l.none;
  const name = nm(paramLabelOf(w.doc, l.name));
  switch (n?.why) {
    case 'conflict':
      return n.near.id === undefined || n.far.id === undefined
        ? t`no tried ${name} gives a design that passes`
        : t`no tried ${name} meets both ${limitName(n.near, w)} and ${limitName(n.far, w)}`;
    case 'never':
      return t`${limitName(n.by, w)} fails at every tried ${name}`;
    case 'no-answer':
      return t`the design has no answer at any tried ${name}`;
    case 'no-length':
      return n.table
        ? t`the range of ${name} holds no length of the table`
        : t`the table holds no lengths for ${name}`;
    case 'waits':
      return t`${name} waits for ${nm(paramLabelOf(w.doc, n.on))}`;
    case undefined:
      return t`no ${name} was found`;
  }
}

/** One side of a conflict: "gain needs 1.255 µm or more". A point with no answer is not a
 *  requirement: "the design has an answer from 1.255 µm". */
function needs(a: AllowedBy, w: FindWords): Line {
  const l = a.from ?? a.to;
  const side = a.from === undefined ? 'less' : 'more';
  const length = l === undefined ? '' : lengthText(l);
  return a.id === undefined
    ? t`the design has an answer only at ${length} or ${side}`
    : t`${limitName(a, w)} needs ${length} or ${side}`;
}

/** That the length hardly moves the margin of a requirement. */
const hardly = (l: Limit, span: MarginSpan, w: FindWords): Line =>
  t`Over all lengths, the margin of ${limitName(l, w)} moves only from ${fineMargin(span[1])} to ${fineMargin(span[0])}.`;

/** What a search that found nothing says of the lengths found after this one, which it had at their
 *  typed values: the values, and the end of a fix that types another. No other value was tried, so
 *  neither says that one gives a length. */
function later(l: LengthFound, w: FindWords): { was: Line[]; start?: Line } {
  const order = findOrderOf(w.doc);
  const names = order.slice(order.indexOf(l.name) + 1);
  if (!names.length) return { was: [] };
  const at = names.map(
    (n, i) =>
      t`${nm(paramLabelOf(w.doc, n))} ${i ? '' : 'was '}at ${lengthText(l.beside[n] ?? NaN)}`,
  );
  const one = names.length === 1;
  return {
    was: [t`In this search, ${andLines(at)}, the ${one ? 'length' : 'lengths'} you typed.`],
    start: one
      ? t`start ${nm(paramLabelOf(w.doc, names[0]))} at a different length`
      : t`start one of these at a different length`,
  };
}

/** Why a search found nothing, in sentences that end with what to change. */
function noLengthLines(n: NoValue, l: LengthFound, w: FindWords): Line[] {
  const name = nm(paramLabelOf(w.doc, l.name));
  const { was, start } = later(l, w);
  /** The fix, last: what to change, or where to start a length that is found later. */
  const fix = (change: string, listed = change): Line[] => [
    ...was,
    start ? t`${listed}, or ${start}.` : t`${change}.`,
  ];
  switch (n.why) {
    case 'conflict': {
      const weak = [n.near, n.far].find((a) => a.id !== undefined && hardlyMoves(a.span));
      const at = n.far.to ?? n.far.from;
      return [
        opening(t`${needs(n.near, w)}, and ${needs(n.far, w)}.`),
        ...(weak
          ? [hardly(weak, weak.span, w), ...fix('Change another choice to raise that margin')]
          : [
              ...(n.short && n.short.marginPct < 0 && at !== undefined
                ? [
                    t`At ${lengthText(at)}, the ${limitName(n.near, w)} misses its limit by ${checkMarginText(n.short).slice(1)} ${atPlace(n.near, w)}.`,
                  ]
                : []),
              ...fix(
                'Change one of these two requirements, or another choice',
                'Change one of these two requirements or another choice',
              ),
            ]),
      ];
    }
    case 'never':
      return [
        opening(t`${limitName(n.by, w)} fails ${atPlace(n.by, w)} at every length that was tried.`),
        ...(hardlyMoves(n.span)
          ? [hardly(n.by, n.span, w), ...fix('Change another choice to raise that margin')]
          : [
              t`Its best margin is ${checkMarginText(n.best)}, at ${lengthText(n.best.at)}.`,
              ...fix(
                'Change this requirement, or another choice',
                'Change this requirement or another choice',
              ),
            ]),
      ];
    case 'no-answer':
      return [
        t`The design has no answer ${atPlace(n.by, w)} at any length that was tried.`,
        ...(n.by.reason ?? []),
        ...(start ? [...was, upperFirst(t`${start}, or change another choice.`)] : []),
      ];
    case 'no-length': {
      if (!n.table)
        return [
          t`The table of a device with this length holds no lengths.`,
          t`Type a value for ${name}.`,
        ];
      const [lo, hi] = n.table;
      const { min = lo, max = hi } = w.doc.params.find((p) => p.name === l.name)?.range ?? {};
      return [
        t`The range of ${name} holds no length that the table holds and that can be drawn.`,
        // A range inside the table is shorter than one step of the drawing grid.
        min <= hi && max >= lo
          ? t`Type a wider range.`
          : t`Type a range between ${lengthText(lo)} and ${lengthText(hi)}.`,
      ];
    }
    case 'waits':
      return [
        t`${name} is found after ${nm(paramLabelOf(w.doc, n.on))}, and no value was found for that.`,
      ];
  }
}

/** The step of the drawing grid on the way to the preferred end, and what fails there. */
function oneStep(l: LengthFound, range: FindRange, by: Limit, w: FindWords): Line[] {
  const step = t`One ${lengthText(range.grid)} step ${wanted[l.prefer]}, `;
  return by.id === undefined
    ? [t`${step}the design has no answer ${atPlace(by, w)}.`, ...(by.reason ?? [])]
    : [t`${step}the ${limitName(by, w)} fails ${atPlace(by, w)}.`];
}

/** What a result claims, in sentences: that the length passes where it was evaluated and what fails
 *  one step of the grid before it, never that it is the shortest possible; or why there is none. */
export function foundLines(l: LengthFound, w: FindWords): Line[] {
  if (l.none) return noLengthLines(l.none, l, w);
  const { value, range, by, reasons, unmoved, beside } = l;
  if (value === undefined || !range) return [];
  const others = Object.entries(beside).map(
    ([n, v]) => t`${nm(paramLabelOf(w.doc, n))} at ${lengthText(v)}`,
  );
  const lead = others.length
    ? t`With ${andLines(others)}, ${lengthText(value)}`
    : t`${lengthText(value)}`;
  // An advisory requirement does not limit the length, so it can fail at this one.
  const critical = w.doc.checks.some((c) => c.kind === 'advisory') ? 'critical ' : '';
  const every = `every ${unmoved.length ? 'other ' : ''}${critical}requirement`;
  const lines: Line[] = [];
  if (by) lines.push(t`${lead} passes ${every}.`, ...oneStep(l, range, by, w));
  else {
    const table = endsAtTable(l);
    lines.push(
      t`${lead} is the ${PREFERRED[l.prefer]} length of ${table ? 'the table' : 'the range'}, and it passes ${every}.`,
      ...(table
        ? [t`To get a ${other[l.prefer]} length, write a requirement or type a range.`]
        : []),
    );
  }
  for (const u of unmoved)
    lines.push(
      opening(t`${limitName(u, w)} fails ${atPlace(u, w)}, whatever the length is.`),
      t`Change this requirement, or another choice.`,
    );
  const far = reasons?.far;
  if (far?.again !== undefined) {
    const step = l.prefer === 'min' ? range.grid : -range.grid;
    const from = Number((far.at + step).toPrecision(12));
    lines.push(
      far.by.id === undefined
        ? t`At ${lengthText(from)}, the design has no answer.`
        : t`At ${lengthText(from)}, the ${limitName(far.by, w)} fails again.`,
      far.by.id === undefined
        ? t`At ${lengthText(far.again)}, the design has an answer again.`
        : t`At ${lengthText(far.again)}, the ${limitName(far.by, w)} passes again.`,
      t`The ${far.by.id === undefined ? '' : 'other '}requirements were not checked there.`,
      t`To search the ${other[l.prefer]} lengths, ${l.prefer === 'min' ? 'start' : 'end'} the range at ${lengthText(far.again)}.`,
    );
  }
  for (const a of reasons?.allowed ?? [])
    if (a.id !== undefined && hardlyMoves(a.span))
      lines.push(hardly(a, a.span, w), t`Change another choice to raise that margin.`);
  if (range.gridAssumed)
    lines.push(
      t`No table states its drawing grid, so the search assumes ${lengthText(range.grid)}.`,
    );
  return lines;
}

/** The lengths a requirement allows: "from 505 nm", "up to 1.035 µm", "215 nm to 225 nm", "at least
 *  up to 250 nm" where the search looked no further. */
export function allowsText(a: AllowedBy, prefer: 'min' | 'max'): string {
  const { from, to, seenTo } = a;
  if (from !== undefined && to !== undefined) return `${lengthText(from)} to ${lengthText(to)}`;
  const known =
    from !== undefined
      ? `from ${lengthText(from)}`
      : to !== undefined
        ? `up to ${lengthText(to)}`
        : '';
  if (seenTo === undefined) return known;
  const seen =
    prefer === 'min'
      ? `at least up to ${lengthText(seenTo)}`
      : `at least from ${lengthText(seenTo)}`;
  return known ? `${known}, ${seen}` : seen;
}

/** The row of a requirement in the table of reasons: its name, its place, the lengths it allows, and
 *  its margins at the shortest and the longest length of the range. */
export interface AllowedRow {
  readonly name: Line;
  readonly place: Line;
  readonly allows: string;
  readonly margins: readonly [string, string];
}

const endMargin = (a: AllowedBy, end: 0 | 1): string =>
  (hardlyMoves(a.span) ? fineMargin : checkMarginText)(a.ends[end] ?? { marginPct: NaN });

/** The rows of the table of reasons: what each requirement allows around the found length, or the two
 *  that conflict. */
export function allowedRows(l: LengthFound, w: FindWords): AllowedRow[] {
  const rows = l.none?.why === 'conflict' ? [l.none.near, l.none.far] : (l.reasons?.allowed ?? []);
  return rows
    .filter((a) => a.id !== undefined)
    .map((a) => ({
      name: limitName(a, w),
      place: atPlace(a, w),
      allows: allowsText(a, l.prefer),
      margins: [endMargin(a, 0), endMargin(a, 1)],
    }));
}

/** A value of a choice as its range gives it: a length with every digit it has, and any other value
 *  with four digits, in its display unit where it has one. */
export const choiceText = (v: number, p: SheetVar | undefined): string =>
  p?.unit === 'm' ? lengthText(v) : formatDisplay(v, p?.unit, p?.displayUnit, true, true);

/** The feasible range of the choice `p` in numbers, with the unit once where both ends have the same:
 *  "265 nm to 1.72 µm", "180 to 515 nm". Two requirements whose ends cross both stand there: "none
 *  found · ≤ 620 nm, ≥ 2.99 µm". Not a proof, so it never says that there is none. */
export function feasibleText(r: FeasibleRange, p: SheetVar | undefined): string {
  if (r.none?.why === 'conflict') {
    const [below, above] = [r.none.far.to, r.none.near.from];
    // The two values stay on one line.
    const limits = [`≤ ${choiceText(below ?? NaN, p)}`, `≥ ${choiceText(above ?? NaN, p)}`];
    return `none found · ${limits.join(', ').replaceAll(' ', UNIT_SPACE)}`;
  }
  if (r.none) return 'none found';
  if (!r.ends) return 'no range given';
  const [lo, hi] = r.ends.map((e) => choiceText(e.at, p));
  const unit = hi.slice(hi.lastIndexOf(UNIT_SPACE));
  const shared = hi.includes(UNIT_SPACE) && lo.endsWith(unit);
  return `${shared ? lo.slice(0, -unit.length) : lo} to ${hi}`;
}
