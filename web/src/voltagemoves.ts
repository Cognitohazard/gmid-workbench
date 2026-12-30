// How each choice moves the headroom of one transistor, for the view Voltages.

import { PATH_SEP, REGION_CHECK_ID, UNIT_SPACE, type SheetSensitivity } from '@gmid/mostab-core';

export interface Move {
  /** The name of the choice in the sheet. */
  readonly param: string;
  /** What it adds to the headroom where it rises by 1 %, or where a length rises to `next` [V]. */
  readonly volts: number;
  /** Whether that is for 1 % less, because the choice is at the high end of its range. */
  readonly falls?: true;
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
 *  steps are larger. A change that would read 0 is left out. `isLength` tells whether a choice is a length. */
export function movesOf(
  rows: readonly SheetSensitivity[],
  transistor: string,
  isLength: (param: string) => boolean,
): Move[] {
  const id = `${transistor}${PATH_SEP}${REGION_CHECK_ID}`;
  return rows
    .flatMap(({ param, more, checks }): Move[] => {
      const change = checks.find((c) => c.id === id);
      if (!change) return [];
      const falls = !isLength(param) && more?.to === 'range';
      const volts = change[falls ? 'less' : 'more'].delta;
      if (!Number.isFinite(volts) || !Number(digits(volts))) return [];
      const next = isLength(param) ? more?.to : undefined;
      return [
        {
          ...{ param, volts },
          ...(falls ? { falls } : {}),
          ...(typeof next === 'number' ? { next } : {}),
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(a.next !== undefined) - Number(b.next !== undefined) ||
        Math.abs(b.volts) - Math.abs(a.volts),
    );
}
