// The ranges of a sheet and its design that can't be right: the two ends are not in order, or the design point
// is not between them. Such a sheet can still be read and changed, because a designer types one end after the
// other.
//
// Pure; zero DOM.

import { formatDisplay } from '../../units';
import { fieldPath } from './address';
import { listOf } from './entries';
import { fieldAt, unitsIn } from './fields';
import { statedAt, type Pair } from './pair';
import type { EntryPath } from './text';

export interface RangeFault {
  /** The end of the range that is wrong. */
  readonly path: EntryPath;
  readonly message: string;
}

/** The path of each value of the sheet, and of each other field for which the design holds something. */
const placesOf = ({ sheet, design }: Pair): EntryPath[] => [
  ...listOf(sheet, 'params').map((_, i) => ['params', i, 'value']),
  ...Object.keys(design.values ?? {}).flatMap((address) => {
    const path = fieldPath(sheet, address);
    return !path || path[0] === 'params' ? [] : [path];
  }),
];

/** What is wrong with the ranges of a sheet and its design. Only the ends that are numbers can be
 *  compared. */
export const rangeFaults = (pair: Pair): RangeFault[] =>
  placesOf(pair).flatMap((path) => {
    const { param, value, ...ranges } = statedAt(pair, path);
    const { unit, displayUnit } = param ? unitsIn(param) : (fieldAt(pair.sheet, path) ?? {});
    return (['range', 'operatingRange'] as const).flatMap((key): RangeFault[] => {
      const { min, max } = ranges[key] ?? {};
      const end = (which: 'min' | 'max', message: string): RangeFault[] => [
        { path: [...(param ? path.slice(0, 2) : path), key, which], message },
      ];
      if (isNumber(min) && isNumber(max) && min > max)
        return end('min', 'The lowest value is above the highest.');
      // The tool looks for a choice in its range, and the designer can type another number.
      if (key === 'range' || !isNumber(value)) return [];
      const message = `${formatDisplay(value, unit, displayUnit, false, true)} is outside this range.`;
      if (isNumber(min) && value < min) return end('min', message);
      return isNumber(max) && value > max ? end('max', message) : [];
    });
  });

const isNumber = (x: unknown): x is number => typeof x === 'number';
