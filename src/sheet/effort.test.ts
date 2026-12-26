// How much work the calculation of a sheet is. The tests of the app wait long enough for a slow machine, so
// they do not notice a calculation that takes ten times as long. These counts do, and they are the same on
// every machine:
//
//   passes  how often the quantities of the sheet are calculated at trial values of what is searched for
//   reads   how often a table is read at a point, along a line or over a slice
//   limits  how often the least and the most current of a transistor is read over a range of its voltages
//
// A test fails where a count is more than 1.25 times or less than half of the recorded one. Where a change makes
// more work on purpose, or saves much, write the new counts here.

import { afterAll, describe, expect, it, vi } from 'vitest';
import type * as Read from '../read';
import { Calculation } from './calculate';
import type * as CurrentSpan from './currentspan';
import { runSheet } from './index';
import { sheet, table } from './library.fixtures';

const count = vi.hoisted(() => ({ reads: 0, limits: 0 }));

vi.mock('../read', async (original) => {
  const real = await original<typeof Read>();
  const counted =
    <A extends unknown[], R>(read: (...a: A) => R) =>
    (...a: A): R => {
      count.reads++;
      return read(...a);
    };
  return {
    ...real,
    sliceGrid: counted(real.sliceGrid),
    fineGrid: counted(real.fineGrid),
    diodeGrid: counted(real.diodeGrid),
    fineLines: counted(real.fineLines),
    interpolate: counted(real.interpolate),
  } satisfies typeof Read;
});

vi.mock('./currentspan', async (original) => {
  const real = await original<typeof CurrentSpan>();
  const currentLimits: typeof real.currentLimits = (of) => {
    const limits = real.currentLimits(of);
    return (
      limits &&
      ((...a) => {
        count.limits++;
        limits(...a);
      })
    );
  };
  return { ...real, currentLimits } satisfies typeof CurrentSpan;
});

describe('the work of one calculation', () => {
  const passes = vi.spyOn(Calculation.prototype, 'run');
  afterAll(() => passes.mockRestore());

  it.each([
    // One search, with an operating range whose two ends are calculated at fixed sizes.
    ['otas/five-transistor-ota', { passes: 264, reads: 2770, limits: 10704 }],
    // More node voltages that depend on one another.
    ['otas/folded-cascode-ota', { passes: 255, reads: 4944, limits: 21675 }],
    ['otas/current-mirror-ota', { passes: 124, reads: 1522, limits: 27061 }],
    // No operating range, so nothing is calculated at fixed sizes.
    ['multistage/fd-telescopic-ota', { passes: 25, reads: 310, limits: 0 }],
  ])('stays near its recorded counts: %s', (path, recorded) => {
    const doc = sheet(`${path}.json`);
    passes.mockClear();
    Object.assign(count, { reads: 0, limits: 0 });
    // A table keeps what was read from it, so each sheet gets one that nothing has read yet.
    runSheet(doc, { ...table, grid: { ...table.grid } });

    const now = { passes: passes.mock.calls.length, ...count };
    const near = Object.entries(recorded).map(([name, n]) => {
      const is = now[name as keyof typeof now];
      return [name, is >= n / 2 && is <= 1.25 * n ? n : is];
    });
    expect(Object.fromEntries(near)).toEqual(recorded);
  });
});
