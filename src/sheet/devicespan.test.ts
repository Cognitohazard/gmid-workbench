import { describe, expect, it } from 'vitest';
import { generateDemoDevice } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import type { DeviceTable } from '../types';
import { readAs } from './currentspan';
import { deviceOf, DeviceSpans, placingCurve, type Reading } from './devicespan';
import { numbersFrom } from './file/file.fixtures';
import type { TransistorLine } from './lines';
import type { Range } from './span';
import { lengthTable, sloping, type Volts3 } from './tablelines';
import { cutTable } from './tables.fixtures';

describe('placingCurve', () => {
  const table = generateDemoDevice();
  const of = (...stated: string[]) => {
    const at = placingCurve(table, stated);
    return at && [at.quantity, at.curve, at.beside];
  };

  it('takes the width out of a quantity that grows with it', () => {
    expect(of('gds', 'id')).toEqual(['gds', 'gds/id', 'id']);
    expect(of('id', 'gm')).toEqual(['gm', 'gm/id', 'id']);
  });

  it('is the curve of the one quantity that the width does not change', () => {
    expect(of('gm_id')).toEqual(['gm_id', 'gm/id', undefined]);
    expect(of('ft', 'id')).toEqual(['ft', 'gm/cgg', undefined]);
  });

  it('is none where a column of the table places the transistor', () => {
    expect(of('id', 'W')).toBeUndefined();
    expect(of('vgs')).toBeUndefined();
  });
});

