// Tier-4 golden tests: multi-stage and buffer sheets under sheets/multistage/.
// Each number here is hand-derived from the synthetic EKV demo model's closed forms
// (never by re-running the engine):
//
//   - Given quantities are EXACT: with gm/ID + ID given the sizer sets gm = gm/ID·ID
//     and reports ID exactly, so gm1, gm2, GBW = gm1/(2π·Cc), z = gm2/Cc, and the slew
//     limits pin to 1e-9.
//   - Output conductance is EXACT in the demo: gds = ID/(VA + vds) with VA = 5e6·L,
//     independent of the found vgs. So a gain built only from gm and gds (Av2, the FVF
//     output resistance) is exact too.
//   - Intrinsic gain av0 = gm/gds is reported from the INTERPOLATED gm (before the sizing
//     overwrites gm), so any gain built on a provided av0 (the SSF/telescopic output
//     resistances) carries the demo grid's ~1e-4 interpolation error — those assert at 1e-2.
//   - vdsat and diode vgs come from the EKV inversion (noted constants), so swing/level
//     equations assert at 1e-2.
//   - gmb = BODY_FACTOR·gm at every point, but like av0 it rides the interpolated gm, so
//     equations built on it assert at interpolation order rather than at 1e-9.
//   - The phase-margin equations are the sheet's own arctan estimate recomputed here from the
//     exact gm values.
//   - A device given another device's gate-source voltage and its width carries that device's
//     current times (VA + vds)/(VA + vds_ref): id and gm both scale with (1 + vds/VA) at fixed
//     vgs and W, and gds = idSat/VA does not move with vds at all. A diode-connected reference
//     has vds_ref equal to its own vgs, read along an interpolated diagonal, and a tail node is
//     solved between two body-bias slices, so goldens built on such a ratio compare its ERROR
//     (the ratio minus one) and hold to about 1e-2 of it.

import { describe, it, expect } from 'vitest';
import { BODY_FACTOR, DRAIN_SHARES, scaleQuantities } from '../demo';
import { ekvTable } from '../demo/ekv.fixtures';
import type { DeviceTable } from '../types';
import { bindingCheck, runSheet } from './index';
import type { LinedSheet } from './lines';
import { withParams, type SheetResult } from './types';
import {
  table,
  relErr,
  VA_PER_L,
  gdsOf,
  gmbOf,
  vnthM,
  sheet as libSheet,
  VGS_GMID8_L05,
  VGS_GMID10_L05,
  VGS_GMID12_L05,
  VGS_GMID14_L05,
  sourceNodeUnder,
  vgsAtBody,
  vgsForCurrentRatio,
  gmIdDemo,
  cggOf,
  cddOf,
  diodeCapOf,
  unityCrossing,
  lagAt,
  par,
  cascodeRout,
  cascodeShare,
  mirrorGain,
  stage2Rout,
  block,
  regionOf,
  hardFailsIn,
  regionsIn,
  seriesTol,
  vdsatDemo,
  vgsAtGmId,
  withNumbers,
} from './library.fixtures';
// Test-only reach across to the condition runs: holding one sized design at a second
// characterization is that module's transition, and the two-stage goldens below ask it of a sheet.
import { groupDevices, runConditions } from '../corners';

/** Load a multistage sheet document by file basename. */
const sheet = (file: string) => libSheet(`multistage/${file}.json`);

/** A check's outcome, by id. */
const statusOf = (r: SheetResult, id: string): string | undefined =>
  r.checks.find((c) => c.id === id)?.status;

// --- Closed forms shared by the two-stage goldens ---
// Every default length is 0.5 µm, so VA = 2.5 V throughout, and all three sheets default to
// I1 20 µA, Cc 3 pF, CL 5 pF, CM_dc 1.0 V, VDD 1.8 V, V_out2 0.9 V. All three set
// their second stage with a mirror output of the bias reference at K2 = 3 times its width
// (stage2Current), the fully differential sheet once per side.
const L05 = 0.5e-6;
const VA05 = VA_PER_L * L05;
const I1 = 20e-6;
const K2 = 3;
const CC = 3e-12;
const C_LOAD = 5e-12;
/** The tail node. It is the pair's source and its body bias, so the pair's gate needs
 *  BODY_FACTOR·V_tail more than vgs(12) and the node is solved to
 *  (CM_dc − vgs(12))/1.2 = (1.0 − 0.567023)/1.2 = 0.360814 V. */
const V_TAIL = sourceNodeUnder(1.0, VGS_GMID12_L05);
/** What the tail device delivers of the current its reference is programmed to. It is the
 *  reference's width on the reference's gate; the reference is diode-connected at vgs(10) and the
 *  tail's drain is the tail node: (2.5 + 0.360814)/(2.5 + 0.610063) = 0.919857. */
const TAIL_RATIO = (VA05 + V_TAIL) / (VA05 + VGS_GMID10_L05);
/** The two levels a mirror-loaded first stage sits at. The mirror node is one diode drop below
 *  the supply, 1.8 − vgs(8) = 1.131958 V; the stage-1 output is the second stage's gate, one
 *  second-stage gate-source voltage below it, 1.8 − vgs(12) = 1.232977 V. */
const V_MIR = 1.8 - VGS_GMID8_L05;
const V_1 = 1.8 - VGS_GMID12_L05;
/** The mirror's output device over its diode device. The output device's drain is the stage-1
 *  output, so it sits vgs(12) below the supply where the diode device sits at its own vgs(8):
 *  (2.5 + 0.567023)/(2.5 + 0.668042) = 0.968113. */
const R_LD = (VA05 + VGS_GMID12_L05) / (VA05 + VGS_GMID8_L05);
/** The current a second-stage load delivers as a mirror output of the bias reference: K2 times
 *  the reference's width on the reference's gate, with its drain at the 0.9 V output. The
 *  reference is diode-connected at `vgsRef`, so it carries I1 at vds = vgsRef, and the load copies
 *  that saturation current density K2 times over at vds = 0.9 V:
 *  K2·I1·(VA + 0.9)/(VA + vgsRef). The second-stage device is handed exactly this current. */
const stage2Current = (vgsRef: number): number => (K2 * I1 * (VA05 + 0.9)) / (VA05 + vgsRef);
/** The poles of a second stage with Cc across it, in Hz. The stage-1 output has the resistance `r1` and
 *  the capacitance `c1` to ground, the output has `r2` and `c2`, and `cf` joins them. The two node
 *  equations give the denominator 1 + a1·s + a2·s². Its poles are far apart, so they are 1/a1 and a1/a2.
 *  The nulling resistor 1/gm2 adds a third pole with c1, Cc and c2 in series. */
const millerPoles = (
  gm2: number,
  [r1, c1]: readonly [number, number],
  [r2, c2]: readonly [number, number],
  cf: number,
) => {
  const a1 = r1 * c1 + r2 * c2 + cf * (r1 + r2 + gm2 * r1 * r2);
  const a2 = r1 * r2 * (c1 * c2 + cf * (c1 + c2));
  const series = 1 / (1 / c1 + 1 / CC + 1 / c2);
  return {
    p1: 1 / (2 * Math.PI * a1),
    p2: a1 / a2 / (2 * Math.PI),
    p3: gm2 / series / (2 * Math.PI),
  };
};
/** The part of a second-stage device's gate capacitance that is between its gate and its drain. */
const cgdOf = (W: number): number => Math.abs(DRAIN_SHARES.cgd) * cggOf(W, L05);
/** The gain-bandwidth of the OTA with cascode compensation, in rad/s: the DC gain times the dominant pole.
 *  The pole's time constant is each capacitor times the resistance across it: C1_est, which is 0.5 pF, on
 *  the stage-1 output resistance `r1`, and CL and Cc on the output resistance. Cc returns through a cascode
 *  that passes the share `kc` of its current, so on `r1` it counts kc·Av2 times. The second stage and its
 *  load carry `i2` at one |vds| of 0.9 V. */
const wcOf = (gm1: number, r1: number, i2: number, kc: number): number => {
  const r2 = stage2Rout(i2, L05, 0.9);
  const av2 = 12 * i2 * r2;
  return (gm1 * r1 * av2) / (r1 * (0.5e-12 + CC * kc * av2) + r2 * (C_LOAD + CC));
};

/** The cascode-compensated OTA's margins from its closed forms, at C1_est 0.5 pF and the shared Cc
 *  and CL: the left-half-plane zero wz = 2·gm_c/Cc, the non-dominant pair wn =
 *  sqrt(gm2·gm_c/(C1·CL)) with Q = Cc·gm2/(wn·C1·(CL + Cc)), the right-half-plane zero wzr =
 *  gm2/C1, the unity crossing wu = wc/sqrt(1 − (wc/wz)²) from the gain-bandwidth wc, and the phase
 *  margin there. The -180° crossing is found here by bisecting that transfer function's own phase (the
 *  dominant pole's 90° spent) between wn and 10·wn, not from the sheet's quadratic, and the loop
 *  gain there is returned as a gain margin in dB. The peak the pair lifts the loop gain to is found
 *  the same way, by bisecting the slope of the transfer function's own magnitude between wn/2 and
 *  2·wn, not from the sheet's closed form; where it is above 1, the loop gain falls through 1 once
 *  more above it, found by bisecting the magnitude itself, and the margin there is returned too. */
const ahujaMargins = (wc: number, gm2: number, gmc: number) => {
  const C1 = 0.5e-12;
  const deg = 180 / Math.PI;
  const wz = (2 * gmc) / CC;
  const wzr = gm2 / C1;
  const wn = Math.sqrt((gm2 * gmc) / (C1 * C_LOAD));
  const Q = (CC * gm2) / (wn * C1 * (C_LOAD + CC));
  const wu = wc / Math.sqrt(1 - (wc / wz) ** 2);
  const pair = Math.atan2(wu / (Q * wn), 1 - (wu / wn) ** 2);
  const pm = 90 + (Math.atan(wu / wz) - Math.atan(wu / wzr) - pair) * deg;
  const phase = (w: number): number =>
    Math.atan(w / wz) - Math.atan(w / wzr) - Math.atan2(w / (Q * wn), 1 - (w / wn) ** 2);
  const magnitude = (w: number): number =>
    ((wc / w) * Math.hypot(1, w / wz) * Math.hypot(1, w / wzr)) /
    Math.hypot(1 - (w / wn) ** 2, w / (Q * wn));
  let [lo, hi] = [wn, 10 * wn]; // phase + 90° falls through -90° in between
  for (let i = 0; i < 200; i++) {
    const mid = Math.sqrt(lo * hi);
    if (phase(mid) > -Math.PI / 2) lo = mid;
    else hi = mid;
  }
  const w180 = Math.sqrt(lo * hi);
  const x = w180 / wn;
  const loop = magnitude(w180);
  // The magnitude rises into the pair and falls past it.
  const rising = (w: number): boolean => magnitude(w * (1 + 1e-6)) > magnitude(w * (1 - 1e-6));
  let [up, down] = [wn / 2, 2 * wn];
  if (!rising(up) || rising(down)) throw new Error('the pair does not peak between wn/2 and 2·wn');
  for (let i = 0; i < 200; i++) {
    const mid = Math.sqrt(up * down);
    if (rising(mid)) up = mid;
    else down = mid;
  }
  const wPeak = Math.sqrt(up * down);
  const peak = magnitude(wPeak);
  // Past the peak the magnitude falls through 1 once more, when the peak is above 1.
  let [above, below] = [wPeak, 10 * wn];
  for (let i = 0; i < 200; i++) {
    const mid = Math.sqrt(above * below);
    if (magnitude(mid) > 1) above = mid;
    else below = mid;
  }
  const wLast = Math.sqrt(above * below);
  const lastPm = peak > 1 ? 90 + phase(wLast) * deg : undefined;
  return {
    wz,
    wn,
    Q,
    pm,
    x180: x,
    gmDb: -20 * Math.log10(loop),
    magnitude,
    wPeak,
    peak,
    wLast,
    lastPm,
  };
};

/** The sheet sized on the shared table and then held on a second characterization of the same
 *  device with half the current and half the transconductance at every gate voltage. */
const sizedAndChecked = (doc: LinedSheet): [SheetResult, SheetResult] => {
  const at = (t: DeviceTable, corner: string, temp: number): DeviceTable => ({
    ...t,
    id: { device: t.id.device, condition: { corner, temp } },
  });
  const weak = scaleQuantities(table, { id: 0.5, gm: 0.5 });
  const [device] = groupDevices([at(table, 'tt', 27), at(weak, 'ss', -40)]);
  const tt = { corner: 'tt', temp: 27 };
  const [sized, held] = runConditions(
    doc,
    device,
    [tt, { corner: 'ss', temp: -40 }],
    () => undefined,
    tt,
  );
  expect([sized.design, held.design]).toEqual(['sized', 'checked']);
  expect([sized.state, held.state]).toEqual(['evaluated', 'evaluated']);
  if (sized.state !== 'evaluated' || held.state !== 'evaluated')
    throw new Error('a condition was not evaluated');
  return [sized.result, held.result];
};

