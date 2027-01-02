// Numbers as a message quotes them: every value a finding's text carries goes through here, so a
// reader sees engineering notation with the unit and never the float the engine computed.

import { MARGIN_SNAP_REL, TOL_PCT_DEFAULT } from '../constants';
import {
  BARE_UNITS,
  UNIT_SPACE,
  displayConversion,
  formatDisplay,
  formatQuantity,
  plainNumber,
  spellUnit,
  withMinus,
} from '../units';
import { toleranceAround } from './checks';
import { voltsOf, type CheckMargin } from './types';

/** A number with its unit, as a reader reads one: three significant digits, and an SI prefix
 *  joined to the unit. A value from a tenth up to one reads without a prefix (0.45 V, not
 *  450 mV), a ratio of like units takes no prefix, and a pure number from a thousandth up to ten
 *  thousand reads as itself. A number in `1/V` reads `15 /V`, and it has no prefix. */
export const quantityText = (x: number, unit?: string, digits = 3): string =>
  withMinus(
    unit?.startsWith('1/')
      ? `${plainNumber(x, digits)}${UNIT_SPACE}/${spellUnit(unit.slice(2))}`
      : quantityDigits(x, unit && (spellUnit(unit) || unit), digits),
  );

const quantityDigits = (x: number, unit: string | undefined, digits: number): string => {
  const a = Math.abs(Number(x.toPrecision(digits)));
  const plain = String(Number(x.toPrecision(digits)));
  if (!unit || unit === '1') {
    if (a === 0 || (a >= 1e-3 && a < 1e4)) return plain;
    return formatQuantity(x, unit, digits);
  }
  // A ratio of like units (V/V, A/A) is a pure number with its unit after it: 8090 V/V.
  if ((a >= 0.1 && a < 1) || /^(\w+)\/\1$/.test(unit)) return `${plain}${UNIT_SPACE}${unit}`;
  return formatQuantity(x, unit, digits);
};

/** A number of a list, where each voltage below 1 V reads in millivolts: `630 mV`. */
export const numberText = (v: number, unit: string | undefined, digits = 4): string =>
  withMinus(
    unit === undefined || BARE_UNITS.has(unit)
      ? plainNumber(v, digits)
      : formatQuantity(v, spellUnit(unit), digits),
  );

/** Two numbers that a reader compares, with the digits that keep them apart, and with at least `digits`. */
export function apartTexts(
  a: number,
  b: number,
  digits: number,
  write: (v: number, digits: number) => string,
): [string, string] {
  while (a !== b && digits < 15 && write(a, digits) === write(b, digits)) digits++;
  return [write(a, digits), write(b, digits)];
}

/** `x` with one more digit where three read it the same as `from`: an end the search stepped in
 *  from by less than the rounding. Four at most, which the message standard allows. */
export const apartText = (x: number, from: number, unit?: string): string => {
  for (let digits = 3; digits <= 4; digits++) {
    const a = quantityText(x, unit, digits);
    if (x === from || a !== quantityText(from, unit, digits)) return a;
  }
  return quantityText(x, unit, 4);
};

/** A length that was typed without its prefix. */
export interface MeantLength {
  /** The length, in metres. */
  readonly value: number;
  /** The same length in the digits that were typed: `0.5 µm`. */
  readonly text: string;
}

/** The length that a designer meant by `x`, a length outside the range `held` of a table: the same
 *  digits in micrometres, or in nanometres, where the table holds that length. A voltage has no such
 *  reading, because its range starts at 0 V and so holds the digits in millivolts, whatever was
 *  meant. */
export const meantLength = (
  x: number,
  [lo, hi]: readonly [number, number],
): MeantLength | undefined =>
  (
    [
      [1e-6, 'µm'],
      [1e-9, 'nm'],
    ] as const
  )
    .map(([prefix, unit]) => ({
      value: Number((x * prefix).toPrecision(12)),
      text: `${quantityText(x, undefined, 6)}${UNIT_SPACE}${unit}`,
    }))
    .find(({ value }) => value >= lo && value <= hi);

