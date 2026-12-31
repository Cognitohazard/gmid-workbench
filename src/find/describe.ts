// The words for what a search found: what sets the length, the claim the result makes, why there is
// none, and what each requirement allows. Built from the search's own data (LengthFound), with the
// names the sheet gives its checks and params, and the conditions as every other text names them.
//
// A length is written with every digit it has, because it is one that the table stores: 1.035 µm rounded
// to three digits is another length.
//
// Pure; zero DOM.

import type { ConditionKey } from '../types';
import { UNIT_SPACE, formatDisplay } from '../units';
import { conditionWords } from '../corners/describe';
import type { CharacterizedDevice } from '../corners';
import { sameLength } from '../sheet/lengths';
import { withSharedUnit } from '../sheet/quantity';
import {
  andLines,
  checkLabelOf,
  checkMarginText,
  lineText,
  nm,
  paramLabelOf,
  quantityText,
  rangeEndNames,
  simulateWords,
  t,
  upperFirst,
  voltsOf,
  type CheckMargin,
  type Line,
  type LinedSheet,
  type SheetVar,
  type Worded,
} from '../sheet';
import { readsOn } from './room';
import {
  type AllowedBy,
  type FeasibleRange,
  type FindRange,
  type LengthFound,
  type Limit,
  type MarginSpan,
  type NoLength,
  type NoValue,
  type TableOf,
} from './index';

/** What the words of a result name their items from. */
export interface FindWords {
  /** The sheet that the length was found for. */
  readonly doc: LinedSheet;
  /** The checked conditions: a place names its condition where there is more than one. */
  readonly keys: readonly ConditionKey[];
  /** The device whose conditions name the place (conditionWords). */
  readonly device?: CharacterizedDevice;
}

/** A requirement whose margin moves by less than this over the whole range is not one that the
 *  length can cure. */
const HARDLY_MOVES = 0.05;

const hardlyMoves = ([low, high]: MarginSpan): boolean =>
  high.marginPct - low.marginPct < HARDLY_MOVES;

/** A length with every digit it has: "505 nm", "1.035 µm". */
export const lengthText = (l: number): string => quantityText(l, 'm', 9);

const other = { min: 'longer', max: 'shorter' } as const;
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
  m.above === undefined && voltsOf(m) === undefined && Math.abs(m.marginPct) < 0.1
    ? `${m.marginPct < 0 ? '−' : '+'}${Math.abs(m.marginPct * 100).toFixed(1)}${UNIT_SPACE}%`
    : checkMarginText(m);

/** A requirement by the name the sheet gives it. */
export const limitName = (l: Limit, w: FindWords): Line =>
  l.id === undefined ? t`no answer` : [nm(checkLabelOf(w.doc, l.id))];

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
  !range || value === range.table[prefer === 'min' ? 0 : 1];

/** What ends the lengths at a found one that no requirement limits: "the shortest in the table". */
export const lengthEnd = (l: LengthFound): string =>
  endsAtTable(l) ? `the ${PREFERRED[l.prefer]} in the table` : 'the end of your range';

/** Whether the search left out some lengths of the tables (FindRange.leftOut). A text then speaks of the lengths that
 *  were tried, and not of the lengths of the table. */
const isPart = ({ range }: LengthFound): boolean => range?.leftOut !== undefined;

/** Where a length was searched: in the table, or in the range that the designer typed. */
const searchedPlace = (l: LengthFound, w: FindWords): string => {
  if (isPart(l)) return 'that was tried';
  const { min, max } = w.doc.params.find((p) => p.name === l.name)?.range ?? {};
  return min === undefined && max === undefined ? 'in the table' : 'in your range';
};

/** A transistor of a sheet, by the names down to it. */
const partOf = ({ path }: Pick<TableOf, 'path'>): Line =>
  path.length ? [nm(path.join('.'))] : t`the device of this sheet`;

/** Tables by their transistors, or those of one transistor by their conditions: "the tables of M1 and M3". */
function tablesOf(tables: readonly TableOf[], w: FindWords): Line {
  const parts = distinct(tables.map(partOf));
  const at = distinct(tables.map(({ key }) => t`at ${conditionWords(w.device, key)}`));
  return t`the tables of ${andLines(parts)}${parts.length > 1 ? '' : t` ${andLines(at)}`}`;
}

