// When a switch is off, from its table alone.

import { describe, expect, it } from 'vitest';
import { signedMirrorDemo, withColumns } from '../demo';
import { generateEkvDevice } from '../demo/ekv';
import { lookup } from '../lookup';
import { columnOf } from '../read';
import type { DeviceTable } from '../types';
import { isOffAt, mostLeakage, offFrom, type SwitchAt } from './off';

/** A device whose threshold is `shift` higher than usual, with its lowest gate voltage at `from`. */
const device = (from: number, shift = 0): DeviceTable =>
  generateEkvDevice({
    ...{ lengths: [1.8e-7, 1e-6], vtShift: shift },
    vgs: { min: from, max: 1.8, step: 0.02 },
    vds: { min: 0, max: 1.8, step: 0.1 },
    vsb: { min: 0, max: 1, step: 0.1 },
  });
const usual = device(0);
const at = (table: DeviceTable, over: Partial<SwitchAt> = {}): SwitchAt => ({
  ...{ table, region: 'triode', W: 1e-6, L: 1.8e-7, vsb: 0 },
  ...over,
});
const read = (table: DeviceTable, vgs: number, vds = 0, vsb = 0) =>
  lookup(table, { l: 1.8e-7, vds, vsb, vgs }, ['gds', 'id']).values;

describe('a switch', () => {
  it('is off where its on-resistance is above 10,000 times its least one', () => {
    const least = read(usual, 1.8).gds;
    for (let vgs = 0; vgs < 1.8; vgs += 0.013)
      expect(isOffAt(at(usual), vgs)).toBe(least / read(usual, vgs).gds > 1e4);
    expect(isOffAt(at(usual), 0)).toBe(true);
    expect(isOffAt(at(usual), 0.3)).toBe(false);
  });

  it('is off at the same voltages whatever its width is', () => {
    for (const vgs of [0, 0.1, 0.2])
      expect(isOffAt(at(usual, { W: 1e-3 }), vgs)).toBe(isOffAt(at(usual), vgs));
  });

  it('is off from a higher gate voltage where its body lowers its current', () => {
    const highest = (vsb: number): number =>
      Math.max(
        ...Array.from({ length: 180 }, (_, i) => i / 100).filter((vgs) =>
          isOffAt(at(usual, { vsb }), vgs),
        ),
      );
    expect(highest(1)).toBeGreaterThan(highest(0));
  });

  it('is off alike in a p-channel table, which writes its voltages below zero', () => {
    const p = signedMirrorDemo(usual);
    for (const vgs of [-0.3, 0, 0.1, 0.2, 0.3, 1])
      expect(isOffAt(at(p), -vgs)).toBe(isOffAt(at(usual), vgs));
  });

  it('can be off below the first stored gate voltage at which it conducts', () => {
    const from = offFrom(at(usual))!;
    expect(isOffAt(at(usual), from)).toBe(false);
    expect(isOffAt(at(usual), from - 0.02)).toBe(true);
    expect(offFrom(at(signedMirrorDemo(usual)))).toBe(-from);
  });

  it('is off past the end of its table where half the last slope takes it that far', () => {
    // At the end of this table, the switch still conducts a little too well.
    const late = device(0.3);
    const [end, next] = [0.3, 0.32].map((vgs) => read(late, vgs).gds);
    const ratio = read(late, 1.8).gds / end;
    expect(ratio).toBeLessThan(1e4);
    const from = 0.3 - (0.02 * Math.log(1e4 / ratio)) / (0.5 * Math.log(next / end));
    expect(offFrom(at(late))).toBeCloseTo(from, 9);
    expect(isOffAt(at(late), from + 0.001)).toBe(false);
    expect(isOffAt(at(late), from - 0.001)).toBe(true);
  });

  it('is not shown to be off past a table that ends at a leakage current', () => {
    // V_GS does not move this current, so nothing says that it falls further.
    const [id, gds, vds] = ['id', 'gds', 'vds'].map((name) => columnOf(usual.grid, name)!);
    const leaky = withColumns(usual, {
      id: id.map((x, i) => x + 1e-6 * vds[i]),
      gds: gds.map((x) => x + 1e-6),
    });
    expect(offFrom(at(leaky))).toBeUndefined();
    expect(isOffAt(at(leaky), -10)).toBe(false);
  });
});

describe('a transistor that states no region', () => {
  it('is never off inside its table', () => {
    for (const vgs of [0, 0.2])
      expect(isOffAt(at(device(0, 0.3), { region: 'none' }), vgs)).toBe(false);
  });

  it('is off below it, where the end of the table has at least 1 GΩ and at most 1 pA', () => {
    const none = { region: 'none' } as const;
    expect(offFrom(at(device(0, 0.3), none))).toBe(0);
    expect(isOffAt(at(device(0, 0.3), none), -0.01)).toBe(true);
    // A very wide one still conducts more than that.
    expect(offFrom(at(device(0, 0.3), { ...none, W: 1 }))).toBeUndefined();
    expect(offFrom(at(usual, none))).toBeUndefined();
  });
});

describe('the leakage of a switch below its table', () => {
  it('starts at the current of the table and falls at half its last slope', () => {
    const times = 1e-6 / usual.meta.W!;
    const [end, next] = [0, 0.02].map((vgs) => read(usual, vgs, 0.5).id);
    expect(mostLeakage(at(usual), 0, 0.5) / (times * end)).toBeCloseTo(1, 9);
    const fall = Math.sqrt(read(usual, 0.02).gds / read(usual, 0).gds);
    expect(end / next).toBeLessThan(1 / fall);
    expect(mostLeakage(at(usual), 0, 0.5) / mostLeakage(at(usual), -0.02, 0.5)).toBeCloseTo(
      fall,
      9,
    );
    expect(mostLeakage(at(usual), 0, 0.5) / mostLeakage(at(usual), -0.2, 0.5)).toBeCloseTo(
      fall ** 10,
      6,
    );
  });

  it('is zero without a voltage across the switch, and larger in a wider one', () => {
    expect(mostLeakage(at(usual), -0.1, 0)).toBe(0);
    const [narrow, wide] = [1e-6, 1e-5].map((W) => mostLeakage(at(usual, { W }), -0.1, 0.5));
    expect(wide / narrow).toBeCloseTo(10, 9);
  });
});
