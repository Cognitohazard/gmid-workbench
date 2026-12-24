// The words of the table error: how a mark writes it, the reason that a mark opens, and the notes on
// what an estimate leaves out (docs/ui.md, "The table error"). Presentation only: the errors and the
// decision which number is marked are the core's (src/corners/tableerror.ts).

import {
  OWN_DEVICE,
  UNIT_SPACE,
  displayConversion,
  formatDisplay,
  formatQuantity,
  marginText,
  millivoltText,
  tableErrorShare,
  type ReadBetween,
  type Region,
  type Shift,
  type TableError,
  type TableErrorGap,
} from '@gmid/mostab-core';
import { axisUnit, escapeHtml } from './labels';

/** How a number is written: its unit, and the display unit where the sheet names one. */
export interface Written {
  readonly unit?: string;
  readonly display?: string;
}

/** At most two significant digits, and none past `decimals`, unless that leaves only zeros. */
function shortNumber(x: number, decimals: number): number {
  const two = Number(x.toPrecision(2));
  return Number(two.toFixed(decimals)) || Number(x.toPrecision(1));
}

/** A share of a value in percent. A value has four figures, so its last digit is at most 0.1 % of
 *  it, and the percentage goes no finer than that. */
const percent = (share: number): string => `${shortNumber(share * 100, 1)}${UNIT_SPACE}%`;

/** The error in dB of a number that is written in dB, whichever unit the sheet calculates it in. */
function inDb(value: number, error: TableError, { unit, display }: Written): number | undefined {
  if (unit === 'dB') return error.error;
  const c = displayConversion(unit, display);
  return c?.unit === 'dB' && value > 0 ? c.to(1 + error.error / value) : undefined;
}

/** Whether an error is larger than its value. A percentage says little there, because even the sign
 *  of the value is not certain. */
const overValue = (value: number, error: TableError, as: Written): boolean =>
  inDb(value, error, as) === undefined && error.error > Math.abs(value);

/** A table error as its mark writes it: in dB for a value in dB, else in percent of the value. An
 *  error that is larger than its value is in the unit of the value, with its own prefix. */
export function errorText(value: number, error: TableError, as: Written): string {
  const db = inDb(value, error, as);
  if (db !== undefined) return `${shortNumber(db, 2)}${UNIT_SPACE}dB`;
  if (overValue(value, error, as))
    return formatDisplay(Number(error.error.toPrecision(2)), as.unit, as.display, false, true);
  return percent(tableErrorShare(value, error, as.unit));
}

/** The error in full, for the first line of a reason: `0.1 dB, or 1.1 %`. */
const errorInFull = (value: number, error: TableError, as: Written): string => {
  const text = errorText(value, error, as);
  if (inDb(value, error, as) !== undefined)
    return `${text}, or ${percent(tableErrorShare(value, error, as.unit))}`;
  return overValue(value, error, as) ? `${text}, which is larger than the value` : text;
};

/** A margin that is smaller than its table error, and that error. */
export interface WithinError {
  /** The margin, and its limit, in the unit of the check. */
  readonly margin: number;
  readonly limit: number;
  readonly error: TableError;
  readonly unit?: string;
  /** The region that the check requires of a transistor. Its margin reads in millivolts. */
  readonly region?: Region;
}

/** The two as a row writes them, `+0.4 %` and `1.1 %`, or `+4 mV` and `6 mV` for the margin of a
 *  region check, with the digits that keep the margin the smaller of them. Against a limit of 0
 *  there is no percentage, so both are in their own unit. */
export function withinTexts({ margin, limit, error, unit, region }: WithinError): {
  margin: string;
  error: string;
} {
  if (limit === 0 && !region) {
    const text = (v: number): string =>
      formatDisplay(Number(v.toPrecision(2)), unit, undefined, false, true);
    return { margin: text(margin), error: text(error.error) };
  }
  const [m, e] = [margin, error.error].map((v) => (region ? v * 1e3 : (v / Math.abs(limit)) * 100));
  const read = (t: string): number => Math.abs(parseFloat(t.replace('−', '-')));
  const plain = region ? millivoltText(margin, true) : marginText(margin / Math.abs(limit));
  const short = region ? millivoltText(error.error) : percent(e / 100);
  if (read(plain) < read(short)) return { margin: plain, error: short };
  let digits = 2;
  while (digits < 6 && Number(Math.abs(m).toPrecision(digits)) >= Number(e.toPrecision(digits)))
    digits++;
  const text = (v: number): string =>
    `${Number(v.toPrecision(digits))}${UNIT_SPACE}${region ? 'mV' : '%'}`;
  return { margin: `${m < 0 ? '−' : '+'}${text(Math.abs(m))}`, error: text(e) };
}

/** An axis in words. The length reads as a word, and a voltage as its symbol. */
const AXIS_WORDS: Readonly<Record<string, string>> = {
  l: 'length',
  vds: 'V_DS',
  vsb: 'V_SB',
  vgs: 'V_GS',
};
export const axisWord = (axis: string): string => AXIS_WORDS[axis] ?? axis;
/** A place on an axis, with its unit. */
export const axisText = (v: number, axis: string): string => formatQuantity(v, axisUnit(axis));

