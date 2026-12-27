// The checks of a sheet as signed margins: the ones its author wrote, its least headrooms, and the ones
// that the engine adds for the region a transistor must operate in and for the smallest width it can be
// drawn at. Pure; zero DOM.

import { MARGIN_SNAP_REL } from '../constants';
import type { DeviceTable, QAWarning, Scope } from '../types';
import type { LinedSheet, HeadroomRequirement, TransistorLine } from './lines';
import { evalScalar } from './scalar';
import type { Sized } from './transistor';
import {
  CHECK_OPS,
  MIN_WIDTH_CHECK_ID,
  REGION_CHECK_ID,
  engineChecks,
  regionRequirement,
  type CheckOp,
  type CheckResult,
  type CheckStatus,
  type Region,
  type SizingReport,
  type SourceCheck,
  type SourceRead,
} from './types';

/** How far off a voltage can be that a sum of other voltages leaves [V]. For example, 1.2, 0.9 and 0.3 V
 *  leave −5.6e-17 V. No design depends on so little. */
export const VOLTAGE_ROUNDING = 1e-9;

/** How far off a current can be that a balance of other currents leaves, as a fraction of the largest
 *  current. For example, 30, 10 and 20 µA at one node leave −3.4e-21 A for the fourth current. */
export const CURRENT_ROUNDING = 1e-9;

/** Floor for the relative-margin denominator so a zero bound cannot divide by zero. */
const TINY = 1e-300;

/** Evaluate one check's two sides and classify into a signed-margin CheckResult; `nearMiss` is
 *  the margin below which a pass reads amber (Settings.nearMiss). */
