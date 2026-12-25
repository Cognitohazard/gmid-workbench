// Tier 5 goldens: the spec-translation application sheets. These sheets are mostly
// pure algebra over their params (settling counts, kT/C floors, loop-gain budgets),
// with one embedded or bound device where a real transistor is sized. Every number
// below is hand-derived from the same closed form the sheet author wrote (spec equations)
// or from the demo model's exact relations (device equations) — never by re-running the
// engine. The generic contract in library.test.ts already runs these sheets through
// validation + demo evaluation; here we pin the physics.
//
// Demo model relations used: a given (gm, gm/ID) or (id, gm/ID) pair is EXACT, so
// id = gm/(gm/ID), gm = id·(gm/ID), and gm_id, id, gm, W are reported to 1e-9. The
// DERIVED layer (vstar, ro, av0, vnth_m) is re-evaluated from the interpolated
// operating point the sizer landed on, so those match only to interpolation order
// (~1e-3), exactly like the exemplar goldens. gds/id = 1/(VA + vds) with VA = 5e6·L,
// so the intrinsic gain gm·ro = (gm/ID)·(VA + vds); the gamma-model thermal density is
// vnth_m = sqrt(4kTγ·(gm + gmb))/gm with γ = GAMMA_DEFAULT and gmb = BODY_FACTOR·gm.

import { describe, it, expect } from 'vitest';
import { GAMMA_DEFAULT, PHYS, UT } from '../constants';
import { runSheet, withParams } from './index';
import type { SheetDoc, SheetResult } from './types';
import {
  table,
  relErr,
  VA_PER_L,
  BODY_FACTOR,
  vnthM,
  VGS_GMID10_L05,
  cggOf,
  vthDemo,
  sheet as libSheet,
} from './library.fixtures';

const loadSheet = (file: string) => libSheet(`applications/${file}`);

describe('tier5 goldens: SC settling to OTA spec', () => {
  const res = runSheet(loadSheet('sc-settling-to-ota-spec.json'), table);
  // Defaults: T_s 20 ns, eps_s = eps_d = 1e-3, Cs 2 pF, Cf 0.5 pF, CL 1 pF, V_step 0.5 V,
  // t_slew_frac 0.3, input gm/ID 12 at 0.5 µm. The feedback factor is solved:
  //   beta = Cf/(Cf + Cs + Cin), Cin = cgg of the input device = W·L·Cox,
  // and the device is sized for gm = 2π·GBW_req·CL_eff, so Cin = k·gm with k = W·L·Cox/gm, the
  // width per unit gm at gm/ID 12. The demo reads that from its table, and the run's own width
  // gives it. Then
  //   gm(beta) = (CL + (1 − beta)·Cf)/(beta·tau_max),  beta = Cf/(Cf + Cs + k·gm(beta)).
  const L = 0.5e-6;
  const N_tau = Math.log(1 / 1e-3);
  const tau_max = 20e-9 / (2 * N_tau);
  const k = cggOf(res.values.in__W, L) / res.values.in__gm;
  const gmOf = (beta: number): number => (1e-12 + (1 - beta) * 0.5e-12) / (beta * tau_max);
  let lo = 0.01;
  let hi = 1;
  const f = (beta: number): number => beta - 0.5e-12 / (0.5e-12 + 2e-12 + k * gmOf(beta));
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid;
    else lo = mid;
  }
  const BETA = (lo + hi) / 2;
  const GBW_req = 1 / (2 * Math.PI * BETA * tau_max);
  const CL_eff = 1e-12 + (1 - BETA) * 0.5e-12;

  it('solves the feedback factor from the capacitors and the input gate capacitance', () => {
    // 0.188 here, below the 0.2 that Cs and Cf alone give, because Cin is 163 fF.
    expect(relErr(res.values.beta, BETA)).toBeLessThan(1e-4);
    expect(res.values.beta).toBeLessThan(0.5e-12 / (0.5e-12 + 2e-12));
    expect(relErr(res.values.in__cgg, cggOf(res.values.in__W, L))).toBeLessThan(1e-9);
  });

  it('translates the settling budget into the OTA requirements', () => {
    expect(relErr(res.values.N_tau, N_tau)).toBeLessThan(1e-9);
    expect(relErr(res.values.GBW_req, GBW_req)).toBeLessThan(1e-4);
    expect(relErr(res.values.A_req, 1 / (BETA * 1e-3))).toBeLessThan(1e-4);
    expect(relErr(res.values.CL_eff, CL_eff)).toBeLessThan(1e-4);
    expect(relErr(res.values.SR_req, 0.5 / ((0.3 * 20e-9) / 2))).toBeLessThan(1e-9);
  });

  it('sizes the input device so gm meets GBW_req into the effective load', () => {
    expect(res.warnings.filter((w) => w.severity === 'error')).toEqual([]);
    expect(
      relErr(res.values.in__gm, 2 * Math.PI * res.values.GBW_req * res.values.CL_eff),
    ).toBeLessThan(1e-9);
    expect(relErr(res.values.in__gm_id, 12)).toBeLessThan(1e-9);
  });
});

