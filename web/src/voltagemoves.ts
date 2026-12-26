// How each choice moves the headroom of one transistor, for the view Voltages.

import { PATH_SEP, REGION_CHECK_ID, UNIT_SPACE, type SheetSensitivity } from '@gmid/mostab-core';

export interface Move {
  /** The name of the choice in the sheet. */
  readonly param: string;
  /** What it adds to the headroom where it rises by 1 %, or where a length rises to `next` [V]. */
  readonly volts: number;
  /** For a length, the next one that its tables store [m]. */
  readonly next?: number;
}

/** The change in millivolts with two digits after the point, or one from 10 mV up. */
const digits = (volts: number): string => {
  const mv = Math.abs(volts) * 1e3;
  return mv.toFixed(mv < 9.995 ? 2 : 1);
};
export const moveText = (volts: number): string =>
  `${volts < 0 ? '−' : '+'}${digits(volts)}${UNIT_SPACE}mV`;

/** The first three choices of `moves` and its first three lengths. */
export const firstOf = (moves: readonly Move[]): Move[] =>
  [false, true].flatMap((isLength) =>
    moves.filter(({ next }) => (next !== undefined) === isLength).slice(0, 3),
  );

/** The choices that move it, the largest change first, and then the lengths in the same order, because their
 *  steps are larger. A change that would read 0 is left out. */
export function movesOf(rows: readonly SheetSensitivity[], transistor: string): Move[] {
  const id = `${transistor}${PATH_SEP}${REGION_CHECK_ID}`;
  return rows
    .flatMap(({ param, value, next, checks }): Move[] => {
      const change = checks.find((c) => c.id === id);
      if (!change) return [];
      const isLength = typeof next === 'number';
      const volts = isLength ? change.deltaPlus : change.dMarginPerUnit * value * 0.01;
      if (!Number.isFinite(volts) || !Number(digits(volts))) return [];
      return [{ param, volts, ...(isLength ? { next } : {}) }];
    })
    .sort(
      (a, b) =>
        Number(a.next !== undefined) - Number(b.next !== undefined) ||
        Math.abs(b.volts) - Math.abs(a.volts),
    );
}
