// A proof that no design exists needs a margin for the error of the tables. These cases use tables with a
// known threshold voltage at each length, so what a read between two lengths can be off by follows from the
// thresholds alone.

import { describe, expect, it } from 'vitest';
import { generateDemoDevice, signedMirrorDemo } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { sizeDevice } from '../device';
import { makeGrid, numbersOf } from '../grid';
import { sliceGrid } from '../read';
import type { DeviceTable } from '../types';
import { UNIT_SPACE } from '../units';
import { fixOf, lineText, standardProblems, textOf } from './describe';
import { cornerCheckDoc } from './coverage';
import { evaluateLines } from './eval';
import { ota, wired } from './file/circuits.fixtures';
import { readSheet, type FileSheet } from './file';
import { olderFollower, onSource } from './followers.fixtures';
import { runSheet, withParams } from './index';
import { sheet, withNumbers } from './library.fixtures';
import type { LinedSheet } from './lines';
import { withinTableError } from './proofmargin';
import type { Cause } from './states';
import { shiftsOf, type AxisShifts, type DeviceSpan, type TableShift } from './tableshift';
import type { SheetResult } from './types';

const VDS = { min: 0, max: 1.5, step: 0.1 };
const VSB = { min: 0, max: 0.9, step: 0.1 };

/** A device whose lengths differ in nothing but the threshold voltage: `raised` [V] at each length [m], in
 *  steps of 10 mV. */
function thresholds(raised: readonly (readonly [number, number])[]): DeviceTable {
  const wide = generateDemoDevice({
    lengths: [5e-7],
    vds: VDS,
    vsb: VSB,
    vgs: { min: -0.3, max: 1.5, step: 0.01 },
  });
  const [, vds, vsb, vgs] = wide.grid.axes;
  // The table keeps gate voltages from 0 V to 1.2 V.
  const kept = 121;
  const first = 30;
  const rows = vds.values.length * vsb.values.length;
  const quantities = new Map(
    [...wide.grid.quantities].flatMap(([name, column]) => {
      const out = new Float64Array(raised.length * rows * kept);
      raised.forEach(([, by], l) => {
        for (let r = 0; r < rows; r++) {
          const from = r * vgs.values.length + first - Math.round(by / 0.01);
          out.set(numbersOf(column, from, from + kept), (l * rows + r) * kept);
        }
      });
      return [[name, out] as const];
    }),
  );
  const axes = [
    { name: 'l', values: Float64Array.from(raised, ([l]) => l) },
    vds,
    vsb,
    { name: 'vgs', values: Float64Array.from({ length: kept }, (_, i) => i * 0.01) },
  ];
  return { ...wide, grid: makeGrid(axes, quantities) };
}

const LENGTHS = [1.8e-7, 5e-7, 1e-6, 2e-6] as const;
const flat = thresholds(LENGTHS.map((l) => [l, 0]));
/** The threshold falls by 100 mV up to 0.5 µm and stays there: a kink at a stored length. */
const kinked = thresholds(LENGTHS.map((l, i) => [l, i ? 0 : 0.1]));

/** The gate-source voltage of the follower with its source at 0 V, where it needs the lowest gate. */
const NEEDED = sizeDevice({
  table: { ...flat, grid: sliceGrid(flat.grid, { vds: 0.9, vsb: 0 }) },
  L: 5e-7,
  W: 1e-5,
  id: 2e-5,
}).vgs;

/** The follower in the earlier format and as a file, with its gate at `gate` and a length of `L`. */
const earlier = (gate: number, L: number, t: DeviceTable): SheetResult =>
  runSheet(withParams(olderFollower(gate), { L_m: L }), t);
const asFile = (gate: number, L: number, t: DeviceTable): SheetResult => {
  const file = {
    formatVersion: 3,
    title: 'Follower',
    params: [],
    ports: ['vdd', 'in', 'vb'],
    imposed: { vdd: 0.9, in: gate, vb: 0.7 },
    transistors: [
      { ...wired('M1', 'n', 'vdd in out gnd'), L, W: 1e-5 },
      { ...wired('M2', 'n', 'out vb gnd gnd'), L: 5e-7, id: 2e-5 },
    ],
    equations: [],
    checks: [],
  } as unknown as FileSheet;
  return evaluateLines(readSheet(file).lines!, t, undefined, { rangePoint: 'none' });
};
const FORMATS = [
  ['a sheet of the earlier format', earlier],
  ['a sheet file', asFile],
] as const;