describe('tier4: the phase margin of the Miller OTAs where gm2 is not at its design value', () => {
  it.each(['two-stage-miller-ota', 'fd-two-stage-ota'])(
    '%s: the resistor keeps its value, and the zero that is left adds its lag',
    (file) => {
      const [design, held] = sizedAndChecked(sheet(file)).map((r) => r.values);
      expect(relErr(held.Rz, 1 / design.gm2)).toBeLessThan(1e-9);
      // The second stage has about half its gm at the second condition, so the zero is at a finite
      // frequency in the right half plane, where it takes phase.
      const zero = 1 / (2 * Math.PI * held.Cc * (1 / held.gm2 - held.Rz));
      expect(zero).toBeGreaterThan(0);
      const mirror = held.p_mir;
      const lags =
        lagAt(held.fu, held.p2) +
        lagAt(held.fu, held.p3) +
        (mirror === undefined ? 0 : lagAt(held.fu, mirror) - lagAt(held.fu, 2 * mirror)) +
        lagAt(held.fu, zero);
      expect(relErr(held.PM, 90 - lags)).toBeLessThan(1e-9);
      expect(lagAt(held.fu, zero)).toBeGreaterThan(1);
    },
  );
});

describe('tier4: which devices each multistage sheet needs saturated', () => {
  // Written down from each schematic: every device the design needs in saturation, and none of
  // the diode-connected ones. A matched pair is two devices, and each of them is held. The second
  // stage's current-source load is a library sheet of its own, which states it once for every sheet
  // that composes it. A declaration dropped, or one
  // added to a device the design does not need saturated, fails here by name.
  const SATURATED: Record<string, string[]> = {
    'class-ab-output-monticelli': ['mn', 'mp'],
    'fd-telescopic-ota': [
      'tail',
      'in',
      'in_b',
      'cascn',
      'cascn_b',
      'cascp',
      'cascp_b',
      'load',
      'load_b',
    ],
    'fd-two-stage-ota': ['tail', 'ld2', 'ld2_b', 's2', 's2_b', 'ld1', 'ld1_b', 'in', 'in_b'],
    'flipped-voltage-follower': ['fb', 'in'],
    'rail-to-rail-input-stage': ['n', 'n_b', 'p', 'p_b'],
    'super-source-follower': ['fb', 'in'],
    'two-stage-cascode-comp-ota': ['tail', 's2', 'ld1o', 'ino', 'in', 'casc', 'casco'],
    'two-stage-miller-ota': ['tail', 's2', 'ld1o', 'ino', 'in'],
  };
  it('every sheet declares exactly the devices its design needs saturated', () => {
    for (const [file, devices] of Object.entries(SATURATED)) {
      const regions = Object.fromEntries(devices.map((name) => [name, 'saturation']));
      expect([file, regionsIn(sheet(file))]).toEqual([file, regions]);
    }
    expect(regionsIn(sheet('stage2-current-source-load'))).toEqual({ load: 'saturation' });
  });
  it('each declaration replaces an authored check, and reads as a physical check on its device', () => {
    // The zero-margin saturation checks the declarations stand for are gone from every sheet, and
    // at the shipped defaults on the synthetic table every declared device is saturated.
    const replaced = [
      'stage2-sat',
      'load2-sat',
      'tail-saturated',
      'tail-sat',
      'in-sat',
      'fb-sat',
      'cascn-sat',
      'cascp-sat',
      'load-sat',
      'cascode-sat',
      'cascode-out-sat',
      'out-hi-sat',
      'out-lo-sat',
    ];
    for (const [file, devices] of Object.entries(SATURATED)) {
      const doc = sheet(file);
      expect([file, doc.checks.map((c) => c.id).filter((id) => replaced.includes(id))]).toEqual([
        file,
        [],
      ]);
      const res = runSheet(doc, table);
      for (const name of devices) {
        const c = regionOf(res, name);
        expect([file, name, c.kind, c.status]).toEqual([file, name, 'physical', 'pass']);
      }
    }
  });
});

