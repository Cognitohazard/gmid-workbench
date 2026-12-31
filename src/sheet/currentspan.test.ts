// The limits of the current of a transistor while its nodes lie in ranges, against the current at points
// inside these ranges.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo, withColumns } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { bytesKept, keepAtMost, makeGrid } from '../grid';
import { lookup } from '../lookup';
import type { DeviceTable } from '../types';
import {
  currentLimits,
  farthestOutside,
  isAgainst,
  movesOneWay,
  type LimitsBy,
  type Range,
  type SizedTransistor,
} from './currentspan';
import { mostLeakage } from './off';
import { columnOf } from '../read';
import { numbersFrom } from './file/file.fixtures';
import { shifted, shiftsAnywhere } from './tableshift';

const [L, W] = [5e-7, 1e-5];
const n = generateDemoDevice({
  vds: { min: 0, max: 1.8, step: 0.1 },
  vsb: { min: 0, max: 0.9, step: 0.1 },
});

/** The current of the transistor at one point of the table. */
const currentAt = (at: Readonly<Record<string, number>>): number =>
  (lookup(n, { l: L, ...at }, ['id']).values.id * W) / n.meta.W!;

/** The table with the current of each point off by up to `share` of it. */
function noisy(table: DeviceTable, share: number): DeviceTable {
  const next = numbersFrom(5);
  const { axes, quantities } = table.grid;
  const names = new Set(axes.map((a) => a.name));
  const off = columnOf(table.grid, 'id')!.map((x) => x * (1 + share * (2 * next() - 1)));
  const columns = [...quantities].filter(([name]) => !names.has(name) && name !== 'gds');
  return { ...table, grid: makeGrid([...axes], new Map([...columns, ['id', off]])) };
}

type Pins = Pick<SizedTransistor, 'isDiode' | 'gateOnSource' | 'bodyOnSource' | 'bodyOnDrain'>;
const APART: Pins = {
  isDiode: false,
  gateOnSource: false,
  bodyOnSource: false,
  bodyOnDrain: false,
};
/** The four voltages of a transistor, drain, gate, source and body, with those of joined nodes made equal. */
const joined = ([d, g, s, b]: readonly number[], pins: Pins): number[] => [
  d,
  pins.isDiode ? d : pins.gateOnSource ? s : g,
  s,
  pins.bodyOnSource ? s : pins.bodyOnDrain ? d : b,
];

/** Compares the limits over random ranges with the current at points in them. Returns the number of points
 *  that lie outside, how many of the points have a transistor that conducts backward, and how many have no
 *  current. The points are read from the table `real`. */
function compared(
  table: DeviceTable,
  polarity: 'n' | 'p',
  pins: Pins,
  { real = table, limitsBy, ...at }: { real?: DeviceTable; limitsBy?: LimitsBy; L?: number } = {},
) {
  const highest = 1.8;
  const sized = { polarity, W, L, ...at, ...pins };
  const limits = currentLimits({ ...sized, table, limitsBy })!;
  const exact = currentLimits({
    ...sized,
    table: real,
    limitsBy: limitsBy === 'with-error' ? 'table' : limitsBy,
  })!;
  const next = numbersFrom(11);
  const between = ({ low, high }: Range): number => low + (high - low) * next();
  const [out, point] = [
    { low: 0, high: 0 },
    { low: 0, high: 0 },
  ];
  let [outside, turned, none] = [0, 0, 0];
  for (let i = 0; i < 400; i++) {
    const width = [1, 0.2, 0.02][i % 3];
    const ranges = [0, 1, 2, 3].map((): Range => {
      const low = next() * (highest - width * highest);
      return { low, high: low + width * highest * next() };
    });
    const [d, g, s, b] = joined([0, 1, 2, 3], pins).map((k) => ranges[k]);
    limits(d, g, s, b, out);
    for (let k = 0; k < 10; k++) {
      const v = joined(ranges.map(between), pins);
      const [vd, vg, vs, vb] = v.map((x): Range => ({ low: x, high: x }));
      exact(vd, vg, vs, vb, point);
      if (v[0] < v[2] !== (polarity === 'p')) turned++;
      if (point.low > point.high) {
        none++;
        continue;
      }
      const slack = 1e-9 * Math.max(Math.abs(out.low), Math.abs(out.high));
      if (!(point.low >= out.low - slack && point.high <= out.high + slack)) outside++;
    }
  }
  return { outside, turned, none };
}

