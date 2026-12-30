// What the table of a transistor gives over a stretch, against what the engine reads at points of it.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo, withColumns } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import { makeGrid } from '../grid';
import { gateVoltages, lookup } from '../lookup';
import { columnOf, diodeGrid, sliceGrid } from '../read';
import type { DeviceTable } from '../types';
import { table as simpleTable } from './library.fixtures';
import { NoSpan, hasOneSign, type Range, type Span } from './span';
import { cutTable } from './stretches.fixtures';
import { tableSpans, type TableSpanReason, type Transistor } from './tablespan';

const DEVICES: [string, () => DeviceTable][] = [
  ['the simple device', () => simpleTable],
  ['the realistic device', ekvTable],
];

const L = 5e-7;
const still = (x: number): Span => ({ value: [x, x], slope: [0, 0] });
/** A voltage that goes from `lo` to `hi`, one volt for each volt of the searched value. */
const moving = (lo: number, hi: number): Span => ({ value: [lo, hi], slope: [1, 1] });

const spans = (table: DeviceTable, more: Partial<Transistor>) =>
  tableSpans({
    device: 'M1',
    table,
    L,
    diode: false,
    by: { quantity: 'gm_id', at: still(12) },
    bias: { vds: still(0.6), vsb: still(0.2) },
    ...more,
  });

function reasonOf(read: () => unknown): TableSpanReason {
  try {
    read();
  } catch (e) {
    if (e instanceof NoSpan) return e.reason as TableSpanReason;
    throw e;
  }
  throw new Error('there is a span');
}

/** The table as the engine reads a transistor at `point`: folded for a diode, then sliced. */
const engineTable = (
  t: DeviceTable,
  point: Record<string, number>,
  diode = false,
): DeviceTable => ({ ...t, grid: sliceGrid(diode ? diodeGrid(t.grid).grid : t.grid, point) });

/** The gate voltage at which a table with one point of V_DS and V_SB gives a quantity at its own width. */
const gateAt = (at: DeviceTable, quantity: string, value: number): number =>
  gateVoltages(at, L, [
    ['W', at.meta.W!],
    [quantity, value],
  ])[0];

/** The points of `[lo, hi]`, with both ends. */
const across = ([lo, hi]: Range, n = 16): number[] =>
  Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);

/** Asserts that `ys`, read at `xs`, and the slopes between them lie in `span`. */
function expectInside(span: Span, xs: readonly number[], ys: readonly number[]): void {
  ys.forEach((y, i) => {
    const near = 1e-9 * Math.abs(y);
    expect(y).toBeGreaterThanOrEqual(span.value[0] - near);
    expect(y).toBeLessThanOrEqual(span.value[1] + near);
    if (!i) return;
    const dx = xs[i] - xs[i - 1];
    const slope = (y - ys[i - 1]) / dx;
    expect(slope).toBeGreaterThanOrEqual(span.slope[0] - near / dx - 1e-9 * Math.abs(slope));
    expect(slope).toBeLessThanOrEqual(span.slope[1] + near / dx + 1e-9 * Math.abs(slope));
  });
}