/** Quantities in a row, with the unit at the last one alone where all have the same: "24.1", "31 µA". */
export function withSharedUnit(texts: readonly string[]): readonly string[] {
  const last = texts.at(-1) ?? '';
  const unit = last.includes(UNIT_SPACE) ? last.slice(last.lastIndexOf(UNIT_SPACE)) : '';
  return unit && texts.every((s) => s.endsWith(unit))
    ? [...texts.slice(0, -1).map((s) => s.slice(0, -unit.length)), last]
    : texts;
}

/** A range as a message quotes it: "[1 µA, 100 µA]". The upper end takes a fourth digit where
 *  three would read it the same as the lower one. */
export const rangeText = (lo: number, hi: number, unit: string | undefined): string =>
  `[${quantityText(lo, unit)}, ${apartText(hi, lo, unit)}]`;

/** What a relation reads, `lhs - rhs`, as a message quotes it: in the relation's unit where the
 *  data know it. */
export const residualText = (g: number, unit?: string): string => quantityText(g, unit);

/** A side of a relation as a message quotes it: a bare number the engine wrote into the relation
 *  (a value it held) in engineering notation; anything else as written. */
export const sideText = (side: string): string => {
  const m = /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i.exec(side);
  // Only a float the engine wrote, more digits than an author types: a number the sheet states is
  // quoted as the sheet writes it.
  const digits = m ? m[1].replace('.', '').replace(/^0+/, '').length : 0;
  return digits > 6 ? quantityText(Number(side)) : side;
};

/** Past this magnitude a relative margin carries no information — it came from the TINY
 *  clamp on a ~0 bound, not from the design. The ONE definition consumers (sweep
 *  aggregation, the margin formatter) share for "show no ratio here". */
export const MARGIN_PCT_CAP = 1e4;

/** Two relative margins that differ by no more than the noise of the calculation. */
export const sameMargin = (a: number, b: number): boolean =>
  Math.abs(a - b) <= MARGIN_SNAP_REL * Math.max(1, Math.abs(a), Math.abs(b));

/** Two misses that are closer than this, as a part of a whole, are the same. A search finds a value less exactly than a
 *  margin is calculated from it. */
export const SAME_MISS = 1e-6;

/** How far two sides are from each other, as a part of the larger one. */
export const apartBy = (a: number, b: number): number =>
  a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));

/** Compares two designs by how much each one misses its requirements: the largest misses first, then the next ones, so a
 *  miss that is the same at both decides nothing. Below zero where `a` misses by less. */
export function compareMisses(a: readonly number[], b: readonly number[]): number {
  const [ofA, ofB] = [a, b].map((sizes) => [...sizes].sort((x, y) => y - x));
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const by = (ofA[i] ?? 0) - (ofB[i] ?? 0);
    if (Math.abs(by) > SAME_MISS * Math.max(1, ofA[i] ?? 0, ofB[i] ?? 0)) return by;
  }
  return 0;
}

/** How far a design is from what it misses. The limits are what the circuit itself has to keep: a region, a current source
 *  or a typed range. The requirements of the sheet are apart from these. */
export interface Missed {
  readonly limits: readonly number[];
  readonly requirements: readonly number[];
}

/** Compares two designs that both miss something: below zero where `a` is closer to one at which everything holds. The
 *  limits count first. A transistor with almost no V_DS is so wide that it meets each requirement on its gm, but it is no
 *  design. So the number of limits that are missed comes first, then how much each of them is missed, then the misses of
 *  the requirements. */
export const compareMissed = (a: Missed, b: Missed): number =>
  a.limits.length - b.limits.length ||
  compareMisses(a.limits, b.limits) ||
  compareMisses(a.requirements, b.requirements);

/**
 * A check's relative margin (a fraction of its limit) as a signed percentage, as the mock writes
 * it: a true minus, and a space before the percent sign ("−59 %", "+30 %"). Whole percents, and
 * four significant digits from ten thousand percent up ("−33820 %"). Under half a percent, the
 * digits its first significant figure needs, so its sign and size read true (−0.2 %, never −0 %;
 * +0.1 %, never +0.10 %). Past MARGIN_PCT_CAP it reads "—", no percentage; below a ten-thousandth
 * of a percent, as "under" that. The one form a margin is written in, by the engine's messages and
 * by every reader; a netlist writes it in ASCII.
 */