/** Why the search of the source voltage found nothing. */
function causeOf(r: SheetResult): Cause {
  const item = r.items?.find((i) => i.kind === 'search' && i.status === 'failed');
  if (item?.status !== 'failed') throw new Error('no failed search');
  return item.cause;
}
const openedBy = (c: Cause): unknown =>
  c.kind === 'no-crossing' && c.data.direction?.shown === false && c.data.direction.reason;

describe.each(FORMATS)('a length between two stored ones, on %s', (_, run) => {
  it('is infeasible where the gate misses by more than the curves beside it allow', () => {
    // From 0.18 µm to 0.5 µm the threshold falls by 100 mV. The same slope puts it another 62.5 mV
    // lower at 0.7 µm.
    expect(run(NEEDED - 0.075, 7e-7, kinked).verdict?.verdict).toBe('infeasible');
    const near = run(NEEDED - 0.05, 7e-7, kinked);
    expect(near.verdict?.verdict).toBe('borderline');
    expect(openedBy(causeOf(near))).toMatchObject({
      kind: 'table-error',
      miss: expect.closeTo(0.05, 3) as number,
    });
  });

  it('has a design there, where the table holds that length', () => {
    const held = thresholds(
      [...LENGTHS.map((l, i) => [l, i ? 0 : 0.1] as const), [7e-7, -0.06]].sort(
        (a, b) => a[0] - b[0],
      ) as [number, number][],
    );
    const r = run(NEEDED - 0.05, 7e-7, held);
    expect(r.items?.filter((i) => i.kind === 'search' && i.status === 'failed')).toEqual([]);
  });

  it('is infeasible with a small miss where the lengths around it are alike', () => {
    expect(run(NEEDED - 0.005, 7e-7, flat).verdict?.verdict).toBe('infeasible');
  });

  it('is infeasible with a small miss at a stored length', () => {
    expect(run(NEEDED - 0.005, 5e-7, kinked).verdict?.verdict).toBe('infeasible');
  });
});

it('a proof stays where the shift takes most of the range of a node away', () => {
  // The mirror needs so much of 0.65 V that the tail node has little room. On the shifted tables it needs up
  // to 100 mV more. The gates at 0.9 V miss by 336 mV.
  const transistors = ota().transistors!.map((t) =>
    t.name === 'M3' || t.name === 'M4' ? { ...t, L: 7e-7 } : t,
  );
  const file = ota({ transistors, imposed: { vdd: 0.65, inp: 0.9, inn: 0.9, vb: 'find' } });
  const r = evaluateLines(readSheet(file).lines!, kinked, undefined, { rangePoint: 'none' });
  expect(r.verdict?.verdict).toBe('infeasible');
});

it('a proof with two transistors at two lengths between stored ones adds their errors', () => {
  // The threshold goes up and down by 40 mV from one length to the next, so the two reads are off alike.
  const lengths = [2e-7, 4e-7, 6e-7, 8e-7, 1e-6, 1.2e-6];
  const uneven = thresholds(lengths.map((l, i) => [l, i % 2 ? 0.04 : 0]));
  const source = (name: string, from: string, to: string, value: number) => ({
    ...{ name, kind: 'I', between: [from, to], value },
  });
  // The source i2 needs node a above node b, and the larger gm/ID of M1 puts it below.
  const at = (L1: number, L2: number, gm_id: number): string | undefined => {
    const file = {
      formatVersion: 3,
      title: 'Two diodes',
      imposed: { vdd: 1.2 },
      transistors: [
        { ...wired('M1', 'n', 'a a gnd gnd'), L: L1, gm_id },
        { ...wired('M2', 'n', 'b b gnd gnd'), L: L2, gm_id: 8 },
      ],
      elements: [source('i1', 'vdd', 'a', 2e-5), source('i2', 'a', 'b', 1e-5)],
    } as unknown as FileSheet;
    const lines = readSheet(file).lines!;
    return evaluateLines(lines, uneven, undefined, { rangePoint: 'none' }).verdict?.verdict;
  };
  expect(at(5e-7, 9e-7, 8.1)).toBe('borderline');
  // The errors cancel where both have one length, and a larger miss is still a proof.
  expect(at(5e-7, 5e-7, 8.1)).toBe('infeasible');
  expect(at(5e-7, 9e-7, 14)).toBe('infeasible');
});

describe('a corner check', () => {
  it('has the same margin', () => {
    // The hardware of a follower that has an operating point, asked with a lower gate.
    const at = (gate: number): LinedSheet => onSource(gate, { L: 7e-7 });
    const base = evaluateLines(at(0.6), kinked, undefined);
    const point = (gate: number) =>
      evaluateLines(cornerCheckDoc(at(gate), base).doc, kinked, undefined, { cornerCheck: true })
        .designPoint?.verdict;
    expect(point(NEEDED - 0.1)).toBe('no-operating-point');
    expect(point(NEEDED - 0.04)).toBe('borderline');
  });
});