describe('tier4 goldens: Two-stage Miller OTA', () => {
  const doc = sheet('two-stage-miller-ota');
  const res = runSheet(doc, table);
  const v = res.values;
  // Defaults: the bias reference programmed to I1 at gm/ID 10; gm/ID in 12, mirror 8, s2 12.
  // Only the reference has a current typed into it. The second-stage load is a mirror output of
  // that reference at K2 = 3 times its width, with its drain at the 0.9 V output, so it delivers
  //   3 × 20 µA × (2.5 + 0.9)/(2.5 + 0.610063) = 65.593 µA
  // and the second-stage device is handed what it delivers.
  //
  // The first stage is drawn at rest: the feedback around the amplifier holds the stage-1 output
  // at the second stage's gate, one vgs(12) below the supply, and the inputs sit apart by what
  // that takes. The current law at that node fixes the split: the mirror's output device returns
  // R_LD = 0.968113 times the diode side's current, which is the diode-side input device's I_r,
  // and the output-side input device has to take exactly that, I_o = R_LD·I_r. So the output side
  // carries R_LD/(1 + R_LD) = 0.491899 of what the tail delivers, whatever that is.
  //
  // The two input devices are one width on one source. The output-side one is sized for gm/ID 12;
  // its partner carries 1/R_LD times its current at a drain 101 mV lower — the mirror node instead
  // of the stage-1 output — and needs more gate-source voltage for both reasons. The model's
  // current law gives how much (vgsForCurrentRatio). The output-side one is on the non-inverting
  // input, so its gate-source voltage sets the tail node:
  //   tail node   V_tail = (CM_dc − vgs(12))/1.2 = 0.360814 V,   Δ = 5.296 mV
  //   tail        20 µA × (2.5 + 0.360814)/(2.5 + 0.610063) = 18.397 µA
  //   output side 18.397 µA × 0.491899 = 9.050 µA, diode side 9.348 µA
  const share = R_LD / (1 + R_LD);
  const vTail = V_TAIL;
  const pairRatio = ((1 / R_LD) * (VA05 + V_1 - vTail)) / (VA05 + V_MIR - vTail);
  const delta = vgsForCurrentRatio(VGS_GMID12_L05, pairRatio) - VGS_GMID12_L05;
  /** What the tail delivers to the pair. */
  const iTail = (I1 * (VA05 + vTail)) / (VA05 + VGS_GMID10_L05);
  const iOut = iTail * share;
  const iIn = iTail - iOut;
  /** What the second-stage load delivers, and the second stage carries. */
  const i2 = stage2Current(VGS_GMID10_L05);
  const gm2 = 12 * i2;
  // Half the differential input reaches the stage-1 output through the mirror and half directly:
  // gm1 = (gm_in·Ai + gm_ino)/2. gm scales with (VA + vds) exactly as id does, so the mirror's
  // output device has R_LD times its diode device's gm, and the diode node also carries that
  // device's gds and the diode-side input device's: Ai = R_LD·74.78/80.59 = 0.898. The diode-side
  // input device sits at the slightly weaker inversion its larger gate drive gives (gm/ID 11.73 in
  // the model).
  const ai = mirrorGain(
    8 * iIn * R_LD,
    8 * iIn,
    gdsOf(iIn, L05, VGS_GMID8_L05) + gdsOf(iIn, L05, V_MIR - vTail),
  );
  const gm1 = (gmIdDemo(VGS_GMID12_L05 + delta) * iIn * ai + 12 * iOut) / 2;
  // The stage-1 output node. The pair's output-side device carries I_o at vds = V1 − V_tail, so its
  // gds is I_o over (VA + that). Its current comes out of the tail node, and the diode side's half
  // returns through the mirror, so it counts (1 + Ai)/2 times. The mirror's output device copies its
  // diode side's saturation current and gds = idSat/VA in the demo model, so its gds is the diode
  // side's I_r over (VA + vgs(8)) — the drain voltage it sits at cancels.
  const rout1 =
    1 / ((gdsOf(iOut, L05, V_1 - vTail) * (1 + ai)) / 2 + gdsOf(iIn, L05, VGS_GMID8_L05));
  const rout = stage2Rout(i2, L05, 0.9);
  // The capacitances, at the widths that the sizing gives. The stage-1 output has the second stage's gate
  // and the drains of the mirror and of the pair. The output has the load and the second stage's drains.
  const [wIn, wLd1, wS2] = [v.ino__W, v.ld1__W, v.s2__W];
  const cgd = cgdOf(wS2);
  const c1 = cggOf(wS2, L05) - cgd + cddOf(wLd1, L05) + cddOf(wIn, L05);
  const c2 = C_LOAD + cddOf(wS2, L05) - cgd + cddOf(v.ld2__load__W, L05);
  const cMir = diodeCapOf(wLd1, L05) + cggOf(wLd1, L05) + cddOf(wIn, L05);

  it('one current is typed, the pair is one width, and each mirror is one gate node', () => {
    // The programmed current goes into the bias reference and nowhere else: both sides of the
    // first stage are handed a share of what the tail delivers, and the second stage is handed what
    // its load delivers.
    expect(block(res, 'bias.ref').id).toBe(I1);
    expect(relErr(block(res, 'ino').id, v.tail__id * v.out_share)).toBeLessThan(1e-12);
    expect(relErr(block(res, 'in').id, v.tail__id * (1 - v.out_share))).toBeLessThan(1e-12);
    expect(relErr(block(res, 'ld1').id, v.in__id)).toBeLessThan(1e-12);
    // The diode-side input device is in series with the mirror's diode side.
    expect(relErr(block(res, 'in').id, block(res, 'ld1').id)).toBeLessThan(seriesTol(12));
    expect(block(res, 's2').id).toBe(v.ld2__load__id);
    // A mirror tie is the partner's width on the partner's gate-source voltage. The width is passed
    // through untouched; the gate voltage is reported as the table's own vgs coordinate at the
    // point it was read, so two devices on one wire agree to rounding. The pair shares the width
    // only: each of its devices carries its own current at its own gate-source voltage.
    for (const [tied, partner] of [
      ['tail', 'bias.ref'],
      ['ld1o', 'ld1'],
    ]) {
      expect([tied, block(res, tied).W]).toEqual([tied, block(res, partner).W]);
      expect([tied, relErr(block(res, tied).vgs, block(res, partner).vgs) < 1e-12]).toEqual([
        tied,
        true,
      ]);
    }
    // The second-stage load is the third device on the reference's gate, at K2 times its width.
    expect(block(res, 'ld2.load').W).toBe(K2 * block(res, 'bias.ref').W);
    expect(relErr(block(res, 'ld2.load').vgs, block(res, 'bias.ref').vgs)).toBeLessThan(1e-12);
    expect(block(res, 'in').W).toBe(block(res, 'ino').W);
  });

  it('the tail misses its reference by the drain-voltage ratio of the demo model', () => {
    // The tail node (0.361 V) sits below the reference's diode drop (0.610 V), so the tail
    // under-delivers by 8.01 %. 1e-2 of that error is 2 mV of drain voltage.
    expect(relErr(1 - v.tail__id / I1, 1 - iTail / I1)).toBeLessThan(1e-2);
  });

  it('the second-stage load overshoots K2 times its reference by the same ratio, the other way', () => {
    // Its drain is the 0.9 V output, above the reference's 0.610 V diode drop, so it delivers
    // 9.32 % more than K2·I1: 65.59 µA. 1e-2 of that error is 3 mV of drain voltage.
    expect(relErr(v.ld2__load__id / (K2 * I1) - 1, i2 / (K2 * I1) - 1)).toBeLessThan(1e-2);
    expect(v.ld2__load__id).toBeGreaterThan(K2 * I1);
  });

  it('the split is solved so the currents at the stage-1 output balance', () => {
    // What the pair's output-side device takes is what the mirror's output device returns, to the
    // solve's tolerance; the two input devices add up to what the tail delivers by construction.
    expect(relErr(v.ino__id, v.ld1o__id)).toBeLessThan(1e-6);
    expect(relErr(v.in__id + v.ino__id, v.tail__id)).toBeLessThan(1e-12);
    expect(doc.params.find((p) => p.name === 'out_share')?.open).toBe('find');
    // The share is the mirror's ratio R_LD/(1 + R_LD), compared as its distance from an even split,
    // of which 1e-2 is about 0.1 mV of drain voltage.
    expect(relErr(v.out_share - 0.5, share - 0.5)).toBeLessThan(1e-2);
    expect(relErr(v.ino__id, iOut)).toBeLessThan(1e-3);
    expect(relErr(v.in__id, iIn)).toBeLessThan(1e-3);
    expect(v.ino__id).toBeLessThan(v.tail__id / 2);
    // With the second stage at the mirror's diode drop the two levels are one and the split is
    // even, to the table's resolution.
    const matched = runSheet(withNumbers(doc, { 's2.gm_id': 8 }), table);
    expect(matched.values.out_share).toBeCloseTo(0.5, 4);
  });

  it('the stage-1 output sits at the second-stage gate, not at the mirror node', () => {
    expect(relErr(v.V_mir, V_MIR)).toBeLessThan(1e-3);
    expect(relErr(v.V1, V_1)).toBeLessThan(1e-3);
    // Each output-side device has its drain on the stage-1 output and each diode-side device on
    // the mirror node: the mirror devices are read down from the supply, the pair up from the
    // tail node.
    expect(Math.abs(block(res, 'ld1o').bias!.vds!)).toBeCloseTo(1.8 - v.V1, 9);
    expect(block(res, 'ino').bias!.vds).toBeCloseTo(v.V1 - v['V(tail)'], 9);
    expect(block(res, 'in').bias!.vds).toBeCloseTo(v.V_mir - v['V(tail)'], 9);
    expect(relErr(v['V(tail)'], vTail)).toBeLessThan(1e-3);
    // The level follows the second stage and nothing else: at gm/ID 8 the second stage needs the
    // mirror's own diode drop, and the two levels become one.
    const level = runSheet(withNumbers(doc, { 's2.gm_id': 8 }), table);
    expect(relErr(level.values.V1, V_MIR)).toBeLessThan(1e-3);
    expect(relErr(level.values.V_mir, V_MIR)).toBeLessThan(1e-3);
  });

  it('the mirror output device misses its diode-side partner by the drain-voltage ratio', () => {
    // The stage-1 output sits 101 mV above the mirror node, so the mirror's output device has
    // less drain-source voltage than its diode device and delivers 3.19 % less. Compared as an
    // error: 1e-2 of it is about 1 mV of drain voltage.
    expect(relErr(v.ld1o__id / block(res, 'ld1').id - 1, R_LD - 1)).toBeLessThan(1e-2);
  });

  it('the systematic offset is the difference of the two input gate-source voltages at rest', () => {
    // The diode-side input device carries 3.3 % more current at a drain 101 mV lower, and in the
    // model that takes 5.30 mV more gate-source voltage. The row reads the difference directly.
    expect(v.vos_sys).toBe(Math.abs(v.in__vgs - v.ino__vgs));
    expect(v.in__vgs).toBeGreaterThan(v.ino__vgs);
    expect(relErr(v.vos_sys, delta)).toBeLessThan(1e-2);
    // The check reads that row against its target of 1 mV, and it decides the verdict: the offset
    // is five times the target, so the design is non-compliant.
    expect(statusOf(res, 'systematic-offset')).toBe('fail');
    expect(res.checks.find((c) => c.id === 'systematic-offset')?.lhsValue).toBe(v.vos_sys);
    expect(res.verdict?.verdict).toBe('non-compliant');
    expect(bindingCheck(res)?.id).toBe('systematic-offset');
    // With the second stage at the mirror's diode drop the two sides sit at one set of levels and
    // carry one current, and the check passes. The second stage then has a lower gm, so fu is 4.94 MHz,
    // under the target of 5 MHz. With a target of 4.9 MHz the design is compliant.
    const matched = runSheet(withNumbers(doc, { 's2.gm_id': 8, GBW_target: 4.9e6 }), table);
    expect(matched.values.vos_sys).toBeLessThan(v.vos_sys / 100);
    expect(statusOf(matched, 'systematic-offset')).toBe('pass');
    expect(matched.verdict?.verdict).toBe('compliant');
  });

  it('bandwidth and slew follow what the first stage delivers; the RHP zero is the second stage’s', () => {
    // (11.73 × 9.348 µA × 0.898 + 12 × 9.050 µA)/2 = 103.5 µS. The gain times the dominant pole is less
    // than the 5.49 MHz that gm1/(2π·Cc) gives, because the second stage's gain is only 20.
    expect(relErr(v.gm1, gm1)).toBeLessThan(1e-3);
    expect(relErr(v.Ai, ai)).toBeLessThan(1e-3);
    const { p1 } = millerPoles(gm2, [rout1, c1], [rout, c2], CC + cgd);
    expect(relErr(v.p1, p1)).toBeLessThan(1e-3);
    expect(relErr(v.GBW, gm1 * rout1 * gm2 * rout * p1)).toBeLessThan(1e-3);
    expect(v.GBW).toBeLessThan(gm1 / (2 * Math.PI * CC));
    // The stage-1 limit binds: 18.40 µA into 3 pF is slower than 65.59 µA into 5 pF.
    expect(relErr(v.SR, Math.min(iTail / CC, i2 / C_LOAD))).toBeLessThan(1e-3);
    expect(relErr(v.z_rhp, gm2 / CC)).toBeLessThan(1e-3);
    // The second stage is sized at gm/ID 12 on the current its load hands it, so its gm is exact.
    expect(relErr(v.z_rhp, (12 * v.ld2__load__id) / CC)).toBeLessThan(1e-9);
    // Which quantities each equation reads, exactly.
    expect(relErr(v.gm1, (v.in__gm * v.Ai + v.ino__gm) / 2)).toBeLessThan(1e-12);
    expect(relErr(v.Ai, v.ld1o__gm / (v.ld1__gm + v.ld1__gds + v.in__gds))).toBeLessThan(1e-12);
    expect(relErr(v.GBW, v.Av * v.p1)).toBeLessThan(1e-12);
    expect(relErr(v.wc, 2 * Math.PI * v.fu)).toBeLessThan(1e-12);
    expect(relErr(v.SR, v.tail__id / CC)).toBeLessThan(1e-12);
  });

  it('stage-1 gain reads the two conductances on the stage-1 output node', () => {
    // Av1 = 103.5 µS × 181.9 kΩ = 18.8.
    expect(relErr(v.Rout1, rout1)).toBeLessThan(1e-3);
    expect(relErr(v.Av1, gm1 * rout1)).toBeLessThan(1e-3);
    expect(relErr(v.Rout1, 1 / ((v.ino__gds * (1 + v.Ai)) / 2 + v.ld1o__gds))).toBeLessThan(1e-12);
    expect(relErr(v.Av1, v.gm1 * v.Rout1)).toBeLessThan(1e-12);
    expect(relErr(v.Av, v.Av1 * v.Av2)).toBeLessThan(1e-12);
  });

  it('stage-2 gain is exact from gm and the two gds = I/(VA+vds)', () => {
    // s2 and ld2 carry one current at |vds| = 0.9 V, L 0.5 µm ⇒ gds = I/(VA+0.9) each, and the
    // current cancels against gm = 12·I: Av2 = 12·(VA + 0.9)/2 = 20.4, whatever the load delivers.
    const av2 = gm2 / (2 * gdsOf(i2, L05, 0.9));
    expect(relErr(v.Av2, av2)).toBeLessThan(1e-9);
  });

  it('fu and the phase margin count the second pole, the pole of the resistor and the mirror', () => {
    // Rz is 1/gm2 at the design point, so the zero of the second stage is at infinity and adds no lag.
    // Half of the pair's current passes the mirror, so its node adds a pole and a zero at twice the
    // frequency of that pole.
    const { p2, p3 } = millerPoles(v.gm2, [v.Rout1, c1], [v.Rout, c2], CC + cgd);
    expect(relErr(v.p2, p2)).toBeLessThan(1e-9);
    expect(relErr(v.p3, p3)).toBeLessThan(1e-9);
    expect(relErr(v.p_mir, v.ld1__gm / (2 * Math.PI * cMir))).toBeLessThan(1e-9);
    // The sheet takes the gain above the dominant pole as GBW/f, which reads high by the part
    // 1/(2·Av²), 1e-5 here.
    expect(relErr(v.fu, unityCrossing(v.Av, [v.p1, v.p2, v.p_mir], [2 * v.p_mir]))).toBeLessThan(
      1e-4,
    );
    expect(res.checks.find((c) => c.id === 'gbw-spec')?.lhsValue).toBe(v.fu);
    const lags =
      lagAt(v.fu, p2) + lagAt(v.fu, p3) + lagAt(v.fu, v.p_mir) - lagAt(v.fu, 2 * v.p_mir);
    expect(relErr(v.PM, 90 - lags)).toBeLessThan(1e-9);
  });

  it('every device the design needs saturated says so, and a common mode that starves the tail is refused', () => {
    // The tail, the second stage, the mirror's output device and the pair; the two diode-connected
    // devices cannot declare one. The second stage's load is held inside its own sheet.
    expect(Object.keys(regionsIn(doc))).toEqual(['tail', 's2', 'ld1o', 'ino', 'in']);
    expect(regionOf(res, 'ld2.load').status).toBe('pass');
    // The tail device shares its reference's gate, so its saturation voltage is the reference's:
    // 0.360814 − vdsat(vgs(10)) = 0.126 V of headroom at the default common mode.
    expect(relErr(v.tail_headroom, vTail - vdsatDemo(VGS_GMID10_L05, L05))).toBeLessThan(1e-2);
    expect(relErr(v.tail_headroom, v['V(tail)'] - v.tail__vdsat)).toBeLessThan(1e-12);
    expect(regionOf(res, 'tail').status).toBe('pass');
    // A common mode of 0.75 V leaves the tail node about 0.15 V, under the tail device's 0.235 V.
    // The declaration is a physical check, so the sheet is no longer compliant.
    const low = runSheet(withParams(doc, { CM_dc: 0.75 }), table);
    expect(low.values.tail_headroom).toBeLessThan(0);
    expect(regionOf(low, 'tail').status).toBe('fail');
    expect(low.verdict?.verdict).toBe('non-compliant');
  });

  it('the output interface is that same node, named, plus the input gate', () => {
    expect(relErr(v.Rout, stage2Rout(i2, L05, 0.9))).toBeLessThan(1e-3);
    expect(relErr(v.Rout, stage2Rout(v.ld2__load__id, L05, 0.9))).toBeLessThan(1e-9);
    expect(relErr(v.Av2, v.gm2 * v.Rout)).toBeLessThan(1e-12);
    // Composition golden on cgg_in: one input device, per input terminal, at the width the
    // sizing landed on. The two input devices share that width, so they present the same gate.
    expect(v.cgg_in).toBe(v.in__cgg);
    expect(relErr(v.cgg_in, cggOf(block(res, 'ino').W, L05))).toBeLessThan(1e-9);
    // Supply current is what the tail delivers plus what the second-stage load delivers:
    // 18.40 µA + 65.59 µA. The reference branch is shared bias and is not counted.
    expect(relErr(v.I_q, iTail + i2)).toBeLessThan(1e-3);
    expect(relErr(v.I_q, v.tail__id + v.ld2__load__id)).toBeLessThan(1e-12);
  });

  it('held at another condition, the first stage follows its tail and the stage-1 output still balances', () => {
    // Every width is the sized one. The reference keeps the current it is programmed to, so at
    // half the current density it needs a higher gate voltage, and the tail device and the
    // second-stage load follow it there instead of being handed a current. The second stage
    // carries what its load delivers here, and its gate — the stage-1 output — moves with its own
    // device.
    const [s, h] = sizedAndChecked(doc);
    for (const name of ['bias.ref', 'tail', 'ld2.load', 'ld1', 's2', 'ld1o', 'ino', 'in'])
      expect([name, block(h, name).W]).toEqual([name, block(s, name).W]);
    expect(block(h, 'bias.ref').id).toBe(I1);
    expect(block(h, 's2').id).toBe(h.values.ld2__load__id);
    expect(block(h, 'bias.ref').vgs).toBeGreaterThan(block(s, 'bias.ref').vgs);
    for (const [tied, partner] of [
      ['tail', 'bias.ref'],
      ['ld2.load', 'bias.ref'],
      ['ld1o', 'ld1'],
    ])
      expect([tied, relErr(block(h, tied).vgs, block(h, partner).vgs) < 1e-12]).toEqual([
        tied,
        true,
      ]);
    expect(h.values.tail__id).toBeLessThan(s.values.tail__id);
    // The split is solved again here, on the held widths: the stage-1 output balances to the
    // solve's tolerance, and the two input devices carry what the tail delivers between them.
    const hv = h.values;
    expect(relErr(hv.ino__id, hv.ld1o__id)).toBeLessThan(1e-6);
    expect(relErr(hv.in__id + hv.ino__id, hv.tail__id)).toBeLessThan(1e-12);
    expect(relErr(block(h, 'ld1').id, hv.in__id)).toBeLessThan(seriesTol(12));
    // Every tie is the same closed form, read at this condition's voltages: scaling the current
    // column by a constant leaves its (VA + vds) dependence alone.
    const tail = (VA05 + hv['V(tail)']) / (VA05 + block(h, 'bias.ref').vgs);
    const load = (VA05 + 0.9) / (VA05 + block(h, 'bias.ref').vgs);
    const mirror = (VA05 + block(h, 's2').vgs) / (VA05 + block(h, 'ld1').vgs);
    expect(relErr(1 - hv.tail__id / I1, 1 - tail)).toBeLessThan(1e-2);
    expect(relErr(hv.ld2__load__id / (K2 * I1) - 1, load - 1)).toBeLessThan(1e-2);
    expect(relErr(hv.ld1o__id / block(h, 'ld1').id - 1, mirror - 1)).toBeLessThan(1e-2);
    expect(relErr(hv.out_share - 0.5, mirror / (1 + mirror) - 0.5)).toBeLessThan(1e-2);
    expect(hv.vos_sys).toBe(Math.abs(hv.in__vgs - hv.ino__vgs));
  });
});

