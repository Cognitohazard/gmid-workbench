// A sized design at another condition and at a range end, compared with numbers calculated by hand from
// the closed forms of the demo model: the threshold rises by BODY_FACTOR for each volt from source to body,
// and the current is proportional to 1 + V_DS/VA. None of these numbers comes from another calculation of a
// sheet.

import { describe, expect, it } from 'vitest';
import { groupDevices } from '../../corners';
import { shiftedThreshold } from '../../corners/conditions.fixtures';
import { runTrials } from '../../corners/trial.fixtures';
import { BODY_FACTOR, generateDemoDevice } from '../../demo';
import { sizeDevice } from '../../device';
import { fixTable } from '../../series';
import type { DeviceTable } from '../../types';
import { gdsOf, relErr } from '../library.math';
import { runTrial } from '../trial.fixtures';
import type { SheetBlockReport, SizingReport } from '../types';
import { wired } from './circuits.fixtures';
import { linesOfFile } from './file.fixtures';
import type { FileSheet } from './form';

const dev = generateDemoDevice({
  vds: { min: 0, max: 1.2, step: 0.05 },
  vsb: { min: 0, max: 0.4, step: 0.05 },
});
const L = 5e-7;
const I = 2e-5;

/** The transistor type `type` at a typical condition, and at one where its threshold is `dv` higher. */
const moved = (type: 'n' | 'p', dv: number) =>
  groupDevices(
    [0, dv].map((shift, i) => ({
      ...shiftedThreshold(dev, shift),
      meta: { ...dev.meta, polarity: { device: type, signedInput: false } },
      id: { device: type, condition: { corner: ['tt', 'ss'][i], temp: 27 } },
    })),
  )[0];

/** The result of a file at the typical condition, and of its sized design where the thresholds moved. */
function atBoth(file: FileSheet, dn: number, dp: number) {
  const [n, p] = [moved('n', dn), moved('p', dp)];
  const deviceOf = Object.assign((name: string) => (name === 'p' ? p : n), {
    byPolarity: (type: 'n' | 'p') => [type],
    nameOf: (name: string) => name,
  });
  const [typical, slow] = n.keys;
  const all = runTrials(linesOfFile(file), n, [typical, slow], deviceOf, undefined, typical);
  return [typical, slow].map((key) => all.find((r) => r.key === key)!.result!);
}

const sizeOf = (at: { blocks?: readonly SheetBlockReport[] }, name: string): SizingReport =>
  at.blocks!.find((b) => b.name === name)!.sizing!;
/** The current that a table gives for a width and three voltages, read with no sheet in between. */
const currentAt = (t: DeviceTable, W: number, vgs: number, vds: number, vsb = 0): number =>
  sizeDevice({ table: fixTable(t, { vds, vsb }), L, W, vgs }).id;

describe('a CMOS inverter where the thresholds of its two transistors moved', () => {
  // The gate-source voltage at gm/ID = 12 and L = 0.5 µm. The supply is twice that and the output is at half
  // the supply, so both transistors have the same voltages and the same width. With thresholds that are DN
  // and DP higher, the currents balance where V(in) - DN = VDD - V(in) - DP.
  const V0 = 0.567023;
  const VDD = 2 * V0;
  const [DN, DP] = [0.04, 0.01];
  const inverter = {
    formatVersion: 3,
    title: 'inverter',
    ports: ['vdd', 'in', 'out'],
    imposed: { vdd: VDD, in: 'find' },
    required: { 'V(out)': V0 },
    feedback: { out: 'in' },
    transistors: [
      { ...wired('Mn', 'n', 'out in gnd gnd'), L, gm_id: 12, id: I },
      { ...wired('Mp', 'p', 'out in vdd vdd'), L },
    ],
  } as FileSheet;

  it('has the input voltage at which the currents balance', () => {
    const [typical, slow] = atBoth(inverter, DN, DP);
    expect([typical, slow].map((r) => r.verdict?.verdict)).toEqual(['feasible', 'compliant']);
    const [n, p] = ['Mn', 'Mp'].map((name) => sizeOf(slow, name));
    expect(relErr(sizeOf(typical, 'Mp').W, sizeOf(typical, 'Mn').W)).toBeLessThan(2e-3);
    expect([n.W, p.W]).toEqual(['Mn', 'Mp'].map((name) => sizeOf(typical, name).W));

    const V_in = slow.values['V(in)'];
    expect(V_in).toBeCloseTo((VDD + DN - DP) / 2, 4);
    expect(n.vgs + p.vgs).toBeCloseTo(VDD, 9);
    expect(slow.values['V(out)']).toBeCloseTo(V0, 9);
    // The overdrive is 25 mV lower, so the current is lower. Each table gives it directly too.
    expect(n.id).toBeLessThan(0.8 * I);
    expect(relErr(p.id, n.id)).toBeLessThan(1e-5);
    expect(relErr(currentAt(shiftedThreshold(dev, DN), n.W, V_in, V0), n.id)).toBeLessThan(1e-5);
    expect(relErr(currentAt(shiftedThreshold(dev, DP), p.W, VDD - V_in, V0), n.id)).toBeLessThan(
      1e-5,
    );
  });
});

