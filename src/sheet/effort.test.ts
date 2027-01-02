// How much work the calculation of a sheet is. The tests of the app wait long enough for a slow machine, so
// they do not notice a calculation that takes ten times as long. These counts do, and they are the same on
// every machine:
//
//   passes  how often the quantities of the sheet are calculated at trial values of what is searched for
//   reads   how often a table is read at a point, along a line or over a slice
//   limits  how often the least and the most current of a transistor is read over a range of its voltages
//   terms   how often the limits of a term of a condition are read over a part of the ranges
//
// A test fails where a count is above its limit in MOST or less than half of the recorded one. A change of the
// last digit of an input moves the reads by up to 5 % and the limits by up to 19 %, so those counts can also move
// where a change only rounds in another way. Where a change makes more work on purpose, or saves much, write
// the new counts here.

import { afterAll, describe, expect, it, vi } from 'vitest';
import { ekvTable, ekvTableP } from '../demo/ekv.fixtures';
import type * as Read from '../read';
import type { DeviceTable } from '../types';
import { Calculation } from './calculate';
import type * as CurrentSpan from './currentspan';
import type * as Cut from './cut';
import type * as Eval from './eval';
import { solveSheet } from './eval';
import { wired } from './file/circuits.fixtures';
import { linesOfFile } from './file/file.fixtures';
import type { FileSheet, FileTransistor } from './file';
import { runSheet } from './index';
import { sheet, table, withNumbers } from './library.fixtures';
import { devicePropertySensitivities } from './properties';
import { sheetSensitivities } from './sensitivity';
import { withoutRange } from './types';

/** How many times its recorded value a count can be. */
const MOST = { passes: 1.2, reads: 1.2, limits: 1.5, terms: 1.5 };

const count = vi.hoisted(() => ({ reads: 0, limits: 0, terms: 0 }));
type Work = typeof count & { passes: number };
/** The runs of a whole sheet that Sensitivity asks for. */
const asked = vi.hoisted(() => ({ runs: 0 }));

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
  const counted = <A extends unknown[]>(limits?: (...a: A) => void) =>
    limits &&
    ((...a: A): void => {
      count.limits++;
      limits(...a);
    });
  return {
    ...real,
    currentLimits: (of) => counted(real.currentLimits(of)),
    currentOver: (...of) => counted(real.currentOver(...of)),
  } satisfies typeof CurrentSpan;
});

vi.mock('./cut', async (original) => {
  const real = await original<typeof Cut>();
  const counted =
    <A extends unknown[], R>(search: (problem: Cut.Problem, ...a: A) => R) =>
    (problem: Cut.Problem, ...a: A): R => {
      const terms = problem.terms.map((term): Cut.Term => {
        const limits: Cut.Term['limits'] = (...over) => {
          count.terms++;
          term.limits(...over);
        };
        return { ...term, limits };
      });
      return search({ ...problem, terms }, ...a);
    };
  return {
    ...real,
    solutionsOf: counted(real.solutionsOf),
    isSomeLeft: counted(real.isSomeLeft),
    partsLeft: counted(real.partsLeft),
  } satisfies typeof Cut;
});

vi.mock('./eval', async (original) => {
  const real = await original<typeof Eval>();
  const counted =
    <A extends unknown[], R>(run: (...a: A) => R) =>
    (...a: A): R => {
      asked.runs++;
      return run(...a);
    };
  const solvedBeside = counted((...a: Parameters<typeof real.solvedBeside>) => {
    const solved = real.solvedBeside(...a);
    return { ...solved, with: counted(solved.with) };
  });
  return { ...real, solvedBeside } satisfies typeof Eval;
});

/** A table that nothing has read yet, because a table keeps what was read from it. */
const notRead = (t: DeviceTable): DeviceTable => ({ ...t, grid: { ...t.grid } });
/** A transistor of any region on its nodes, with some of its quantities. */
const part = (name: string, type: 'n' | 'p', nodes: string, typed: object): FileTransistor =>
  ({ ...wired(name, type, nodes), L: 1.8e-7, region: 'none', ...typed }) as FileTransistor;