describe('tier4 goldens: Two-stage OTA, cascode compensation', () => {
  const doc = sheet('two-stage-cascode-comp-ota');
  const res = runSheet(doc, table);
  const v = res.values;
  // Defaults: as the Miller sheet, plus a cascode at gm/ID 10 in each first-stage branch, the
  // diode-side one stated at V_casc = 0.25 V; the bias reference is programmed to I1 at gm/ID 14.
  // The first stage is drawn at rest, as on the Miller sheet: the current law at the stage-1
  // output fixes the split (the output-side cascode passes up what the mirror's output device
  // returns, R_LD times the diode side's current), and the input devices are one width carrying
  // their own currents at their own gate-source voltages. Each input device's drain is its own
  // cascode's source:
  //   diode side   V_A = V_mir − V_casc = 1.131958 − 0.25 = 0.881958 V
  //   output side  V_X, where the output-side cascode, carrying R_LD times its partner's current
  //                with its drain at V1 instead of the mirror node, needs the gate voltage the two
  //                cascodes share. The model's current law puts it at 0.887430 V, 5.5 mV above V_A.
  // With the drains that close, the offset is almost all the current ratio: 2.87 mV.
  // The output-side input device is on the non-inverting input, so its gate-source voltage sets the
  // tail node:
  //   tail node    (CM_dc − vgs(12))/1.2 = 0.360814 V
  //   tail         20 µA × (2.5 + 0.360814)/(2.5 + 0.532095) = 18.870 µA
  // The second-stage load is a mirror output of the same gm/ID-14 reference at K2 = 3 times its
  // width, its drain at the 0.9 V output:
  //   load         3 × 20 µA × (2.5 + 0.9)/(2.5 + 0.532095) = 67.280 µA
  /** What the second-stage load delivers, and the second stage carries. */
  const i2 = stage2Current(VGS_GMID14_L05);
  const gm2 = 12 * i2;
  const V_A = V_MIR - 0.25;
  const share = R_LD / (1 + R_LD);
  let vX = V_A;
  for (let i = 0; i < 50; i++) {
    const cascRatio = (R_LD * (VA05 + 0.25)) / (VA05 + V_1 - vX);
    vX = V_A - (vgsForCurrentRatio(VGS_GMID10_L05, cascRatio) - VGS_GMID10_L05) / 1.2;
  }
  const vTail = V_TAIL;
  const pairRatio = ((1 / R_LD) * (VA05 + vX - vTail)) / (VA05 + V_A - vTail);
  const delta = vgsForCurrentRatio(VGS_GMID12_L05, pairRatio) - VGS_GMID12_L05;
  const iTail = (I1 * (VA05 + vTail)) / (VA05 + VGS_GMID14_L05);
  const iOut = iTail * share;
  const iIn = iTail - iOut;
  const gm1 = (iOut * (gmIdDemo(VGS_GMID12_L05 + delta) + 12)) / 2;
  // The output-side cascode carries the output side's current on its partner's width and gate, so
  // its inversion is its partner's gm/ID 10 moved by that current ratio.
  const gmCasco =
    gmIdDemo(vgsForCurrentRatio(VGS_GMID10_L05, (R_LD * (VA05 + 0.25)) / (VA05 + V_1 - vX))) * iOut;
  // What each cascode passes on, by the ro of the input device under it: 97.4 % on the diode side,
  // where the cascode runs at gm/ID 10 with 0.25 V across it, and 97.5 % on the output side.
  const roIno = 1 / gdsOf(iOut, L05, vX - vTail);
  const roCasco = 1 / gdsOf(iOut, L05, V_1 - vX);
  const kCasco = cascodeShare(roCasco, gmCasco, roIno);
  const kCasc = cascodeShare(1 / gdsOf(iIn, L05, 0.25), 10 * iIn, 1 / gdsOf(iIn, L05, V_A - vTail));
  // The transconductance that reaches the stage-1 output. The mirror passes the diode side's half on
  // at R_LD, less the part that its diode device's own gds takes.
  const aiMirror = mirrorGain(8 * iIn * R_LD, 8 * iIn, gdsOf(iIn, L05, VGS_GMID8_L05));
  const gm1Out =
    (gmIdDemo(VGS_GMID12_L05 + delta) * iIn * kCasc * aiMirror + 12 * iOut * kCasco) / 2;
  // Looking down from the stage-1 output: the output-side input device, I_o at vds = V_X − V_tail,
  // under its cascode, I_o at vds = V1 − V_X, which raises it to ro_c·(1 + 1.2·gm_c·ro_in) + ro_in.
  // Looking up: the mirror's output device, which copies its diode side's saturation current, so its
  // gds is I_r over (VA + vgs(8)).
  const down = cascodeRout(roCasco, gmCasco, roIno);
  const up = 1 / gdsOf(iIn, L05, VGS_GMID8_L05);
  const wc = wcOf(gm1Out, par(down, up), i2, kCasco);
  it('one current is typed, into the bias reference, and every tie is one gate node', () => {
    // The programmed current goes into the bias reference and nowhere else; the mirror's diode
    // device and the cascode and input device under it carry the diode side's share of what the
    // tail delivers, the output-side input device the rest, and the second stage what its load
    // delivers.
    expect(block(res, 'bias.ref').id).toBe(I1);
    expect(relErr(block(res, 'ino').id, v.tail__id * v.out_share)).toBeLessThan(1e-12);
    expect(relErr(block(res, 'in').id, v.tail__id * (1 - v.out_share))).toBeLessThan(1e-12);
    expect(relErr(block(res, 'ld1').id, v.in__id)).toBeLessThan(1e-12);
    // The diode-side input device is in series with the mirror's diode side.
    expect(relErr(block(res, 'in').id, block(res, 'ld1').id)).toBeLessThan(seriesTol(12));
    expect(block(res, 'casc').id).toBe(v.in__id);
    expect(block(res, 's2').id).toBe(v.ld2__load__id);
    // The output-side cascode is in one branch with the input device under it.
    expect(relErr(block(res, 'casco').id, v.ino__id)).toBeLessThan(1e-12);
    for (const [tied, partner] of [
      ['tail', 'bias.ref'],
      ['ld1o', 'ld1'],
      ['in', 'ino'],
      ['casco', 'casc'],
    ])
      expect([tied, block(res, tied).W]).toEqual([tied, block(res, partner).W]);
    for (const [tied, partner] of [
      ['tail', 'bias.ref'],
      ['ld2.load', 'bias.ref'],
      ['ld1o', 'ld1'],
    ])
      expect([tied, relErr(block(res, tied).vgs, block(res, partner).vgs) < 1e-12]).toEqual([
        tied,
        true,
      ]);
    expect(block(res, 'ld2.load').W).toBe(K2 * block(res, 'bias.ref').W);
  });

  it('the second-stage load overshoots K2 times its reference by the drain-voltage ratio', () => {
    // Its drain is the 0.9 V output, above the reference's 0.532 V diode drop, so it delivers
    // 12.1 % more than K2·I1: 67.28 µA. The reference sits in weaker inversion than the Miller
    // sheet's, where the diagonal it is read along bends more between grid points; 1e-2 of the
    // error is still 4 mV of drain voltage.
    expect(relErr(v.ld2__load__id / (K2 * I1) - 1, i2 / (K2 * I1) - 1)).toBeLessThan(1e-2);
  });

  it('the tail misses its reference, and the split is solved so the stage-1 output balances', () => {
    // The tail node (0.361 V) sits below the reference's diode drop (vgs(14) = 0.532 V).
    expect(relErr(v['V(tail)'], vTail)).toBeLessThan(1e-3);
    expect(relErr(1 - v.tail__id / I1, 1 - iTail / I1)).toBeLessThan(1e-2);
    // What the output-side cascode passes up is what the mirror's output device returns, to the
    // solve's tolerance; the two input devices add up to what the tail delivers by construction.
    expect(relErr(v.ino__id, v.ld1o__id)).toBeLessThan(1e-6);
    expect(relErr(v.in__id + v.ino__id, v.tail__id)).toBeLessThan(1e-12);
    expect(doc.params.find((p) => p.name === 'out_share')?.open).toBe('find');
    expect(relErr(v.out_share - 0.5, share - 0.5)).toBeLessThan(1e-2);
    expect(relErr(v.ino__id, iOut)).toBeLessThan(1e-3);
    expect(doc.equations.map((e) => e.name)).not.toContain('pair_residual');
    expect(doc.equations.map((e) => e.name)).not.toContain('pair_split');
  });

  it('the two cascodes share one gate, and the node under the output-side one is solved to it', () => {
    // The diode-side cascode's gate is what the sheet holds: its source, V_casc below the mirror
    // node, plus its gate-source voltage. The output-side cascode's source is solved until its
    // own gate lands on the same voltage, to the solve's microvolt.
    const gate = block(res, 'casc').bias!.vsb! + block(res, 'casc').vgs;
    expect(relErr(v['V(vcas)'], gate)).toBeLessThan(1e-9);
    expect(block(res, 'casco').bias!.vsb! + block(res, 'casco').vgs).toBeCloseTo(gate, 5);
    const x = v['V(xo)'];
    expect(block(res, 'casco').bias!.vsb).toBeCloseTo(x, 9);
    expect(block(res, 'casco').bias!.vds).toBeCloseTo(v.V1 - x, 9);
    expect(block(res, 'ino').bias!.vds).toBeCloseTo(x - v['V(tail)'], 9);
    expect(block(res, 'in').bias!.vds).toBeCloseTo(v.V_mir - 0.25 - v['V(tail)'], 9);
    // Where it lands: the model's closed form, 5.5 mV above the diode-side cascode's source, to
    // within 3 % of that rise (the node's own move reads the table between two body-bias points).
    expect(relErr(x - V_A, vX - V_A)).toBeLessThan(3e-2);
  });

  it('the systematic offset is the difference of the two input gate-source voltages at rest', () => {
    // The diode-side input device carries 1/R_LD of its partner's current at a drain 5.5 mV lower:
    // 2.87 mV more gate-source voltage. The cascodes hold the two drains so close that the
    // current ratio is nearly all of it — the mirror's 1/R_LD alone, at equal drains, is 95 % of
    // the row.
    expect(v.vos_sys).toBe(Math.abs(v.in__vgs - v.ino__vgs));
    expect(v.in__vgs).toBeGreaterThan(v.ino__vgs);
    expect(relErr(v.vos_sys, delta)).toBeLessThan(1e-2);
    const mirrorAlone = vgsForCurrentRatio(VGS_GMID12_L05, 1 / R_LD) - VGS_GMID12_L05;
    expect(relErr(v.vos_sys, mirrorAlone)).toBeLessThan(0.06);
    expect(mirrorAlone).toBeLessThan(v.vos_sys);
    expect(statusOf(res, 'systematic-offset')).toBe('fail');
    expect(res.checks.find((c) => c.id === 'systematic-offset')?.lhsValue).toBe(v.vos_sys);
    // With the second stage at the mirror's diode drop the two sides sit at one set of levels:
    // the output-side cascode's source lands on the diode side's and nothing is missing.
    const matched = runSheet(withNumbers(doc, { 's2.gm_id': 8 }), table);
    expect(matched.values.V1 - matched.values['V(xo)']).toBeCloseTo(0.25, 4);
    expect(matched.values.vos_sys).toBeLessThan(v.vos_sys / 100);
    expect(statusOf(matched, 'systematic-offset')).toBe('pass');
  });

  it('bandwidth is the gain times the dominant pole and stage-2 gain is exact', () => {
    // 5.65 MHz. The cascode takes the same share of the signal current and of the current that Cc
    // returns, so the bandwidth stays within 4 % of the 5.87 MHz that gm1/(2π·Cc) gives.
    expect(relErr(v.gm1, gm1)).toBeLessThan(1e-3);
    expect(relErr(v.wc, wc)).toBeLessThan(1e-3);
    expect(relErr(v.wc, gm1 / CC)).toBeLessThan(0.04);
    expect(relErr(v.wc, 2 * Math.PI * v.GBW)).toBeLessThan(1e-12);
    expect(relErr(v.GBW, v.Av * v.p1)).toBeLessThan(1e-12);
    const tau = v.Rout1 * (0.5e-12 + v.k_casco * CC * v.Av2) + v.Rout * (C_LOAD + CC);
    expect(relErr(v.p1, 1 / (2 * Math.PI * tau))).toBeLessThan(1e-12);
    expect(relErr(v.gm1, ((v.in__gm * v.ld1o__gm) / v.ld1__gm + v.ino__gm) / 2)).toBeLessThan(
      1e-12,
    );
    // The second stage and its load carry one current at one |vds|, which cancels against gm.
    expect(relErr(v.Av2, gm2 / (2 * gdsOf(i2, L05, 0.9)))).toBeLessThan(1e-9);
    // The stage-1 slew limit is what the tail delivers into Cc: 18.87 µA into 3 pF is slower than
    // 67.28 µA into 5 pF.
    expect(relErr(v.SR, Math.min(iTail / CC, i2 / C_LOAD))).toBeLessThan(1e-3);
    expect(relErr(v.SR, v.tail__id / CC)).toBeLessThan(1e-12);
  });

  it('stage-1 gain reads the cascoded input device against the mirror output device', () => {
    // The cascoded side is tens of times the mirror's resistance, so the mirror sets nearly all of
    // the node. Each half of the signal arrives less what its cascode node takes.
    expect(relErr(v.k_casc, kCasc)).toBeLessThan(1e-3);
    expect(relErr(v.k_casco, kCasco)).toBeLessThan(1e-3);
    expect(relErr(v.gm1_out, gm1Out)).toBeLessThan(1e-3);
    expect(relErr(v.Rout1, par(down, up))).toBeLessThan(1e-3);
    expect(relErr(v.Av1, gm1Out * par(down, up))).toBeLessThan(1e-3);
    expect(down / up).toBeGreaterThan(10);
    expect(
      relErr(v.Rout1, par(v.casco__ro * (1 + v.gm_casc * v.ino__ro) + v.ino__ro, v.ld1o__ro)),
    ).toBeLessThan(1e-12);
    expect(relErr(v.Av1, v.gm1_out * v.Rout1)).toBeLessThan(1e-12);
    const share = (g: number, ro: number, below: number): number =>
      (g + 1 / ro) / (g + 1 / ro + 1 / below);
    expect(relErr(v.k_casco, share(v.gm_casc, v.casco__ro, v.ino__ro))).toBeLessThan(1e-12);
    expect(relErr(v.k_casc, share(v.casc__gm + v.casc__gmb, v.casc__ro, v.in__ro))).toBeLessThan(
      1e-12,
    );
    const diodeSide = (v.in__gm * v.k_casc * v.ld1o__gm) / (v.ld1__gm + v.ld1__gds);
    expect(relErr(v.gm1_out, (diodeSide + v.ino__gm * v.k_casco) / 2)).toBeLessThan(1e-12);
  });

  it('the compensation returns through the output-side cascode', () => {
    // That cascode carries the output side's current, R_LD = 0.968 times its partner's, at a little
    // less overdrive, so its gm sits between R_LD times its partner's and its partner's. Seen from
    // its source, where Cc returns, it is gm + gmb, since the source moves and the body does not.
    expect(relErr(v.casc__gm, 10 * v.in__id)).toBeLessThan(1e-9);
    expect(v.casco__gm).toBeGreaterThan(R_LD * v.casc__gm);
    expect(v.casco__gm).toBeLessThan(v.casc__gm);
    expect(relErr(v.casco__gm, gmCasco)).toBeLessThan(1e-3);
    expect(v.gm_casc).toBe(v.casco__gm + v.casco__gmb);
    expect(relErr(v.gm_casc, (1 + BODY_FACTOR) * gmCasco)).toBeLessThan(1e-3);
  });

  it('the margins carry the zero the compensation makes and the pair of poles above it', () => {
    // From the closed forms (ahujaMargins), with C1_est 0.5 pF: the zero at 2·gm_c/Cc, the pair
    // at sqrt(gm2·gm_c/(C1·CL)) with Q = Cc·gm2/(wn·C1·(CL + Cc)), the right-half-plane zero at
    // gm2/C1, the crossing where (wc/w)·sqrt(1 + (w/wz)²) is 1, and -180° just under sqrt(2)·wn,
    // where the pair's lag past 90° meets the zero's lead less the right-half-plane zero's lag.
    const m = ahujaMargins(wc, gm2, (1 + BODY_FACTOR) * gmCasco);
    expect(relErr(v.wz, m.wz)).toBeLessThan(1e-3);
    expect(relErr(v.wn, m.wn)).toBeLessThan(1e-3);
    expect(relErr(v.Q2, m.Q)).toBeLessThan(1e-3);
    expect(relErr(v.PM, m.pm)).toBeLessThan(1e-3);
    expect(relErr(v.gain_margin, m.gmDb)).toBeLessThan(1e-3);
    const exact = ahujaMargins(v.wc, v.gm2, v.gm_casc);
    expect(relErr(v.PM, exact.pm)).toBeLessThan(1e-9);
    expect(relErr(v.x180, exact.x180)).toBeLessThan(1e-9);
    expect(relErr(v.gain_margin, exact.gmDb)).toBeLessThan(1e-9);
    expect(v.x180).toBeLessThan(Math.SQRT2);
    expect(v.w180).toBe(v.x180 * v.wn);
    // The zero gives back most of what the pair takes, so the margin reads far above the two-pole
    // figure; at the -180° crossing the loop gain sits near its level above the zero, wc/wz, which
    // sets the gain margin.
    const twoPole = 90 - lagAt(v.wc, v.gm2 / (C_LOAD + 0.5e-12));
    expect(v.PM - twoPole).toBeGreaterThan(30);
    expect(Math.abs(v.gain_margin + 20 * Math.log10(v.wc / v.wz))).toBeLessThan(1);
    // 6.45 dB against the 6 dB target.
    expect(statusOf(res, 'gain-margin')).toBe('pass');
  });

  it('the loop gain peaks again at the pair, which the first-crossing margin cannot see', () => {
    // Above the zero the loop gain levels off at wc/wz = 0.47, and the pair lifts that by about
    // Q2 = 3.15 near wn: the transfer function comes back up to 1.615 there, and falls through 1
    // again just above with 20° of phase to spare, where PM, which reads the first crossing, says
    // 112°. From the closed forms (ahujaMargins), with the peak found by bisecting
    // the slope of the transfer function's own magnitude, not from the sheet's row.
    const m = ahujaMargins(wc, gm2, (1 + BODY_FACTOR) * gmCasco);
    expect(relErr(v.loop_peak, m.peak)).toBeLessThan(1e-3);
    // The row is that magnitude at the frequency where the pair's own factor peaks,
    // wn·sqrt(1 − 1/(2·Q2²)). The dominant pole and the two zeros are nearly flat across the pair,
    // so they move the true maximum 0.4 % down in frequency and 0.02 % up in height.
    const exact = ahujaMargins(v.wc, v.gm2, v.gm_casc);
    expect(relErr(v.wpk, v.wn * Math.sqrt(1 - 1 / (2 * v.Q2 ** 2)))).toBeLessThan(1e-12);
    expect(relErr(v.loop_peak, exact.magnitude(v.wpk))).toBeLessThan(1e-12);
    expect(v.loop_peak).toBeLessThan(exact.peak);
    expect(relErr(v.loop_peak, exact.peak)).toBeLessThan(1e-3);
    expect(relErr(exact.wPeak, v.wpk)).toBeLessThan(1e-2);
    // About Q2 times the level above the zero: the zero's own lift, the right-half-plane zero's and
    // the resonance's sharpening add 10 % between them.
    const lift = v.loop_peak / ((v.Q2 * v.wc) / v.wz);
    expect(lift).toBeGreaterThan(1);
    expect(lift).toBeLessThan(1.15);
    // Above 1, so there is a last crossing past the pair, and its margin is a fraction of the
    // target the first-crossing estimate passes.
    expect(v.loop_peak).toBeGreaterThan(1);
    expect(exact.wLast).toBeGreaterThan(exact.wPeak);
    expect(exact.lastPm!).toBeLessThan(v.PM_target / 2);
    expect(v.PM).toBeGreaterThan(v.PM_target);
    // The peak decides the verdict, like the margins. With the systematic offset, it is one of the
    // two requirements that this design misses.
    expect(
      res.checks.filter((c) => c.kind === 'spec' && c.status === 'fail').map((c) => c.id),
    ).toEqual(['loop-gain-peak', 'systematic-offset']);
    expect(res.verdict?.verdict).toBe('non-compliant');
  });

  it('every device the design needs saturated says so', () => {
    // The tail, the second stage, the mirror's output device, both input devices and both cascodes.
    // The second stage's load is held inside its own sheet. The diode-side cascode is held at the 0.25 V the sheet states,
    // 15 mV above its saturation voltage on this table; 0.2 V takes it out, and its declaration
    // says so. That is read on the full-range device: on this table any V_casc low enough to fail
    // the check also puts a cascode's source past the 0.9 V of body bias the table sweeps, where
    // the device is not sized and there is no verdict to read.
    expect(Object.keys(regionsIn(doc))).toEqual([
      'tail',
      's2',
      'ld1o',
      'ino',
      'in',
      'casc',
      'casco',
    ]);
    expect(relErr(regionOf(res, 'casc').lhsValue!, 0.25)).toBeLessThan(1e-12);
    expect(relErr(regionOf(res, 'casco').lhsValue!, v.V1 - v['V(xo)'])).toBeLessThan(1e-12);
    for (const name of ['casc', 'casco', 'tail'])
      expect([name, regionOf(res, name).status]).toEqual([name, 'pass']);
    const starved = runSheet(withParams(doc, { V_casc: 0.2 }), ekvTable());
    expect(starved.verdict?.verdict).toBe('non-compliant');
    expect(hardFailsIn(starved)).toContain('casc.region');
  });

  it('the output interface is that same node, named, plus the input gate', () => {
    expect(relErr(v.Rout, stage2Rout(i2, L05, 0.9))).toBeLessThan(1e-3);
    expect(relErr(v.Rout, stage2Rout(v.ld2__load__id, L05, 0.9))).toBeLessThan(1e-9);
    expect(relErr(v.Av2, v.gm2 * v.Rout)).toBeLessThan(1e-12);
    // Composition golden on cgg_in: one input device, per input terminal, at the width the
    // sizing landed on. The two input devices share that width, so they present the same gate.
    expect(v.cgg_in).toBe(v.in__cgg);
    expect(relErr(v.cgg_in, cggOf(block(res, 'ino').W, L05))).toBeLessThan(1e-9);
    // Cascode compensation changes where the compensation current flows, not what the two
    // branches draw: what the tail delivers plus the 67.28 µA the second-stage load delivers. The
    // reference branch is shared bias and is not counted.
    expect(relErr(v.I_q, iTail + i2)).toBeLessThan(1e-3);
    expect(relErr(v.I_q, v.tail__id + v.ld2__load__id)).toBeLessThan(1e-12);
  });

  it('held at another condition, the tail node, the split and both cascode nodes are solved again', () => {
    // Every width is the sized one and the cascode gate stays where the design put it. The
    // diode-side cascode's node, the tail node, the split and the output-side cascode's node read
    // one another, and are settled together; the stage-1 output still balances, and the two
    // cascodes still share that gate.
    const [s, h] = sizedAndChecked(doc);
    for (const name of [
      'bias.ref',
      'tail',
      'ld2.load',
      'ld1',
      's2',
      'ld1o',
      'ino',
      'in',
      'casc',
      'casco',
    ])
      expect([name, block(h, name).W]).toEqual([name, block(s, name).W]);
    // The second stage carries what its load delivers at this condition, and the load follows its
    // reference's gate there.
    expect(block(h, 's2').id).toBe(h.values.ld2__load__id);
    expect(relErr(block(h, 'ld2.load').vgs, block(h, 'bias.ref').vgs)).toBeLessThan(1e-12);
    const load = (VA05 + 0.9) / (VA05 + block(h, 'bias.ref').vgs);
    expect(relErr(h.values.ld2__load__id / (K2 * I1) - 1, load - 1)).toBeLessThan(1e-2);
    const gate = s.values['V(vcas)'];
    expect(block(h, 'casc').bias!.vsb! + block(h, 'casc').vgs).toBeCloseTo(gate, 5);
    expect(block(h, 'casco').bias!.vsb! + block(h, 'casco').vgs).toBeCloseTo(gate, 5);
    // The gate stays, so the voltage across the diode-side cascode is no longer the stated 0.25 V.
    const across = (r: SheetResult): number => r.values['V(mir)'] - r.values['V(xd)'];
    expect(across(s)).toBeCloseTo(0.25, 9);
    expect(across(h)).not.toBeCloseTo(0.25, 3);
    expect(relErr(block(h, 'casco').id, h.values.ino__id)).toBeLessThan(seriesTol(12));
    expect(relErr(h.values.ino__id, h.values.ld1o__id)).toBeLessThan(1e-6);
    expect(relErr(h.values.in__id + h.values.ino__id, h.values.tail__id)).toBeLessThan(1e-12);
    expect(h.values.tail__id).toBeLessThan(s.values.tail__id);
    expect(relErr(block(h, 'ld1o').vgs, block(h, 'ld1').vgs)).toBeLessThan(1e-12);
    const mirror = (VA05 + block(h, 's2').vgs) / (VA05 + block(h, 'ld1').vgs);
    expect(relErr(h.values.ld1o__id / block(h, 'ld1').id - 1, mirror - 1)).toBeLessThan(1e-2);
    expect(h.values.vos_sys).toBe(Math.abs(h.values.in__vgs - h.values.ino__vgs));
  });
});