describe('what a proof takes a table to say past its ends', () => {
  // A short channel, in which V_DS lowers the threshold by much.
  const L = 1.3e-7;
  const full = generateEkvDevice({
    lengths: [L],
    vgs: { min: 0, max: 1.8, step: 0.05 },
    vds: { min: 0, max: 1.8, step: 0.1 },
    vsb: { min: 0, max: 1, step: 0.1 },
  });
  const { signs } = readAs('n', { table: full, L, isChecked: false })!;
  const whole = lengthTable(full, L, signs);
  /** The limits of a column over ranges of V_DS, V_SB and V_GS, from a part of the table. */
  const limitsFrom = (table: DeviceTable, isDiode = false) => {
    const { dev, spans, reading } = transistorOf(table, isDiode);
    return (name: string, v: Volts3): Range => spans.column(dev, name, reading(v)).value;
  };
  const transistorOf = (table: DeviceTable, isDiode = false, isEither = false) => {
    const line = { polarity: 'n', states: {} } as TransistorLine;
    const volts = ['vds', 'vsb', 'vgs'].map((name) => new Map([[name, 1]]));
    const proof = { hasOutside: true, hasError: true };
    const dev = deviceOf({
      ...{ path: 'M1', by: undefined, table, L, volts, line, isDiode, isEither, proof },
      W: undefined,
    });
    const reading = (v: Volts3): Reading => ({
      low: v.filter((_, i) => i % 2 === 0),
      high: v.filter((_, i) => i % 2 === 1),
      ...{
        known: new Map(),
        isSloped: false,
        isClamped: false,
        lacksSlope: false,
        isBeside: false,
      },
    });
    const none = () => ({ value: [0, 0] as Range, slope: [] });
    const spans = new DeviceSpans(
      {
        rangeOf: (form, { low, high }) =>
          [...form].reduce<Range>(
            ([from, to], [name, by]) => {
              const a = ['vds', 'vsb', 'vgs'].indexOf(name);
              const ends = [by * low[a], by * high[a]];
              return [from + Math.min(...ends), to + Math.max(...ends)];
            },
            [0, 0],
          ),
        ...{ poly: none, value: none, ln: none },
      },
      proof,
    );
    return { dev, spans, reading };
  };
  /** The value of the whole table at a point. */
  const valueAt = (name: string, at: readonly number[]): number => {
    const out = sloping();
    whole.limits(name, Float64Array.from(at.flatMap((x) => [x, x])), out);
    return out[0];
  };
  const NAMES = ['gm:id', 'gm/id', 'gm', 'gds', 'gmb', 'vdsat'];
  const weaker = cutTable(full, 'vgs', (v) => v > 0.18);
  const stronger = cutTable(full, 'vgs', (v) => v < 1.2);
  const flatter = cutTable(full, 'vsb', (v) => v < 0.45);
  const later = cutTable(full, 'vds', (v) => v === 0 || v > 0.15);
  // gm/ID has its maximum below this first V_DS, where the transistor saturates.
  const farLater = cutTable(full, 'vds', (v) => v === 0 || v > 0.55);
  const PARTS: readonly (readonly [string, DeviceTable, (v: Volts3) => boolean, string])[] = [
    ['below its lowest V_GS', weaker, (v) => v[5] < 0.18, 'gm:id gm/id gm gds gmb vdsat'],
    ['above its highest V_GS', stronger, (v) => v[4] > 1.2, 'gm:id gm/id vdsat'],
    ['above its highest V_SB', flatter, (v) => v[2] > 0.45, 'gm:id gm/id gm gds gmb vdsat'],
    ['below its first V_DS', later, (v) => v[1] < 0.15, 'gm:id gm/id vdsat'],
    ['below a first V_DS of 0.6 V', farLater, (v) => v[1] < 0.55, 'gm:id gm/id vdsat'],
  ];
  it.each(PARTS)('holds what a transistor has %s', (_, table, isPast, limited) => {
    const of = limitsFrom(table);
    const next = numbersFrom(21);
    const closed = new Set<string>();
    const { axes } = whole;
    for (let k = 0; k < 400; k++) {
      const v = Float64Array.from(
        axes.flatMap(({ values }) => {
          const [lo, hi] = [values[0], values[values.length - 1]];
          const width = next() < 0.3 ? 0 : 0.4 * next() ** 3;
          const from = lo + (hi - lo - width) * next();
          return [from, from + width];
        }),
      );
      // The table with no V_DS of 0 V has no gm/ID of its own there.
      v[0] = Math.max(v[0], 1e-3);
      v[1] = Math.max(v[1], v[0]);
      const at = [0, 1, 2].map((a) => v[2 * a] + (v[2 * a + 1] - v[2 * a]) * next());
      for (const name of NAMES) {
        const [low, high] = of(name, v);
        const value = valueAt(name, at);
        expect(low, `${name} over ${v.join()}`).toBeLessThanOrEqual(value * (1 + 1e-9));
        expect(high, `${name} over ${v.join()}`).toBeGreaterThanOrEqual(value * (1 - 1e-9));
        if (!isPast(v)) continue;
        if (low > 0 || high < Infinity) closed.add(name);
        // On real tables, gm/ID passes its value at an end of V_GS or V_SB by up to 14 %.
        if (/^gm.id$/.test(name) && table !== later && table !== farLater) {
          expect(low * 1.14).toBeLessThanOrEqual(value);
          expect(high).toBeGreaterThanOrEqual(value * 1.14);
        }
      }
    }
    expect(NAMES.filter((x) => closed.has(x)).join(' ')).toBe(limited);
  });

  it('is anything where its current is turned round and the quantity of the other end has no column', () => {
    const withDrain = generateEkvDevice({
      lengths: [L],
      vgs: { min: 0, max: 1.8, step: 0.1 },
      vds: { min: 0, max: 1.8, step: 0.1 },
      vsb: { min: 0, max: 1, step: 0.5 },
      drainCapacitances: true,
    });
    expect(withDrain.grid.quantities.has('css')).toBe(false);
    const { dev, spans, reading } = transistorOf(withDrain, false, true);
    const over = (vds: readonly [number, number]) => {
      const r = reading(Float64Array.from([...vds, 0.1, 0.1, 1, 1]));
      return { ...spans.quantity(dev, 'cdd', r), lacksSlope: r.lacksSlope };
    };
    const { value, lacksSlope } = over([0.2, 0.3]);
    expect(value[0]).toBeGreaterThan(0);
    expect(value[1]).toBeLessThan(Infinity);
    expect(lacksSlope).toBe(false);
    for (const vds of [
      [-0.1, 0.1],
      [-0.2, -0.1],
    ] as const)
      expect(over(vds)).toMatchObject({ value: [-Infinity, Infinity], lacksSlope: true });
  });
});
