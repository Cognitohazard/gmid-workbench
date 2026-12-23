import { describe, expect, it } from 'vitest';
import { table as simpleTable } from './library.fixtures';
import { ekvTable } from '../demo/ekv.fixtures';
import { makeGrid } from '../grid';
import { diodeGrid, sliceGrid } from '../read';
import { lookup, lookupByGmId, lookupByQuantity } from '../lookup';
import type { DeviceTable } from '../types';
import { CONSTANT, shownWay, type Way } from './direction';
import {
  deviceDirection,
  gateAtGmIdAlongAxis,
  gateFromIdAcrossBox,
  idAcrossBox,
  type DeviceMotion,
  type InputMotion,
  type SizedFrom,
} from './tablecheck';

const DEVICES: [string, () => DeviceTable][] = [
  ['the simple device', () => simpleTable],
  ['the realistic device', ekvTable],
];

const L = 5e-7;

/** The table as the engine reads a device at `point`: folded for a diode, then sliced. */
const engineTable = (
  t: DeviceTable,
  point: Record<string, number>,
  diode: boolean,
): DeviceTable => ({ ...t, grid: sliceGrid(diode ? diodeGrid(t.grid).grid : t.grid, point) });

/** `n + 1` evenly spaced values from `lo` to `hi`. */
const steps = (lo: number, hi: number, n = 36): number[] =>
  Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);

/** Asserts `ys` only moves `way`, strictly. */
function expectMoves(ys: readonly number[], way: Way): void {
  for (let i = 1; i < ys.length; i++) {
    if (way === 'rising') expect(ys[i]).toBeGreaterThan(ys[i - 1]);
    else if (way === 'falling') expect(ys[i]).toBeLessThan(ys[i - 1]);
    else expect(ys[i]).toBe(ys[i - 1]);
  }
}

/** A copy of `t` with gm multiplied by `k` at every node where vsb is `vsb`. */
function plantGm(t: DeviceTable, vsb: number, k: number): DeviceTable {
  const gm = Float64Array.from(t.grid.quantities.get('gm')!);
  const at = t.grid.quantities.get('vsb')!;
  for (let i = 0; i < gm.length; i++) if (at[i] === vsb) gm[i] *= k;
  const quantities = new Map(t.grid.quantities);
  quantities.set('gm', gm);
  return { ...t, grid: { ...t.grid, quantities } };
}

/** A small table over [l, vsb, vgs] (and vds where given) from gm and id at each vsb node. Its steps
 *  are so small that the read adds no point between them, so a check sees these values alone. */
function synthetic(
  gm: readonly (readonly number[])[],
  id: readonly (readonly number[])[],
  vds?: readonly number[],
): DeviceTable {
  const vgs = [0.1, 0.106, 0.112, 0.118];
  const vsb = gm.map((_, k) => k * 0.015);
  const reps = vds ? vds.length : 1;
  const flat = (c: readonly (readonly number[])[]): number[] =>
    Array.from({ length: reps }, () => c.flat()).flat();
  const axes = [
    { name: 'l', values: Float64Array.from([1e-6]) },
    ...(vds ? [{ name: 'vds', values: Float64Array.from(vds) }] : []),
    { name: 'vsb', values: Float64Array.from(vsb) },
    { name: 'vgs', values: Float64Array.from(vgs) },
  ];
  return {
    id: { device: 'synthetic', corner: 'tt', temp: 27 },
    grid: makeGrid(
      axes,
      new Map([
        ['gm', Float64Array.from(flat(gm))],
        ['id', Float64Array.from(flat(id))],
      ]),
    ),
    meta: { W: 1e-5 },
  };
}

const along = (
  table: DeviceTable,
  g: number,
  more: Partial<Parameters<typeof gateAtGmIdAlongAxis>[0]> = {},
) =>
  gateAtGmIdAlongAxis({
    device: 'M1',
    table,
    L: 1e-6,
    gmId: g,
    diode: false,
    axis: 'vsb',
    range: [0, 0.015],
    fixed: {},
    ...more,
  });

const motion = (way: Way, a: number, b = a): InputMotion => ({
  dir: shownWay(way, true),
  ends: [a, b],
});
const still = (v: number) => motion('constant', v);