describe('tier4 goldens: Rail-to-rail input stage', () => {
  const res = runSheet(sheet('rail-to-rail-input-stage'), table);
  // Defaults: matched pairs, each device 10 µA, gm/ID 20, L 0.5 µm ⇒ gm = 200 µS each.
  const gm = 20 * (20e-6 / 2);

  it('both pairs share one input common mode, and each tail node is one V_GS from it', () => {
    // Both pairs are sized on one table, so only the body bias separates their gate-source
    // voltages. The body of each pair is at its own rail.
    const { 'V(tail_n)': V_tail_n, 'V(tail_p)': V_tail_p, n__vgs, p__vgs } = res.values;
    expect(V_tail_n + n__vgs).toBeCloseTo(0.88, 5);
    expect(V_tail_p - p__vgs).toBeCloseTo(0.88, 5);
    expect(n__vgs).toBeCloseTo(vgsAtGmId(20) + BODY_FACTOR * V_tail_n, 3);
    expect(p__vgs).toBeCloseTo(vgsAtGmId(20) + BODY_FACTOR * (1.8 - V_tail_p), 3);
  });

  it('the both-on total is the sum of the two pair transconductances', () => {
    expect(relErr(res.values.gm_mid, 2 * gm)).toBeLessThan(1e-9);
    expect(relErr(res.values.gm_min, gm)).toBeLessThan(1e-9);
  });

  it('matched complementary pairs give the classic gm ratio of 2', () => {
    expect(relErr(res.values.gm_ratio, 2)).toBeLessThan(1e-9);
  });

  it('the supply pays for both pairs, which is the mid-supply worst case', () => {
    // Both tails, 20 µA each. The stage only draws this much where both pairs conduct; toward
    // either rail one of them shuts off, so the equation is deliberately the pessimistic reading.
    expect(relErr(res.values.I_q, 20e-6 + 20e-6)).toBeLessThan(1e-9);
  });
});