/** What the length of a table still has to meet: "at which L of tail is in its table too". */
const atWhich = (follow: readonly TableOf[]): Line => {
  const parts = distinct(follow.map(partOf));
  return t`at which L of ${andLines(parts)} ${parts.length > 1 ? 'are in their tables' : 'is in its table'} too`;
};

/** Which lengths were tried, where some of the tables were left out. */
function leftOutLines({ leftOut }: Pick<NoLength, 'leftOut'>, w: FindWords): Line[] {
  if (!leftOut) return [];
  const { apart, follow } = leftOut;
  const which = [
    ...(apart ? [t`that ${tablesOf(apart, w)} have in common`] : []),
    ...(follow ? [atWhich(follow)] : []),
  ];
  return [t`The search tried only lengths ${andLines(which)}.`];
}

/** What a table lacks: "the table of M3 has no lengths", "the tables of M1 and M3 have no length in
 *  common". */
const noTableLength = ({ empty, apart }: NoLength, w: FindWords): Line =>
  apart
    ? t`${tablesOf(apart, w)} have no length in common`
    : t`the table ${empty ? t`of ${partOf(empty)} ` : ''}has no lengths`;

/** That the length of a transistor that follows from `length` is in its table at none of the lengths. `every`
 *  opens it. */
function noFollower(every: 'every' | 'Every', length: Line, follow: readonly TableOf[]): Line {
  const parts = distinct(follow.map(partOf));
  const own =
    parts.length > 1 ? 'lengths that are not in their tables' : 'a length that is not in its table';
  return t`${every} ${length} gives ${andLines(parts)} ${own}`;
}

/** That a range holds no length: "the table has no length in the range of L of in". */
const noneIn = (range: Line | string, { leftOut }: NoLength, w: FindWords): Line =>
  t`${leftOut?.apart ? t`${tablesOf(leftOut.apart, w)} have no length in common` : 'the table has no length'} ${range}${leftOut?.follow ? t` ${atWhich(leftOut.follow)}` : ''}`;

const distinct = (lines: readonly Line[]): Line[] => [
  ...new Map(lines.map((l) => [lineText(l), l])).values(),
];

/** That the range of the sheet holds no stored length, with the ones next to it. */
function noLengthInRange(n: NoLength, l: LengthFound, w: FindWords): Line[] {
  const { min, max } = w.doc.params.find((p) => p.name === l.name)?.range ?? {};
  const range =
    min === undefined
      ? `of ${lengthText(max ?? NaN)} or less`
      : max === undefined
        ? `of ${lengthText(min)} or more`
        : `between ${withSharedUnit([lengthText(min), lengthText(max)]).join(' and ')}`;
  const near = (n.around ?? []).map(lengthText);
  return [
    t`${upperFirst(noneIn(range, n, w))}.`,
    ...(near.length
      ? [t`The nearest ${near.length > 1 ? 'ones are' : 'one is'} ${near.join(' and ')}.`]
      : []),
  ];
}

/** What sets a length, or why there is none, in the few words under its bar: "gain sets it at ff ·
 *  125 °C", "gain and saturation of inr conflict", "your range sets it". */
export function setByText(l: LengthFound, w: FindWords): Line {
  const n = l.none;
  if (!n) {
    const by = l.by ?? l.misses?.[0];
    if (!by) return endsAtTable(l) ? t`no requirement limits it` : t`your range sets it`;
    const at = w.keys.length > 1 ? t` at ${conditionWords(w.device, by.at.key)}` : [];
    return by.id === undefined
      ? t`the lengths before it have no answer${at}`
      : t`${limitName(by, w)} sets it${at}`;
  }
  const tried = isPart(l) ? ' tried' : '';
  switch (n.why) {
    case 'conflict':
      return n.near.id === undefined || n.far.id === undefined
        ? t`no length${tried} passes`
        : t`${limitName(n.near, w)} and ${limitName(n.far, w)} conflict`;
    case 'never':
      return t`${limitName(n.by, w)} fails at every length${tried}`;
    case 'no-answer':
      return t`no length${tried} has an answer`;
    case 'no-length':
      return noLengthText(n);
  }
}

/** That a length has no stored value to try, in the few words under its field. */
const noLengthText = (n: NoLength): Line =>
  n.around
    ? t`no length in your range`
    : n.follow
      ? t`no length for ${andLines(distinct(n.follow.map(partOf)))} in the table`
      : t`${n.apart ? 'no length in common' : 'no lengths in the table'}`;