function device(
  table: DeviceTable,
  sizedFrom: SizedFrom,
  givens: Record<string, InputMotion>,
  bias: Record<string, InputMotion>,
  diode = false,
): DeviceMotion {
  return { device: 'M1', table, sizedFrom, diode, L: still(L), givens, bias };
}

describe.each(DEVICES)('the gate voltage at a fixed gm/ID, on %s', (_, make) => {
  it('is shown along one bias axis, and agrees with the engine across the range', () => {
    const t = make();
    for (const [diode, fixed] of [
      [false, { vds: 0.6 }],
      [true, {}],
    ] as const) {
      const r = gateAtGmIdAlongAxis({
        device: 'in',
        table: t,
        L,
        gmId: 12,
        diode,
        axis: 'vsb',
        range: [0, 0.9],
        fixed,
      });
      expect(r).toMatchObject({ shown: true, way: 'rising', strict: true });
      const vgs = steps(0, 0.9).map(
        (vsb) => lookupByGmId(engineTable(t, { ...fixed, vsb }, diode), 12, L).values.vgs,
      );
      expectMoves(vgs, 'rising');
    }
  });

  it('follows the bias axis through the device rule, and does not read the current', () => {
    const t = make();
    const notShown = {
      dir: { shown: false as const, reason: { kind: 'held' } },
      ends: [0, 1] as const,
    };
    const gate = (vsb: InputMotion) =>
      deviceDirection(
        device(
          t,
          'gm_id+id',
          { gm_id: still(12), id: notShown as never },
          { vds: still(0.6), vsb },
        ),
        'vgs',
      );
    expect(gate(still(0.3))).toMatchObject(CONSTANT);
    expect(gate(motion('rising', 0.1, 0.7))).toMatchObject({
      shown: true,
      way: 'rising',
      strict: true,
    });
    expect(gate(motion('falling', 0.7, 0.1))).toMatchObject({
      shown: true,
      way: 'falling',
      strict: true,
    });
    const r = gate(motion('rising', 0.1, 0.7));
    expect(r.shown && r.checks[0]).toMatchObject({
      device: 'M1',
      quantity: 'vgs',
      moving: { vsb: [0.1, 0.7] },
    });
  });

  it('is not shown along two bias axes', () => {
    const r = deviceDirection(
      device(
        make(),
        'gm_id+id',
        { gm_id: still(12), id: still(1e-5) },
        { vds: motion('falling', 0.9, 0.3), vsb: motion('rising', 0, 0.6) },
      ),
      'vgs',
    );
    expect(r).toEqual({
      shown: false,
      reason: { kind: 'two-axes', device: 'M1', quantity: 'vgs', axes: ['vds', 'vsb'] },
    });
  });

  it('refuses a planted fault, naming the place in the table and the two values', () => {
    // gm scaled by 1.05 at the vsb = 0.5 V node: gm/ID rises into that node and falls out of it.
    // On the realistic device gm/ID changes faster along vsb at moderate inversion than the fault
    // does, so the fault shows where the root reads the weak-inversion end of the curve.
    const t = plantGm(make(), 0.5, 1.05);
    const gmId = make === ekvTable ? 22 : 12;
    const r = gateAtGmIdAlongAxis({
      device: 'in',
      table: t,
      L,
      gmId,
      diode: false,
      axis: 'vsb',
      range: [0, 0.9],
      fixed: { vds: 0.6 },
    });
    expect(r.shown).toBe(false);
    if (r.shown || r.reason.kind !== 'table-mixed') throw new Error('expected a mixed table');
    expect(r.reason).toMatchObject({ device: 'in', quantity: 'gm_id', axis: 'vsb' });
    expect(r.reason.example.from).toBeGreaterThanOrEqual(0.5);
    expect(r.reason.example.to).toBeLessThanOrEqual(0.55);
    const [a, b] = r.reason.example.values;
    expect(b).toBeLessThan(a);
    expect(r.reason.falling).toBeGreaterThan(0);
    expect(r.reason.rising).toBeGreaterThan(r.reason.falling);
  });

  it('refuses a range the table does not reach', () => {
    const t = make();
    const vsb = t.grid.axes.find((a) => a.name === 'vsb')!.values;
    const top = vsb[vsb.length - 1];
    const base = { device: 'in', table: t, L, gmId: 12, diode: true, axis: 'vsb', fixed: {} };
    expect(gateAtGmIdAlongAxis({ ...base, range: [0, top + 0.3] })).toEqual({
      shown: false,
      reason: {
        kind: 'table-reach',
        device: 'in',
        axis: 'vsb',
        asked: [0, top + 0.3],
        held: [0, top],
      },
    });
    expect(gateAtGmIdAlongAxis({ ...base, range: [0, 0.5], gmId: 80 })).toMatchObject({
      shown: false,
      reason: { kind: 'table-reach', axis: 'gm_id', asked: [80, 80], at: { vsb: 0 } },
    });
    expect(gateAtGmIdAlongAxis({ ...base, range: [0, 0.5], L: 5e-6 })).toMatchObject({
      shown: false,
      reason: { kind: 'table-reach', axis: 'l' },
    });
  });

  it('refuses gm/ID along vds where the table both rises and falls, and reads a level one', () => {
    const r = gateAtGmIdAlongAxis({
      device: 'in',
      table: make(),
      L,
      gmId: 12,
      diode: false,
      axis: 'vds',
      range: [0.2, 1.0],
      fixed: { vsb: 0.3 },
    });
    // The simple device's gm/ID does not depend on vds. Its table holds that to rounding, which the
    // check counts as level.
    expect(r).toMatchObject(
      make === ekvTable ? { shown: false, reason: { kind: 'table-mixed', axis: 'vds' } } : CONSTANT,
    );
  });
});