describe('tier4 goldens: Class-AB output stage (Monticelli)', () => {
  const res = runSheet(sheet('class-ab-output-monticelli'), table);
  // Defaults: both output devices at I_q 20 µA, gm/ID 8, L 0.5 µm, V_out 0.9 V.

  it('both output devices carry the quiescent current exactly', () => {
    expect(relErr(res.values.mn__id, 20e-6)).toBeLessThan(1e-9);
    expect(relErr(res.values.mp__id, 20e-6)).toBeLessThan(1e-9);
  });

  it('output swing is the supply minus the two saturation voltages', () => {
    const vdsat = vdsatDemo(VGS_GMID8_L05, 0.5e-6);
    expect(relErr(res.values.swing, 1.8 - 2 * vdsat)).toBeLessThan(1e-2);
  });

  it('the translinear vgs sum is the two output-device gate drives', () => {
    expect(relErr(res.values.vgs_sum, 2 * VGS_GMID8_L05)).toBeLessThan(1e-2);
  });

  it('reports the sum the bias branch must produce, and checks no typed battery against it', () => {
    // The two output devices determine the sum; a typed battery voltage checked against it only
    // restated that, and failed wherever the table moved the gate drives. The bias branch that
    // produces it is not drawn, so the sheet reports the equation and every check it keeps is
    // about the stage itself.
    const doc = sheet('class-ab-output-monticelli');
    expect(doc.params.map((p) => p.name)).not.toContain('V_bat');
    expect(doc.equations.find((r) => r.name === 'vgs_sum')!.expr).toBe('mn__vgs + abs(mp__vgs)');
    expect(doc.checks.map((c) => c.id)).toEqual(['swing-spec']);
    expect(res.checks.map((c) => c.id)).toEqual(['swing-spec']);
    expect(res.verdict?.verdict).toBe('compliant');
    // Moving the gate drives moves the reported sum, by 2 × (vgs(7) − vgs(8)) = 78 mV here, and
    // nothing fails over it.
    const harder = runSheet(withParams(doc, { gm_id_n: 7, gm_id_p: 7 }), table);
    expect(harder.values.vgs_sum).toBeGreaterThan(res.values.vgs_sum + 0.07);
    expect(harder.verdict?.verdict).toBe('compliant');
  });

  it('output resistance is the two devices in parallel — they conduct together at quiescent', () => {
    // Same current, same L, same |vds| on both sides, so the node is (VA + vds)/(2*I_q). This
    // is a class-AB output stage: at quiescent both devices are on, which is why both gds load
    // the node rather than one. The push-pull transconductance sums for the same reason.
    expect(relErr(res.values.Rout, stage2Rout(20e-6, 0.5e-6, 0.9))).toBeLessThan(1e-9);
    expect(relErr(res.values.gm_out * res.values.Rout, 8 * (VA_PER_L * 0.5e-6 + 0.9))).toBeLessThan(
      1e-9,
    );
  });
});

/** Output resistance of a follower whose device carries a held current into the drain that a
 *  feedback device senses. That drain moves by (gm + gmb + gds)/gds of the input device for each
 *  volt at the output, and the feedback device returns its gm times that, beside its own gds. */
const shuntFedRout = (gmIn: number, gdsIn: number, gmFb: number, gdsFb: number): number =>
  1 / ((gmFb * (gmIn + gmbOf(gmIn) + gdsIn)) / gdsIn + gdsFb);

describe('tier4 goldens: Super source follower', () => {
  const res = runSheet(sheet('super-source-follower'), table);
  // Defaults: in and fb both 50 µA, gm/ID 10, L 0.5 µm; the output node (the feedback device's
  // drain-source voltage) is stated at 0.3 V.
  const gmIn = 10 * 50e-6;
  // The input device's drain sits on the feedback device's gate, one feedback gate-source voltage
  // above ground: vgs(10) = 0.610 V. Its source is the output, so its drain-source voltage is the
  // difference — nothing here is typed.
  const vdsIn = VGS_GMID10_L05 - 0.3;

  it('input transconductance is exact', () => {
    expect(relErr(res.values.gm_in, gmIn)).toBeLessThan(1e-9);
  });

  it('output resistance is the inverse of the feedback and the feedback device’s own gds', () => {
    // The output node is the input device's source, so gmb adds to its gm, and the feedback
    // device's drain is the output, 0.3 V above ground. gds = ID/(VA + vds) is exact.
    const gdsIn = gdsOf(50e-6, L05, vdsIn);
    const gdsFb = gdsOf(50e-6, L05, 0.3);
    const gmFb = 10 * 50e-6;
    expect(relErr(res.values.Rout, shuntFedRout(gmIn, gdsIn, gmFb, gdsFb))).toBeLessThan(1e-3);
    const plain = 1 / (gmIn + gmbOf(gmIn) + gdsIn);
    expect(relErr(res.values.Rout_plain, plain)).toBeLessThan(1e-3);
    // Well below the plain follower it replaces — that reduction is the point of the stage.
    expect(res.values.Rout).toBeLessThan(res.values.Rout_plain / 10);
  });

  it('the input device sits between the feedback device’s gate and the output', () => {
    expect(relErr(res.values.vds_in, vdsIn)).toBeLessThan(1e-3);
    // Raising the output by 50 mV takes the same 50 mV off the input device: one branch.
    const up = runSheet(withParams(sheet('super-source-follower'), { vds_fb: 0.35 }), table);
    expect(up.values.vds_in - res.values.vds_in).toBeCloseTo(-0.05, 6);
  });

  // The input device's source is the output node, 0.3 V above its body at ground, so its
  // gate-source voltage is the body-grounded vgs(10) plus BODY_FACTOR × 0.3 V:
  // 0.610063 + 0.06 = 0.670063 V.
  const vgsIn = vgsAtBody(VGS_GMID10_L05, 0.3);

  it('reports the input level the output node hangs under', () => {
    // The input device's gate is its source (the output, 0.3 V) plus its gate-source voltage:
    // 0.970063 V.
    expect(relErr(res.values['V(vin)'], 0.3 + vgsIn)).toBeLessThan(1e-3);
  });

  it('the DC level shift is the input follower vgs', () => {
    expect(relErr(res.values.level_shift, vgsIn)).toBeLessThan(1e-2);
  });

  it('the supply pays both sources, which together are what the feedback device sinks', () => {
    // The bias source feeds the input device I_in; the output source adds I_fb − I_in at the
    // output; the feedback device sinks the two. At the shipped I_fb = I_in = 50 µA the output
    // source carries nothing, so the supply pays 50 µA.
    expect(relErr(res.values.I_q, 50e-6)).toBeLessThan(1e-9);
    expect(res.values.I_q).toBe(block(res, 'fb').id);
  });

  it('draws the output source that makes it a super source follower, and the output balances', () => {
    // The source is an ideal current from the supply into the output worth I_fb − I_in, so the
    // feedback device carries its own current while the input device keeps the bias source's.
    // With I_fb raised to 80 µA it carries 30 µA, and the currents at the output add to zero:
    // 50 µA in from the input device's source, 30 µA from the output source, 80 µA out through
    // the feedback device's drain.
    const doc = sheet('super-source-follower');
    expect(doc.elements).toEqual([
      { name: 'ix', kind: 'I', between: ['vdd', 'x'], value: 'I_in' },
      { name: 'iout', kind: 'I', between: ['vdd', 'out'], value: 'I_fb - I_in' },
    ]);
    const at = (r: SheetResult, wire: string) => r.nodes!.balance.find((b) => b.wire === wire)!;
    const branch = (r: SheetResult, wire: string, terminal: string): number =>
      at(r, wire).branches.find((b) => b.terminal === terminal)!.current;
    expect(branch(res, 'out', 'iout')).toBe(0);
    const raised = runSheet(withParams(doc, { I_fb: 80e-6 }), table);
    expect(raised.nodes!.state).toBe('checked-clean');
    expect(block(raised, 'fb').id).toBe(80e-6);
    expect(block(raised, 'in').id).toBe(50e-6);
    expect(relErr(branch(raised, 'out', 'iout'), 30e-6)).toBeLessThan(1e-12);
    expect(relErr(branch(raised, 'out', 'in.s'), 50e-6)).toBeLessThan(1e-12);
    expect(relErr(branch(raised, 'out', 'fb.d'), -80e-6)).toBeLessThan(1e-12);
    expect(Math.abs(at(raised, 'out').residual)).toBeLessThan(1e-18);
    expect(relErr(raised.values.I_q, 80e-6)).toBeLessThan(1e-12);
    // The feedback device's gm grows with its current, and Rout falls with it: gm_fb = 10·80 µA.
    // The input device is untouched, node X included, since gm/ID 10 still sets the feedback
    // device's gate-source voltage.
    const rout = shuntFedRout(gmIn, gdsOf(50e-6, L05, vdsIn), 10 * 80e-6, gdsOf(80e-6, L05, 0.3));
    expect(relErr(raised.values.Rout, rout)).toBeLessThan(1e-3);
  });

  it('input capacitance is one input gate at the width the sizing landed on', () => {
    expect(relErr(res.values.cgg_in, cggOf(res.values.in__W, 0.5e-6))).toBeLessThan(1e-9);
  });
});

describe('tier4 goldens: Flipped voltage follower', () => {
  const res = runSheet(sheet('flipped-voltage-follower'), table);
  // Defaults: in and fb both 50 µA, gm/ID 10, L 0.5 µm, V_out 0.3 V.
  const gm = 10 * 50e-6;
  // Node X is the feedback device's gate above its grounded source, so it is that device's own
  // gate-source voltage: vgs(10) = 0.610 V. The input device sits between node X and the output,
  // so its drain-source voltage is the difference — nothing here is typed.
  const vdsIn = VGS_GMID10_L05 - 0.3;
  const gdsIn = gdsOf(50e-6, L05, vdsIn);
  // The feedback device's drain is the output, 0.3 V above its grounded source.
  const gdsFb = gdsOf(50e-6, L05, 0.3);

  it('the internal node is the FEEDBACK device’s own gate-source voltage', () => {
    expect(relErr(res.values.V_x, VGS_GMID10_L05)).toBeLessThan(1e-3);
    // At the shipped defaults both devices sit at gm/ID 10 and the same length, so a value read
    // at those defaults cannot tell which child the node follows. Split them: move the feedback
    // device to gm/ID 12 and leave the input device at 10. The node must land on the FEEDBACK
    // device's vgs, the input device's transconductance must not budge, and its drain-source
    // voltage must absorb the whole change.
    const doc = sheet('flipped-voltage-follower');
    const split = runSheet(withNumbers(doc, { 'fb.gm_id': 12 }), table);
    expect(relErr(split.values.V_x, VGS_GMID12_L05)).toBeLessThan(1e-3);
    expect(relErr(split.values.gm_in, gm)).toBeLessThan(1e-9);
    // Rout rides the input device's gds, which follows the node: vds_in = vgs_fb(12) - V_out.
    // The output is that device's source, 0.3 V above its body, so gmb adds to its gm; gmb rides
    // the interpolated gm, so this holds at interpolation order.
    const gdsSplit = gdsOf(50e-6, L05, VGS_GMID12_L05 - 0.3);
    expect(relErr(split.values.Rout, shuntFedRout(gm, gdsSplit, 12 * 50e-6, gdsFb))).toBeLessThan(
      1e-3,
    );
  });

  it('output resistance follows the derived node through the input device’s gds', () => {
    // The output is the input device's source while its body is at ground, so the source-body
    // generator adds to its gm, the same form as the super source follower's. gds = ID/(VA + vds)
    // is exact in the demo at any vds; gmb = 0.2·gm rides the interpolated gm, so this asserts at
    // interpolation order.
    expect(relErr(res.values.Rout, shuntFedRout(gm, gdsIn, gm, gdsFb))).toBeLessThan(1e-3);
    const { in__gmb, in__gds, fb__gds } = res.values;
    const seen = gm + in__gmb + in__gds;
    expect(relErr(res.values.Rout, 1 / ((gm * seen) / in__gds + fb__gds))).toBeLessThan(1e-9);
    expect(relErr(res.values.Rout_plain, 1 / seen)).toBeLessThan(1e-9);
    expect(res.values.Rout).toBeLessThan(res.values.Rout_plain / 10);
  });

  it('the shunt feedback device shares the input branch, so the supply pays 50 µA once', () => {
    // The bias source feeds node X, the input device carries that current down to the output
    // node, and the feedback device reuses it on the way to ground: one stacked branch, one
    // supply current. Biasing the output node separately is what would add current on top.
    expect(relErr(res.values.I_q, 50e-6)).toBeLessThan(1e-9);
  });

  it('one current is typed, and the output balances at any value of it', () => {
    // The bias source's I_in is typed once, on the source itself; the input device and the feedback
    // device are in series with it, and they are the only devices on the output node. So no value of it can leave
    // the output unbalanced: at 80 µA the input device's source brings 80 µA in and the feedback
    // device's drain takes 80 µA out.
    const doc = sheet('flipped-voltage-follower');
    expect(doc.params.map((p) => p.name)).not.toContain('I_fb');
    expect(block(res, 'in').id).toBe(block(res, 'fb').id);
    const raised = runSheet(withParams(doc, { I_in: 80e-6 }), table);
    expect(raised.nodes!.state).toBe('checked-clean');
    const out = raised.nodes!.balance.find((b) => b.wire === 'out')!;
    expect(Object.fromEntries(out.branches.map((b) => [b.terminal, b.current]))).toEqual({
      'fb.d': -80e-6,
      'in.s': 80e-6,
    });
    expect(out.residual).toBe(0);
  });

  it('branch headroom is the two stacked saturation voltages', () => {
    // Unmoved by the node derivation: vdsat is a function of the overdrive and L in the demo
    // model, and neither device's inversion level changed. The input device's source sits 0.3 V
    // above its body, which raises its gate-source voltage and its threshold by the same 60 mV,
    // so the body-grounded vgs(10) is the right argument for both devices.
    expect(relErr(res.values.headroom, 2 * vdsatDemo(VGS_GMID10_L05, 0.5e-6))).toBeLessThan(1e-2);
  });

  it('input capacitance is one input gate at the width the sizing landed on', () => {
    expect(relErr(res.values.cgg_in, cggOf(res.values.in__W, 0.5e-6))).toBeLessThan(1e-9);
  });
});