describe('the work of one calculation', () => {
  const passes = vi.spyOn(Calculation.prototype, 'run');
  afterAll(() => passes.mockRestore());

  it.each<[string, Record<string, number>, Work]>([
    // One search, with an operating range whose two ends are calculated at fixed sizes.
    ['otas/five-transistor-ota', {}, { passes: 241, reads: 2269, limits: 6735, terms: 6417 }],
    // More node voltages that depend on one another.
    ['otas/folded-cascode-ota', {}, { passes: 137, reads: 2977, limits: 13114, terms: 11308 }],
    ['otas/current-mirror-ota', {}, { passes: 103, reads: 1172, limits: 7438, terms: 6871 }],
    // No operating range, so only the other operating points of the found sizes are calculated at fixed sizes.
    ['multistage/fd-telescopic-ota', {}, { passes: 16, reads: 118, limits: 1018, terms: 932 }],
    // Little voltage is left for the tail, so the search leaves out many parts of its ranges.
    [
      'otas/folded-cascode-ota',
      { CM_dc: 0.6 },
      { passes: 57, reads: 1048, limits: 4828, terms: 4989 },
    ],
    // No V(tail) fits with every transistor in its region, so the engine proves this. Most of the passes read the
    // relation of V(tail) for the text of the result.
    [
      'otas/five-transistor-ota',
      { CM_dc: 0.5 },
      { passes: 66, reads: 907, limits: 1698, terms: 3642 },
    ],
  ])('stays near its recorded counts: %s %o', (path, typed, recorded) => {
    const doc = withNumbers(sheet(`${path}.json`), typed);
    expectNear(recorded, () => runSheet(doc, notRead(table)));
  });

  it.each<[string, Record<string, unknown>, FileTransistor[], Work]>([
    [
      'an I_D and a gds are typed, and the gate is to find',
      { vdd: 1.8, a: 0.8, b: 'find', c: 1.6 },
      [
        part('M1', 'n', 'x a gnd gnd', { W: '3*M2.W' }),
        part('M2', 'n', 'y b x gnd', { id: 1e-5, gds: 3e-4 }),
        part('M3', 'n', 'vdd c y gnd', { W: '1.3*M2.W' }),
      ],
      { passes: 22, reads: 57, limits: 8424, terms: 15997 },
    ],
    [
      'two transistors with an open W share their current',
      { vdd: 1.05, a: 0.626, b: 0.81 },
      [
        part('M1', 'n', 'x x gnd gnd', { W: 3e-5 }),
        part('M2', 'n', 'y a x gnd', { gm_id: 16.6 }),
        part('M3', 'p', 'y b z z', { gds: 1e-3 }),
        part('M4', 'p', 'z b vdd vdd', { W: 3e-6 }),
      ],
      { passes: 11, reads: 79, limits: 1610, terms: 1999 },
    ],
  ])('stays near its recorded counts where %s', (_, imposed, transistors, recorded) => {
    const [n, p] = [ekvTable(), ekvTableP()].map(notRead);
    const resolve = Object.assign((id: string) => (id === 'p' ? p : n), {
      byPolarity: (polarity: 'n' | 'p') => [polarity],
    });
    const doc = linesOfFile({
      ...{ formatVersion: 3, title: 'stack', ports: Object.keys(imposed) },
      ...{ imposed, transistors },
    } as FileSheet);
    expectNear(recorded, () => runSheet(doc, n, resolve));
  });

  /** Expects the counts of a run to be near the recorded ones. */
  function expectNear(recorded: Work, run: () => void): void {
    passes.mockClear();
    Object.assign(count, { reads: 0, limits: 0, terms: 0 });
    run();
    const now = { passes: passes.mock.calls.length, ...count };
    const near = Object.entries(recorded).map(([name, n]) => {
      const [is, most] = [now, MOST].map((of) => of[name as keyof typeof MOST]);
      return [name, is >= n / 2 && is <= most * n ? n : is];
    });
    expect(Object.fromEntries(near)).toEqual(recorded);
  }

  it('is one run of the sheet for the numbers of Sensitivity, and a few passes for each choice', () => {
    const doc = sheet('otas/folded-cascode-ota.json');
    const workFor = (params: readonly string[]): { passes: number; runs: number } => {
      passes.mockClear();
      asked.runs = 0;
      sheetSensitivities(doc, table, undefined, { params });
      return { passes: passes.mock.calls.length, runs: asked.runs };
    };
    const design = workFor([]);
    const params = [
      'I_tail',
      'K_p',
      'gm_id_cbn',
      'gm_id_cbp',
      'gm_id_casc',
      'gm_id_cs',
      'gm_id_tail',
    ];
    const all = workFor(params);
    expect(all.runs).toBe(1);
    // Two designs for each choice.
    expect(all.passes - design.passes).toBeLessThan(2 * params.length * 6);
  });

  it('is one run of the sheet for the device properties, and one pass for each property', () => {
    const doc = withoutRange(sheet('otas/folded-cascode-ota.json'));
    passes.mockClear();
    solveSheet(doc, table, undefined, {});
    const design = passes.mock.calls.length;
    passes.mockClear();
    asked.runs = 0;
    const { columns } = devicePropertySensitivities(doc, table);
    expect(asked.runs).toBe(1);
    const properties = columns.filter((c) => !c.notInTable).length;
    expect(properties).toBeGreaterThan(50);
    expect(passes.mock.calls.length).toBe(design + properties);
  });
});
