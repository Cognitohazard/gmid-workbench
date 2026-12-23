// The checks of a sheet as signed margins: the ones its author wrote, and the one that the engine adds
// for the region a transistor must operate in. Pure; zero DOM.

import type { QAWarning, Scope } from '../types';
import type { TransistorLine } from './lines';
import { evalScalar } from './scalar';
import type { Sized } from './transistor';
import {
  CHECK_OPS,
  REGION_CHECK_ID,
  regionRequirement,
  type CheckOp,
  type CheckResult,
  type CheckStatus,
  type SheetDoc,
} from './types';

/** Floor for the relative-margin denominator so a zero bound cannot divide by zero. */
const TINY = 1e-300;

/**
 * Margins within this relative distance of zero snap to exactly 0. Two mechanisms park a
 * check ON its own boundary by construction: a spec set by its own givens (given
 * gm = 2π·GBW·CL, then check GBW >= GBW_target) lands within floating-point rounding, and
 * a range end lands CM_in within the constraint's landing tolerance of the very range end
 * the check compares it against (at most Settings.solveTolRel x the stated range's span, stretched
 * by the relation's slope — microvolts on a volt-scale node, ~1e-6 relative). Without the snap
 * either verdict is a coin flip. 1e-5 covers the constraint case with margin while staying two
 * orders below the ~0.05% the sizer resolves between table points — a check "failing" by
 * less than the data can distinguish is not failing, it is sitting on the boundary,
 * and the snap reads it as the deterministic near-miss (amber) that it is.
 */
export const MARGIN_SNAP_REL = 1e-5;

/** Evaluate one check's two sides and classify into a signed-margin CheckResult; `nearMiss` is
 *  the margin below which a pass reads amber (Settings.nearMiss). */
export function evalCheck(
  check: SheetDoc['checks'][number],
  values: Record<string, number>,
  scope: Scope,
  warn: (w: QAWarning) => void,
  nearMiss: number,
): CheckResult {
  const text = `${check.lhs} ${check.op} ${check.rhs}`;
  const lhs = evalScalar(check.lhs, values, scope, warn, `check "${check.id}" lhs`);
  const rhs = evalScalar(check.rhs, values, scope, warn, `check "${check.id}" rhs`);
  const said = { id: check.id, kind: check.kind, op: check.op, text };
  // A comparison the engine does not know has no meaning to judge the two sides by.
  if (!CHECK_OPS.has(check.op))
    return {
      ...classify(said, undefined, undefined, nearMiss),
      lhsValue: lhs ?? NaN,
      rhsValue: rhs ?? NaN,
    };
  return classify(said, lhs, rhs, nearMiss, check.tolPct);
}

/** A check's two sides, already evaluated, as a signed-margin CheckResult — the one reading of a
 *  comparison that authored checks and the engine's own region check share. A pass by a relative
 *  margin under `nearMiss` reads amber. */
