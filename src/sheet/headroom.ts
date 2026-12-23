// The headroom of each transistor that must be in saturation: its drain-source voltage less its
// V_DSAT, in volts. It is the margin of the check that the transistor's region requirement adds
// (regionRequirement), so this file calculates nothing: it collects those margins across the blocks
// of a sheet and over the points where the sized design was evaluated.

import {
  PATH_SEP,
  treeCheckResults,
  type CheckResult,
  type SheetBlockReport,
  type RangeEndReport,
} from './types';
import type { Item } from './states';
import { endMeasured, ownChecks, type RunChecks } from './readable';

/** The headroom of one transistor at one point, with the two voltages it comes from [V]. */
export interface Headroom {
  readonly vds: number;
  readonly vdsat: number;
  readonly headroom: number;
}

/** One transistor that must be in saturation. `P` says where a point is. */
export interface DeviceHeadroom<P> {
  /** The tree key of its saturation check (treeCheckResults): `stage1.tail.region`. */
  readonly id: string;
  /** The transistor by the path of its block: `stage1.tail`. Empty for the sheet's own device. */
  readonly device: string;
  /** At the design point. Absent where the check gave no number there. */
  readonly here?: Headroom;
  /** The least over every point, and where that is. Of two equal points, the first one. Absent where
   *  the check gave no number at any point. */
  readonly worst?: Headroom & { readonly at: P };
}

/** Where a point of one result is: a range end, or with no name the design point. */
export interface ResultPoint {
  readonly rangeEnd?: string;
}

const read = (c: CheckResult): Headroom | undefined =>
  Number.isFinite(c.margin)
    ? { vds: c.lhsValue, vdsat: c.rhsValue, headroom: c.margin }
    : undefined;

/** One point to read. The caller says which one is the design point, because that point can be
 *  missing: a design can be checked at a condition where nothing was run. */
export interface HeadroomPoint<P> {
  readonly run: RunChecks;
  readonly at: P;
  readonly isDesignPoint?: boolean;
}

/**
 * The headroom of each transistor over several points of one sized design, the least first. A transistor whose headroom is not known at any point comes
 * last, so a reader can say that it is not known. A transistor that must be in triode, a
 * diode-connected one and one with no region requirement have no headroom, and are not listed.
 */
export function headroomOver<P>(points: readonly HeadroomPoint<P>[]): DeviceHeadroom<P>[] {
  const devices = new Map<string, { here?: Headroom; worst?: Headroom & { at: P } }>();
  for (const { run, at, isDesignPoint } of points) {
    const readable = ownChecks(run);
    for (const [id, c] of treeCheckResults({ checks: run.checks, blocks: run.blocks })) {
      if (c.region !== 'saturation') continue;
      const d = devices.get(id) ?? {};
      devices.set(id, d);
      const now = readable.has(id) ? read(c) : undefined;
      if (!now) continue;
      if (isDesignPoint) d.here = now;
      if (!d.worst || now.headroom < d.worst.headroom) d.worst = { ...now, at };
    }
  }
  const least = (d: { worst?: Headroom }): number => d.worst?.headroom ?? Infinity;
  return [...devices]
    .map(([id, d]) => ({ id, device: id.split(PATH_SEP).slice(0, -1).join(PATH_SEP), ...d }))
    .sort((a, b) => (least(a) === least(b) ? 0 : least(a) - least(b)));
}

/**
 * The headroom of each transistor of one evaluated sheet, blocks included, the least first: over the
 * design point and each end of the operating range. An end that was not run, or that gave no
 * answer, gives no headroom; its own report says why.
 */
export const headroomOf = (res: {
  readonly checks: readonly CheckResult[];
  readonly blocks?: readonly SheetBlockReport[];
  readonly items?: readonly Item[];
  readonly rangeEnds?: readonly RangeEndReport[];
}): DeviceHeadroom<ResultPoint>[] =>
  headroomOver<ResultPoint>([
    { run: res, at: {}, isDesignPoint: true },
    ...(res.rangeEnds ?? []).filter(endMeasured).map((e) => ({ run: e, at: { rangeEnd: e.name } })),
  ]);