describe.each(DEVICES)('a transistor over a stretch, on %s', (_, make) => {
  const t = make();

  it.each([false, true])('has the gate voltages of a fixed gm/ID (diode: %s)', (diode) => {
    for (const at of [
      [0, 0.05],
      [0.31, 0.37],
      [0.8, 0.9],
    ] as Range[]) {
      const bias = { ...(diode ? {} : { vds: still(0.6) }), vsb: moving(...at) };
      const vgs = spans(t, { diode, bias }).at('vgs');
      // The body bias raises the threshold voltage, and the gate voltage with it.
      expect(vgs.slope[0]).toBeGreaterThan(0);
      const xs = across(at);
      const fixed: Record<string, number> = diode ? {} : { vds: 0.6 };
      expectInside(
        vgs,
        xs,
        xs.map((vsb) => gateAt(engineTable(t, { ...fixed, vsb }, diode), 'gm_id', 12)),
      );
    }
  });

  it('has the gate voltages and the gm of a current density, where two voltages move', () => {
    const density = 1.2;
    const at: Range = [0.2, 0.25];
    const xs = across(at);
    const s = spans(t, {
      by: { quantity: 'id_w', at: still(density) },
      bias: { vds: { value: [0.65, 0.7], slope: [-1, -1] }, vsb: moving(...at) },
    });
    const points = xs.map((x) => {
      const at = engineTable(t, { vds: 0.9 - x, vsb: x });
      return lookup(at, { l: L, vgs: gateAt(at, 'id', density * t.meta.W!) });
    });
    for (const name of ['vgs', 'gm'])
      expectInside(
        s.at(name),
        xs,
        points.map((p) => p.values[name]),
      );
  });

  it('has the slopes at one point, where the stretch has no width', () => {
    const [vgs, vds, vsb] = [0.6123, 0.6789, 0.2345];
    const step = 1e-6;
    const id = (v: Record<string, number>): number =>
      lookup(t, { l: L, vgs, vds, vsb, ...v }).values.id;
    for (const axis of ['vgs', 'vds', 'vsb']) {
      const at = { vgs, vds, vsb }[axis]!;
      const { value, slope } = spans(t, {
        by: { quantity: 'vgs', at: axis === 'vgs' ? moving(at, at) : still(vgs) },
        bias: {
          vds: axis === 'vds' ? moving(at, at) : still(vds),
          vsb: axis === 'vsb' ? moving(at, at) : still(vsb),
        },
      }).at('id');
      const expected = (id({ [axis]: at + step }) - id({ [axis]: at - step })) / (2 * step);
      expect(value[0] / id({})).toBeCloseTo(1, 9);
      expect(value[1] / id({})).toBeCloseTo(1, 9);
      for (const v of slope) expect(v / expected).toBeCloseTo(1, 5);
      expect(hasOneSign(slope)).toBe(true);
    }
  });

  it('has slopes of both signs where the table has a fault', () => {
    // gm raised by a fifth at the points where V_SB is 0.5 V. gm/ID then rises steeply into them and
    // falls after them, and so does the gate voltage of a fixed gm/ID.
    const [gm, vsb] = ['gm', 'vsb'].map((q) => columnOf(t.grid, q)!);
    const faulty = withColumns(t, { gm: gm.map((v, i) => (vsb[i] === 0.5 ? 1.2 * v : v)) });
    const over = (on: DeviceTable): Span =>
      spans(on, {
        by: { quantity: 'gm_id', at: still(12) },
        bias: { vds: still(0.6), vsb: moving(0.48, 0.52) },
      }).at('vgs');
    expect(hasOneSign(over(t).slope)).toBe(true);
    expect(hasOneSign(over(faulty).slope)).toBe(false);
  });

  it('is refused where the table does not reach', () => {
    const [top] = t.grid.axes.find((a) => a.name === 'vsb')!.values.slice(-1);
    const past = { vds: still(0.6), vsb: moving(0, top + 0.3) };
    expect(
      reasonOf(() => spans(t, { by: { quantity: 'id_w', at: still(5) }, bias: past })),
    ).toEqual({
      kind: 'table-reach',
      device: 'M1',
      axis: 'vsb',
      asked: [0, top + 0.3],
      held: [0, top],
    });
    // A voltage that does not move is not read at the end of the table either.
    expect(
      reasonOf(() =>
        spans(t, { bias: { vds: moving(0.5, 0.6), vsb: still(top + 0.3) } }).at('gds'),
      ),
    ).toMatchObject({ kind: 'table-reach', axis: 'vsb', asked: [top + 0.3, top + 0.3] });
    expect(reasonOf(() => spans(t, { by: { quantity: 'gm_id', at: still(80) } }))).toMatchObject({
      kind: 'table-reach',
      axis: 'gm_id',
      asked: [80, 80],
    });
    expect(reasonOf(() => spans(t, { L: 5e-6 }))).toMatchObject({ kind: 'table-reach', axis: 'l' });
  });

  it.each([false, true])(
    'has bounds of the current below the lowest V_GS (signed: %s)',
    (signed) => {
      const [whole, sign] = signed ? [signedMirrorDemo(t), -1] : [t, 1];
      const cut = cutTable(whole, 'vgs', (v) => v >= 0.2 - 1e-9);
      const read = (at: Range, of = cut) => {
        const value = signed ? ([-at[1], -at[0]] as const) : at;
        const bias = { vds: still(sign * 0.6), vsb: still(0.2) };
        return spans(of, { by: { quantity: 'vgs', at: { value, slope: [1, 1] } }, bias });
      };
      const current = (vgs: number): number =>
        lookup(whole, { l: L, vds: sign * 0.6, vsb: 0.2, vgs: sign * vgs }).values.id;
      const last = current(0.2);
      // Below the table: above zero, and at most twice the current at its lowest V_GS.
      const below = read([0.02, 0.15]).at('id');
      expect(below.value[0]).toBeGreaterThan(0);
      expect(below.value[1] / last).toBeCloseTo(2, 9);
      expect(hasOneSign(below.slope)).toBe(false);
      // On both sides of its lowest V_GS: up to the greatest current of the table there.
      const across = read([0.15, 0.4]).at('id');
      expect(across.value[0]).toBe(below.value[0]);
      expect(across.value[1] / current(0.4)).toBeCloseTo(1, 9);
      for (const vgs of [0.02, 0.1, 0.15]) {
        expect(current(vgs)).toBeGreaterThan(below.value[0]);
        expect(current(vgs)).toBeLessThan(below.value[1]);
      }
      // The table says nothing of another quantity there, and nothing above its greatest V_GS.
      const [gmBelow, idAbove] = [
        () => read([0.02, 0.15]).at('gm'),
        () => read([1.7, 1.9]).at('id'),
      ];
      for (const refused of [gmBelow, idAbove])
        expect(reasonOf(refused)).toMatchObject({ kind: 'table-reach', axis: 'vgs' });
      // Where a leakage current adds to it, gm/ID falls again below its peak.
      const leaking = withColumns(cut, {
        id: columnOf(cut.grid, 'id')!.map((i) => i + Math.sign(i || 1) * 3 * Math.abs(last)),
      });
      expect(reasonOf(() => read([0.02, 0.15], leaking).at('id'))).toMatchObject({
        kind: 'table-reach',
        axis: 'vgs',
      });
    },
  );

  it.each([false, true])(
    'has a least V_GS at a stated gm/ID above the largest V_SB (signed: %s)',
    (signed) => {
      const [whole, sign] = signed ? [signedMirrorDemo(t), -1] : [t, 1];
      const cut = cutTable(whole, 'vsb', (v) => v <= 0.5 + 1e-9);
      const read = (vsb: Range, gmId = 15) =>
        spans(cut, {
          by: { quantity: 'gm_id', at: still(gmId) },
          bias: { vds: signed ? moving(-0.7, -0.5) : moving(0.5, 0.7), vsb: moving(...vsb) },
        });
      const gate = (vsb: number, vds: number): number =>
        sign * gateAt(engineTable(whole, { vds: sign * vds, vsb }), 'gm_id', 15);
      const least = (at: Range): number => {
        const { value, slope } = read(at).at('vgs');
        expect(hasOneSign(slope)).toBe(false);
        expect(value[signed ? 0 : 1]).toBe(sign * Infinity);
        return sign * value[signed ? 1 : 0];
      };
      // Above the table: the smallest one at its largest V_SB, over the stretch of V_DS.
      const above = least([0.6, 0.8]);
      const atEnd = Math.min(gate(0.5, 0.5), gate(0.5, 0.7));
      expect(above).toBeLessThan(atEnd + 1e-9);
      expect(above).toBeGreaterThan(atEnd - 2e-3);
      // On both sides of its largest V_SB: from the smallest one of the table there.
      const across = least([0.3, 0.8]);
      const inside = Math.min(gate(0.3, 0.5), gate(0.3, 0.7));
      expect(across).toBeLessThan(inside + 1e-9);
      expect(across).toBeGreaterThan(inside - 2e-3);
      for (const vsb of [0.55, 0.7, 0.8]) expect(gate(vsb, 0.6)).toBeGreaterThan(above);
      // Nothing is known of another quantity there, nor of a V_SB below the table.
      const reach = { kind: 'table-reach', axis: 'vsb' };
      expect(reasonOf(() => read([0.6, 0.8]).at('gds'))).toMatchObject(reach);
      expect(reasonOf(() => read([-0.2, 0.3]))).toMatchObject(reach);
      // Where no V_GS gives the gm/ID at the largest V_SB, nothing says how large it is above.
      expect(reasonOf(() => read([0.6, 0.8], 80))).toMatchObject({ axis: 'gm_id' });
    },
  );

  it('has no bounds past the table for a diode-connected transistor, whose V_DS moves with V_GS', () => {
    const by = { quantity: 'vgs', at: moving(-0.1, 0.2) } as const;
    const low = () => spans(t, { diode: true, by, bias: { vsb: still(0.2) } }).at('id');
    expect(reasonOf(low)).toMatchObject({ kind: 'table-reach', axis: 'vgs' });
    const cut = cutTable(t, 'vsb', (v) => v <= 0.5 + 1e-9);
    const high = () => spans(cut, { diode: true, bias: { vsb: moving(0.3, 0.8) } }).at('vgs');
    expect(reasonOf(high)).toMatchObject({ kind: 'table-reach', axis: 'vsb' });
  });

  it('has no slope of a quantity that nothing gives', () => {
    expect(reasonOf(() => spans(t, {}).at('beta'))).toEqual({
      kind: 'no-rule',
      device: 'M1',
      quantity: 'beta',
    });
  });
});

