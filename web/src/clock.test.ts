// The names of kept designs by their times.

import { expect, it } from 'vitest';
import { keptNames } from './clock';

const at = (day: number, hour: number, minute: number, second = 0): number =>
  new Date(2026, 11, day, hour, minute, second).getTime();

it('name a kept design by its time, with the date where it is not today', () => {
  const now = at(24, 15, 0);
  expect(keptNames([at(21, 9, 5), at(24, 14, 20)], now)).toEqual([
    'kept 2026-12-21 09:05',
    'kept 14:20',
  ]);
});

it('tell two designs of one minute apart by their seconds', () => {
  const now = at(24, 15, 0);
  expect(keptNames([at(24, 14, 20, 3), at(24, 14, 20, 41), at(24, 14, 21)], now)).toEqual([
    'kept 14:20:03',
    'kept 14:20:41',
    'kept 14:21',
  ]);
});