export function evalCheck(
  check: LinedSheet['checks'][number],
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

/** The two sides of a check as the sheet writes them, read back from its text. */
export function sidesOf({ text, op }: Pick<CheckResult, 'text' | 'op'>): readonly [string, string] {
  const i = text.indexOf(` ${op} `);
  return i < 0 ? [text, ''] : [text.slice(0, i), text.slice(i + op.length + 2)];
}

/** What is known about a current source that misses 0 V. */
export type SourceMiss = Omit<SourceRead, 'name'> & Pick<CheckResult, 'tableError'>;

/**
 * The check that a current source has at least 0 V across it. `volts` is that voltage, undefined where it is
 * not known yet, and `writes` is how the sheet writes it. `missOf` gives what is known about a source that
 * misses 0 V. A source is ideal, so no voltage above 0 V is too narrow for it.
 */
export function sourceCheck(
  { id, kind, op, currentSource: name }: SourceCheck,
  writes: string,
  volts: number | undefined,
  missOf: (volts: number) => SourceMiss,
): CheckResult {
  const isZero = volts !== undefined && Math.abs(volts) <= VOLTAGE_ROUNDING;
  const said = { id, kind, op, text: `${writes} ${op} 0`, currentSource: { name } };
  const result = classify(said, isZero ? 0 : volts, 0, 0);
  if (result.status !== 'fail') return result;
  const { tableError, ...read } = missOf(result.margin);
  return {
    ...result,
    currentSource: { name, ...read },
    ...(tableError ? { tableError } : {}),
  };
}

/** How far inside its limit a comparison is, and negative where it fails. A margin so small that
 *  rounding could decide it counts as zero (MARGIN_SNAP_REL), because a spec set by its own givens must not
 *  coin-flip on it. The verdict wants that margin, and a derivative wants `rawMargin`, the one before it. */
function signedMargin(
  op: CheckOp,
  lhs: number,
  rhs: number,
  tolPct?: number,
): { margin: number; rawMargin: number; snapped: boolean } {
  let margin: number;
  if (op === '>=') margin = lhs - rhs;
  else if (op === '<=') margin = rhs - lhs;
  else {
    // '==' : the SIGNED distance INSIDE the tolerance band (≥ 0 ⟺ within tolerance ⟺ pass), so
    // the zero line is the real pass/fail boundary on the chart and in the margin column, exactly
    // like '>='/'<='. tolPct is relative to |rhs|, so it is inert when rhs is 0 (exact match only).
    margin = ((tolPct ?? 0) / 100) * Math.abs(rhs) - Math.abs(lhs - rhs);
  }
  const snapped =
    margin !== 0 && Math.abs(margin) <= MARGIN_SNAP_REL * Math.max(Math.abs(lhs), Math.abs(rhs));
  return { margin: snapped ? 0 : margin, rawMargin: margin, snapped };
}

/** A check's two sides, already evaluated, as a signed-margin CheckResult — the one reading of a
 *  comparison that authored checks and the engine's own checks share. A pass by a relative margin
 *  under `nearMiss` reads amber. */
function classify(
  check: Pick<
    CheckResult,
    | 'id'
    | 'kind'
    | 'op'
    | 'text'
    | 'byDefault'
    | 'region'
    | 'minWidth'
    | 'transistor'
    | 'currentSource'
  >,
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

  const { margin, rawMargin, snapped } = signedMargin(check.op, lhs, rhs, tolPct);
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

/** How the magnitude of the drain-source voltage compares with VDSAT in each region. */
const REGION_OPS = { saturation: '>=', triode: '<=' } as const;

/**
 * Whether a transistor is outside a region, at a drain-source voltage in the direction of its current. The
 * proof that a stretch of voltages holds no design (stretches.ts) reads this. It takes the same margin as
 * the region check, so the two agree at the limit. A transistor turned round, with its drain and its source
 * exchanged, is outside each region: its line says which terminal is the drain, and its table has no such
 * point.
 */
export const isOutsideRegion = (
  region: keyof typeof REGION_OPS,
  vds: number,
  vdsat: number,
): boolean => vds < 0 || signedMargin(REGION_OPS[region], vds, vdsat).margin < 0;

/**
 * The check of a device's region requirement (see regionRequirement): `abs(vds) >= vdsat` in
 * saturation, `abs(vds) <= vdsat` in triode, with the stated drain voltage and the sizing's vdsat.
 * A physical check like any authored one, so it decides a verdict, a sweep and a corner check the same
 * way. Everything that leaves it without two numbers — no vdsat column, a device that did not
 * size, a region the validator refuses — reads `na`, which a hard check fails closed on.
 *
 * A stated voltage that points against the table's own vds axis is a device with its drain and source the
 * other way round (isOutsideRegion). Neither it nor a voltage beyond the sweep gets here, because the
 * device is not sized on it (SizingReport.outside).
 *
 * A transistor without a current has no drain-source voltage, so it isn't saturated, whatever its size and
 * its table are. `needsLoadAt` is then the node where the circuit has no load for it.
 */
function regionCheck(
  line: TransistorLine,
  { report: sizing, point }: Partial<Sized>,
  nearMiss: number,
  needsLoadAt?: string,
): CheckResult {
  const required = regionRequirement(line);
  const region = required?.region;
  const op = region === 'triode' ? REGION_OPS.triode : REGION_OPS.saturation;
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
  if (region === 'saturation' && needsLoadAt !== undefined)
    return { ...classify(check, 0, point?.vdsat, nearMiss), status: 'fail', needsLoadAt };
  if (!sizing?.ok) return na('the device was not sized');
  if (point?.vds === undefined || !Number.isFinite(point.vds))
    return na('the drain-source voltage the givens state is not known');
  if (point.vdsat === undefined || !Number.isFinite(point.vdsat))
    return na('the table has no vdsat column', Math.abs(point.vds));
  return classify(check, Math.abs(point.vds), point.vdsat, nearMiss);
}

/** The headroom of a transistor, V_DS - V_DSAT, as its region check gives it. Undefined where that check
 *  has no number. */
export function headroomAt(line: TransistorLine, sized: Partial<Sized>): number | undefined {
  const { region, margin } = regionCheck(line, sized, 0);
  return region === 'saturation' && Number.isFinite(margin) ? margin : undefined;
}

/** The stated region that a transistor is not in, by its drain-source voltage. Undefined where it is in it, and
 *  where the region check has no number. */
export function missedRegion(line: TransistorLine, sized: Partial<Sized>): Region | undefined {
  const { region, status } = regionCheck(line, sized, 0);
  return status === 'fail' ? region : undefined;
}

/**
 * The check of a least headroom: the least headroom of the transistors that it covers against its
 * limit. The result names the transistor that has it. One known transistor below the limit fails the
 * check. Else one whose headroom is not known leaves the check without an answer, and the result names
 * that one. Undefined where it covers none.
 */
export function headroomCheck(
  { id, kind, min, of }: HeadroomRequirement,
  covered: readonly { readonly device: string; readonly headroom: number | undefined }[],
  limit: number | undefined,
  nearMiss: number,
): CheckResult | undefined {
  const known = covered.flatMap(({ device, headroom }) =>
    headroom === undefined ? [] : [{ device, headroom }],
  );
  const least = known.reduce<(typeof known)[number] | undefined>(
    (a, b) => (a && a.headroom <= b.headroom ? a : b),
    undefined,
  );
  const unknown = covered.find((c) => c.headroom === undefined);
  const against = ({ device, headroom }: (typeof covered)[number]): CheckResult =>
    classify(
      {
        id,
        kind,
        op: '>=',
        text: `${of ? `${of.name}.` : ''}headroom >= ${min}`,
        transistor: device,
      },
      headroom,
      limit,
      nearMiss,
    );
  const result = least && against(least);
  if (!unknown || result?.status === 'fail') return result;
  return { ...against(unknown), detail: 'the headroom of a transistor is not known' };
}

/**
 * The check that a device is wide enough to be drawn: its width against the smallest width that its
 * table gives. A wide device is drawn as parallel copies, and none of them is narrower than that
 * (widthCopies). The operating region does not matter to the check, so a device in triode and a
 * diode-connected one have it too. Undefined where the table gives no smallest width:
 * there is then nothing to compare, and the run names the table (SheetResult.widthsNotChecked).
 */
function widthCheck(
  smallest: number | undefined,
  sizing: SizingReport | undefined,
  nearMiss: number,
): CheckResult | undefined {
  if (smallest === undefined) return undefined;
  const width = sizing?.ok && !Number.isNaN(sizing.W) ? sizing.W : undefined;
  const check = {
    id: MIN_WIDTH_CHECK_ID,
    kind: 'physical' as const,
    op: '>=' as const,
    text: 'W >= W_min',
    minWidth: true as const,
  };
  const result = classify(check, width, smallest, nearMiss);
  return width === undefined ? { ...result, detail: 'the device was not sized' } : result;
}

/** The checks that the engine adds to the device of a line (engineChecks), on its table. `needsLoadAt` is as
 *  for regionCheck. */
export const addedChecks = (
  line: TransistorLine,
  table: DeviceTable | undefined,
  sized: Partial<Sized>,
  nearMiss: number,
  needsLoadAt?: string,
): CheckResult[] =>
  engineChecks(line).flatMap(({ id }) => {
    if (id !== REGION_CHECK_ID)
      return widthCheck(table?.meta.minWidth, sized.report, nearMiss) ?? [];
    // An open switch has a voltage across it, and no region describes it.
    return sized.report?.off ? [] : regionCheck(line, sized, nearMiss, needsLoadAt);
  });