describe('the gate voltage at a fixed gm/ID, on tables built to fail', () => {
  // Four vgs nodes whose gm/ID falls with vgs at both bias nodes, all rising along vsb.
  const gmLo = [2, 1, 0.9, 0.5];
  const gmHi = [3, 2, 1.9, 1];
  const ones = [1, 1, 1, 1];

  it('shows a well-behaved table rising', () => {
    expect(along(synthetic([gmLo, gmHi], [ones, ones]), 1.5)).toMatchObject({
      shown: true,
      way: 'rising',
      strict: true,
    });
  });

  it('refuses two curves that are ordered at both bias nodes and cross between them', () => {
    // The third node's gm/ID runs from 0.09/0.1 to 1.9/1: below the second node's at both ends,
    // above it halfway (0.995/0.55 = 1.81 against 1.5).
    const t = synthetic(
      [
        [2, 1, 0.09, 0.5],
        [3, 2, 1.9, 1],
      ],
      [
        [1, 1, 0.1, 1],
        [1, 1, 1, 1],
      ],
    );
    expect(along(t, 1.5)).toEqual({
      shown: false,
      reason: {
        kind: 'table-crossing',
        device: 'M1',
        axis: 'vsb',
        between: [0, 0.015],
        at: {},
        vgs: [0.106, 0.112],
      },
    });
    // The crossing is real: gm/ID at vsb = 7.5 mV is out of order there.
    const half = sliceGrid(t.grid, { vsb: 0.0075 });
    const f = (j: number) => half.quantities.get('gm')![j] / half.quantities.get('id')![j];
    expect(f(2)).toBeGreaterThan(f(1));
  });

  it('refuses a node with a value at some bias nodes only', () => {
    const t = synthetic([gmLo, gmHi], [[1, 1, 1, 0], ones]);
    expect(along(t, 1.5)).toEqual({
      shown: false,
      reason: {
        kind: 'table-dropped',
        device: 'M1',
        vgs: 0.118,
        present: { vsb: 0.015 },
        absent: { vsb: 0 },
      },
    });
  });

  it('refuses a node where id is not positive', () => {
    const t = synthetic(
      [
        [2, 1, 0.9, -0.5],
        [3, 2, 1.9, -1],
      ],
      [
        [1, 1, 1, -1],
        [1, 1, 1, -1],
      ],
    );
    expect(along(t, 1.5)).toEqual({
      shown: false,
      reason: {
        kind: 'table-id-not-positive',
        device: 'M1',
        at: { vsb: 0, vgs: 0.118 },
        value: -1,
      },
    });
  });

  it('refuses a curve that is not strictly ordered in vgs', () => {
    const t = synthetic([[2, 1, 1, 0.5], gmHi], [ones, ones]);
    expect(along(t, 1.5)).toEqual({
      shown: false,
      reason: {
        kind: 'table-unordered',
        device: 'M1',
        quantity: 'gm_id',
        at: { vsb: 0 },
        vgs: [0.106, 0.112],
        values: [1, 1],
      },
    });
  });

  it('refuses a diode whose diagonal leaves the stored vds', () => {
    const t = synthetic([gmLo, gmHi], [ones, ones], [0, 0.11]);
    expect(along(t, 1.5, { diode: true })).toEqual({
      shown: false,
      reason: {
        kind: 'table-reach',
        device: 'M1',
        axis: 'vds',
        asked: [0.1, 0.118],
        held: [0, 0.11],
      },
    });
  });

  it('reads a level table as constant, and partly level as not strict', () => {
    expect(along(synthetic([gmLo, gmLo], [ones, ones]), 1.5)).toMatchObject(CONSTANT);
    expect(along(synthetic([gmLo, [3, 1, 0.95, 0.6]], [ones, ones]), 1.5)).toMatchObject({
      shown: true,
      way: 'rising',
      strict: false,
    });
  });
});

