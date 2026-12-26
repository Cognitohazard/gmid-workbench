// What a run keeps beside its verdict for a reader: each sized device's full operating point
// (kept only by the run that asks for it) and the current the source holding each imposed wire
// delivers.
import { describe, it, expect } from 'vitest';
import { groupDevices, runConditions } from '../corners';
import { operatingPointOf, SOLVE_TOL_REL, withParams } from './index';
import { runTrial as runSheet } from './trial.fixtures';
import { wholeOlder } from './file/older.fixtures';
import { loadLibrary, partOf, table, withNumbers } from './library.fixtures';
import type { SheetResult } from './types';

const fiveT = loadLibrary().find((s) => s.file === 'otas/five-transistor-ota.json')!.doc;

describe('the operating point of each device', () => {
  it('is kept on every sized block of a run that asks for it, and agrees with its sizing', () => {
    const res = runSheet(fiveT, table, undefined, undefined, { operatingPoint: true });
    const blocks = res.blocks ?? [];
    expect(blocks.map((b) => b.name)).toEqual(['bias', 'tail', 'in', 'ldr', 'inr', 'ld']);
    // The bias reference is a block with one transistor in it.
    const transistors = blocks.flatMap((b) => (b.blocks?.length ? b.blocks : [b]));
    expect(transistors.length).toBe(6);
    for (const b of transistors) {
      expect(b.sizing?.ok, b.name).toBe(true);
      const pt = b.point!;
      expect(pt.id).toBeCloseTo(b.sizing!.id, 15);
      expect(pt.vgs).toBeCloseTo(b.sizing!.vgs, 12);
      // The small-signal quantities and the derived figures are there with them.
      for (const k of ['gm', 'gds', 'gmb', 'cgg', 'vdsat', 'gm_id', 'ft', 'ro'])
        expect(Number.isFinite(pt[k]), `${b.name}.${k}`).toBe(true);
      expect(pt.gm_id).toBeCloseTo(pt.gm / pt.id, 9);
    }
  });

  it('is not kept by a run that does not ask, and asking moves no other number', () => {
    const plain = runSheet(fiveT, table);
    const asked = runSheet(fiveT, table, undefined, undefined, { operatingPoint: true });
    expect((plain.blocks ?? []).some((b) => b.point !== undefined)).toBe(false);
    const strip = (r: typeof plain) => JSON.stringify(r, (k, v) => (k === 'point' ? undefined : v));
    expect(strip(asked)).toBe(strip(plain));
  });

  it('is read for the older sheet’s own device from its values, by the same definition', () => {
    const own = wholeOlder('stages/source-follower');
    const res = runSheet(own, table);
    expect(res.sizing?.ok).toBe(true);
    const pt = operatingPointOf(res.values, res.sizing!);
    expect(pt.id).toBeCloseTo(res.sizing!.id, 15);
    expect(Object.keys(pt)).not.toContain('ceiling');
  });

  it('is kept by a device that sized and by none that reads a value the solve did not find', () => {
    // Asked for a common mode the pair cannot pass, the tail voltage is not found: every device
    // whose givens read it is not sized and has no point. The bias reference reads nothing that
    // failed, and keeps both.
    const res = runSheet(withParams(fiveT, { CM_dc: 1.75 }), table, undefined, undefined, {
      operatingPoint: true,
    });
    expect(res.solve?.kind).not.toBe('settled');
    expect(res.withheld?.['V(tail)']).toBe('V(tail)');
    for (const b of res.blocks ?? []) {
      if (b.name === 'bias') {
        const [ref] = b.blocks!;
        expect(ref.sizing?.ok).toBe(true);
        expect(ref.point?.id).toBeCloseTo(ref.sizing!.id, 15);
      } else {
        expect(b.sizing?.ok, b.name).not.toBe(true);
        expect(b.point, b.name).toBeUndefined();
      }
    }
  });

  it('is not kept by a device read beyond its table', () => {
    // At gm/ID 12 the inverter's input sits where its PMOS is asked for a gate voltage past the
    // table: the PMOS is refused, with the read recorded, and has no point. The NMOS sized.
    const doc = loadLibrary().find((s) => s.file === 'stages/cmos-inverter-amp.json')!.doc;
    const res = runSheet(withNumbers(doc, { 'n.gm_id': 12 }), table, undefined, undefined, {
      operatingPoint: true,
    });
    const at = (name: string) => res.blocks!.find((b) => b.name === name)!;
    expect(at('p').sizing?.ok).toBe(false);
    expect(at('p').sizing?.outside?.[0]?.quantity).toBe('vgs');
    expect(at('p').point).toBeUndefined();
    expect(at('n').sizing?.ok).toBe(true);
  });

  it('is kept by the condition where the design is sized, and not in a corner check', () => {
    const tt = { ...table, id: { device: table.id.device, condition: { corner: 'tt', temp: 27 } } };
    const ss = { ...table, id: { device: table.id.device, condition: { corner: 'ss', temp: 27 } } };
    const [device] = groupDevices([tt, ss]);
    const at = { corner: 'tt', temp: 27 };
    const runs = runConditions(
      fiveT,
      device,
      [at, { corner: 'ss', temp: 27 }],
      () => undefined,
      undefined,
      at,
      {
        operatingPoint: true,
      },
    );
    const [sized, held] = runs;
    expect(sized.design).toBe('sized');
    expect(held.design).toBe('checked');
    const points = (r: SheetResult | undefined) =>
      r!.blocks!.flatMap((b) => (b.blocks?.length ? b.blocks : [b])).map((b) => b.point);
    expect(points(sized.result).every((p) => p !== undefined)).toBe(true);
    expect(points(held.result).some((p) => p !== undefined)).toBe(false);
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
    const id = (path: string) => partOf(res, path).sizing!.id;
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
