// The input range as its row in the checks table shows it: the text of each cell, and the marks of
// the bar. The numbers and the names come from the core (inputRanges). Pure: no DOM and no Svelte.

import {
  OWN_DEVICE,
  UNIT_SPACE,
  VERDICT_WORDS,
  lineText,
  millivoltText,
  plainNumber,
  stopClause,
  type ConditionKey,
  type InputEnd,
  type InputGap,
  type InputRange,
  type OutsideTable,
} from '@gmid/mostab-core';
import { axisText, axisWord } from './errortext';

/** The input range at one condition. */
export interface RangeAt {
  readonly key: ConditionKey;
  readonly range: InputRange;
}

type Side = 'low' | 'high';

/** What sets an end of the range, beside the marks of the bar. */
interface BarLabel {
  readonly text: string;
  readonly side: 'left' | 'right';
  /** The place that it names, in percent. */
  readonly x: number;
  /** The transistor that a click opens, by its block path. Absent for a word, such as `supply`. */
  readonly device?: string;
  readonly title?: string;
}

/** The bar: places in percent from ground to the supply. */
export interface RangeBar {
  readonly spans: readonly { kind: 'removed' | 'open'; from: number; to: number }[];
  readonly brackets: readonly { x: number; opens: 'left' | 'right' }[];
  readonly labels: readonly BarLabel[];
  readonly asked?: readonly [number, number];
  readonly typed: number;
  readonly spoken: string;
}

export interface RangeRow {
  /** The calculated range. Undefined where neither end is known. */
  readonly value?: string;
  /** The range that the sheet asks for. */
  readonly asked?: string;
  readonly margin?: string;
  /** Whether the asked range is not inside the calculated one here. */
  readonly fails: boolean;
  /** Why a number is missing, a sentence for each reason. */
  readonly why: readonly string[];
  /** What every transistor does within the range. */
  readonly within: string;
  /** What sets each end, a sentence for each. */
  readonly limits: readonly string[];
  readonly bar?: RangeBar;
}

/** An input voltage in V, to the millivolt. */
const volts = (v: number): string => plainNumber(Number(v.toFixed(3)));
const withUnit = (text: string): string => `${text}${UNIT_SPACE}V`;

const deviceName = (device: string): string =>
  device === OWN_DEVICE ? 'this sheet’s device' : device;
/** A transistor as the subject of a sentence. */
const ofDevice = (device: string, does: string): string =>
  `${device === OWN_DEVICE ? '' : 'transistor '}${deviceName(device)} ${does}`;

const tableEnd = ({ quantity, asked, held: [first, last] }: OutsideTable): string =>
  `the table ends at ${axisWord(quantity)} = ${axisText(asked < first ? first : last, quantity)}`;

/** What a transistor needs above saturation, where the sheet asks for more. */
type Needs = { readonly least?: number };
const lessThan = (least: number): string => `less than ${millivoltText(least)} of headroom`;
const outAt = ({ least }: Needs, at: number): string =>
  `${least ? lessThan(least) : 'out of saturation'} at ${withUnit(volts(at))}`;
const leaves = ({ least }: Needs, side: Side, at: number): string =>
  `${least ? `has ${lessThan(least)}` : 'leaves saturation'} ${side === 'low' ? 'below' : 'above'} ${withUnit(volts(at))}`;

/** Why an end has no number. `side` is absent where both ends have none for the same reason. */
function gapText(gap: InputGap, side: Side | undefined, typed: number): string {
  if (gap.kind !== 'no-answer') {
    const { device, least } = gap;
    const isOut = gap.kind === 'out';
    const out = ofDevice(device, `${least ? 'has' : 'is'} ${outAt(gap, isOut ? typed : gap.at)}`);
    return isOut
      ? `${out}, and no input voltage was found where it ${least ? 'has more' : 'enters saturation'}`
      : `${out}, and the voltage where it ${least ? 'has just that' : 'leaves saturation'} was not found`;
  }
  const clause = stopClause(gap.stop);
  const place = side ? `the ${side} end` : 'either end';
  return `the design gives no answer at ${place}${clause ? `: ${lineText(clause)}` : ''}`;
}