describe.each(DEVICES)('the device rules on the stored id column, on %s', (_, make) => {
  it('gives the width at a fixed gm/ID the current direction, only while the bias holds', () => {
    const t = make();
    const w = (vsb: InputMotion) =>
      deviceDirection(
        device(
          t,
          'gm_id+id',
          { gm_id: still(12), id: motion('rising', 1e-5, 2e-5) },
          { vds: still(0.6), vsb },
        ),
        'W',
      );
    expect(w(still(0.2))).toMatchObject({ shown: true, way: 'rising', strict: true });
    expect(w(motion('rising', 0, 0.4))).toEqual({
      shown: false,
      reason: {
        kind: 'no-rule',
        device: 'M1',
        quantity: 'W',
        sizedFrom: 'gm_id+id',
        moving: ['id', 'vsb'],
      },
    });
  });

  it('gives the gate voltage from a width and a current, and agrees with the engine', () => {
    const t = make();
    const wchar = t.meta.W as number;
    const id = motion('rising', 10e-6, 14e-6);
    const W = still(1e-5);
    // vds falls and vsb rises: the gate voltage rises with both, and with the current.
    const vds = motion('falling', 0.9, 0.4);
    const vsb = motion('rising', 0.1, 0.5);
    const r = deviceDirection(device(t, 'W+id', { W, id }, { vds, vsb }), 'vgs');
    expect(r).toMatchObject({ shown: true, way: 'rising', strict: true });
    expect(r.shown && r.checks[0]).toMatchObject({ check: 'stored id', quantity: 'vgs' });
    const lerp = (m: InputMotion, s: number) => m.ends[0] + s * (m.ends[1] - m.ends[0]);
    const vgs = steps(0, 1).map((s) => {
      const tt = engineTable(t, { vds: lerp(vds, s), vsb: lerp(vsb, s) }, false);
      return lookupByQuantity(tt, 'id', (lerp(id, s) * wchar) / lerp(W, s), L).values.vgs;
    });
    expectMoves(vgs, 'rising');

    // Each input on its own: rises with the current, falls with the width, against id along vds.
    const one = (givens: Record<string, InputMotion>, bias: Record<string, InputMotion>) =>
      deviceDirection(device(t, 'W+id', givens, bias), 'vgs');
    const fixedBias = { vds: still(0.6), vsb: still(0.2) };
    expect(one({ W: motion('rising', 1e-5, 2e-5), id: still(1e-5) }, fixedBias)).toMatchObject({
      way: 'falling',
    });
    expect(
      one({ W, id: still(1e-5) }, { vds: motion('rising', 0.4, 0.9), vsb: still(0.2) }),
    ).toMatchObject({
      way: 'falling',
    });
    expect(one({ W: motion('rising', 1e-5, 2e-5), id }, fixedBias)).toMatchObject({
      shown: false,
      reason: {
        kind: 'opposed-inputs',
        parts: [
          { input: 'id', way: 'rising' },
          { input: 'W', way: 'falling' },
        ],
      },
    });
    expect(
      one(
        { W, id: still(1e-5) },
        { vds: motion('rising', 0.4, 0.9), vsb: motion('rising', 0, 0.4) },
      ),
    ).toMatchObject({
      shown: false,
      reason: { kind: 'opposed-inputs' },
    });
  });

  it('gives the current at a gate voltage and a width, and agrees with the engine', () => {
    const t = make();
    const wchar = t.meta.W as number;
    const W = motion('rising', 1e-5, 2e-5);
    const vgs = motion('rising', 0.55, 0.7);
    const vds = motion('rising', 0.4, 0.9);
    const vsb = motion('falling', 0.4, 0.1);
    const r = deviceDirection(device(t, 'vgs+W', { vgs, W }, { vds, vsb }), 'id');
    expect(r).toMatchObject({ shown: true, way: 'rising', strict: true });
    const lerp = (m: InputMotion, s: number) => m.ends[0] + s * (m.ends[1] - m.ends[0]);
    const id = steps(0, 1).map((s) => {
      const tt = engineTable(t, { vds: lerp(vds, s), vsb: lerp(vsb, s) }, false);
      return (lookup(tt, { l: L, vgs: lerp(vgs, s) }).values.id * lerp(W, s)) / wchar;
    });
    expectMoves(id, 'rising');
    const fixedBias = { vds: still(0.6), vsb: still(0.2) };
    expect(
      deviceDirection(
        device(t, 'vgs+W', { vgs: still(0.6), W: still(1e-5) }, { vds: still(0.6), vsb }),
        'id',
      ),
    ).toMatchObject({ way: 'rising' });
    expect(
      deviceDirection(device(t, 'vgs+W', { vgs: still(0.6), W }, fixedBias), 'id'),
    ).toMatchObject({
      way: 'rising',
    });
  });

  it('gives the width at a gate voltage and a current, against id along each moving axis', () => {
    const t = make();
    const fixedBias = { vds: still(0.6), vsb: still(0.2) };
    const width = (givens: Record<string, InputMotion>, bias: Record<string, InputMotion>) =>
      deviceDirection(device(t, 'vgs+id', givens, bias), 'W');
    expect(width({ vgs: still(0.6), id: motion('rising', 1e-5, 2e-5) }, fixedBias)).toMatchObject({
      way: 'rising',
    });
    expect(width({ vgs: motion('rising', 0.55, 0.7), id: still(1e-5) }, fixedBias)).toMatchObject({
      way: 'falling',
    });
    expect(
      width(
        { vgs: still(0.6), id: still(1e-5) },
        { vds: motion('rising', 0.4, 0.9), vsb: still(0.2) },
      ),
    ).toMatchObject({
      way: 'falling',
    });
  });

  it('gives a diode its gate voltage direction as its vds', () => {
    const t = make();
    const m = device(
      t,
      'gm_id+id',
      { gm_id: still(12), id: still(1e-5) },
      { vsb: motion('rising', 0, 0.6) },
      true,
    );
    const vgs = deviceDirection(m, 'vgs');
    expect(vgs).toMatchObject({ shown: true, way: 'rising', strict: true });
    expect(deviceDirection(m, 'vds')).toEqual(vgs);
  });

  it('has no rule for another quantity, or for anything while the length moves', () => {
    const t = make();
    const m = device(
      t,
      'gm_id+id',
      { gm_id: still(12), id: motion('rising', 1e-5, 2e-5) },
      { vds: still(0.6), vsb: still(0.2) },
    );
    expect(deviceDirection(m, 'gm')).toMatchObject({
      shown: false,
      reason: { kind: 'no-rule', quantity: 'gm' },
    });
    expect(deviceDirection({ ...m, L: motion('rising', 5e-7, 1e-6) }, 'vgs')).toMatchObject({
      shown: false,
      reason: { kind: 'no-rule', quantity: 'vgs', moving: ['L'] },
    });
    // A given is its own direction.
    expect(deviceDirection(m, 'id')).toMatchObject({ shown: true, way: 'rising' });
  });

  it('refuses an id curve that is level where id is 0 at vds = 0, and a box the table does not reach', () => {
    const t = make();
    const inverse = gateFromIdAcrossBox({
      device: 'M1',
      table: t,
      L,
      diode: false,
      bias: { vds: [0, 0.3], vsb: [0, 0] },
      density: [1e-5, 2e-5],
    });
    const forward = idAcrossBox({
      device: 'M1',
      table: t,
      L,
      diode: false,
      bias: { vds: [0, 0.3], vsb: [0, 0] },
      vgs: [0.5, 0.7],
    });
    const atZero = t.grid.quantities
      .get('id')!
      .some((v, i) => v === 0 && t.grid.quantities.get('vgs')![i] > 0.5);
    if (atZero) {
      expect(inverse).toMatchObject({
        shown: false,
        reason: { kind: 'table-unordered', quantity: 'id', at: { vds: 0 } },
      });
      expect(forward).toMatchObject({
        shown: false,
        reason: { kind: 'table-id-not-positive', at: { vds: 0 } },
      });
      // Where a caller lets the current be 0 at vds = 0, the points above it decide the way.
      expect(
        idAcrossBox({
          device: 'M1',
          table: t,
          L,
          diode: false,
          bias: { vds: [0, 0.3], vsb: [0, 0] },
          vgs: [0.5, 0.7],
          offAtZeroVds: true,
        }),
      ).toMatchObject({
        shown: true,
        ways: { vgs: { way: 'rising', strict: true }, vds: { way: 'rising', strict: true } },
      });
    } else {
      expect(inverse.shown).toBe(true);
      expect(forward.shown).toBe(true);
    }
    expect(
      idAcrossBox({
        device: 'M1',
        table: t,
        L,
        diode: false,
        bias: { vds: [0.3, 2.5], vsb: [0, 0] },
        vgs: [0.6, 0.6],
      }),
    ).toMatchObject({
      shown: false,
      reason: { kind: 'table-reach', axis: 'vds', asked: [0.3, 2.5] },
    });
    expect(
      gateFromIdAcrossBox({
        device: 'M1',
        table: t,
        L,
        diode: false,
        bias: { vds: [0.4, 0.9], vsb: [0, 0] },
        density: [1e-5, 1],
      }),
    ).toMatchObject({
      shown: false,
      reason: { kind: 'table-reach', axis: 'id', asked: [1e-5, 1] },
    });
  });
});

