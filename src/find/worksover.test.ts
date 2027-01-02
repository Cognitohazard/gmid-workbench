// How far a value from outside the circuit can go, on a five-transistor OTA of the synthetic device. Each
// end is compared with the verdict of the whole sheet that has it as the range to work over.

import { describe, expect, it } from 'vitest';
import { groupDevices, pointProbe, runConditions } from '../corners';
import { sizesOf, wired } from '../sheet/file/circuits.fixtures';
import { lineText } from '../sheet/describe';
import { readSheet, type FileSheet } from '../sheet/file';
import { table } from '../sheet/library.fixtures';
import type { DeviceTable } from '../types';
import { worksOver, type WorksOver } from './worksover';
import { numbersOf } from '../grid';

const condition = (corner: string, share: number): DeviceTable => ({
  ...table,
  id: { device: 'dev', condition: { corner, temp: 27 } },
  grid: {
    ...table.grid,
    quantities: new Map(
      [...table.grid.quantities].map(([name, column]) => [
        name,
        ['id', 'gm', 'gds', 'gmb'].includes(name)
          ? numbersOf(column).map((x) => share * x)
          : column,
      ]),
    ),
  },
});
// The second one has less current at each voltage.
const [device] = groupDevices([condition('tt', 1), condition('ss', 0.8)]);
const [tt, ss] = device.keys;

type Param = NonNullable<FileSheet['params']>[number];
const spec = (name: string, value: number, unit: string, min?: number, max?: number): Param => ({
  name,
  owner: 'spec',
  value,
  unit,
  ...(min === undefined ? {} : { operatingRange: { min, max } }),
});

/** A common-source stage with a resistor as its load. Its supply, its input and its load capacitor come from
 *  outside. */
const stage = (over: Partial<FileSheet> = {}): FileSheet => ({
  formatVersion: 3,
  title: 'common-source stage',
  params: [
    spec('VDD', 1.8, 'V'),
    spec('VIN', 0.6, 'V', 0.59, 0.65),
    spec('CL', 1e-12, 'F'),
    spec('SR', 2e7, 'V/s'),
    { name: 'R_L', owner: 'choice', value: 4e4, unit: 'ohm' },
  ],
  ports: ['vdd', 'in', 'out'],
  imposed: { vdd: 'VDD', in: 'VIN' },
  transistors: [{ ...wired('M1', 'n', 'out in gnd gnd'), L: 5e-7, id: 'SR*CL' }],
  elements: [
    { name: 'R1', kind: 'R', between: ['vdd', 'out'], value: 'R_L' },
    { name: 'C1', kind: 'C', between: ['out', 'gnd'], value: 'CL', testbench: true },
  ],
  equations: [
    { name: 'Av', expr: 'M1.gm/(M1.gds + 1/R_L)', unit: 'V/V' },
    { name: 'GBW', expr: 'M1.gm/(2*pi*CL)', unit: 'Hz' },
  ],
  checks: [
    { id: 'gain', kind: 'critical', lhs: 'Av', op: '>=', rhs: '5' },
    { id: 'gbw', kind: 'critical', lhs: 'GBW', op: '>=', rhs: '2.5e7' },
  ],
  ...over,
});

const keysOf = (...keys: (typeof tt)[]) => keys;
/** What a caller gets that has no runs of the sheet, and the same for one that has them. */
const search = (name: string, f: FileSheet, keys = keysOf(tt)): WorksOver => {
  const asked = [readSheet(f).lines!, device, keys, () => device, tt] as const;
  const found = worksOver(name, ...asked);
  expect(worksOver(name, ...asked, { runs: runConditions(...asked) })).toEqual(found);
  return found;
};
const verdictOf = (f: FileSheet, keys: readonly (typeof tt)[]): (string | undefined)[] =>
  runConditions(readSheet(f).lines!, device, keys, () => device, tt).flatMap((run) =>
    run.points.map((p) => p.verdict?.verdict),
  );

/** The sheet with one value changed. */
const withParam = (f: FileSheet, name: string, set: object): FileSheet => ({
  ...f,
  params: f.params!.map((p) => (p.name === name ? ({ ...p, ...set } as Param) : p)),
});