describe('tier4 goldens: Fully differential telescopic OTA', () => {
  const doc = sheet('fd-telescopic-ota');
  const res = runSheet(doc, table);
  // Defaults: the bias reference programmed to I_tail = 40 µA at gm/ID 12, the tail device on its
  // gate with its drain on the tail node V_s; gm/ID in 16 at 1 µm; cascodes 12 and load 8, both at
  // 0.5 µm like the tail; V_out 0.95, VDD 1.8, and the input common mode CM_dc 0.95 V. The tail node
  // is solved so the pair's gate sits at CM_dc; the node is the pair's source and its body bias, so
  //   V_s = (0.95 − vgs(16))/1.2
  // Each side carries half of what the tail delivers:
  //   tail device  (2.5 + V_s)/(2.5 + vgs(12))
  // The cascode gates are drawn bias branches, each with 5 µA of its own. The NMOS one is a stacked
  // replica: a 2 µm diode at gm/ID 17.5 with a 2 µm device at the cascodes' gm/ID 12 on it. The PMOS
  // one is a single 2 µm diode at gm/ID 3.5 under the supply. The nodes under the cascodes are solved
  // under those gates and read from the result:
  //   V_a  the NMOS cascode at gm/ID 12 hangs under the stack's top: (gate − vgs(12))/1.2
  //   V_b  the PMOS cascode at gm/ID 12 sits on the diode's gate, with its body at the supply:
  //        gate = V_b − vgs(12) − 0.2·(1.8 − V_b), so V_b = (gate + vgs(12) + 0.36)/1.2
  const va = VA_PER_L * 0.5e-6;
  const I_TAIL = 40e-6;
  const L_IN = 1e-6;
  const V_S = sourceNodeUnder(0.95, vgsAtGmId(16, L_IN));
  const iSide = (I_TAIL / 2) * ((va + V_S) / (va + VGS_GMID12_L05));
  const gmIn = 16 * iSide;
  const baseN = vgsAtGmId(17.5, 2e-6);
  const GATE_N = baseN + vgsAtGmId(12, 2e-6) + BODY_FACTOR * baseN;
  const V_A_CF = sourceNodeUnder(GATE_N, VGS_GMID12_L05);
  const GATE_P = 1.8 - vgsAtGmId(3.5, 2e-6);
  const V_B_CF = (GATE_P + VGS_GMID12_L05 + BODY_FACTOR * 1.8) / (1 + BODY_FACTOR);
  const V_A = res.values['V(an)'];
  const V_B = res.values['V(bn)'];
  // Every device in a side carries the same current. Each cascode, at gm/ID 12, passes on what the ro
  // of the device under it leaves.
  const ro = (vds: number): number => 1 / gdsOf(iSide, 0.5e-6, vds);
  const roIn = 1 / gdsOf(iSide, L_IN, V_A - V_S);
  const kA = cascodeShare(ro(0.95 - V_A), 12 * iSide, roIn);
  const kB = cascodeShare(ro(V_B - 0.95), 12 * iSide, ro(1.8 - V_B));

  it('the cascode gates are drawn bias branches, and the nodes under them follow the branches', () => {
    expect(relErr(res.values.cbn__V_c, GATE_N)).toBeLessThan(1e-3);
    expect(relErr(V_A, V_A_CF)).toBeLessThan(2e-3);
    expect(relErr(V_B, V_B_CF)).toBeLessThan(1e-3);
    expect(V_A + res.values.cascn__vgs).toBeCloseTo(res.values.cbn__V_c, 6);
    expect(relErr(res.values.cbp__V_b, GATE_P)).toBeLessThan(1e-3);
    expect(V_B - res.values.cascp__vgs).toBeCloseTo(res.values.cbp__V_b, 6);
    // Nothing holds either gate; the loads' gate is the common-mode loop's, which the sheet does
    // not draw, so it alone stays a port.
    expect(doc.ports).toEqual(['vbp']);
    for (const node of ['vcn', 'vcp']) expect([node, node in doc.levels!]).toEqual([node, false]);
    expect(
      res.blocks!.find((b) => b.name === 'cbn')!.checks.find((c) => c.id === 'stack-fits')!.status,
    ).toBe('pass');
  });

  it('one current is typed, into the bias reference, and the tail is on its gate', () => {
    expect(block(res, 'bias.ref').id).toBe(I_TAIL);
    expect(res.values.tail__id).toBe(2 * block(res, 'in').id);
    for (const name of ['cascn', 'cascp', 'load'])
      expect([name, block(res, name).id]).toEqual([name, block(res, 'in').id]);
    expect(block(res, 'tail').W).toBe(block(res, 'bias.ref').W);
    expect(relErr(block(res, 'tail').vgs, block(res, 'bias.ref').vgs)).toBeLessThan(1e-12);
    expect(block(res, 'tail').bias?.vds).toBe(res.values['V(tail)']);
    // The tail node sits below the reference's diode drop, so the tail under-delivers by
    // 1 − 0.889871 = 11.01 %. Compared as an error; 1e-2 of it is 3.5 mV of drain voltage.
    expect(relErr(1 - res.values.tail__id / I_TAIL, 1 - (2 * iSide) / I_TAIL)).toBeLessThan(1e-2);
  });

  it('is entered from the common mode: the tail node is solved so the inputs sit at CM_dc', () => {
    // CM_dc is the application's: the two inputs are imposed at it, and the tail node is found.
    expect([doc.levels!.vinp, doc.levels!.vinn]).toEqual(['CM_dc', 'CM_dc']);
    expect(res.solve).toEqual({ kind: 'settled' });
    expect(Math.abs(res.values.CM_in - 0.95)).toBeLessThan(1e-6);
    // 1e-3 of the node is 0.3 mV: the body-bias slices it falls between, interpolated.
    expect(relErr(res.values['V(tail)'], V_S)).toBeLessThan(1e-3);
    expect(res.nodes!.state).toBe('checked-clean');
    // A lower common mode takes the tail node down with it, 1/1.2 of the step.
    const lower = runSheet(withParams(doc, { CM_dc: 0.9 }), table);
    expect(relErr(res.values['V(tail)'] - lower.values['V(tail)'], 0.05 / 1.2)).toBeLessThan(1e-2);
  });

  it('the cascoded gain matches k_a·gm_in·(Rdown ∥ Rup) from the branch closed forms', () => {
    // The current cancels out of the gain. Each branch is the cascode's ro times 1 + (gm + gmb)·ro of the device under it, plus that ro, with the
    // cascodes at gm/ID 12 and gmb = 0.2·gm.
    const rDown = cascodeRout(ro(0.95 - V_A), 12 * iSide, roIn);
    const rUp = cascodeRout(ro(V_B - 0.95), 12 * iSide, ro(1.8 - V_B));
    expect(relErr(res.values.Rdown, rDown)).toBeLessThan(1e-2);
    expect(relErr(res.values.Rup, rUp)).toBeLessThan(1e-2);
    expect(relErr(res.values.k_a, kA)).toBeLessThan(1e-3);
    expect(relErr(res.values.Av, kA * gmIn * par(rDown, rUp))).toBeLessThan(1e-2);
    // …and Rout is that same parallel combination, which the gain equation already reads through.
    expect(relErr(res.values.Rout, par(rDown, rUp))).toBeLessThan(1e-2);
    expect(relErr(res.values.Av, kA * gmIn * res.values.Rout)).toBeLessThan(1e-3);
    const v = res.values;
    expect(relErr(v.Av, v.Gm_out * v.Rout)).toBeLessThan(1e-12);
    expect(relErr(v.Gm_out, v.k_a * v.gm_in)).toBeLessThan(1e-12);
    const share = (g: number, own: number, below: number): number =>
      (g + 1 / own) / (g + 1 / own + 1 / below);
    expect(relErr(v.k_a, share(v.cascn__gm + v.cascn__gmb, v.cascn__ro, v.in__ro))).toBeLessThan(
      1e-12,
    );
    expect(relErr(v.k_b, share(v.cascp__gm + v.cascp__gmb, v.cascp__ro, v.load__ro))).toBeLessThan(
      1e-12,
    );
    expect(
      relErr(v.Rdown, v.cascn__ro * (1 + (v.cascn__gm + v.cascn__gmb) * v.in__ro) + v.in__ro),
    ).toBeLessThan(1e-12);
    expect(
      relErr(v.Rup, v.cascp__ro * (1 + (v.cascp__gm + v.cascp__gmb) * v.load__ro) + v.load__ro),
    ).toBeLessThan(1e-12);
  });

  it('input capacitance is the gate of one input device', () => {
    // Composition golden: the input child does not expose its sized width, so what is pinned is
    // which gate the equation reads — one input device, per input terminal, half-circuit like the
    // gain above.
    expect(res.values.cgg_in).toBe(res.values.in__cgg);
  });

  it('the supply-current line item is what the tail delivers plus the CMFB budget', () => {
    // 37.357 µA + 10 µA. The reference branch is shared bias and is not counted.
    expect(relErr(res.values.I_q, 2 * iSide + 10e-6)).toBeLessThan(1e-3);
    expect(relErr(res.values.I_q, res.values.tail__id + 10e-6)).toBeLessThan(1e-12);
  });

  it('input noise counts both input devices and both load current sources', () => {
    // Each device's thermal density is sqrt(4kTγ·(gm + gmb))/gm, which with the demo's
    // gmb = 0.2·gm is sqrt(4kTγ·1.2/gm). A load's noise current reaches the output through the PMOS
    // cascode at k_b, and the signal through the NMOS one at k_a, so it is referred to the input by
    // r·gm_load/gm_in with r = k_b/k_a = 0.990. The two sides together give
    // 2·4kTγ·1.2/gm_in·(1 + r²·gm_load/gm_in). The load runs at gm/ID 8 on the side's current
    // against the pair's 16, so the loads raise the pair's own density by about sqrt(1 + 1/2) = 1.22.
    const r = kB / kA;
    const gmLoad = 8 * iSide;
    const vn = Math.sqrt(2 * (vnthM(gmIn) ** 2 + (vnthM(gmLoad) * r * (gmLoad / gmIn)) ** 2));
    expect(relErr(res.values.vn_in, vn)).toBeLessThan(1e-3);
    const { in__vnth_m, load__vnth_m, load__gm, k_b, Gm_out } = res.values;
    expect(relErr(k_b, kB)).toBeLessThan(1e-3);
    expect(
      relErr(
        res.values.vn_in,
        Math.SQRT2 * Math.hypot(in__vnth_m, (load__vnth_m * k_b * load__gm) / Gm_out),
      ),
    ).toBeLessThan(1e-12);
    // The load term follows the load: at a lower gm/ID its gm, and its share, both fall.
    const quiet = runSheet(withNumbers(doc, { 'load.gm_id': 4 }), table);
    expect(
      relErr(quiet.values.vn_in, Math.SQRT2 * vnthM(gmIn) * Math.sqrt(1 + (r ** 2 * 4) / 16)),
    ).toBeLessThan(1e-3);
  });

  it('differential swing is twice the range left after four cascode vdsat drops', () => {
    const v16 = vdsatDemo(vgsAtGmId(16, L_IN), L_IN); // input pair, gm/ID 16 at 1 µm
    const v12 = vdsatDemo(VGS_GMID12_L05, 0.5e-6); // cascodes, gm/ID 12
    const v8 = vdsatDemo(VGS_GMID8_L05, 0.5e-6); // load, gm/ID 8
    const swing = 2 * (1.8 - v16 - 2 * v12 - v8 - 0.3);
    expect(relErr(res.values.swing_diff, swing)).toBeLessThan(1e-2);
  });

  it('every device in the stack declares that it must stay saturated', () => {
    expect(Object.keys(regionsIn(doc))).toEqual([
      'tail',
      'in',
      'in_b',
      'cascn',
      'cascn_b',
      'cascp',
      'cascp_b',
      'load',
      'load_b',
    ]);
    const across = {
      tail: res.values['V(tail)'],
      in: V_A - res.values['V(tail)'],
      cascn: 0.95 - V_A,
      cascp: V_B - 0.95,
      load: 1.8 - V_B,
    };
    for (const [name, vds] of Object.entries(across)) {
      const c = regionOf(res, name);
      expect([name, c.kind, c.status]).toEqual([name, 'physical', 'pass']);
      expect([name, relErr(c.lhsValue!, vds) < 1e-9]).toEqual([name, true]);
    }
    // A common mode of 0.72 V leaves the tail node (0.72 − vgs(16))/1.2 = 0.173 V, short of the
    // tail device's 0.192 V saturation voltage.
    const low = runSheet(withParams(doc, { CM_dc: 0.72 }), table);
    expect(hardFailsIn(low)).toContain('tail.region');
  });
});

