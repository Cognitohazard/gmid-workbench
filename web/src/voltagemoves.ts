// How each choice moves the headroom of one transistor, for the view Voltages.

import { PATH_SEP, REGION_CHECK_ID, UNIT_SPACE, type SheetSensitivity } from '@gmid/mostab-core';

export interface Move {
  /** The name of the choice in the sheet. */
  readonly param: string;
  /** What 1 % more of it adds to the headroom [V]. */
  readonly volts: number;
}

/** The change in millivolts with two digits after the point, or one from 10 mV up. */
const digits = (volts: number): string => {
  const mv = Math.abs(volts) * 1e3;
  return mv.toFixed(mv < 9.995 ? 2 : 1);
};
export const moveText = (volts: number): string =>
  `${volts < 0 ? '−' : '+'}${digits(volts)}${UNIT_SPACE}mV`;

/** The choices that move it, the largest change first. A change that would read 0 is left out. */
export function movesOf(rows: readonly SheetSensitivity[], transistor: string): Move[] {
  const id = `${transistor.replace(/\[\d+\]$/, '')}${PATH_SEP}${REGION_CHECK_ID}`;
  return rows
    .flatMap(({ param, value, checks }): Move[] => {
      const perUnit = checks.find((c) => c.id === id)?.dMarginPerUnit;
      const volts = perUnit === undefined ? NaN : perUnit * value * 0.01;
      return Number.isFinite(volts) && Number(digits(volts)) > 0 ? [{ param, volts }] : [];
    })
    .sort((a, b) => Math.abs(b.volts) - Math.abs(a.volts));
}