function classify(
  check: Pick<CheckResult, 'id' | 'kind' | 'op' | 'text' | 'byDefault' | 'region'>,
  lhs: number | undefined,
  rhs: number | undefined,
  nearMiss: number,
  tolPct?: number,
): CheckResult {
  const lhsValue = lhs ?? NaN;
  const rhsValue = rhs ?? NaN;
  const base = { ...check, lhsValue, rhsValue };

  if (lhs === undefined || rhs === undefined || !Number.isFinite(lhs) || !Number.isFinite(rhs)) {
    return {
      ...base,
      margin: NaN,
      marginPct: NaN,
      rawMargin: NaN,
      status: 'na',
      detail: 'a side did not resolve to a finite number',
    };
  }

  let margin: number;
  if (check.op === '>=') margin = lhs - rhs;
  else if (check.op === '<=') margin = rhs - lhs;
  else {
    // '==' : the SIGNED distance INSIDE the tolerance band (≥ 0 ⟺ within tolerance ⟺ pass), so
    // the zero line is the real pass/fail boundary on the chart and in the margin column, exactly
    // like '>='/'<='. tolPct is relative to |rhs|, so it is inert when rhs is 0 (exact match only).
    margin = ((tolPct ?? 0) / 100) * Math.abs(rhs) - Math.abs(lhs - rhs);
  }
  // The operands are finite (guarded above) but the margin itself may not be — a
  // non-finite tolPct poisons the '==' arithmetic, and NaN compares false against 0,
  // which would read as a silent pass. A margin that did not compute is `na`, never pass.
  if (!Number.isFinite(margin)) {
    return {
      ...base,
      margin: NaN,
      marginPct: NaN,
      rawMargin: NaN,
      status: 'na',
      detail: 'margin did not compute to a finite number (check tolPct)',
    };
  }
  // Kept before the snap: the verdict wants the snapped value, a DERIVATIVE wants the honest
  // one (see CheckResult.rawMargin).
  const rawMargin = margin;
  // see MARGIN_SNAP_REL — a spec set by its own givens must not coin-flip on FP noise
  const snapped =
    margin !== 0 && Math.abs(margin) <= MARGIN_SNAP_REL * Math.max(Math.abs(lhs), Math.abs(rhs));
  if (snapped) margin = 0;
  const marginPct = margin / Math.max(Math.abs(rhs), TINY);

  let status: CheckStatus;
  if (margin < 0) status = 'fail';
  else if (snapped)
    // A SNAPPED zero always reads amber, whatever the operator: the check is sitting on
    // its boundary by construction, and for '==' the alternative would be worse than a
    // coin flip — a margin just OUTSIDE the tolerance band silently reading full pass.
    status = 'amber';
  else if (check.op === '==')
    status = 'pass'; // '==' is pass/fail only — no near-miss (amber) band
  else status = marginPct < nearMiss ? 'amber' : 'pass';
  return { ...base, margin, marginPct, rawMargin, status };
}

/**
 * The check of a device's region requirement (see regionRequirement): `abs(vds) >= vdsat` in
 * saturation, `abs(vds) <= vdsat` in triode, with the stated drain voltage and the sizing's vdsat.
 * A physical check like any authored one, so it gates feasibility, sweeps and compliance the same
 * way. Everything that leaves it without two numbers — no vdsat column, a device that did not
 * size, a region the validator refuses — reads `na`, which a hard check fails closed on.
 *
 * The magnitude is compared only where the stated voltage points the way the table's own vds axis
 * does. One of the other sign is a device with its drain and source the other way round: the
 * table characterizes no such point (the sizing reads it at the axis's edge, with a warning), and
 * its magnitude clearing vdsat says nothing about saturation, so the check fails, in either
 * region, with the reason.
 */
export function regionCheck(
  line: TransistorLine,
  { report: sizing, point }: Partial<Sized>,
  nearMiss: number,
): CheckResult {
  const required = regionRequirement(line);
  const region = required?.region;
  const op: CheckOp = region === 'triode' ? '<=' : '>=';
  const check = {
    id: REGION_CHECK_ID,
    kind: 'physical' as const,
    op,
    text: `abs(vds) ${op} vdsat`,
    ...(required?.byDefault ? { byDefault: true as const } : {}),
    ...(region === 'saturation' || region === 'triode' ? { region } : {}),
  };
  // `vds` is the drain-source voltage where the check has one, so that the result shows which of
  // its two sides is missing.
  const na = (detail: string, vds?: number): CheckResult => ({
    ...classify(check, vds, undefined, nearMiss),
    detail,
  });
  if (region !== 'saturation' && region !== 'triode')
    return na(`region "${String(region)}" is neither saturation nor triode`);
  if (line.diode === true)
    return na('a diode connection ties vds to vgs, so it declares no region');
  if (!sizing?.ok) return na('the device was not sized');
  if (point?.vds === undefined || !Number.isFinite(point.vds))
    return na('the drain-source voltage the givens state is not known');
  if (point.vdsat === undefined || !Number.isFinite(point.vdsat))
    return na('the table has no vdsat column', Math.abs(point.vds));
  // A stated drain voltage the table does not hold — beyond its sweep, or pointing against its vds
  // axis (a reversed device, drain and source the other way round) — never gets here: the device
  // is not sized on it (SizingReport.outside).
  return classify(check, Math.abs(point.vds), point.vdsat, nearMiss);
}