describe('tier5 goldens: Track & hold budget', () => {
  const res = runSheet(loadSheet('track-and-hold-budget.json'), table);
  // Defaults: vn target 70 uV, C_s 1 pF, VDD 1.2 V, V_in 0.1 V, W_sw 5 um, eps_settle 1e-3.

  it('sets the kT/C sampling floor from the noise target', () => {
    expect(relErr(res.values.C_s_min, (PHYS.k * PHYS.T) / 70e-6 ** 2)).toBeLessThan(1e-9);
    expect(relErr(res.values.N_tau_req, Math.log(1 / 1e-3))).toBeLessThan(1e-9);
  });

  it('reads the switch at its width and at the gate drive that the supply leaves', () => {
    expect(res.sizing?.ok).toBe(true);
    expect(relErr(res.values.W, 5e-6)).toBeLessThan(1e-9);
    expect(res.values.vgs).toBeCloseTo(1.2 - 0.1, 9);
  });

  it('charge injection is half the channel charge cgg*(vgs - vth) dumped onto C_s', () => {
    // The overdrive is vgs - vth, read from the sized switch, not V* = 2/(gm/ID): in triode the
    // two part ways (on sky130 tt at these defaults V* reads about 1.9x the overdrive). cgg is
    // W*L*Cox exactly. The input takes 0.1 V from the gate drive, and the body is 0.1 V below it.
    const L = 0.18e-6;
    const vov = 1.2 - 0.1 - (vthDemo(L) + BODY_FACTOR * 0.1);
    expect(relErr(res.values.dV_qinj, (cggOf(5e-6, L) * vov) / (2 * 1e-12))).toBeLessThan(1e-3);
  });

  it('reads the same charge-injection step as the sampling-switch sheet for the same switch', () => {
    const sw = runSheet(
      withParams(libSheet('stages/sampling-switch.json'), { W_sw: 5e-6, VDD: 1.2, V_in: 0.1 }),
      table,
    );
    expect(relErr(sw.values.dv_inj, res.values.dV_qinj)).toBeLessThan(1e-12);
  });
});

describe('tier5 goldens: Gm-C filter pole', () => {
  const res = runSheet(loadSheet('gm-c-filter-pole.json'), table);
  // Defaults: f_c 10 MHz into C_int 2 pF with a 1.2 over-design factor, gm/ID 12,
  // fco_est 8 MHz, band 1 Hz .. 10 MHz. With the corner that close to the band edge the
  // 1/f tail dominates the integral: it contributes fco*ln(f_hi/f_lo) = 1.29e8 against the
  // thermal band's 1e7, so vn_int is about 3.6x what a 50 kHz corner would predict.
  const gm = 2 * Math.PI * 1e7 * 2e-12 * 1.2;
  const vnth_m = vnthM(gm);
  const vn_int = Math.sqrt(vnth_m ** 2 * (1e7 - 1 + 8e6 * Math.log(1e7 / 1)));

  it('pins gm from the cutoff spec and V* from the inversion choice', () => {
    expect(res.sizing?.ok).toBe(true);
    expect(relErr(res.values.gm, gm)).toBeLessThan(1e-9);
    expect(relErr(res.values.gm_id, 12)).toBeLessThan(1e-9);
  });

  it('integrates the thermal floor plus the 1/f tail over the band', () => {
    expect(relErr(res.values.vn_dens, vnth_m)).toBeLessThan(1e-3);
    expect(relErr(res.values.vn_int, vn_int)).toBeLessThan(1e-3);
  });

  it('deliberately misses its own noise target at the honest flicker corner', () => {
    // The megahertz corner puts the integrated noise about 2.5x past vn_target, and the
    // sheet keeps the tight target ON PURPOSE: the red advisory is the 1/f tail made
    // visible, the same teaching stance as the inverter's consistency advisory checks. The check
    // is an advisory check, so feasibility is untouched — this locks both halves of that
    // statement so neither edit can be silently "fixed" away.
    const noise = res.checks.find((r) => r.id === 'noise-spec');
    expect(noise?.kind).toBe('advisory');
    expect(noise?.status).toBe('fail');
    expect(res.verdict?.verdict).toBe('feasible');
  });
});