/** Why the length `name` has no stored value to try, as the end of a sentence. */
export const noLengthReason = (n: NoLength, name: string, w: FindWords): Line =>
  n.around
    ? noneIn(t`in the range of ${nm(paramLabelOf(w.doc, name))}`, n, w)
    : n.follow
      ? noFollower('every', [nm(paramLabelOf(w.doc, name))], n.follow)
      : noTableLength(n, w);

/** Why a design has no value for a length, as the end of a sentence about it: "no L of ld in the table
 *  meets both gain and saturation of inr". */
export function noLengthClause(l: LengthFound, w: FindWords): Line {
  const n = l.none;
  const name = nm(paramLabelOf(w.doc, l.name));
  const place = searchedPlace(l, w);
  switch (n?.why) {
    case 'conflict':
      return n.near.id === undefined || n.far.id === undefined
        ? t`no ${name} ${place} gives a design that passes`
        : t`no ${name} ${place} meets both ${limitName(n.near, w)} and ${limitName(n.far, w)}`;
    case 'never':
      return t`${limitName(n.by, w)} fails at every ${name} ${place}`;
    case 'no-answer':
      return t`the design has no answer at any ${name} ${place}`;
    case 'no-length':
      return noLengthReason(n, l.name, w);
    case undefined:
      return t`no ${name} was found`;
  }
}

/** Two limits that leave no length: "gain passes from 1 µm, and W3 only up to 180 nm". Each limit lies
 *  anywhere between two stored lengths. So where the two are next to each other, the line says what fails
 *  at each: "gain fails at 180 nm, and W3 fails at 500 nm, the next length in the table". */
function conflictLine(
  { near, far }: NoValue & { why: 'conflict' },
  l: LengthFound,
  w: FindWords,
): Line {
  /** The lengths that a limit allows start or end at this one. */
  const edgeOf = (a: AllowedBy): number => a.from ?? a.to ?? NaN;
  const [lower, upper] = [near, far].sort((a, b) => edgeOf(a) - edgeOf(b));
  const stored = l.range?.stored ?? [];
  const isNext = stored.indexOf(edgeOf(upper)) === stored.indexOf(edgeOf(lower)) + 1;
  const side = (a: AllowedBy): string =>
    `${a.from === undefined ? 'up to' : 'from'} ${lengthText(edgeOf(a))}`;
  const passes = (a: AllowedBy): Line =>
    a.id === undefined ? t`the design has an answer` : t`${limitName(a, w)} passes`;
  // The verb stands once, where both limits are requirements.
  const only = far.id === undefined || near.id === undefined ? passes(far) : limitName(far, w);
  const fails = (a: AllowedBy, at: number): Line =>
    a.id === undefined
      ? t`the design has no answer at ${lengthText(at)}`
      : t`${limitName(a, w)} fails at ${lengthText(at)}`;
  return isNext
    ? t`${fails(upper, edgeOf(lower))}, and ${fails(lower, edgeOf(upper))}, ${nextLength(l)}.`
    : t`${passes(near)} ${side(near)}, and ${only} only ${side(far)}.`;
}

/** What a length beside another one is called. */
const nextLength = (l: LengthFound): string =>
  isPart(l) ? 'the next length that was tried' : 'the next length in the table';

/** That the length hardly moves the margin of a requirement. */
const hardly = (l: Limit, span: MarginSpan, w: FindWords): Line =>
  t`Over all lengths, ${span[0].above === undefined ? 'the margin of ' : ''}${limitName(l, w)} moves only from ${fineMargin(span[1])} to ${fineMargin(span[0])}.`;

/** Why a search found nothing, in sentences that end with what to change. */
function noLengthLines(n: NoValue, l: LengthFound, w: FindWords): Line[] {
  const [why, ...rest] = whyNoLength(n, l, w);
  const open = n.why === 'no-answer' ? [] : openLines(l);
  return [why, ...open, ...leftOutLines(l.range ?? {}, w), ...rest];
}

/** How many lengths without an answer a sentence names. */
const NAMED = 3;

/** The lengths at which the design has no answer, so that a claim about every length does not cover them. */
function openLines({ open, range }: LengthFound): Line[] {
  if (!open || !range) return [];
  const where =
    open.length > NAMED
      ? t`${String(open.length)} of the ${String(range.stored.length)} lengths`
      : andLines(open.map((at) => t`${lengthText(at)}`));
  return [
    t`The design has no answer at ${where}, so ${open.length > 1 ? 'these stay' : 'this one stays'} open.`,
  ];
}