it('a proof keeps the region of a transistor that its relation does not read', () => {
  // The tail node of the pair is at most 0.9 V, so the gates take at most 1.56 V. With the tail node below
  // 50 mV, the pair needs drain-source voltages beyond the table. The tail transistor is out of saturation
  // there, so no design has the node there.
  const toSupply = generateDemoDevice({
    vgs: { min: 0, max: 1.8, step: 0.01 },
    vds: { min: 0, max: 1.2, step: 0.05 },
    vsb: { min: 0, max: 0.9, step: 0.05 },
  });
  const doc = withNumbers(sheet('otas/five-transistor-ota.json'), {
    CM_dc: 1.7,
    'in.gm_id': 18,
    V_out_dc: 0.9,
  });
  const r = runSheet(doc, toSupply);
  expect(r.verdict?.verdict).toBe('infeasible');
  const item = r.items?.find((i) => i.kind === 'search' && i.name === 'V(tail)');
  expect(item?.status === 'failed' && item.cause).toMatchObject({
    kind: 'no-solution',
    data: { direction: { shown: true, outside: [{ device: 'tail' }] } },
  });
});

describe('the message of a miss that the table does not decide', () => {
  it.each([
    [
      'a sheet of the earlier format',
      earlier,
      'The device of this sheet',
      'Simulate the device of this sheet at L = 700 nm to find out.',
    ],
    ['a sheet file', asFile, 'Transistor M1', 'Simulate M1 at L = 700 nm to find out.'],
  ])('says by how much it misses, and which length to simulate, on %s', (_, run, name, hint) => {
    const c = causeOf(run(NEEDED - 0.05, 7e-7, kinked));
    const { segments, lines } = textOf(c);
    segments.forEach((s, k) => {
      if (!lines[k].startsWith('The constraint of'))
        expect(standardProblems(s), lines[k]).toEqual([]);
    });
    expect(lines.slice(-2).map((l) => l.replaceAll(UNIT_SPACE, ' '))).toEqual([
      'It misses by 50 mV, and the error of the tables there can be as large.',
      `${name} has an L of 700 nm, between the stored 500 nm and 1 µm.`,
    ]);
    // A proof that holds on a length between two stored ones has the same hint.
    for (const by of [c, causeOf(run(NEEDED - 0.075, 7e-7, kinked))])
      expect(lineText(fixOf(by)!).replaceAll(UNIT_SPACE, ' ')).toBe(hint);
  });
});