export function marginText(v: number): string {
  if (!Number.isFinite(v) || Math.abs(v) >= MARGIN_PCT_CAP) return '—';
  const p = v * 100;
  const sign = v >= 0 ? '+' : '−';
  const a = Math.abs(p);
  if (a >= 1e4) return `${sign}${Number(a.toPrecision(4))}${UNIT_SPACE}%`;
  if (p === 0 || a >= 0.5) return `${sign}${a.toFixed(0)}${UNIT_SPACE}%`;
  if (a < 1e-4) return `${sign}<0.0001${UNIT_SPACE}%`;
  return `${sign}${Number(a.toFixed(-Math.floor(Math.log10(a))))}${UNIT_SPACE}%`;
}

/**
 * A voltage in millivolts, which is how a designer reads headroom: whole millivolts, and under
 * 10 mV two significant digits (32 mV, 1200 mV, 4.6 mV). `signed` puts a sign before it, as every
 * margin has.
 */
export function millivoltText(v: number, signed = false): string {
  if (!Number.isFinite(v)) return '—';
  const mv = Math.abs(v * 1e3);
  const text =
    mv >= 9.95
      ? mv.toFixed(0)
      : mv > 0 && mv < 1e-4
        ? '<0.0001'
        : String(Number(mv.toPrecision(2)));
  return `${v < 0 ? '−' : signed ? '+' : ''}${text}${UNIT_SPACE}mV`;
}

/** Below this part of its limit, a value has the number of a `==`. */
const SAME_NUMBER = 1e-6;

/** How far a value is from the number of a `==`, with its direction: `27 % above`, `0.04 % below`, and `0 %` where it has
 *  that number. No sign stands there, because one means that a requirement passes or fails. Where it misses, the text has
 *  the digits that read as more than the tolerance, and where it holds, as no more: `1.03 % above` beside ± 1 %. */
function apartFromText(above: number, { tolPct, marginPct }: CheckMargin): string {
  const by = Math.abs(above);
  if (!(by < MARGIN_PCT_CAP)) return '—';
  if (by < SAME_NUMBER) return `0${UNIT_SPACE}%`;
  const short = by < 1 ? sharePercentText(by) : marginText(by).slice(1);
  const isTrue = (text: string): boolean =>
    tolPct === undefined || parseFloat(text) <= tolPct === marginPct >= 0;
  const finer = [2, 3, 4, 5, 6, 7].map(
    (digits) => `${Number((by * 100).toPrecision(digits))}${UNIT_SPACE}%`,
  );
  return `${[short, ...finer].find(isTrue) ?? short} ${above > 0 ? 'above' : 'below'}`;
}

/** The margin of a check as text gives it: a percentage of its limit (marginText), and millivolts
 *  for a check that compares the headroom of a transistor (voltsOf). For a `==`, it is how far the value is from its
 *  limit. */
export function checkMarginText(m: CheckMargin): string {
  if (m.above !== undefined) return apartFromText(m.above, m);
  const volts = voltsOf(m);
  return volts !== undefined ? millivoltText(volts, true) : marginText(m.marginPct);
}

/** How far a value is from its limit (checkMarginText). Undefined where no percentage of the limit says it, as
 *  against a limit of zero. */
export function differenceText(m: CheckMargin): string | undefined {
  const text = checkMarginText(m);
  return text === '—' ? undefined : text;
}

/** A percentage as a message quotes it: three significant digits, and "under 0.001%" for less,
 *  where an SI prefix on a percent would read as a unit. */
export const percentText = (pct: number): string =>
  pct !== 0 && Math.abs(pct) < 1e-3 ? 'under 0.001%' : `${quantityText(pct)}%`;

/** At most two significant digits, and none past `decimals`, unless that leaves only zeros. */
export function shortNumber(x: number, decimals: number): number {
  const two = Number(x.toPrecision(2));
  return Number(two.toFixed(decimals)) || Number(x.toPrecision(1));
}

/** A share of a value in percent. A value has four figures, so its last digit is at most 0.1 % of
 *  it, and the percentage goes no finer than that. */
export const sharePercentText = (share: number): string =>
  `${shortNumber(share * 100, 1)}${UNIT_SPACE}%`;

/** A margin that is smaller than its table error, and that error. */
export interface WithinError extends Pick<
  CheckMargin,
  'above' | 'tolPct' | 'region' | 'transistor'