describe('the two ends of a value from outside', () => {
  it.each([
    ['a supply', 'VDD', 'gbw', undefined],
    ['an input', 'VIN', 'gbw', 'M1.region'],
    ['a load', 'CL', 'none', 'gbw'],
  ])('are the last ones that pass at every point: %s', (_, name, atLow, atHigh) => {
    const f = stage();
    const keys = keysOf(tt, ss);
    const [lo, hi] = search(name, f, keys).ends!;
    expect([lo.by ? lo.by.id : 'none', hi.by!.id]).toEqual([atLow, atHigh]);

    const states = (min: number, max: number) => [
      ...new Set(verdictOf(withParam(f, name, { operatingRange: { min, max } }), keys)),
    ];
    expect(states(lo.at, hi.at)).toEqual(['compliant']);
    const step = 2e-3;
    if (lo.by) expect(states(lo.at * (1 - step), hi.at)).not.toEqual(['compliant']);
    expect(states(lo.at, hi.at * (1 + step))).not.toEqual(['compliant']);
  });

  it('come from the range that the search covers, with the asked range inside', () => {
    const { searched, asked } = search('VIN', stage());
    expect([searched!.lo, searched!.hi]).toEqual([0.3, 0.9]);
    expect(asked).toEqual([0.59, 0.65]);
    const wide = withParam(stage(), 'CL', { operatingRange: { min: 5e-13, max: 2e-12 } });
    const load = search('CL', wide).searched!;
    expect([load.lo, load.hi]).toEqual([5e-14, 2e-11]);
  });

  it('say which end of the asked range goes beyond them', () => {
    const f = stage();
    const { ends, isShort } = search('VIN', f);
    expect(isShort).toEqual([false, false]);
    const [lo, hi] = ends!.map(({ at }) => at);
    const shortOf = (min: number, max: number) =>
      search('VIN', withParam(f, 'VIN', { operatingRange: { min, max } })).isShort;
    // An end can have more digits than the search gives, and lie before the next value.
    expect(shortOf(lo * (1 - 1e-5), hi * (1 + 1e-5))).toEqual([false, false]);
    expect(shortOf(lo - 1e-3, hi)).toEqual([true, false]);
    expect(shortOf(lo, hi + 1e-3)).toEqual([false, true]);
    expect(search('VDD', f).isShort).toBeUndefined();
  });

  it('move with a range that is written with the value', () => {
    const f = withParam(stage(), 'VIN', { operatingRange: { min: 0.59, max: 'VDD - 1.15' } });
    const [lo, hi] = search('VDD', f).ends!;
    // The input goes up with the supply, to where the transistor leaves saturation.
    expect(hi.by).toMatchObject({ id: 'M1.region', at: { rangeEnd: 'VIN=hi' } });
    expect(hi.by!.corner![0].value).toBeCloseTo(hi.at - 1.15, 2);
    // Below this supply, the range no longer holds the input voltage of the design.
    expect(lo.at).toBeCloseTo(1.75, 3);
    expect(lo.by!.reason!.map(lineText).join(' ')).toContain(
      'range of VIN does not hold its value',
    );
  });

  it('do not stop at a requirement that only repeats the asked range', () => {
    const f = stage();
    const repeats = [
      { id: 'not_below', kind: 'critical', lhs: 'M1.vgs', op: '>=', rhs: '0.59' },
      { id: 'not_above', kind: 'critical', lhs: '0.65', op: '>=', rhs: 'VIN' },
    ];
    const checks = [...f.checks!, ...repeats] as FileSheet['checks'];
    const ends = (g: FileSheet) => search('VIN', g).ends!.map(({ at, by }) => [at, by?.id]);
    expect(ends({ ...f, checks })).toEqual(ends(f));
    const limit = { id: 'limit', kind: 'critical', lhs: 'VIN', op: '<=', rhs: '0.67' } as const;
    expect(ends({ ...f, checks: [...f.checks!, limit] })[1]).toEqual([0.67, 'limit']);
  });

  it('are none where every value fails, with each requirement that always fails', () => {
    const f = stage();
    const always = (id: string, rhs: string) =>
      ({ id, kind: 'critical', lhs: 'Av', op: '>=', rhs }) as const;
    const checks = [...f.checks!, always('high', '50'), always('higher', '100')];
    const { ends, none, fails } = search('CL', { ...f, checks });
    expect([ends, none!.why]).toEqual([undefined, 'never']);
    expect(fails!.map(({ id }) => id).sort()).toEqual(['high', 'higher']);
  });

  it('are none where no value gives an operating point, and then only this is said', () => {
    // At the low end of the input, the output rises beyond what the table holds.
    const f = withParam(stage(), 'VIN', { operatingRange: { min: 0.4, max: 0.65 } });
    const { none, fails } = search('CL', f);
    expect(none).toBeDefined();
    expect(fails!.map(({ id, at }) => [id, at.rangeEnd])).toEqual([[undefined, 'VIN=lo']]);
  });

  it('need a value that is a number, and a range to work over where it is zero', () => {
    const leak = { name: 'I1', kind: 'I', between: ['out', 'gnd'], value: 'IL', testbench: true };
    const loaded = (il: Param): FileSheet =>
      stage({
        params: [...stage().params!, il],
        elements: [...stage().elements!, leak] as FileSheet['elements'],
      });
    expect(search('IL', loaded(spec('IL', 0, 'A')))).toEqual({ name: 'IL' });
    const written = { name: 'IL', owner: 'spec', value: '1e-6*VDD', unit: 'A' } as Param;
    expect(search('IL', loaded(written))).toEqual({ name: 'IL' });
    const { searched, ends } = search('IL', loaded(spec('IL', 0, 'A', 0, 2e-6)));
    expect([searched!.lo, searched!.hi]).toEqual([0, 2e-5]);
    expect(ends![0]).toEqual({ at: 0 });
    expect(ends![1].at).toBeGreaterThan(2e-6);
  });
});

it('keeps every size of the design while the supply, the input or the load moves', () => {
  const { lines } = readSheet(stage());
  const sizes = (name: string, value: number): (number | undefined)[] => {
    const probe = pointProbe(lines!, device, [tt], () => device, tt, {}, name);
    const { result } = probe.at({ [name]: value }, probe.points[0]).run;
    const { W, L } = sizesOf(result!).get('M1')!;
    return [W, L];
  };
  const own = sizes('VDD', 1.8);
  for (const [name, value] of [
    ['VDD', 1.6],
    ['VIN', 0.65],
    ['CL', 3e-12],
  ] as const)
    expect(sizes(name, value)).toEqual(own);
});