describe('the limits of a current', () => {
  it('are the current of the table at a point', () => {
    const limits = currentLimits({ polarity: 'n', table: n, W, L, ...APART })!;
    const out = { low: 0, high: 0 };
    const [d, g, s, b] = [1.1, 1.3, 0.4, 0.1].map((x): Range => ({ low: x, high: x }));
    limits(d, g, s, b, out);
    const id = currentAt({ vgs: 0.9, vds: 0.7, vsb: 0.3 });
    expect(out.low).toBeCloseTo(out.high, 15);
    expect(out.high / id).toBeCloseTo(1, 9);
    // The same transistor with its drain and its source changed over carries the same current backward.
    limits(s, g, d, b, out);
    expect(out.high / -id).toBeCloseTo(1, 9);
  });

  const pins: [string, Pins][] = [
    ['four nodes', APART],
    ['its gate on its drain', { ...APART, isDiode: true }],
    ['its gate on its source', { ...APART, gateOnSource: true }],
    ['its body on its source', { ...APART, bodyOnSource: true }],
    ['its body on its drain', { ...APART, bodyOnDrain: true }],
  ];
  it.each(pins)('hold every point of the ranges, for a transistor with %s', (_, own) => {
    for (const [table, polarity] of [
      [n, 'n'],
      [signedMirrorDemo(n), 'p'],
    ] as const) {
      const { outside, turned } = compared(table, polarity, own);
      expect(outside).toBe(0);
      expect(turned).toBeGreaterThan(500);
    }
  });

  it('hold every point of a table with noise, in which a current can fall with V_GS and V_DS', () => {
    for (const share of [0.003, 0.03, 0.1])
      for (const [, own] of pins) expect(compared(noisy(n, share), 'n', own).outside).toBe(0);
  });

  it('hold every point of the tables that the error allows, where they take it in', () => {
    // This length is between two of the table, and the first step of V_DS has no estimate of its error.
    const between = 4.2e-7;
    for (const [table, polarity] of [
      [n, 'n'],
      [signedMirrorDemo(n), 'p'],
    ] as const) {
      const shifts = shiftsAnywhere(table, between)!.flat();
      expect(new Set(shifts.map(({ axis }) => axis))).toEqual(new Set(['l', 'vds', 'vsb']));
      for (const own of [APART, { ...APART, isDiode: true }]) {
        const outside = (limitsBy: LimitsBy): number[] =>
          shifts.map((by) => {
            const real = shifted(table, by);
            return compared(table, polarity, own, { real, limitsBy, L: between }).outside;
          });
        expect(outside('with-error')).toEqual(shifts.map(() => 0));
        expect(Math.max(...outside('table'))).toBeGreaterThan(100);
      }
    }
  });

  it('hold the points inside a table alone, where only these count', () => {
    // With its body on its drain, V_SB is never above 0 V.
    for (const own of pins.map(([, p]) => p).filter((p) => !p.bodyOnDrain)) {
      const { outside, none } = compared(n, 'n', own, { limitsBy: 'in-table' });
      expect(outside).toBe(0);
      // The other points have a transistor that conducts backward, or a V_SB outside the table.
      expect(none).toBeGreaterThan(1000);
      expect(none).toBeLessThan(3900);
    }
    const none = { low: 0, high: 0 };
    const [low, high] = [0, 1.8].map((x): Range => ({ low: x, high: x }));
    currentLimits({ polarity: 'n', table: n, W, L, ...APART, limitsBy: 'in-table' })!(
      low,
      high,
      high,
      low,
      none,
    );
    expect(none.low).toBeGreaterThan(none.high);
    // The current of this table falls with V_DS in saturation.
    const [id, vds] = ['id', 'vds'].map((name) => columnOf(n.grid, name)!);
    const table = withColumns(n, { id: id.map((i, k) => i * (2 - vds[k] / 1.8)) });
    const limits = currentLimits({ polarity: 'n', table, W, L, ...APART, limitsBy: 'in-table' })!;
    const to = (low: number, high = low): Range => ({ low, high });
    const [first, last, all] = [to(1), to(1.4), to(1, 1.4)].map((d) => {
      const out = to(0);
      limits(d, to(0.9), to(0), to(0), out);
      return out;
    });
    expect(last.high).toBeLessThan(first.low);
    expect(all.high / first.high).toBeCloseTo(1, 9);
    expect(all.low / last.low).toBeCloseTo(1, 9);
  });

  it('hold the current at the end of the table for a switch that is off below it', () => {
    const table = generateEkvDevice({ vsb: { min: 0, max: 0.9, step: 0.1 } });
    const sized = { polarity: 'n', table, W, L, ...APART, limitsBy: 'in-table' } as const;
    const to = (low: number, high = low): Range => ({ low, high });
    const limitsOf = (triode: boolean, [d, g, s]: readonly Range[]): Range => {
      const out = to(0);
      const on = triode ? { switch: { region: 'triode' } as const } : {};
      currentLimits({ ...sized, ...on })!(d, g, s, to(0), out);
      return out;
    };
    const atEnd = (vds: number, vsb: number): number =>
      (lookup(table, { l: L, vgs: 0, vds, vsb }, ['id']).values.id * W) / table.meta.W!;
    // It can leak either way, and the end at the lower voltage counts as its source.
    for (const [d, s, times] of [
      [1, 0.4, 1],
      [0.4, 1, -1],
    ]) {
      const { low, high } = limitsOf(true, [to(d), to(0.2), to(s)]);
      expect(low / (times * atEnd(0.6, 0.4))).toBeCloseTo(1, 3);
      expect(high / low).toBeCloseTo(1, 9);
      const other = limitsOf(false, [to(d), to(0.2), to(s)]);
      expect(other.low).toBeGreaterThan(other.high);
    }
    // Over a range of its source, the limits hold both ways and the points inside the table.
    const all = limitsOf(true, [to(0.4), to(0.2), to(0, 1)]);
    expect(all.low).toBeLessThanOrEqual(-atEnd(0.6, 0.4) * 0.999);
    expect(all.high).toBeGreaterThan(atEnd(0.4, 0));
  });

  it('are the largest leakage of a switch below its table, at the V_SB of its source', () => {
    const table = generateEkvDevice({ vsb: { min: 0, max: 0.9, step: 0.1 } });
    const line = { region: 'triode', switchIs: 'leaks' } as const;
    const limits = currentLimits({
      ...{ polarity: 'n', table, W, L, ...APART, limitsBy: 'in-table', switch: line },
    })!;
    const to = (at: number): Range => ({ low: at, high: at });
    const out = to(0);
    for (const vsb of [0.1, 0.45, 0.8]) {
      limits(to(1), to(vsb - 0.2), to(vsb), to(0), out);
      const most = mostLeakage({ table, W, L, vsb, region: 'triode' }, -0.2, 1 - vsb);
      expect(out.low / most).toBeCloseTo(1, 3);
      expect(out.high / out.low).toBeCloseTo(1, 9);
    }
  });

  it('stay the same when the numbers of a length leave the memory', () => {
    const out = { low: 0, high: 0 };
    const at = (length: number, points: number): (() => number[]) => {
      const limits = currentLimits({
        polarity: 'n',
        table: noisy(n, 0.01),
        W,
        L: length,
        ...APART,
      })!;
      return () =>
        Array.from({ length: points }, (_, i) => {
          const [d, zero] = [i / points, 0].map((x): Range => ({ low: x, high: x + 0.2 }));
          limits(d, { low: 0.6, high: 0.8 }, zero, zero, out);
          return [out.low, out.high];
        }).flat();
    };
    const [first, second] = [at(3e-7, 20), at(6e-7, 5)];
    const values = [first(), second()];
    const kept = bytesKept();
    try {
      keepAtMost(0);
      expect(kept).toBeGreaterThan(0);
      expect(bytesKept()).toBe(0);
      expect([first(), second()]).toEqual(values);
    } finally {
      keepAtMost(2 ** 29);
    }
  });

  it('are open past an end of the table that gives no limit', () => {
    const limits = currentLimits({ polarity: 'n', table: n, W, L, ...APART })!;
    const out = { low: 0, high: 0 };
    const to = (low: number, high = low): Range => ({ low, high });
    limits(to(1), to(2.5), to(0), to(0), out);
    expect(out.high).toBe(Infinity);
    // Above the largest V_SB, the current is still between zero and that at the end.
    limits(to(3), to(3), to(2), to(0), out);
    expect(out.low).toBeCloseTo(0, 20);
    expect(out.high).toBeGreaterThan(0);
    // Without a V_DS, no current flows, also with the body of the transistor above its source.
    limits(to(0), to(1), to(0), to(0.2), out);
    expect(Math.abs(out.low) + Math.abs(out.high)).toBe(0);
  });

  it('are at most twice the last current below the lowest V_GS, unless it can be a leakage current', () => {
    const out = { low: 0, high: 0 };
    const to = (low: number, high = low): Range => ({ low, high });
    const most = (table: DeviceTable, gate: Range): number => {
      const limits = currentLimits({ polarity: 'n', table, W, L, ...APART })!;
      limits(to(1), gate, to(0), to(0), out);
      expect(out.low).toBeCloseTo(0, 20);
      return out.high;
    };
    const last = currentAt({ vgs: 0, vds: 1, vsb: 0 });
    expect(most(n, to(-0.5)) / last).toBeCloseTo(2, 9);
    // On both sides of it, up to a current of less than twice the last one, and of more.
    const inside = (vgs: number): number => currentAt({ vgs, vds: 1, vsb: 0 });
    expect(inside(0.01)).toBeLessThan(2 * last);
    expect(most(n, to(-0.5, 0.01)) / last).toBeCloseTo(2, 9);
    expect(most(n, to(-0.5, 0.4)) / inside(0.4)).toBeCloseTo(1, 9);
    const id = columnOf(n.grid, 'id')!;
    const leaking = withColumns(n, { id: id.map((i) => (i ? i + (3 * last * n.meta.W!) / W : 0)) });
    expect(most(leaking, to(-0.5))).toBe(Infinity);
  });
});