/** What sets an end that has a number. */
function limitText(end: InputEnd & { readonly value: number }, side: Side): string {
  if (end.by.kind === 'table') return tableEnd(end.by.outside);
  if (end.by.kind === 'rail')
    return `no transistor leaves saturation ${side === 'low' ? 'down to ground' : 'up to the supply'}`;
  return ofDevice(end.by.device, leaves(end.by, side, end.value));
}

const known = (end: InputEnd): end is InputEnd & { readonly value: number } =>
  end.value !== undefined;
/** The one reason that both ends have no number, where there is one. */
const sharedGap = ({ low, high }: InputRange): InputGap | undefined =>
  !known(low) && !known(high) && low.why === high.why ? low.why : undefined;

const sentence = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}.`;

function valueText({ low, high }: InputRange): string | undefined {
  const text = (end: InputEnd & { readonly value: number }, beyond: string): string =>
    `${end.by.kind === 'table' ? `${beyond}${UNIT_SPACE}` : ''}${volts(end.value)}`;
  if (known(low) && known(high))
    return low.value > high.value
      ? 'none found'
      : withUnit(`${text(low, '≤')} to ${text(high, '≥')}`);
  if (known(low)) return `from ${withUnit(text(low, '≤'))}`;
  if (known(high)) return `up to ${withUnit(text(high, '≥'))}`;
  return low.why.kind === 'out' ? 'none found' : undefined;
}

function barOf(range: InputRange, limits: readonly string[]): RangeBar | undefined {
  const { rails, typed, asked, low, high } = range;
  if (!rails) return undefined;
  const [ground, supply] = rails;
  const at = (v: number): number =>
    Math.min(Math.max((100 * (v - ground)) / (supply - ground), 0), 100);
  const all = { kind: 'removed', from: 0, to: 100 } as const;
  const spoken = [
    `input range from ${withUnit(volts(ground))} to ${withUnit(volts(supply))}`,
    ...limits,
    ...(asked ? [`asked for ${volts(asked[0])} to ${withUnit(volts(asked[1]))}`] : []),
    `typed ${withUnit(volts(typed))}`,
  ].join(', ');
  const common = {
    typed: at(typed),
    spoken,
    ...(asked ? { asked: [at(asked[0]), at(asked[1])] as const } : {}),
  };
  // One reason for both ends: no input voltage is known to work.
  const both = sharedGap(range);
  if (both && both.kind !== 'no-answer') {
    const { device } = both;
    const out = both.kind === 'out' ? typed : both.at;
    const label: BarLabel = {
      text: deviceName(device),
      side: 'right',
      x: at(Math.max(out, typed, asked?.[1] ?? typed)),
      device,
      title: outAt(both, out),
    };
    return { ...common, spans: [all], brackets: [], labels: [label] };
  }
  const crossed = known(low) && known(high) && low.value > high.value;
  const spans: RangeBar['spans'][number][] = crossed ? [all] : [];
  const brackets: RangeBar['brackets'][number][] = [];
  const labels: BarLabel[] = [];
  for (const side of ['low', 'high'] as const) {
    const end = range[side];
    const isLow = side === 'low';
    const span = (kind: 'removed' | 'open', from: number, to = isLow ? 0 : 100): void => {
      if (!crossed && from !== to)
        spans.push({ kind, from: Math.min(from, to), to: Math.max(from, to) });
    };
    // Where the ends cross, each name stands on the side away from the other bracket.
    const label = (l: Omit<BarLabel, 'side'>): void =>
      void labels.push({ ...l, side: isLow === crossed ? 'right' : 'left' });
    if (!known(end)) {
      if (end.why.kind === 'no-answer') span('open', at(typed));
      else {
        const why = end.why as Extract<InputGap, { kind: 'inside' }>;
        const { device, at: out } = why;
        span('removed', at(out));
        span('open', at(typed), at(out));
        label({ text: deviceName(device), x: at(out), device, title: outAt(why, out) });
      }
      continue;
    }
    const x = at(end.value);
    if (end.by.kind === 'transistor') {
      const { device } = end.by;
      span('removed', x);
      brackets.push({ x, opens: isLow ? 'right' : 'left' });
      label({ text: deviceName(device), x, device, title: leaves(end.by, side, end.value) });
    } else if (end.by.kind === 'table') {
      span('open', x);
      label({ text: 'table', x, title: limitText(end, side) });
    } else label({ text: isLow ? 'ground' : 'supply', x });
  }
  return { ...common, spans, brackets, labels };
}

/** The row of the input range at one condition. */
export function rangeRow(range: InputRange): RangeRow {
  const { typed, asked, margin, status } = range;
  const ends = (['low', 'high'] as const).map((side) => ({ side, end: range[side] }));
  const both = sharedGap(range);
  const gaps = both
    ? [gapText(both, undefined, typed)]
    : ends.flatMap(({ side, end }) => (known(end) ? [] : [gapText(end.why, side, typed)]));
  const limits = ends.flatMap(({ side, end }) => (known(end) ? [limitText(end, side)] : []));
  // An asked range that goes past the end of a table has no margin, with both ends known.
  const beyond = ends.flatMap(({ end }) =>
    known(end) && end.by.kind === 'table' ? [tableEnd(end.by.outside)] : [],
  );
  const value = valueText(range);
  const least = ends.some(({ end }) => 'least' in (known(end) ? end.by : end.why));
  const why = gaps.length ? gaps : asked && margin === undefined ? beyond : [];
  return {
    value,
    ...(asked ? { asked: `${volts(asked[0])} to ${withUnit(volts(asked[1]))}` } : {}),
    ...(margin !== undefined
      ? { margin: `${range.atLeast ? `≥${UNIT_SPACE}` : ''}${millivoltText(margin, true)}` }
      : {}),
    fails: status === 'fail',
    why: why.map(sentence),
    within: least ? 'has the headroom that the sheet asks for' : 'stays in saturation',
    limits: limits.map(sentence),
    bar: barOf(range, [...limits, ...gaps]),
  };
}

/** The range that decides, over several conditions or several values of the operating range: one that
 *  fails first, then the smallest margin. */
export function worstRange(all: readonly RangeAt[]): RangeAt | undefined {
  const order = ({ range: { status, margin } }: RangeAt): number =>
    margin ?? (status === 'fail' ? -Infinity : Infinity);
  return all.reduce<RangeAt | undefined>((w, r) => (w && order(w) <= order(r) ? w : r), undefined);
}

const hasMargin = ({ range }: RangeAt): boolean => range.margin !== undefined;

/** The second line of the row, over several conditions: where the range fails with no margin, where the
 *  margin is smallest, and where it is not calculated. `where` names a condition, with what the
 *  operating range sets there. */
export function worstLine(
  all: readonly RangeAt[],
  where: (at: RangeAt) => string,
): { text: string; fails: boolean }[] {
  const asked = all.filter(({ range }) => range.asked);
  if (all.length < 2 || !asked.length) return [];
  const [known, not] = [asked.filter(hasMargin), asked.filter((r) => !hasMargin(r))];
  const fail = not.filter(({ range }) => range.status === 'fail');
  const open = not.filter(({ range }) => range.status !== 'fail');
  const at = (of: readonly RangeAt[]): string => of.map(where).join('; ');
  const worst = worstRange(known);
  const row = worst && rangeRow(worst.range);
  return [
    ...(fail.length ? [{ text: `fails at ${at(fail)}`, fails: true }] : []),
    // A range that holds is not the worst where another one fails.
    ...(row && (row.fails || !fail.length)
      ? [{ text: `worst ${row.margin} at ${where(worst)}`, fails: row.fails }]
      : []),
    ...(open.length
      ? [{ text: `${VERDICT_WORDS['not-calculated']} at ${at(open)}`, fails: false }]
      : []),
  ];
}