describe('tier5 goldens: LDO (pass device + error amp)', () => {
  const res = runSheet(loadSheet('ldo-pass-device-error-amp.json'), table);
  // Defaults: I_load_max 5 mA at gm/ID 10, L 0.5 um, V_dropout 0.2 V, A_ea 1000.
  const gm_pass = 5e-3 * 10;
  const A_loop = 1000 * 10 * (VA_PER_L * 0.5e-6 + 0.2);

  it('sizes the pass device at max load with the dropout as its vds', () => {
    expect(res.sizing?.ok).toBe(true);
    expect(res.sizing?.bias?.vds).toBe(0.2);
    expect(relErr(res.values.gm_pass, gm_pass)).toBeLessThan(1e-9);
    expect(relErr(res.values.gm_id, 10)).toBeLessThan(1e-9);
  });

  it('load regulation and DC loop gain follow the demo intrinsic gain', () => {
    expect(relErr(res.values.dVout_dI, 1 / (1000 * gm_pass))).toBeLessThan(1e-9);
    expect(relErr(res.values.A_loop, A_loop)).toBeLessThan(1e-3);
  });
});

describe('tier5 goldens: StrongARM comparator', () => {
  const res = runSheet(loadSheet('strongarm-comparator.json'), table);
  // Defaults: C_int 20 fF, dV_int 0.2 V, I_int 20 uA, gm/ID 12, gm_latch_est 1 mS.

  it('integration time and regeneration constant are pure algebra', () => {
    expect(relErr(res.values.t_int, (2e-14 * 0.2) / 2e-5)).toBeLessThan(1e-9);
    expect(relErr(res.values.tau_reg, 2e-14 / 1e-3)).toBeLessThan(1e-9);
    expect(relErr(res.values.gm_id, 12)).toBeLessThan(1e-9);
  });

  it('integration-phase noise is the kT/C thermal floor, body effect counted', () => {
    // 2kT·γ·(gm + gmb)/gm over C_int, and the demo's gmb is BODY_FACTOR·gm: sqrt(2kTγ·1.2/C).
    // The row reads γ·(gm + gmb)/gm as svth_m·gm/4kT, svth_m re-derived at the point and gm the
    // sizing's honoured one, so the two meet to the interpolation residual (~0.1 % in gm).
    expect(
      relErr(
        res.values.sigma_n,
        Math.sqrt((2 * PHYS.k * PHYS.T * GAMMA_DEFAULT * (1 + BODY_FACTOR)) / 2e-14),
      ),
    ).toBeLessThan(1e-3);
    const { svth_m, gm } = res.values;
    expect(relErr(res.values.sigma_n, Math.sqrt((svth_m * gm) / (2 * 2e-14)))).toBeLessThan(1e-12);
  });
});

describe('tier5 goldens: Preamp + latch comparator', () => {
  const res = runSheet(loadSheet('preamp-latch-comparator.json'), table);
  // Defaults: I_pre 60 uA at gm/ID 19.5, L 0.7 um, R_L 22 kohm, C_p 50 fF, VDD 1.8 V. The outputs
  // sit one resistor drop below the supply, at 0.48 V, and the pair has what is left above its tail.
  const gm = 6e-5 * 19.5;
  const ro = (VA_PER_L * 0.7e-6 + (1.8 - 6e-5 * 2.2e4) - res.values.V_tail) / 6e-5;
  const Rout = 1 / (1 / 2.2e4 + 1 / ro);

  it('sizes the preamp and reports gm and gm/ID exactly', () => {
    expect(res.sizing?.ok).toBe(true);
    expect(relErr(res.values.gm, gm)).toBeLessThan(1e-9);
    expect(relErr(res.values.gm_id, 19.5)).toBeLessThan(1e-9);
  });

  it('gain and recovery delay both track the same output resistance', () => {
    // 0.7 um lies between two lengths of the test table, so the output resistance is an interpolated one.
    expect(relErr(res.values.A_pre, gm * Rout)).toBeLessThan(2e-3);
    expect(relErr(res.values.tau_pre, Rout * 5e-14)).toBeLessThan(2e-3);
  });
});