describe('a transistor with a stated current at a range end', () => {
  /** A transistor with its source at V_s and its drain V_ds above that. One of the two has a range. */
  const swept = (over: Record<string, { min: number; max: number }>): FileSheet =>
    ({
      formatVersion: 3,
      title: 'one transistor',
      params: [
        { name: 'V_s', owner: 'spec', value: 0.4, unit: 'V' },
        { name: 'V_ds', owner: 'spec', value: 0.6, unit: 'V' },
      ].map((p) => (over[p.name] ? { ...p, operatingRange: over[p.name] } : p)),
      ports: ['d', 'g', 's'],
      imposed: { d: 'V_s + V_ds', g: 'find', s: 'V_s' },
      transistors: [{ ...wired('M1', 'n', 'd g s gnd'), L, gm_id: 10, id: I }],
    }) as FileSheet;
  /** The design, and the end of its range that is not the design point. */
  const run = (file: FileSheet, end: string) => {
    const r = runTrial(linesOfFile(file), dev);
    expect(r.verdict?.verdict).toBe('feasible');
    const at = r.rangeEnds!.find((e) => e.name === end)!;
    return { base: sizeOf(r, 'M1'), end: sizeOf(at, 'M1'), of: at.blocks![0].provides };
  };

  it('needs a lower gate-source voltage by the body effect alone', () => {
    const { base, end } = run(swept({ V_s: { min: 0, max: 0.4 } }), 'V_s=lo');
    expect([end.W, end.L, end.id]).toEqual([base.W, base.L, base.id]);
    expect(end.vgs - base.vgs).toBeCloseTo(-BODY_FACTOR * 0.4, 9);
  });

  it('has a higher gm/ID and the gds of its new drain voltage, and not another width', () => {
    // From 0.6 V to 1 V the factor 1 + V_DS/VA rises from 1.24 to 1.4, so the inversion level falls by
    // 1.24/1.4. The formula of the model then gives gm/ID = 10.5016. A transistor sized again would have 10.
    const { base, end, of } = run(swept({ V_ds: { min: 0.6, max: 1 } }), 'V_ds=hi');
    expect([end.W, end.id]).toEqual([base.W, base.id]);
    expect(end.vgs).toBeLessThan(base.vgs);
    expect(relErr(of.gm_id, 10.5016)).toBeLessThan(1e-3);
    expect(relErr(of.gds, gdsOf(I, L, 1))).toBeLessThan(1e-9);
  });

  it('keeps its size and its bias where nothing moves, and its gm within 0.2 %', () => {
    // At the design point, gm is the stated gm/ID times the current. At a range end, the table gives gm
    // at the fixed width. The difference is the error of the table between its stored points.
    // The length is written with the drain voltage, and it stays at the length of the design.
    const file = swept({ V_ds: { min: 0.6, max: 1 } });
    Object.assign(file.transistors![0], { L: '5e-7*V_ds/0.6' });
    const { base, end, of } = run(file, 'V_ds=lo');
    expect([end.W, end.L, end.id, end.vgs]).toEqual([base.W, base.L, base.id, base.vgs]);
    const drift = 1 - (of.gm as number) / (10 * I);
    expect(drift).not.toBe(0);
    expect(Math.abs(drift)).toBeLessThan(2e-3);
    const far = run(file, 'V_ds=hi');
    expect([far.end.W, far.end.L]).toEqual([far.base.W, far.base.L]);
  });
});

describe('a source node below a gate with a stated voltage', () => {
  it('falls by the shift of the threshold, less what the body effect gives back', () => {
    const DN = 0.04;
    const follower = {
      formatVersion: 3,
      title: 'source follower',
      ports: ['d', 'g'],
      imposed: { d: 1, g: 0.9 },
      transistors: [{ ...wired('M1', 'n', 'd g x gnd'), L, W: 2e-6 }],
      elements: [{ name: 'I1', kind: 'I', between: ['x', 'gnd'], value: I }],
    } as FileSheet;
    const [typical, slow] = atBoth(follower, DN, 0);
    const [was, is] = [typical, slow].map((r) => r.values['V(x)']);
    // The drain-source voltage rises as the node falls, which moves the node by less than 1 mV more.
    expect(Math.abs(is - was + DN / (1 + BODY_FACTOR))).toBeLessThan(1e-3);
    expect(
      relErr(currentAt(shiftedThreshold(dev, DN), 2e-6, 0.9 - is, 1 - is, is), I),
    ).toBeLessThan(1e-4);
  });
});