describe('a table built to fail', () => {
  /** A table over V_SB and V_GS from gm and ID. Its steps are so small that the read adds no point
   *  between them. */
  function synthetic(gm: readonly number[][], id: readonly number[][]): DeviceTable {
    const axes = Object.entries({
      l: [1e-6],
      vsb: gm.map((_, k) => k * 0.015),
      vgs: [0.1, 0.106, 0.112, 0.118],
    }).map(([name, values]) => ({ name, values: Float64Array.from(values) }));
    const columns = Object.entries({ gm, id }).map(
      ([name, rows]) => [name, Float64Array.from(rows.flat())] as const,
    );
    return {
      id: { device: 'synthetic', corner: 'tt', temp: 27 },
      grid: makeGrid(axes, new Map(columns)),
      meta: { W: 1e-5 },
    };
  }
  const over = (gm: readonly number[][], id: readonly number[][], at = 1.5): Span =>
    spans(synthetic(gm, id), {
      L: 1e-6,
      by: { quantity: 'gm_id', at: still(at) },
      bias: { vsb: moving(0, 0.015) },
    }).at('vgs');
  const low = [2, 1, 0.9, 0.5];
  const high = [3, 2, 1.9, 1];
  const ones = [1, 1, 1, 1];

  it('gives a gate voltage that rises, where its gm/ID rises with the body bias', () => {
    expect(over([low, high], [ones, ones]).slope[0]).toBeGreaterThan(0);
  });

  it('is refused where gm/ID turns back between two points of the body bias', () => {
    // The third point goes from 0.09/0.1 to 1.9/1. It lies below the second one at both ends, and above
    // it halfway: 0.995/0.55 is 1.81, against 1.5.
    const reason = reasonOf(() =>
      over(
        [
          [2, 1, 0.09, 0.5],
          [3, 2, 1.9, 1],
        ],
        [
          [1, 1, 0.1, 1],
          [1, 1, 1, 1],
        ],
      ),
    );
    expect(reason).toMatchObject({ kind: 'table-turns', device: 'M1', vgs: [0.106, 0.112] });
  });

  it('is refused where gm/ID is level with the gate voltage', () => {
    const reason = reasonOf(() => over([[2, 1, 1, 0.5], high], [ones, ones], 1.05));
    expect(reason).toMatchObject({ kind: 'table-turns', quantity: 'gm_id', at: { vsb: 0 } });
  });

  it('is refused where the current is not positive', () => {
    const reason = reasonOf(() =>
      over(
        [
          [-2, 1, 0.9, 0.5],
          [-3, 2, 1.9, 1],
        ],
        [
          [-1, 1, 1, 1],
          [-1, 1, 1, 1],
        ],
      ),
    );
    expect(reason).toEqual({ kind: 'table-id-not-positive', device: 'M1' });
  });
});