> {
  /** The margin, and its limit, in the unit of the check. */
  readonly margin: number;
  readonly limit: number;
  readonly error: { readonly error: number };
  readonly unit?: string;
}

/** The two sides of a typed value that does not hold, `792.6 mV` and `790 mV`. The value has as many digits as tell it
 *  apart from the typed one. */
export function typedTexts({ lhs, rhs, unit }: { lhs: number; rhs: number; unit?: string }): {
  value: string;
  typed: string;
} {
  const typed = numberText(rhs, unit);
  const [value] = apartTexts(lhs, rhs, 4, (v, digits) =>
    v === rhs ? typed : numberText(v, unit, digits),
  );
  return { value, typed };
}

/** The limit of a requirement as text, with the tolerance of a `==` that has another one than the default. */
export const limitWithin = (limit: string, tolPct = TOL_PCT_DEFAULT): string =>
  tolPct === TOL_PCT_DEFAULT ? limit : `${limit} ± ${toleranceText(tolPct)}`;

/** A tolerance as it is typed, with every digit: `1 %`. */
export const toleranceText = (tolPct: number): string => `${tolPct}${UNIT_SPACE}%`;

/** The lowest and the highest result that a `==` accepts, `49.5` and `50.5`, with the digits that tell each from the
 *  limit. */
export function acceptedTexts(
  limit: number,
  tolPct: number,
  { unit, displayUnit }: { readonly unit?: string; readonly displayUnit?: string },
): [lowest: string, highest: string] {
  const shown = displayConversion(unit, displayUnit);
  const write = (v: number, digits: number): string => {
    if (digits === 4) return formatDisplay(v, unit, displayUnit, false, true);
    const to = shown?.to(v) ?? NaN;
    return Number.isFinite(to)
      ? `${plainNumber(to, digits)}${UNIT_SPACE}${spellUnit(shown!.unit)}`
      : numberText(v, unit, digits);
  };
  const by = toleranceAround(limit, tolPct);
  const end = (v: number): string => apartTexts(v, limit, 4, write)[0];
  return [end(limit - by), end(limit + by)];
}

/** The two as a reader sees them, `+0.4 %` and `1.1 %`, or `+4 mV` and `6 mV` for the headroom of a
 *  transistor, with the digits that keep the margin the smaller of them. Against a limit of 0
 *  there is no percentage, so both are in their own unit. A `==` says how far the value is from its limit, and
 *  `past` how far it is outside its tolerance or inside it. */
export function withinTexts(of: WithinError): { margin: string; error: string; past?: string } {
  const { above, tolPct, ...own } = of;
  if (above === undefined || of.limit === 0) return ownTexts(own);
  const { margin, error } = ownTexts(own);
  const past = `${margin.slice(1)} ${of.margin < 0 ? 'outside' : 'inside'}`;
  const marginPct = of.margin / Math.abs(of.limit);
  return { margin: checkMarginText({ above, tolPct, marginPct }), error, past };
}

/** A margin and its error, each with its unit. */
function ownTexts(of: Omit<WithinError, 'above'>): { margin: string; error: string } {
  const { margin, limit, error, unit } = of;
  const isVolts = voltsOf({ ...of, marginPct: NaN }) !== undefined;
  if (limit === 0 && !isVolts) {
    const text = (v: number): string =>
      formatDisplay(Number(v.toPrecision(2)), unit, undefined, false, true);
    return { margin: text(margin), error: text(error.error) };
  }
  const [m, e] = [margin, error.error].map((v) =>
    isVolts ? v * 1e3 : (v / Math.abs(limit)) * 100,
  );
  const read = (t: string): number => Math.abs(parseFloat(t.replace('−', '-')));
  const plain = isVolts ? millivoltText(margin, true) : marginText(margin / Math.abs(limit));
  const short = isVolts ? millivoltText(error.error) : sharePercentText(e / 100);
  if (read(plain) < read(short)) return { margin: plain, error: short };
  let digits = 2;
  while (digits < 6 && Number(Math.abs(m).toPrecision(digits)) >= Number(e.toPrecision(digits)))
    digits++;
  const text = (v: number): string =>
    `${Number(v.toPrecision(digits))}${UNIT_SPACE}${isVolts ? 'mV' : '%'}`;
  return { margin: `${m < 0 ? '−' : '+'}${text(Math.abs(m))}`, error: text(e) };
}
