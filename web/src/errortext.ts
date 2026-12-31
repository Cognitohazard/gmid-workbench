// The words of the table error: how a mark writes it, the reason that a mark opens, and the notes on
// what an estimate leaves out (docs/ui.md, "The table error"). Presentation only: the errors and the
// decision which number is marked are the core's (src/corners/tableerror.ts).

import {
  UNIT_SPACE,
  displayConversion,
  formatDisplay,
  formatQuantity,
  sharePercentText,
  addToTable,
  lineText,
  shortNumber,
  tableErrorShare,
  withinTexts,
  type ReadBetween,
  type Shift,
  type TableError,
  type TableErrorGap,
  type WithinError,
} from '@gmid/mostab-core';
import { axisUnit, escapeHtml } from './labels';

/** How a number is written: its unit, and the display unit where the sheet names one. */
export interface Written {
  readonly unit?: string;
  readonly display?: string;
}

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
  return sharePercentText(tableErrorShare(value, error, as.unit));
}

/** The error in full, for the first line of a reason: `0.1 dB, or 1.1 %`. */
const errorInFull = (value: number, error: TableError, as: Written): string => {
  const text = errorText(value, error, as);
  if (inDb(value, error, as) !== undefined)
    return `${text}, or ${sharePercentText(tableErrorShare(value, error, as.unit))}`;
  return overValue(value, error, as) ? `${text}, which is larger than the value` : text;
};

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
  return devices.length ? `transistor${devices.length > 1 ? 's' : ''} ${andWords(devices)}` : '';
}

/** Where most of an error comes from, and what to add to the table. `device` is the read that
 *  causes most of it, where one does. `alone` is for one transistor that has no name. */
export function sourceLines(
  { axis }: Pick<Shift, 'axis'>,
  reads: readonly ReadBetween[],
  device: ReadBetween | undefined,
  alone = false,
): string[] {
  const word = axisWord(axis);
  const range =
    device && `${axisText(device.points[0], axis)} and ${axisText(device.points[1], axis)}`;
  const from = !device
    ? `reading ${axis === 'l' ? 'the length' : word} between table points`
    : alone
      ? `reading ${axis === 'l' ? 'the length' : word} at ${axisText(device.at, axis)}, between table points at ${range}`
      : `${devicesWord([device.device])}, whose ${word} of ${axisText(device.at, axis)} is between table points at ${range}`;
  const add = lineText(addToTable(axis, device ? [device] : reads.filter((r) => r.axis === axis)));
  return [`Most of it comes from ${from}.`, `${add.charAt(0).toUpperCase()}${add.slice(1)}.`];
}

/** What the estimate is, under each reason. What it keeps decides which numbers have an error: a
 *  sheet keeps its widths, and a transistor sized in the Viewer keeps the two values that set it (`kept`). */
export const estimateLine = ({ isWide }: TableError, kept = 'every width'): string =>
  `The estimate keeps ${kept}, ` +
  (isWide
    ? 'reads the table between its points in several ways and adds the largest change along each axis.'
    : 'leaves out a stored point, reads it from its neighbours and scales the difference to the table spacing.') +
  ' The real error can be smaller or larger.';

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
  readonly within?: WithinError & { readonly error: TableError; readonly where?: string };
  readonly reads: readonly ReadBetween[];
  readonly device?: ReadBetween;
  readonly alone?: boolean;
}

/** What stands before an error that is only a part, because one of its trial evaluations gave no result. */
const atLeast = ({ gaps }: TableError): string =>
  gaps?.some((g) => g.why === 'no-result') ? 'at least ' : '';

/** The reason of a mark, line by line, as safe HTML. */
export function reasonHtml(r: ReasonOf): string[] {
  const { within } = r;
  const lines = [
    `The estimated table error of ${r.what} is ${atLeast(r.error)}${escapeHtml(errorInFull(r.value, r.error, r))}.`,
  ];
  if (within) {
    const { margin, error, past } = withinTexts(within);
    const { where } = within;
    // A value that must equal its limit is above or below it, and outside its tolerance or inside it.
    const by =
      past === undefined
        ? `The margin${where ? ` at ${where}` : ''} is ${margin}`
        : `${where ? `At ${where} it` : 'It'} is ${margin}, ${past} its tolerance`;
    lines.push(typeset(`${by}, and its table error is ${atLeast(within.error)}${error}.`));
  }
  const { most } = within ? within.error : r.error;
  if (most) lines.push(...sourceLines(most, r.reads, r.device, r.alone).map(typeset));
  const gaps = [...(r.error.gaps ?? []), ...(within?.error.gaps ?? [])];
  const left = new Set(gaps.flatMap((g) => gapText(g, r.alone) ?? []));
  return [...lines, ...[...left].map(typeset)];
}