describe('the voltage of a transistor that is outside its table', () => {
  const table = generateEkvDevice({ vsb: { min: 0, max: 0.9, step: 0.1 } });
  const sized = { polarity: 'n', table, W, L } as const;
  const above = (s: number) => ({ d: 1.8, g: 0, s, b: 0 });

  it('is the one that is the farthest outside', () => {
    expect(farthestOutside(sized, above(0.3))).toMatchObject({ quantity: 'vgs', asked: -0.3 });
    expect(farthestOutside(sized, { ...above(1), g: 1.8 })).toMatchObject({ quantity: 'vsb' });
    // The table of a p-channel transistor writes its voltages with a minus sign.
    const p = { ...sized, polarity: 'p', table: signedMirrorDemo(table) } as const;
    const off = farthestOutside(p, { d: 0, g: 1.8, s: 1.5, b: 1.5 });
    expect(off).toMatchObject({ quantity: 'vgs', asked: expect.closeTo(0.3, 9) as number });
    expect(off!.held[1]).toBeCloseTo(0, 9);
  });

  it('is not the gate voltage of a switch that is off', () => {
    const off = { ...sized, switch: { region: 'triode' } } as const;
    expect(farthestOutside(off, above(0.3))).toBeUndefined();
    expect(farthestOutside(off, above(1))).toMatchObject({ quantity: 'vsb', asked: 1 });
  });
});