function whyNoLength(n: NoValue, l: LengthFound, w: FindWords): Line[] {
  const name = nm(paramLabelOf(w.doc, l.name));
  switch (n.why) {
    case 'conflict': {
      const weak = [n.near, n.far].find((a) => a.id !== undefined && hardlyMoves(a.span));
      const at = n.far.to ?? n.far.from;
      return [
        opening(conflictLine(n, l, w)),
        ...(weak
          ? [hardly(weak, weak.span, w), t`Change another choice to raise that margin.`]
          : [
              ...(n.short && n.short.marginPct < 0 && at !== undefined
                ? [
                    t`At ${lengthText(at)}, the ${limitName(n.near, w)} ${n.short.above === undefined ? `misses its limit by ${checkMarginText(n.short).slice(1)}` : `is ${checkMarginText(n.short)}`} ${atPlace(n.near, w)}.`,
                  ]
                : []),
              t`Change one of these two requirements, or another choice.`,
            ]),
      ];
    }
    case 'never':
      return [
        opening(
          t`${limitName(n.by, w)} fails ${atPlace(n.by, w)} at every length ${searchedPlace(l, w)}.`,
        ),
        ...(hardlyMoves(n.span)
          ? [hardly(n.by, n.span, w), t`Change another choice to raise that margin.`]
          : [
              n.best.above === undefined
                ? t`Its best margin is ${checkMarginText(n.best)}, at ${lengthText(n.best.at)}.`
                : t`It is closest at ${lengthText(n.best.at)}, ${checkMarginText(n.best)}.`,
              t`Change this requirement, or another choice.`,
            ]),
      ];
    case 'no-answer':
      return [
        t`The design has no answer ${atPlace(n.by, w)} at any length ${searchedPlace(l, w)}.`,
        ...(n.by.reason ?? []),
      ];
    case 'no-length':
      if (n.around) return noLengthInRange(n, l, w);
      return n.follow
        ? [t`${noFollower('Every', [name], n.follow)}.`, t`Type ${name}.`]
        : [
            t`${upperFirst(noTableLength(n, w))}.`,
            t`Type ${name}${n.apart ? ', or simulate one table at a length of the other' : ''}.`,
          ];
  }
}

/** The next length that was tried on the way to the preferred end, and what fails there. */
function oneStep(l: LengthFound, range: FindRange, by: Limit, w: FindWords): Line[] {
  const { stored } = range;
  const next = stored[stored.indexOf(l.value!) + (l.prefer === 'min' ? -1 : 1)];
  const step = t`At ${lengthText(next)}, ${nextLength(l)}, `;
  return by.id === undefined
    ? [t`${step}the design has no answer ${atPlace(by, w)}.`, ...(by.reason ?? [])]
    : [t`${step}the ${limitName(by, w)} fails ${atPlace(by, w)}.`];
}

/** What to simulate for a length that could pass, by the lengths: the first one is the length itself, with
 *  the transistors that have it. */
function simulations({
  at,
  simulate,
}: NonNullable<LengthFound['between']>): { length: number; parts: Line }[] {
  const lengths = [at, ...simulate.map((s) => s.length)].filter(
    (l, i, all) => !all.slice(0, i).some((x) => sameLength(l, x)),
  );
  return lengths.flatMap((length) => {
    const parts = simulate.filter((s) => sameLength(s.length, length)).map(partOf);
    return parts.length ? [{ length, parts: andLines(parts) }] : [];
  });
}

/** A length that the table doesn't hold and that could pass, with what to simulate: "Simulate it, and
 *  620 nm for tail, to find out." Undefined where there is none. */
export function hintLine({ between, value }: LengthFound): Line | undefined {
  if (!between) return undefined;
  const all = simulations(between);
  const others = all.filter(({ length }) => !sameLength(length, between.at));
  const each = others.map(({ length, parts }) => t`${lengthText(length)} for ${parts}`);
  const it = others.length < all.length;
  const what = !each.length ? t`it` : it ? t`it, and ${andLines(each)},` : andLines(each);
  return t`A length near ${lengthText(between.at)} could pass${value === undefined ? '' : ' too'}. Simulate ${what} to find out.`;
}

/** The same, as the end of a sentence that says why no length was found: "simulate M3 at L = 850 nm to
 *  find out". */
export const simulateClause = ({ between }: LengthFound): Worded | undefined =>
  between &&
  simulateWords(
    andLines(
      simulations(between).map(({ length, parts }) => t`${parts} at L = ${lengthText(length)}`),
    ),
  );