describe('the device rules on inputs at their edges', () => {
  const t = simpleTable;
  const level = (v: number): InputMotion => ({ dir: shownWay('rising', false), ends: [v, v] });

  it('reads an input given as moving but with equal ends as one that does not move', () => {
    const r = deviceDirection(
      device(t, 'vgs+W', { vgs: level(0.6), W: still(1e-5) }, { vds: level(0.6), vsb: still(0.2) }),
      'id',
    );
    expect(r).toMatchObject(CONSTANT);
  });

  it('refuses a current or width that is not positive at both ends', () => {
    const r = deviceDirection(
      device(
        t,
        'W+id',
        { W: motion('rising', 1e-5, 2e-5), id: still(-1e-5) },
        { vds: still(0.6), vsb: still(0.2) },
      ),
      'vgs',
    );
    expect(r).toEqual({
      shown: false,
      reason: {
        kind: 'input-sign',
        device: 'M1',
        quantity: 'vgs',
        input: 'id',
        values: [-1e-5, -1e-5],
      },
    });
  });

  it('gives a diode sized from a gate voltage its gate voltage direction as its vds', () => {
    const vgs = motion('rising', 0.55, 0.7);
    const r = deviceDirection(
      device(t, 'vgs+W', { vgs, W: still(1e-5) }, { vsb: still(0.2) }, true),
      'vds',
    );
    expect(r).toMatchObject({ shown: true, way: 'rising', strict: true });
  });

  it('refuses an axis that is not a bias axis', () => {
    expect(
      gateAtGmIdAlongAxis({
        device: 'M1',
        table: t,
        L,
        gmId: 12,
        diode: false,
        axis: 'l',
        range: [2e-7, 1e-6],
        fixed: { vds: 0.6 },
      }),
    ).toMatchObject({ shown: false, reason: { kind: 'no-rule', moving: ['l'] } });
  });
});

describe('inputs with no value at an end', () => {
  it('are refused by the device rules and by the gm/ID check', () => {
    const r = deviceDirection(
      device(
        simpleTable,
        'vgs+W',
        { vgs: motion('rising', 0.55, NaN), W: still(1e-5) },
        {
          vds: still(0.6),
          vsb: still(0.2),
        },
      ),
      'id',
    );
    expect(r).toMatchObject({
      shown: false,
      reason: { kind: 'input-not-finite', device: 'M1', input: 'vgs' },
    });
    expect(
      gateAtGmIdAlongAxis({
        device: 'M1',
        table: simpleTable,
        L,
        gmId: NaN,
        diode: false,
        axis: 'vsb',
        range: [0, 0.5],
        fixed: { vds: 0.6 },
      }),
    ).toMatchObject({ shown: false, reason: { kind: 'input-not-finite', input: 'gm_id' } });
  });
});
