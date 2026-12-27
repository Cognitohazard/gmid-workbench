// What a run keeps beside its verdict for a reader: the full operating point of each sized
// transistor (with its derivation in the run that asks for it) and the current that the source
// holding each imposed wire delivers.
import { describe, it, expect } from 'vitest';
import { groupDevices, runConditions } from '../corners';
import { SOLVE_TOL_REL, withParams } from './index';
import { runTrial as runSheet } from './trial.fixtures';
import { loadLibrary, table, transistorAt, withNumbers } from './library.fixtures';
import { devicesIn, type TransistorReport, type TreeReports } from './types';

const fiveT = loadLibrary().find((s) => s.file === 'otas/five-transistor-ota.json')!.doc;

/** Each transistor of a result by its path, in the order of the circuit. */
const each = (at: TreeReports): (TransistorReport & { path: string })[] =>
  devicesIn(at, (t, path) => [{ ...t, path }]);

describe('the operating point of each transistor', () => {
  it('is in its values, with the current and the gate voltage that it is sized at', () => {
    const transistors = each(runSheet(fiveT, table));
    // The bias reference is a block with one transistor in it.
    expect(transistors.map((t) => t.path)).toEqual(['tail', 'in', 'ldr', 'inr', 'ld', 'bias.ref']);
    for (const { path, sizing, values: pt } of transistors) {
      expect(sizing?.ok, path).toBe(true);
      // The small-signal quantities and the derived figures are there with them.
      for (const k of ['id', 'vgs', 'gm', 'gds', 'gmb', 'cgg', 'vdsat', 'gm_id', 'ft', 'ro'])
        expect(Number.isFinite(pt[k]), `${path}.${k}`).toBe(true);
      expect(pt.gm_id).toBeCloseTo(pt.gm / pt.id, 9);
    }
  });

  it('is the same in a run that asks for its derivation, which only adds that', () => {
    const plain = runSheet(fiveT, table);
    const asked = runSheet(fiveT, table, undefined, { operatingPoint: true });
    expect(each(plain).some((t) => t.calculated)).toBe(false);
    expect(each(asked).every((t) => t.calculated)).toBe(true);
    const strip = (r: typeof plain) =>
      JSON.stringify(r, (k, v) => (k === 'calculated' ? undefined : v));
    expect(strip(asked)).toBe(strip(plain));
  });

  it('is kept by a transistor that sized and by none that reads a value the solve did not find', () => {
    // Asked for a common mode the pair cannot pass, the tail voltage is not found: every transistor
    // that reads it is not sized and has no operating point. The bias reference reads nothing that
    // failed, and keeps both.
    const res = runSheet(withParams(fiveT, { CM_dc: 1.75 }), table);
    expect(res.solve?.kind).not.toBe('settled');
    expect(res.withheld?.['V(tail)']).toBe('V(tail)');
    for (const { path, sizing, values } of each(res)) {
      expect(sizing?.ok ?? false, path).toBe(path === 'bias.ref');
      expect('gm' in values, path).toBe(path === 'bias.ref');
    }
  });

  it('is not kept by a transistor read beyond its table', () => {
    // At gm/ID 12 the inverter's input sits where its PMOS is asked for a gate voltage past the
    // table: the PMOS is refused, with the read recorded, and has no operating point. The NMOS sized.
    const doc = loadLibrary().find((s) => s.file === 'stages/cmos-inverter-amp.json')!.doc;
    const res = runSheet(withNumbers(doc, { 'n.gm_id': 12 }), table);
    const at = (name: string) => transistorAt(res, name);
    expect(at('p').sizing?.ok).toBe(false);
    expect(at('p').sizing?.outside?.[0]?.quantity).toBe('vgs');
    expect(at('p').values).not.toHaveProperty('gm');
    expect(at('n').sizing?.ok).toBe(true);
  });

  it('has its derivation at the condition where the design is sized, and not in a corner check', () => {
    const tt = { ...table, id: { device: table.id.device, condition: { corner: 'tt', temp: 27 } } };
    const ss = { ...table, id: { device: table.id.device, condition: { corner: 'ss', temp: 27 } } };
    const [device] = groupDevices([tt, ss]);
    const at = { corner: 'tt', temp: 27 };
    const runs = runConditions(
      fiveT,
      device,
      [at, { corner: 'ss', temp: 27 }],
      () => undefined,
      at,
      {
        operatingPoint: true,
      },
    );
    const [sized, held] = runs;
    expect(sized.design).toBe('sized');
    expect(held.design).toBe('checked');
    expect(each(sized.result!).every((t) => t.calculated)).toBe(true);
    expect(each(held.result!).some((t) => t.calculated)).toBe(false);
    expect(each(held.result!).every((t) => Number.isFinite(t.values.gm))).toBe(true);
  });
});

describe('the current delivered at each imposed node', () => {
  it('is what the source that imposes it delivers, at an imposed node every current leaves or enters', () => {
    const res = runSheet(fiveT, table);
    const balance = res.nodes?.balance ?? [];
    const at = (w: string) => balance.find((b) => b.wire === w)!;
    // The current drawn from vdd returns through ground.
    expect(at('vdd').delivered).toBeGreaterThan(0);
    expect(at('gnd').delivered).toBeLessThan(0);
    for (const b of balance) {
      const mixed = b.branches.some((x) => x.current > 0) && b.branches.some((x) => x.current < 0);
      if (b.delivered !== undefined) {
        expect(b.imposed && !mixed, b.wire).toBe(true);
        expect(b.delivered).toBe(-b.residual);
      } else expect(b.imposed && !mixed, b.wire).toBe(false);
    }
    // What vdd delivers is the tail current through the pair and the bias reference's current.
    const id = (path: string) => transistorAt(res, path).values.id;
    expect(at('vdd').delivered!).toBeCloseTo(id('tail') + id('bias.ref'), 12);
  });

  it('sums to the currents that the search leaves at the other nodes, which are within its tolerance', () => {
    // The gain-boosted cascode holds vdd, ground and the output of its booster, so each current that
    // the sources deliver returns through one of them.
    const doc = loadLibrary().find((s) => s.file === 'otas/gain-boosted-cascode-ota.json')!.doc;
    const balance = runSheet(doc, table).nodes?.balance ?? [];
    const delivered = balance.filter((b) => b.delivered !== undefined);
    expect(delivered.map((b) => b.wire).sort()).toEqual(['bo', 'gnd', 'vdd']);
    const most = Math.max(...delivered.map((b) => Math.abs(b.delivered!)));
    const found = balance.filter((b) => b.delivered === undefined);
    for (const b of found) expect(Math.abs(b.residual), b.wire).toBeLessThan(SOLVE_TOL_REL * most);
    const sum = (of: number[]) => of.reduce((t, v) => t + v, 0);
    // Up to rounding.
    expect(
      Math.abs(sum(delivered.map((b) => b.delivered!)) - sum(found.map((b) => b.residual))),
    ).toBeLessThan(1e-12 * most);
  });
});