describe('a transistor that conducts against its drawing', () => {
  const sized = { polarity: 'n', table: n, W, L } as const;
  const p = { ...sized, polarity: 'p', table: signedMirrorDemo(n) } as const;
  const backward = { d: 0, g: 1.8, s: 0.5, b: 0 };

  it('has its source above its drain, or below it in a p-channel one', () => {
    expect(isAgainst(sized, backward, 1e-3)).toBe(true);
    expect(isAgainst(sized, { ...backward, d: 0.5, s: 0 }, 1e-3)).toBe(false);
    expect(isAgainst(p, { d: 1.8, g: 0, s: 1.3, b: 1.8 }, 1e-3)).toBe(true);
    expect(isAgainst(p, { d: 1.3, g: 0, s: 1.8, b: 1.8 }, 1e-3)).toBe(false);
  });

  it('has more than the given voltage across it', () => {
    expect(isAgainst(sized, { ...backward, s: 9e-4 }, 1e-3)).toBe(false);
  });

  it('is not one that may conduct both ways, or a switch that is off', () => {
    expect(isAgainst({ ...sized, bothWays: true }, backward, 1e-3)).toBe(false);
    const pass = { ...sized, switch: { region: 'triode' } } as const;
    expect(isAgainst(pass, backward, 1e-3)).toBe(true);
    expect(isAgainst(pass, { ...backward, g: 0 }, 1e-3)).toBe(false);
  });
});