describe('tier4 goldens: Fully differential two-stage OTA', () => {
  const doc = sheet('fd-two-stage-ota');
  const res = runSheet(doc, table);
  const v = res.values;
  // Defaults mirror the single-ended Miller OTA; FD adds two stage-2 branches + CMFB, and its
  // stage-1 loads are current sources, so the two sides of the first stage are alike. Each
  // stage-2 load is a mirror output of the bias reference at K2 = 3 times its width, with its
  // drain at the 0.9 V output, so it delivers
  //   3 × 20 µA × (2.5 + 0.9)/(2.5 + 0.610063) = 65.593 µA
  // and the second-stage device on its side is handed what it delivers.
  /** What each side of the first stage is handed: half of what the tail delivers, 9.199 µA. */
  const iHalf = (I1 / 2) * TAIL_RATIO;
  const gm1 = 12 * iHalf;
  /** What each stage-2 load delivers, and each second-stage device carries. */
  const i2 = stage2Current(VGS_GMID10_L05);
  const gm2 = 12 * i2;
  /** The stage-1 output: the input device and its current-source load, both at that current. */
  const rout1 = 1 / (gdsOf(iHalf, L05, V_1 - V_TAIL) + gdsOf(iHalf, L05, 1.8 - V_1));
  const rout = stage2Rout(i2, L05, 0.9);
  // The capacitances of one side, at the widths that the sizing gives. The stage-1 output has the second
  // stage's gate and two drains. The output has the load and the second stage's two drains.
  const cgd = cgdOf(v.s2__W);
  const c1 = cggOf(v.s2__W, L05) - cgd + cddOf(v.ld1__W, L05) + cddOf(v.in__W, L05);
  const c2 = C_LOAD + cddOf(v.s2__W, L05) - cgd + cddOf(v.ld2__W, L05);

  it('one current is typed, the tail is one gate node, and each stage-2 load is a third device on it', () => {
    // The programmed current goes into the bias reference and nowhere else: the stage-1 load and
    // the input device under it are HANDED half of what the tail delivers, to the last bit, and
    // each second-stage device is handed what its load delivers.
    expect(block(res, 'bias.ref').id).toBe(I1);
    expect(v.tail__id).toBe(2 * block(res, 'in').id);
    expect(block(res, 'ld1').id).toBe(block(res, 'in').id);
    expect(block(res, 's2').id).toBe(v.ld2__id);
    expect(block(res, 'tail').W).toBe(block(res, 'bias.ref').W);
    expect(relErr(block(res, 'tail').vgs, block(res, 'bias.ref').vgs)).toBeLessThan(1e-12);
    expect(block(res, 'ld2').W).toBe(K2 * block(res, 'bias.ref').W);
    expect(relErr(block(res, 'ld2').vgs, block(res, 'bias.ref').vgs)).toBeLessThan(1e-12);
    // Both loads sit on the reference's gate wire, so the sheet draws a generator for every NMOS
    // gate it has and exposes no NMOS bias port; the stage-1 loads' gate stays the CMFB loop's.
    for (const [name, d] of [
      ['ld2', 'outp'],
      ['ld2_b', 'outn'],
    ])
      expect(doc.transistors.find((t) => t.name === name)?.nodes).toEqual({
        d,
        g: 'vbn',
        s: 'gnd',
        b: 'gnd',
      });
    expect(doc.ports).toEqual(['vbp']);
    expect(doc.params.map((p) => p.name)).not.toContain('I2');
  });

  it('each stage-2 load overshoots K2 times its reference by the drain-voltage ratio', () => {
    // Its drain is the 0.9 V output, above the reference's 0.610 V diode drop, so it delivers
    // 9.32 % more than K2·I1: 65.59 µA. 1e-2 of that error is 3 mV of drain voltage.
    expect(relErr(v.ld2__id / (K2 * I1) - 1, i2 / (K2 * I1) - 1)).toBeLessThan(1e-2);
    expect(v.ld2__id).toBeGreaterThan(K2 * I1);
  });

  it('the tail misses its reference by the drain-voltage ratio of the demo model', () => {
    // The tail node (0.361 V) sits below the reference's diode drop (0.610 V), so the tail
    // under-delivers by 1 − 0.919857 = 8.01 %. 1e-2 of that error is 2 mV of drain voltage.
    expect(relErr(1 - v.tail__id / I1, 1 - TAIL_RATIO)).toBeLessThan(1e-2);
  });

  it('bandwidth and slew follow what the tail delivers; the RHP zero is the second stage’s', () => {
    // The input device's gm is (gm/ID)·id with both given, and its id is half of 18.40 µA. The
    // gain times the dominant pole is less than the 5.86 MHz that gm1/(2π·Cc) gives, because the second
    // stage's gain is only 20.
    expect(relErr(v.gm1, 12 * block(res, 'in').id)).toBeLessThan(1e-9);
    const { p1 } = millerPoles(gm2, [rout1, c1], [rout, c2], CC + cgd);
    expect(relErr(v.p1, p1)).toBeLessThan(1e-3);
    expect(relErr(v.GBW, gm1 * rout1 * gm2 * rout * p1)).toBeLessThan(1e-3);
    expect(v.GBW).toBeLessThan(gm1 / (2 * Math.PI * CC));
    expect(relErr(v.GBW, v.Av * v.p1)).toBeLessThan(1e-12);
    expect(relErr(v.z_rhp, gm2 / CC)).toBeLessThan(1e-3);
    // The second stage is sized at gm/ID 12 on the current its load hands it, so its gm is exact.
    expect(relErr(v.z_rhp, (12 * v.ld2__id) / CC)).toBeLessThan(1e-9);
    // The stage-1 limit binds: 18.40 µA into 3 pF is slower than 65.59 µA into 5 pF.
    expect(relErr(v.SR, Math.min((I1 * TAIL_RATIO) / CC, i2 / C_LOAD))).toBeLessThan(1e-3);
    expect(relErr(v.SR, v.tail__id / CC)).toBeLessThan(1e-12);
  });

  it('fu and the phase margin count the second pole and the pole of the resistor', () => {
    // Rz is 1/gm2 at the design point, so the RHP zero is at infinity and adds no lag; z_rhp stays as the
    // uncompensated reference point asserted above. The sheet takes the gain above the dominant pole as
    // GBW/f, which reads high by the part 1/(2·Av²), 1e-5 here.
    const { p2, p3 } = millerPoles(v.gm2, [v.Rout1, c1], [v.Rout, c2], CC + cgd);
    expect(relErr(v.p2, p2)).toBeLessThan(1e-9);
    expect(relErr(v.p3, p3)).toBeLessThan(1e-9);
    expect(relErr(v.fu, unityCrossing(v.Av, [v.p1, v.p2]))).toBeLessThan(1e-4);
    expect(res.checks.find((c) => c.id === 'gbw-spec')?.lhsValue).toBe(v.fu);
    expect(relErr(v.PM, 90 - lagAt(v.fu, p2) - lagAt(v.fu, p3))).toBeLessThan(1e-9);
  });

  it('the stage-1 output level is what the stage-2 gate needs, not a typed number', () => {
    // V1 is the stage-2 gate, so it sits one stage-2 vgs below the supply: for gm/ID 12 at
    // L 0.5 µm that is 1.8 - 0.567023 = 1.232977 V. The netlist puts each stage-1 output on the
    // stage-2 gate of its side, and the loop through the stage-1 drains and that gate closes.
    expect(relErr(v.V1, V_1)).toBeLessThan(1e-3);
    expect(res.nodes!.state).toBe('checked-clean');
    expect(relErr(res.nodes!.levels.o1n.level, v.V1)).toBeLessThan(1e-9);
  });

  it('the output interface is the stage-2 node, named, plus the input gate', () => {
    // s2 and ld2 carry one current at |vds| = 0.9 V, so the node is half of one device's r_o, and
    // the current cancels against gm = 12·I: Av2 = 12·(VA + 0.9)/2 = 20.4, whatever the load
    // delivers.
    expect(relErr(v.Rout, stage2Rout(i2, L05, 0.9))).toBeLessThan(1e-3);
    expect(relErr(v.Rout, stage2Rout(v.ld2__id, L05, 0.9))).toBeLessThan(1e-9);
    expect(relErr(v.Av2, (12 * (VA05 + 0.9)) / 2)).toBeLessThan(1e-9);
    expect(relErr(v.Av2, v.gm2 * v.Rout)).toBeLessThan(1e-12);
    expect(v.cgg_in).toBe(v.in__cgg);
  });

  it('stage-1 gain follows from the two levels that derived node fixes', () => {
    // The input device's drain is V1 = VDD - vgs(12) = 1.232977 V and its source the tail node
    // at 0.360814 V, so its drain-source voltage is 0.872163 V. The stage-1 load carries the
    // rest of the supply, VDD - V1 = vgs(12). Both carry the half current the tail delivers,
    // which cancels against the input gm: the gain is the same 19.27 a typed 10 µA would give.
    const gdsIn = gdsOf(iHalf, L05, V_1 - V_TAIL);
    const gdsLd1 = gdsOf(iHalf, L05, VGS_GMID12_L05);
    expect(relErr(v.Av1, gm1 / (gdsIn + gdsLd1))).toBeLessThan(1e-3);
  });

  it('the tail device keeps its headroom, and a common mode that takes it away is refused', () => {
    // The tail device shares its reference's gate, so its saturation voltage is the reference's:
    // 0.360814 − vdsat(vgs(10)) = 0.126 V of headroom at the default common mode.
    expect(relErr(v.tail_headroom, V_TAIL - vdsatDemo(VGS_GMID10_L05, L05))).toBeLessThan(1e-2);
    expect(relErr(v.tail_headroom, v['V(tail)'] - v.tail__vdsat)).toBeLessThan(1e-12);
    // The tail declares that it must stay saturated: a physical check on the tail device, the
    // tail node against the same saturation voltage.
    expect(regionOf(res, 'tail').status).toBe('pass');
    expect(regionOf(res, 'tail').lhsValue).toBe(v['V(tail)']);
    // A common mode of 0.75 V leaves the tail node (0.75 − 0.567023)/1.2 = 0.152 V, under the
    // tail device's 0.235 V. The declaration is physical, so the sheet is no longer compliant.
    const low = runSheet(withParams(doc, { CM_dc: 0.75 }), table);
    expect(low.values.tail_headroom).toBeLessThan(0);
    expect(regionOf(low, 'tail').status).toBe('fail');
    expect(low.verdict?.verdict).toBe('non-compliant');
  });

  it('total supply current is the two stage-2 branches, what the tail delivers, and the CMFB budget', () => {
    // 2 × 65.59 µA + 18.40 µA + 10 µA. The reference branch is shared bias and is not counted.
    expect(relErr(v.I_q, 2 * i2 + I1 * TAIL_RATIO + 10e-6)).toBeLessThan(1e-3);
    expect(relErr(v.I_q, 2 * v.ld2__id + v.tail__id + 10e-6)).toBeLessThan(1e-12);
    // FD output swing doubles the single-ended range set by the two output vdsats. The stage-2
    // load is on the reference's gate, so its saturation voltage is the reference's, at vgs(10).
    const swing = 2 * (1.8 - vdsatDemo(VGS_GMID12_L05, L05) - vdsatDemo(VGS_GMID10_L05, L05));
    expect(relErr(v.swing_diff, swing)).toBeLessThan(1e-2);
  });

  it('held at another condition, the first stage follows its tail', () => {
    // Every width is the sized one. The reference keeps the current it is programmed to, so at
    // half the current density it needs a higher gate voltage, and the tail device follows it
    // there instead of being handed 20 µA; the load and the input device are handed half of
    // what it delivers at the tail node this condition leaves it. The stage-2 loads follow the
    // same gate, so the second stage is handed what they deliver there, not a typed number.
    const [s, h] = sizedAndChecked(doc);
    for (const name of ['bias.ref', 'tail', 'ld2', 's2', 'ld1', 'in'])
      expect([name, block(h, name).W]).toEqual([name, block(s, name).W]);
    expect(block(h, 'bias.ref').id).toBe(I1);
    expect(block(h, 'bias.ref').vgs).toBeGreaterThan(block(s, 'bias.ref').vgs);
    expect(relErr(block(h, 'tail').vgs, block(h, 'bias.ref').vgs)).toBeLessThan(1e-12);
    expect(relErr(h.values.tail__id, 2 * block(h, 'in').id)).toBeLessThan(seriesTol(12));
    expect(relErr(block(h, 'ld1').id, block(h, 'in').id)).toBeLessThan(seriesTol(12));
    expect(h.values.tail__id).toBeLessThan(s.values.tail__id);
    const tail = (VA05 + h.values['V(tail)']) / (VA05 + block(h, 'bias.ref').vgs);
    expect(relErr(1 - h.values.tail__id / I1, 1 - tail)).toBeLessThan(1e-2);
    expect(relErr(block(h, 'ld2').vgs, block(h, 'bias.ref').vgs)).toBeLessThan(1e-12);
    expect(block(h, 's2').id).toBe(h.values.ld2__id);
  });
});