/** A sentence of this file as safe HTML, with its voltages typeset. */
export const typeset = (text: string): string =>
  escapeHtml(text).replace(/\bV_(DS|SB|GS)\b/g, 'V<sub>$1</sub>');

const andWords = (xs: readonly string[]): string =>
  xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** Devices as a sentence names them: `transistor in`, `transistors in and tail`. */
function devicesWord(devices: readonly string[], alone = false): string {
  if (alone) return 'this transistor';
  const named = devices.filter((d) => d !== OWN_DEVICE);
  return andWords([
    ...(named.length < devices.length ? ['this sheet’s device'] : []),
    ...(named.length ? [`transistor${named.length > 1 ? 's' : ''} ${andWords(named)}`] : []),
  ]);
}

/** Where most of an error comes from, and what to add to the table. `device` is the read that
 *  causes most of it, where one does. `alone` is for one transistor that has no name. */
export function sourceLines(
  most: Shift,
  reads: readonly ReadBetween[],
  device: ReadBetween | undefined,
  alone = false,
): string[] {
  const { axis } = most;
  const word = axisWord(axis);
  const range =
    device && `${axisText(device.points[0], axis)} and ${axisText(device.points[1], axis)}`;
  const from = !device
    ? `reading ${axis === 'l' ? 'the length' : word} between table points`
    : alone
      ? `reading ${axis === 'l' ? 'the length' : word} at ${axisText(device.at, axis)}, between table points at ${range}`
      : `${devicesWord([device.device])}, whose ${word} of ${axisText(device.at, axis)} is between table points at ${range}`;
  // A length between two stored ones may not help, because a model changes at certain lengths. The
  // length that a device uses always does.
  const lengths = device
    ? [device.at]
    : [...new Set(reads.filter((r) => r.axis === axis).map((r) => r.at))].sort((a, b) => a - b);
  const add =
    axis === 'l'
      ? lengths.length === 1
        ? `Add a length of ${axisText(lengths[0], axis)} to the table.`
        : `Add the lengths ${andWords(lengths.map((l) => axisText(l, axis)))} to the table.`
      : device
        ? `Add a ${word} step between ${range} to the table.`
        : `Add ${word} steps to the table.`;
  return [`Most of it comes from ${from}.`, add];
}

/** What the estimate is, under each reason. What it keeps decides which numbers have an error: a
 *  sheet keeps its widths, and a transistor sized in the Viewer keeps what is typed. `alone` is for that one. */
export const estimateLine = (alone = false): string =>
  `The estimate keeps ${alone ? 'the two values you set' : 'every width'}, leaves out a stored ` +
  'point, reads it from its neighbours and scales the difference to the table spacing. The real ' +
  'error can be smaller or larger.';

/** What an estimate leaves out, as a note. Undefined for a point with no estimate at all, which has
 *  no number to describe. `alone` is for one transistor that has no name. */
export function gapText(gap: TableErrorGap, alone = false): string | undefined {
  switch (gap.why) {
    case 'no-design':
    case 'no-answer':
      return undefined;
    case 'two-points':
      return `The table error leaves out ${axisWord(gap.axis)}, because the ${gap.table} table has 2 points in ${axisWord(gap.axis)}.`;
    case 'first-step': {
      const word = axisWord(gap.axis);
      return (
        `The table error leaves out ${word} of ${devicesWord(gap.devices, alone)}, because ` +
        `${gap.devices.length === 1 ? 'its' : 'their'} ${word} is below the first table step of ` +
        `${axisText(Math.abs(gap.step), gap.axis)}.`
      );
    }
    case 'no-result':
      return `The table error leaves out ${axisWord(gap.axis)}, because one of its trial evaluations gave no result.`;
  }
}

/** Everything that the reason of a mark is made of. */
export interface ReasonOf extends Written {
  /** What the number is, as safe HTML: `the gain`, `R<sub>out</sub>`. */
  readonly what: string;
  readonly value: number;
  readonly error: TableError;
  /** The margin, where the mark says that the table can't decide the check, and where that margin
   *  was read when it is not at the point of the number. */
  readonly within?: WithinError & { readonly where?: string };
  readonly reads: readonly ReadBetween[];
  readonly gaps: readonly TableErrorGap[];
  readonly device?: ReadBetween;
  readonly alone?: boolean;
}

/** The reason of a mark, line by line, as safe HTML. */
export function reasonHtml(r: ReasonOf): string[] {
  const { within } = r;
  const lines = [
    `The estimated table error of ${r.what} is ${escapeHtml(errorInFull(r.value, r.error, r))}.`,
  ];
  if (within) {
    const t = withinTexts(within);
    lines.push(
      typeset(
        `The margin${within.where ? ` at ${within.where}` : ''} is ${t.margin}, and its table error is ${t.error}.`,
      ),
    );
  }
  const { most } = within ? within.error : r.error;
  if (most) lines.push(...sourceLines(most, r.reads, r.device, r.alone).map(typeset));
  lines.push(...r.gaps.flatMap((g) => gapText(g, r.alone) ?? []).map(typeset));
  return lines;
}
