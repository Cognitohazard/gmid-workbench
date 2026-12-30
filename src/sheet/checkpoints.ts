// The sized design where its requirements are read: at an end of the operating range, on the tables of another
// condition, or both. Every width and length stays there, as in a corner check. Each design beside this one is read
// at the same points. Pure; zero DOM.

import type { DeviceTable } from '../types';
import { besideOf } from './beside';
import type { Pass, Trial } from './calculate';
import type { DeviceResolver } from './circuit';
import { solveSheet, whyUnmeasured } from './eval';
import type { LinedSheet } from './lines';
import { setAt } from './rangeset';
import { readingsOf } from './readings';
import type { Settings } from './settings';
import { atRangeEnd, numbersApart, sizedDesign, type DesignPoint } from './sized';
import {
  pointCheckResults,
  rangePoints,
  sameStructure,
  solvedValuesIn,
  structureOrigin,
  withoutRange,
  withParams,
  type CheckResult,
} from './types';

/** What gives the tables of one condition. */
export interface ConditionTables {
  readonly table?: DeviceTable;
  readonly resolveDevice?: DeviceResolver;
}

/** A point where requirements are read. Several requirements at one point share the object, and the point is then
 *  calculated once. */
export interface CheckPoint {
  /** The end of the operating range, by its name in rangePoints. Absent at the operating point of the design. */
  readonly rangeEnd?: string;
  /** The tables of another condition. Absent at the condition where the design is sized. */
  readonly on?: ConditionTables;
}

/** A requirement of a design, with the calculation that it is read in. Without the two where the point is not
 *  calculated. */
export interface CheckAt {
  readonly check?: CheckResult;
  readonly pass?: Pass;
}

/** What one design gives at the points, by the keys of their requirements. */
export type AtPoints = (id: string) => CheckAt;

/** The designs of a sheet at the points of its requirements. */
export interface PointReader {
  readonly own: AtPoints;
  /** The design with other numbers for some typed values, which has the design point `design`. Each point is
   *  calculated beside that of the finished design, and searched near it only where that reaches no solution. */
  readonly with: (typed: Trial, design: DesignPoint) => AtPoints;
}

interface ReadPoint {
  readonly checks: ReadonlyMap<string, CheckResult>;
  readonly pass: Pass | undefined;
}

/** Opens the points of `points`, by the keys of their requirements, for the design that the run `sized` gave `sheet`
 *  on the tables `home`. */
export function pointReader(
  sheet: LinedSheet,
  sized: DesignPoint,
  points: ReadonlyMap<string, CheckPoint>,
  home: ConditionTables,
  settings: Settings,
): PointReader {
  const ends = new Map(rangePoints(sheet).map((e) => [e.name, e] as const));

  /** The sized design at each point, where the design point gives a number for all that it holds. */
  const heldFrom = (typed: Trial, design: DesignPoint) => {
    const { doc, unrecorded } = sizedDesign(withParams(sheet, typed), design);
    const centre = withoutRange(doc);
    // The ends of the operating range change nothing about what depends on what.
    sameStructure(centre, doc);
    return ({ rangeEnd }: CheckPoint): LinedSheet | undefined => {
      if (unrecorded.length) return undefined;
      if (rangeEnd === undefined) return centre;
      const end = ends.get(rangeEnd);
      const at = end && setAt(end, doc, design.values ?? {});
      return at && !at.failed ? atRangeEnd(centre, at.set) : undefined;
    };
  };
  const solvedAt = (
    { on: { table, resolveDevice } = home }: CheckPoint,
    held: LinedSheet | undefined,
    near?: Readonly<Record<string, number>>,
  ) => {
    if (!held) return undefined;
    const { res, solution } = solveSheet(held, table, resolveDevice, {
      ...{ cornerCheck: true, settings },
      ...(near ? { near } : {}),
    });
    if (whyUnmeasured(res) !== undefined) return undefined;
    return { checks: pointCheckResults(res), pass: solution?.report.pass, res, solution };
  };

  const ownHeld = heldFrom({}, sized);
  const places = [...new Set(points.values())].map((point) => {
    const held = ownHeld(point);
    const solved = solvedAt(point, held);
    const near = solved && solvedValuesIn(solved.res);
    return { point, held, solved, near, designAt: solved?.solution && besideOf(solved.solution) };
  });
  const besideAt = (
    { held: own, designAt }: (typeof places)[number],
    held: LinedSheet | undefined,
  ): ReadPoint | undefined => {
    // Two numbers that are equal have one name, so the lines can read other names there.
    if (!own || !held || structureOrigin(own) !== structureOrigin(held)) return undefined;
    const pass = designAt?.(numbersApart(held, own));
    return pass && { checks: readingsOf(pass, settings).checks, pass };
  };
  const atPoints = (
    readAt: (place: (typeof places)[number]) => ReadPoint | undefined,
  ): AtPoints => {
    const read = new Map(places.map((place) => [place.point, readAt(place)] as const));
    return (id) => {
      const { checks, pass } = read.get(points.get(id)!) ?? {};
      return { check: checks?.get(id), pass };
    };
  };
  return {
    own: atPoints(({ solved }) => solved),
    with: (typed, design) => {
      const heldAt = heldFrom(typed, design);
      return atPoints((place) => {
        const held = heldAt(place.point);
        return besideAt(place, held) ?? solvedAt(place.point, held, place.near);
      });
    },
  };
}