// Each sheet states the region that its figures assume: saturation for the transconductor, the pass
// device, the preamplifier and the comparator and amplifier input devices, triode for the sampling
// switch. The engine holds each to it with a physical check of its own, `region`, comparing the
// drain-source voltage of the device against its saturation voltage.
describe('tier5: the regions the application devices declare', () => {
  /** The region each device of a sheet declares, keyed by block name ('' for the sheet's own). */
  const declared = (doc: SheetDoc): Record<string, string> => {
    const out: Record<string, string> = {};
    if (doc.givens?.region) out[''] = doc.givens.region;
    for (const b of doc.blocks ?? []) if (b.doc?.givens?.region) out[b.name] = b.doc.givens.region;
    return out;
  };
  const regionOf = (r: SheetResult, device: string) =>
    (device ? r.blocks!.find((u) => u.name === device)!.checks : r.checks).find(
      (c) => c.id === 'region',
    )!;

  // Per sheet: the declaring device, its region, the drain-source voltage it compares, written from
  // the circuit, and the status at the defaults on this table.
  type Values = Record<string, number>;
  const CASES: Record<
    string,
    [string, 'saturation' | 'triode', (v: Values) => number, 'pass' | 'fail']
  > = {
    'gm-c-filter-pole.json': ['', 'saturation', (v) => v.CM_dc - v.V_tail, 'pass'],
    'ldo-pass-device-error-amp.json': ['', 'saturation', (v) => v.V_dropout, 'fail'],
    'preamp-latch-comparator.json': ['', 'saturation', (v) => v.V_out - v.V_tail, 'pass'],
    'sc-settling-to-ota-spec.json': ['in', 'saturation', (v) => v.V_out_dc, 'pass'],
    'strongarm-comparator.json': ['', 'saturation', (v) => v.VDD - v.dV_int - v.V_tail, 'pass'],
    'track-and-hold-budget.json': ['', 'triode', (v) => v.vds_test, 'pass'],
  };

  it.each(Object.keys(CASES))('%s', (file) => {
    const [device, region, vds, status] = CASES[file];
    const doc = loadSheet(file);
    expect(declared(doc)).toEqual({ [device]: region });
    const res = runSheet(doc, table);
    const check = regionOf(res, device);
    expect([check.kind, check.op, check.status]).toEqual([
      'physical',
      region === 'triode' ? '<=' : '>=',
      status,
    ]);
    expect(check.lhsValue).toBeCloseTo(vds(res.values), 9);
  });

  it('the LDO pass device is held in saturation at the dropout voltage, which this table cannot do', () => {
    // The dropout spec is the pass device's drain-source voltage, so the region it declares is the
    // dropout requirement itself: 0.2 V against its saturation voltage, 2·UT plus the overdrive of
    // gm/ID 10 in the demo model, 0.235 V. On this table that fails, so the sheet is infeasible at
    // its defaults here; a quarter volt of dropout clears it.
    const res = runSheet(loadSheet('ldo-pass-device-error-amp.json'), table);
    const check = res.checks.find((c) => c.id === 'region')!;
    const vdsat = 2 * UT + (VGS_GMID10_L05 - (0.4 + 0.02 * Math.log(0.5 / 0.18 + 1)));
    expect(relErr(check.rhsValue, vdsat)).toBeLessThan(1e-3);
    expect(check.status).toBe('fail');
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(res.checks.map((c) => c.id)).not.toContain('dropout');
    const wider = runSheet(
      withParams(loadSheet('ldo-pass-device-error-amp.json'), { V_dropout: 0.25 }),
      table,
    );
    expect(wider.checks.find((c) => c.id === 'region')!.status).toBe('pass');
  });

  it('the track-and-hold switch is held in triode, where its on-resistance figure applies', () => {
    // Ron = vds_test/id is a triode figure; past the saturation voltage, 0.84 V at this gate drive,
    // the device no longer behaves as a resistor and the sheet fails.
    const doc = loadSheet('track-and-hold-budget.json');
    const res = runSheet(withParams(doc, { vds_test: 0.9 }), table);
    expect(res.checks.find((c) => c.id === 'region')!.status).toBe('fail');
    expect(res.verdict?.verdict).toBe('non-compliant');
  });
});
