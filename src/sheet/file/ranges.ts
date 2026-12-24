// The ranges of a sheet that can't be right: the two ends are not in order, or the design point is not
// between them. Such a sheet can still be read and changed, because a designer types one end after the
// other.
//
// Pure; zero DOM.

import { formatDisplay } from '../../units';
import { at, listOf } from './entries';
import { unitsIn } from './fields';
import type { FileRange, FileSheet } from './form';
import type { EntryPath } from './text';

export interface RangeFault {
  /** The end of the range that is wrong. */
  readonly path: EntryPath;
  readonly message: string;
}

/** What is wrong with the ranges of a sheet. Only the ends that are numbers can be compared. */
export const rangeFaults = (file: FileSheet): RangeFault[] =>
  listOf(file, 'params').flatMap((param, i) =>
    (['range', 'operatingRange'] as const).flatMap((key): RangeFault[] => {
      const { min, max } = (at(param, [key]) ?? {}) as Partial<FileRange<unknown>>;
      const end = (which: 'min' | 'max', message: string): RangeFault[] => [
        { path: ['params', i, key, which], message },
      ];
      if (isNumber(min) && isNumber(max) && min > max)
        return end('min', 'The lowest value is above the highest.');
      const { value } = param;
      // The tool looks for a choice in its range, and the designer can type another number.
      if (key === 'range' || !isNumber(value)) return [];
      const { unit, displayUnit } = unitsIn(param);
      const message = `${formatDisplay(value, unit, displayUnit, false, true)} is outside this range.`;
      if (isNumber(min) && value < min) return end('min', message);
      return isNumber(max) && value > max ? end('max', message) : [];
    }),
  );

const isNumber = (x: unknown): x is number => typeof x === 'number';