describe('what a proof has to hold with', () => {
  const nmos = generateDemoDevice({ vds: VDS, vsb: VSB });
  const pmos = signedMirrorDemo(nmos);
  const span = (
    table: DeviceTable,
    at: Record<string, number>,
    to: Record<string, number> = {},
  ): DeviceSpan => ({
    device: 'M1',
    table,
    closest: (axis) => at[axis],
    other: (axis) => to[axis] ?? at[axis],
  });
  const on = { l: 7e-7, vds: 0.5, vsb: 0.1, vgs: 0.6 };
  /** Why the error of the tables leaves a proof open. */
  const openBy = (...proof: Parameters<typeof withinTableError>) => withinTableError(...proof).open;
  /** The shifts of the devices behind a proof, and the first read that no shift moves. */
  const forProof = (devices: readonly DeviceSpan[]) => {
    const { axes, reads, gaps } = shiftsOf(devices, true);
    return { axes, lengths: reads.filter((r) => r.axis === 'l'), gap: gaps.verdict[0] };
  };
  const names = ({ axis, verdict }: AxisShifts): string[] =>
    [...verdict].map((by) => `${axis} ${by}`);

  it('has the shifts of each interval on the way, and only those', () => {
    expect(forProof([span(nmos, { ...on, l: 5e-7 })])).toEqual({ axes: [], lengths: [] });
    const { axes, lengths, gap } = forProof([span(nmos, on, { ...on, vds: 0.62 })]);
    expect(axes.map(names)).toEqual([
      ['l near', 'l far', 'l straight', 'l below', 'l above', 'l lower', 'l upper'],
      ['vds near', 'vds far'],
    ]);
    expect(lengths).toEqual([{ device: 'M1', axis: 'l', at: 7e-7, points: [5e-7, 1e-6] }]);
    expect(gap).toBeUndefined();
  });

  it('shifts an NMOS table and a PMOS table apart', () => {
    const { axes } = forProof([span(nmos, on), span(pmos, { ...on, vds: -0.5, vgs: -0.6 })]);
    expect(axes.map((a) => a.table)).toEqual([nmos, pmos]);
    // An error of 20 mV of one and an error of 20 mV of the other add up, though one shift of both cancels.
    const again = ({ devices: [device], shift }: TableShift): number =>
      shift.by === 'straight' ? 0.03 + (device === 'M1' ? 0.02 : -0.02) : 0.03;
    const p = { ...span(pmos, { ...on, vds: -0.5, vgs: -0.6 }), device: 'M2' };
    const devices = [span(nmos, on), p];
    expect(openBy(0.03, devices, again)).toMatchObject({
      kind: 'table-error',
      miss: 0.03,
      error: expect.closeTo(0.04, 12) as number,
    });
    expect(openBy(0.03, devices.slice(0, 1), again)).toBeUndefined();
  });

  it('takes the largest change along an axis, and adds the axes', () => {
    const by: Record<string, number> = {
      'l below': -0.03,
      'l upper': 0.02,
      'vds near': 0.01,
      'vds far': -0.02,
    };
    const again = ({ shift }: TableShift): number => miss + (by[`${shift.axis} ${shift.by}`] ?? 0);
    const devices = [span(nmos, { ...on, vds: 0.52 })];
    let miss = 0.0501;
    expect(openBy(miss, devices, again)).toBeUndefined();
    miss = 0.0499;
    expect(openBy(miss, devices, again)?.kind).toBe('table-error');
    // The same below zero.
    miss = -0.0501;
    expect(openBy(miss, devices, again)).toBeUndefined();
  });

  it('says whether the proof fails on a shifted table or has no number there', () => {
    const devices = [span(nmos, on)];
    const upper = (moved: 'unproved' | undefined) =>
      openBy(1, devices, ({ shift }) => (shift.by === 'upper' ? moved : 1));
    const read = { device: 'M1', axis: 'l', at: 7e-7, points: [5e-7, 1e-6] };
    expect(upper('unproved')).toEqual({
      kind: 'table-error',
      miss: 1,
      lengths: [read],
      source: { axis: 'l', reads: [read], simulate: read },
    });
    expect(upper(undefined)).toMatchObject({ miss: 1, gap: { why: 'no-result', axis: 'l' } });
  });

  it('proves nothing from a read below the first stored drain-source voltage', () => {
    const first = { why: 'first-step', axis: 'vds', step: 0.1, devices: ['M1'] };
    expect(forProof([span(nmos, { ...on, vds: 0.02 })]).gap).toEqual(first);
    expect(forProof([span(pmos, { ...on, vgs: -0.6, vds: -0.02 })]).gap).toEqual({
      ...first,
      step: -0.1,
    });
    // A search stops within its tolerance of 0 V, where the table has a point.
    for (const vds of [0, 1e-6]) expect(forProof([span(nmos, { ...on, vds })]).gap).toBeUndefined();
    expect(forProof([span(pmos, { ...on, vgs: -0.6, vds: -1e-6 })]).gap).toBeUndefined();
    // The end of the range that is further from a solution can lie there.
    expect(forProof([span(nmos, on, { ...on, vds: 0.02 })]).gap).toBeUndefined();
  });

  it('counts there where the table stores a gds at 0 V and a first step of up to 30 mV', () => {
    const at = (step: number): DeviceSpan =>
      span(
        generateEkvDevice({
          lengths: [5e-7, 1e-6],
          vds: { min: 0, max: 0.8, step },
          vsb: { min: 0, max: 0.6, step: 0.1 },
          vgs: { min: 0.4, max: 0.8, step: 0.1 },
        }),
        { l: 5e-7, vds: 0.01, vsb: 0.1, vgs: 0.6 },
      );
    const near = forProof([at(0.025)]);
    expect(near.gap).toBeUndefined();
    expect(near.axes.map(names)).toEqual([['vds far']]);
    const gap = { why: 'first-step', axis: 'vds', step: 0.05, devices: ['M1'] };
    expect(forProof([at(0.05)]).gap).toEqual(gap);
  });

  it('proves nothing from a table with two lengths', () => {
    const two = generateDemoDevice({ lengths: [5e-7, 1e-6], vds: VDS, vsb: VSB });
    const gap = { why: 'two-points', axis: 'l', table: 'nmos_demo', devices: ['M1'] };
    expect(forProof([span(two, on)]).gap).toEqual(gap);
    expect(openBy(1, [span(two, on)], () => 1)).toMatchObject({
      kind: 'table-error',
      gap,
    });
    // At one of the two lengths, there is nothing to estimate.
    expect(forProof([span(two, { ...on, l: 5e-7 })]).gap).toBeUndefined();
  });

  it('takes the curves at the two stored V_SB where a table has no others', () => {
    const two = generateDemoDevice({ vds: VDS, vsb: { min: 0, max: 0.9, step: 0.9 } });
    const { axes, gap } = forProof([span(two, { ...on, l: 5e-7 })]);
    expect(gap).toBeUndefined();
    expect(axes.map(names)).toEqual([['vsb lower', 'vsb upper']]);
    // A mark leaves the axis out, because the ends can be far off.
    expect([...axes[0].marks]).toEqual([]);
  });

  it('names the length that gives most of the error', () => {
    const long = { ...on, l: 1.4e-6 };
    const of = (device: string, at: Record<string, number>) => ({ ...span(nmos, at), device });
    const devices = [of('M1', on), of('M2', on), of('M3', long)];
    /** Each group of transistors moves the miss of 1 by its own part. */
    const source = (pair: number, third: number) => {
      const again = ({ shift, devices: on }: TableShift): number => {
        if (shift.by !== 'lower') return 1;
        return 1 + (on.includes('M1') ? pair : 0) + (on.includes('M3') ? third : 0);
      };
      const reason = openBy(1, devices, again, (d) => d[d.length - 1]);
      return reason?.kind === 'table-error' ? reason.source : undefined;
    };
    expect(source(1.2, 0.1)?.simulate).toMatchObject({ device: 'M2', at: 7e-7 });
    expect(source(0.1, 1.2)?.simulate).toMatchObject({ device: 'M3', at: 1.4e-6 });
    // No length gives more than half of it.
    expect(source(0.6, 0.6)).toMatchObject({ axis: 'l', reads: [{}, {}, {}] });
    expect(source(0.6, 0.6)?.simulate).toBeUndefined();
  });

  it.each([
    ['l', 7e-7, 1.5e-6],
    ['vsb', 0.05, 0.16],
    ['vds', 0.51, 0.52],
  ] as const)('moves the transistors at each %s alone, and adds what they change', (axis, a, b) => {
    // The change of each transistor cancels that of the other one.
    const by: Record<string, number> = { M1: 0.6, M2: -0.6 };
    const again = ({ shift, devices }: TableShift): number =>
      1 + (shift.axis === axis ? devices.reduce((sum, d) => sum + by[d], 0) : 0);
    const two = (at: number) => [
      span(nmos, { ...on, [axis]: a }),
      { ...span(nmos, { ...on, [axis]: at }), device: 'M2' },
    ];
    expect(openBy(1, two(b), again)).toMatchObject({ error: expect.closeTo(1.2) as number });
    expect(openBy(1, two(a), again)).toBeUndefined();
  });

  it('asks once for each shift of a table along a voltage if the proof holds', () => {
    const asked: string[] = [];
    const again =
      (holds: boolean) =>
      ({ shift, devices }: TableShift, onlyMiss?: boolean): number | 'unproved' => {
        if (shift.axis !== 'vds') return 1;
        asked.push(`${devices.join(' ')} ${shift.by}${onlyMiss ? ' only the miss' : ''}`);
        return holds || onlyMiss ? 1 + 0.1 * devices.length : 'unproved';
      };
    const two = [
      span(nmos, { ...on, vds: 0.51 }),
      { ...span(nmos, { ...on, vds: 0.52 }), device: 'M2' },
    ];
    expect(openBy(1, two, again(true))).toBeUndefined();
    expect(asked).toEqual([
      'M1 M2 near',
      'M1 M2 far',
      'M1 near only the miss',
      'M1 far only the miss',
      'M2 near only the miss',
      'M2 far only the miss',
    ]);
    expect(openBy(1, two, again(false))).toMatchObject({ kind: 'table-error', miss: 1 });
  });

  it('names that length on a proof that holds too, and nothing on one at stored lengths', () => {
    const again = ({ shift }: TableShift): number => (shift.by === 'lower' ? 1.2 : 1.1);
    const at = (l: number) => withinTableError(1, [span(nmos, { ...on, l })], again);
    expect(at(7e-7)).toMatchObject({ source: { axis: 'l', simulate: { device: 'M1', at: 7e-7 } } });
    expect(at(7e-7).open).toBeUndefined();
    expect(at(5e-7)).toEqual({});
  });
});
