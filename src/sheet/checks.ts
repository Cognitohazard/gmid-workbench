// The result of a requirement whose two sides are numbers, as a signed margin. The requirements themselves are in
// one list (requirements.ts). Pure; zero DOM.

import { MARGIN_SNAP_REL } from '../constants';
import type { TransistorLine } from './lines';
import type { Sized } from './transistor';
import {
  CHECK_OPS,
  regionRequirement,
  type CheckOp,
  type CheckResult,
  type CheckStatus,
  type Region,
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

/** What a result says of its requirement: which one it is, how it compares its two sides, and what it is about. */
export type CheckHead = Pick<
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
  | 'tolPct'
>;

/** The two sides of a requirement at a point. A side without a number is undefined. */
export type Sides = readonly [lhs: number | undefined, rhs: number | undefined];

/** The result of a requirement that the sheet states; `nearMiss` is the margin below which a pass reads
 *  amber (Settings.nearMiss). */
export function statedCheck(check: CheckHead, [lhs, rhs]: Sides, nearMiss: number): CheckResult {
  // A comparison the engine does not know has no meaning to judge the two sides by.
  if (!CHECK_OPS.has(check.op))
    return {
      ...classify(check, undefined, undefined, nearMiss),
      lhsValue: lhs ?? NaN,
      rhsValue: rhs ?? NaN,
    };
  return classify(check, lhs, rhs, nearMiss);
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
 * not known yet. `missOf` gives what is known about a source that misses 0 V. A source is ideal, so no voltage
 * above 0 V is too narrow for it.
 */
export function sourceCheck(
  check: CheckHead,
  [volts, least]: Sides,
  missOf: () => SourceMiss,
): CheckResult {
  const isZero = volts !== undefined && Math.abs(volts) <= VOLTAGE_ROUNDING;
  const result = classify(check, isZero ? 0 : volts, least, 0);
  if (result.status !== 'fail') return result;
  const { tableError, ...read } = missOf();
  return {
    ...result,
    currentSource: { ...check.currentSource!, ...read },
    ...(tableError ? { tableError } : {}),
  };
}

/** The two numbers of a comparison, and how they are compared. */
export type Compares = Pick<CheckResult, 'op' | 'lhsValue' | 'rhsValue' | 'tolPct'>;

/** The margin of a comparison to one of its limits: how far the left side is above the least value that it can have
 *  ('>='), or below the most ('<='). It is negative past the limit. */
export interface LimitMargin {
  readonly op: Exclude<CheckOp, '=='>;
  readonly margin: number;
}

/** How far a result can be from the limit of a `==` on each side. It is a part of the limit, so there is none around
 *  zero. */
export const toleranceAround = (limit: number, tolPct: number): number =>
  (tolPct / 100) * Math.abs(limit);

/** The margins of a comparison to its limits. One with `==` has two limits, because its left side can be above and below
 *  the right one by the tolerance. */
export function limitMargins({
  op,
  lhsValue,
  rhsValue,
  tolPct = 0,
}: Compares): readonly LimitMargin[] {
  const [above, below] = [lhsValue - rhsValue, rhsValue - lhsValue];
  if (op !== '==') return [{ op, margin: op === '>=' ? above : below }];
  const tolerance = toleranceAround(rhsValue, tolPct);
  return [
    { op: '>=', margin: tolerance + above },
    { op: '<=', margin: tolerance + below },
  ];
}

/** What a margin is a part of: the right side of its comparison. */
export const relativeTo = (rhsValue: number): number => Math.max(Math.abs(rhsValue), TINY);

/** The margin of a comparison to the limit that is nearer to its left side, or that the left side is past. Its sign is
 *  that of the requirement. */
export const nearerMargin = (c: Compares): LimitMargin =>
  limitMargins(c).reduce((a, b) => (b.margin < a.margin ? b : a));

/** How much the margin changes from one calculation of a comparison to another. It is measured to one limit, the nearer
 *  one at the first of them. The nearer limit of a `==` can be the other one at the second, and then a value that
 *  crosses between them would seem to move less than it does. */
export function marginChange(from: Compares, to: Compares): number {
  const { op, margin } = nearerMargin(from);
  return limitMargins(to).find((m) => m.op === op)!.margin - margin;
}

/** How far inside its limit a comparison is, and negative where it fails. A margin so small that
 *  rounding could decide it counts as zero (MARGIN_SNAP_REL), because a spec that sets the size must not
 *  coin-flip on it. The verdict wants that margin, and a derivative wants `rawMargin`, the one before it. */
function signedMargin(c: Compares): { margin: number; rawMargin: number; snapped: boolean } {
  const { margin } = nearerMargin(c);
  const size = Math.max(Math.abs(c.lhsValue), Math.abs(c.rhsValue));
  const snapped = margin !== 0 && Math.abs(margin) <= MARGIN_SNAP_REL * size;
  return { margin: snapped ? 0 : margin, rawMargin: margin, snapped };
}

/** A check's two sides, already evaluated, as a signed-margin CheckResult — the one reading of a
 *  comparison that authored checks and the engine's own checks share. A pass by a relative margin
 *  under `nearMiss` reads amber. */
function classify(
  check: CheckHead,
  lhs: number | undefined,
  rhs: number | undefined,
  nearMiss: number,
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

  const { margin, rawMargin, snapped } = signedMargin(base);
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
  const limit = relativeTo(rhs);
  const marginPct = margin / limit;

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
  const above = check.op === '==' ? { above: (lhs - rhs) / limit } : {};
  return { ...base, ...above, margin, marginPct, rawMargin, status };
}

/** How the magnitude of the drain-source voltage compares with VDSAT in each region. */
export const REGION_OPS = { saturation: '>=', triode: '<=' } as const;

/** The margin of a value to a limit (signedMargin). */
const marginOver = (op: LimitMargin['op'], lhsValue: number, rhsValue: number): number =>
  signedMargin({ op, lhsValue, rhsValue }).margin;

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
): boolean => vds < 0 || marginOver(REGION_OPS[region], vds, vdsat) < 0;

/** The two sides of the region requirement of a transistor that is sized. */
interface RegionSides {
  readonly vds: number;
  readonly vdsat: number;
}

/** The point of a transistor against its region, where both sides have a number. */
function regionSides({ report, point }: Partial<Sized>): RegionSides | undefined {
  const { vds = NaN, vdsat = NaN } = (report?.ok && point) || {};
  return Number.isFinite(vds) && Number.isFinite(vdsat) ? { vds: Math.abs(vds), vdsat } : undefined;
}

/** The headroom of a transistor that has to be in saturation, V_DS - V_DSAT. Undefined where it has no number. */
export function headroomAt(line: TransistorLine, sized: Partial<Sized>): number | undefined {
  const at = regionRequirement(line)?.region === 'saturation' ? regionSides(sized) : undefined;
  return at && marginOver(REGION_OPS.saturation, at.vds, at.vdsat);
}

/** The stated region that a transistor is not in, by its drain-source voltage. Undefined where it is in it, and
 *  where one of the two voltages has no number. */
export function missedRegion(line: TransistorLine, sized: Partial<Sized>): Region | undefined {
  const region = regionRequirement(line)?.region;
  const at = region && Object.hasOwn(REGION_OPS, region) ? regionSides(sized) : undefined;
  return at && isOutsideRegion(region!, at.vds, at.vdsat) ? region : undefined;
}

/**
 * The check of a device's region requirement (see regionRequirement), with the magnitude of its drain-source
 * voltage and its V_DSAT as the two sides. A physical check like any authored one, so it decides a verdict, a
 * sweep and a corner check the same way. Everything that leaves it without two numbers reads `na`, which a hard
 * check fails closed on: no vdsat column, a device that did not size, a region the validator refuses.
 *
 * A stated voltage that points against the table's own vds axis is a device with its drain and source the
 * other way round (isOutsideRegion). Neither it nor a voltage beyond the sweep gets here, because the
 * device is not sized on it (SizingReport.outside).
 *
 * A transistor without a current has no drain-source voltage, so it isn't saturated, whatever its size and
 * its table are. `needsLoadAt` is then the node where the circuit has no load for it.
 */
export function regionCheck(
  {
    check,
    line,
    needsLoadAt,
  }: { readonly check: CheckHead; readonly line: TransistorLine; readonly needsLoadAt?: string },
  [vds, vdsat]: Sides,
  nearMiss: number,
  isSized: boolean,
): CheckResult {
  // `vds` is given where the check has one, so that the result shows which of its two sides is missing.
  const na = (detail: string, vds?: number): CheckResult => ({
    ...classify(check, vds, undefined, nearMiss),
    detail,
  });
  if (!check.region) return na(`region "${String(line.region)}" is neither saturation nor triode`);
  if (needsLoadAt !== undefined)
    return { ...classify(check, 0, vdsat, nearMiss), status: 'fail', needsLoadAt };
  if (!isSized) return na('the device was not sized');
  if (vds === undefined || !Number.isFinite(vds))
    return na('the drain-source voltage is not known');
  if (vdsat === undefined || !Number.isFinite(vdsat))
    return na('the table has no vdsat column', vds);
  return classify(check, vds, vdsat, nearMiss);
}

/** Whether a headroom is below its limit. */
export const isShortOf = (headroom: number, limit: number): boolean =>
  marginOver('>=', headroom, limit) < 0;

/**
 * The check of a least headroom: the least headroom of the transistors that it covers against its
 * limit. The result names the transistor that has it. One known transistor below the limit fails the
 * check. Else one whose headroom is not known leaves the check without an answer, and the result names
 * that one.
 */
export function headroomCheck(
  covered: readonly { readonly check: CheckHead; readonly headroom: number | undefined }[],
  limit: number | undefined,
  nearMiss: number,
): CheckResult | undefined {
  const least = covered.reduce<(typeof covered)[number] | undefined>(
    (a, b) =>
      b.headroom === undefined || (a?.headroom !== undefined && a.headroom <= b.headroom) ? a : b,
    undefined,
  );
  const unknown = covered.find((c) => c.headroom === undefined);
  const against = ({ check, headroom }: (typeof covered)[number]): CheckResult =>
    classify(check, headroom, limit, nearMiss);
  const result = least && against(least);
  if (!unknown || result?.status === 'fail') return result;
  return { ...against(unknown), detail: 'the headroom of a transistor is not known' };
}

/**
 * The check that a device is wide enough to be drawn: its width against the smallest width that its
 * table gives. A wide device is drawn as parallel copies, and none of them is narrower than that
 * (widthCopies). The operating region does not matter to the check, so a device in triode and a
 * diode-connected one have it too.
 */
export function widthCheck(
  check: CheckHead,
  [width, smallest]: Sides,
  nearMiss: number,
): CheckResult {
  const result = classify(check, width, smallest, nearMiss);
  return width === undefined ? { ...result, detail: 'the device was not sized' } : result;
}