describe('the way that a current moves', () => {
  /** Whether the current of an n-channel transistor on `table` moves one way with its source at 0 V, its drain
   *  and its gate from `d[0]` and `g[0]` on, and its body down to -`b`. */
  const isOneWay = (
    table: DeviceTable,
    d: readonly [number, number],
    g: readonly [number, number],
    b = 0,
  ): boolean => {
    const [vd, vg, vb] = [d, g, [-b, 0]].map(([low, high]): Range => ({ low, high }));
    const pins = { gateOnSource: false, bodyOnSource: false };
    return movesOneWay({ polarity: 'n', table, L, ...pins }, vd, vg, { low: 0, high: 0 }, vb);
  };
  /** The table with the current `to` at the stored points that `where` names. */
  const changed = (
    where: (at: Readonly<Record<'vgs' | 'vds' | 'vsb', number>>) => boolean,
    to: (id: number) => number,
  ): DeviceTable => {
    const [id, vgs, vds, vsb] = ['id', 'vgs', 'vds', 'vsb'].map((q) => columnOf(n.grid, q)!);
    const out = id.map((x, i) => (where({ vgs: vgs[i], vds: vds[i], vsb: vsb[i] }) ? to(x) : x));
    return withColumns(n, { id: out });
  };

  it('is one way on the whole table of a transistor, of each channel type', () => {
    expect(isOneWay(n, [0, 1.8], [0, 1.8], 0.9)).toBe(true);
    const [low, high] = [-Infinity, Infinity];
    const all: Range = { low, high };
    const p = { polarity: 'p', table: signedMirrorDemo(n), L } as const;
    const pins = { gateOnSource: false, bodyOnSource: false };
    expect(movesOneWay({ ...p, ...pins }, all, all, all, all)).toBe(true);
  });

  it('is not shown where one stored point turns it, and only there', () => {
    // Three times the current at a V_SB of 0.5 V, so it rises into these points.
    const turned = changed(
      ({ vsb }) => Math.abs(vsb - 0.5) < 1e-9,
      (id) => 3 * id,
    );
    expect(isOneWay(turned, [0, 1.8], [0, 1.8], 0.9)).toBe(false);
    expect(isOneWay(turned, [0, 1.8], [0, 1.8], 0.2)).toBe(true);
  });

  it('is not shown where the current is level with a voltage that can move', () => {
    const level = changed(
      ({ vgs }) => vgs > 1,
      () => 1e-3,
    );
    expect(isOneWay(level, [0.5, 0.5], [0.2, 1.8])).toBe(false);
    expect(isOneWay(level, [0.5, 0.5], [0.2, 0.9])).toBe(true);
    expect(isOneWay(level, [0.5, 0.6], [0.2, 0.2])).toBe(true);
  });

  it('takes no current at a V_DS of 0 alone', () => {
    expect(
      isOneWay(
        changed(
          ({ vds }) => vds === 0,
          () => 0,
        ),
        [0, 1.8],
        [0, 1.8],
      ),
    ).toBe(true);
    const off = changed(
      ({ vds, vgs }) => vds < 0.15 || vgs < 0.3,
      () => 0,
    );
    expect(isOneWay(off, [0, 1.8], [0.5, 1.8])).toBe(false);
    expect(isOneWay(off, [0.5, 0.5], [0, 1.8])).toBe(false);
  });
});