/** That no length passes, for a found one that misses by less than the error of the table. */
export const nonePasses = (l: LengthFound, w: FindWords): Line[] => [
  ...openLines(l),
  t`No ${l.open ? 'other ' : ''}length ${searchedPlace(l, w)} passes.`,
];

/** What a result claims, in sentences: that the length passes where it was evaluated and what fails
 *  at the next one of the table, never that it is the shortest possible; or why there is none. A length
 *  that is worth a simulation comes last. */
export function foundLines(l: LengthFound, w: FindWords): Line[] {
  const hint = hintLine(l);
  return [...claimLines(l, w), ...(hint ? [hint] : [])];
}

/** What a result claims without the length that is worth a simulation. */
export function claimLines(l: LengthFound, w: FindWords): Line[] {
  if (l.none) return noLengthLines(l.none, l, w);
  const { value, range, by, reasons, unmoved } = l;
  if (value === undefined || !range) return [];
  // An advisory requirement does not limit the length, so it can fail at this one.
  const critical = w.doc.checks.some((c) => c.kind === 'advisory') ? 'critical ' : '';
  const every = `every ${unmoved.length ? 'other ' : ''}${critical}requirement`;
  const lines: Line[] = [];
  if (l.misses)
    lines.push(
      ...nonePasses(l, w),
      ...l.misses.map(
        (m) =>
          t`At ${lengthText(value)}, the ${limitName(m, w)} misses ${atPlace(m, w)} by less than the error of the table.`,
      ),
      ...leftOutLines(range, w),
    );
  else if (by)
    lines.push(
      t`${lengthText(value)} passes ${every}.`,
      ...oneStep(l, range, by, w),
      ...leftOutLines(range, w),
    );
  else {
    const table = endsAtTable(l);
    const of = isPart(l) ? 'that was tried' : table ? 'of the table' : 'of the range';
    lines.push(
      t`${lengthText(value)} is the ${PREFERRED[l.prefer]} length ${of}, and it passes ${every}.`,
      ...leftOutLines(range, w),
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
    const { stored } = range;
    const from = stored[stored.indexOf(far.at) + (l.prefer === 'min' ? 1 : -1)];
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
  return lines;
}

/** The lengths a requirement allows: "from 500 nm", "up to 1 µm", "180 nm to 250 nm", "at least up to
 *  250 nm" where the search looked no further. */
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
  if (r.none) return r.none.why === 'no-length' ? lineText(noLengthText(r.none)) : 'none found';
  if (!r.ends) return 'no range given';
  const [lo, hi] = r.ends;
  return choiceSpanText(lo.at, hi.at, p);
}

/** The values from `least` to `most` of a choice, with the unit once where both have the same: "0.45 to 0.65 V". */
export function choiceSpanText(least: number, most: number, p: SheetVar | undefined): string {
  const [lo, hi] = [least, most].map((v) => choiceText(v, p));
  return lo === hi ? lo : withSharedUnit([lo, hi]).join(' to ');
}

/** The part of the range that was searched, below which nearText leaves a side of the feasible range out. */
const NARROW = 0.01;

/** The values outside the feasible range at which every miss is smaller than the error of the table:
 *  "from 10.32" below the range, "up to 8.5" above it, "0.002 to 1" where nothing passes, and each such length.
 *  Empty where there is none, or where they reach less than a hundredth of the way over the range that was
 *  searched. */
export function nearText(
  { near = [], ends, searched }: FeasibleRange,
  p: SheetVar | undefined,
): string {
  if (!searched) return '';
  const text = (v: number): string => choiceText(v, p);
  const values = near.flatMap((s) => s.filter(({ share }) => share < 1).map(({ at }) => at));
  if (searched.lengths) return withSharedUnit(values.map(text)).join(', ');
  if (!values.length) return '';
  const [least, most] = [Math.min(...values), Math.max(...values)];
  if (!ends) return choiceSpanText(least, most, p);
  const { to } = readsOn(searched.scale);
  const reaches = (from: number, v: number): boolean =>
    Math.abs(to(v) - to(from)) > NARROW * (to(searched.hi) - to(searched.lo));
  const [lo, hi] = ends;
  return [
    ...(least < lo.at && reaches(lo.at, least) ? [`from ${text(least)}`] : []),
    ...(most > hi.at && reaches(hi.at, most) ? [`up to ${text(most)}`] : []),
  ].join(' and ');
}
