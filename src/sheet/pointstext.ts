// The text of the operating points of one circuit, for a screen and for a script. Pure; zero DOM.

import { nodeOfName, nodeVoltageName } from '../expr';
import { formatQuantity, withMinus } from '../units';
import {
  chooseFix,
  isOtherNeeded,
  leftClause,
  standingOf,
  t,
  unknownName,
  type Line,
  type Place,
} from './describe';
import type { Field } from './fields';
import { mostApartFirst } from './severalpoints';
import {
  PATH_SEP,
  PROVIDE_SEP,
  type ListedPoint,
  type OperatingPointsReport,
  type PointsStanding,
} from './types';

/** The least difference of a node voltage that a reader is shown [V]. */
const LEAST_VOLTAGE = 1e-3;
/** The least ratio of two supply currents that a reader is shown. */
const LEAST_RATIO = 10;
/** The most voltages that a line names. */
const MOST_NAMED = 3;

/** The operating points of a circuit in words. */
export interface PointsText {
  /** How many there are beside the one that the sheet shows, or how many in all where it shows none. */
  readonly count: number;
  /** The node voltage that tells the points apart most, with its value at each of the `count` points. Absent where the
   *  sheet was not calculated at each point. */
  readonly apart?: Place;
  /** Why the sheet shows none of them, as a clause: "only one passes". */
  readonly standing?: Line;
  /** The voltage on which one more requirement chooses a point, where that is all that is missing. */
  readonly choice?: readonly Field[];
  /** The first point of the list is the one that the numbers of the sheet are of. */
  readonly isFirstShown: boolean;
  /** The sentences above the list. */
  readonly sentences: readonly Line[];
  /** One row for each node that tells the points apart, the largest difference first, with its voltage at each
   *  point. The first value is that of the point that the sheet shows, where it shows one. Then the supply
   *  current, where it differs much. Empty where the sheet was not calculated at each point. */
  readonly rows: readonly { readonly name: string; readonly values: readonly string[] }[];
}

/** The operating points of a circuit in words. `isLeft` says that the circuit leaves the one that is shown. */
export function pointsText(
  { shown, sizesAt, points, ...standing }: OperatingPointsReport,
  isLeft = false,
): PointsText {
  const own = shown === undefined ? undefined : points[shown];
  const passing = points.find((p) => p.misses?.length === 0);
  const ofSizes = sizesAt === undefined ? undefined : points[sizesAt];
  const all = { points: points.length, ...standing };
  // Where the circuit leaves the only one that passes, the reader has to find that one in the list.
  const first = own ?? (standing.isLeft ? passing : ofSizes) ?? points[0];
  const others = points.filter((p) => p !== first);
  const at = (p: ListedPoint, node: string): number => p.nodes?.[node] ?? NaN;
  const nodes = Object.keys(first.nodes ?? {}).filter((node) => {
    const far = others.map((p) => Math.abs(at(p, node) - at(first, node)));
    return !far.some(Number.isNaN) && Math.max(...far) > LEAST_VOLTAGE;
  });
  // The same voltage that the reason of the failed search names.
  const [found] = mostApartFirst(Object.keys(first.voltages), (name) =>
    points.map((p) => p.voltages[name]),
  );
  const apart = mostApartFirst(
    nodes,
    (node) => points.map((p) => at(p, node)),
    own ? undefined : nodeOfParam(found),
  );
  const named = apart.at(0);
  if (named !== undefined) others.sort((a, b) => at(a, named) - at(b, named));
  const listed = [first, ...others];
  const onlyOther =
    ofSizes && standing.passing?.fits === 1 && !standing.unknown ? passing : undefined;
  const choice = own ? undefined : chooseFix(all, nameOfParam(found));
  const reason = own
    ? !ofSizes && shownSentence(standing)
    : isOtherNeeded(all)
      ? standing.isLeft
        ? t`Only the 1st ${leftClause(standing)}.`
        : t`${NONE_PASSES}.`
      : onlyOther
        ? t`Only the one at ${nameOfParam(found)} = ${voltageText(onlyOther.voltages[found])} passes.`
        : choice?.line;
  // Where the circuit can leave the only one that passes, the sentence calls that one the first.
  const showsSizes = !!ofSizes && !standing.isLeft;
  const clause = standingOf(all);
  const currents = listed.map((p) => p.supplyCurrent ?? NaN);
  return {
    count: own ? others.length : points.length,
    ...(own || !clause ? {} : { standing: clause }),
    ...(choice ? { choice: choice.fields } : {}),
    ...(named === undefined ? {} : { apart: apartPlace(own ? others : points, named) }),
    isFirstShown: !!own || showsSizes,
    sentences: [
      t`KCL holds at each of them.`,
      ...(own && ofSizes && !standing.passing ? [t`${NONE_PASSES}.`] : []),
      ...(showsSizes ? [t`The sheet shows the one at which the tool found the sizes.`] : []),
      ...(reason ? [reason] : []),
      ...(own && isLeft ? [t`There, any disturbance grows.`] : []),
    ],
    rows: [
      ...apart.map((node) => ({
        name: node,
        values: listed.map((p) => voltageText(at(p, node))),
      })),
      ...(Math.max(...currents) > LEAST_RATIO * Math.min(...currents)
        ? [{ name: 'supply current', values: currents.map((i) => formatQuantity(i, 'A')) }]
        : []),
    ],
  };
}

/** A voltage closer to zero than this is only the rounding of the calculation [V]. */
const ROUNDING = 1e-9;

const voltageText = (v: number): string =>
  withMinus(formatQuantity(Math.abs(v) < ROUNDING ? 0 : v, 'V'));

/** The voltage of a node of the flat circuit, as the sheet names it. */
function nameOf(node: string): Line {
  const path = node.split(PROVIDE_SEP);
  return unknownName({ unknown: nodeVoltageName(path.pop()!), path });
}

/** A param by its path, as the sheet names it. */
function nameOfParam(name: string): Line {
  const path = name.split(PATH_SEP);
  return unknownName({ unknown: path.pop()!, path });
}

/** The node of the flat circuit whose voltage a param is. */
function nodeOfParam(name: string): string | undefined {
  const path = name.split(PATH_SEP);
  const node = nodeOfName(path.pop()!);
  return node && [...path, node].join(PROVIDE_SEP);
}

/** The voltage of one node at some points. */
function apartPlace(points: readonly ListedPoint[], node: string): Place {
  const values = [...new Set(points.map((p) => voltageText(p.nodes![node])))];
  return {
    name: nameOf(node),
    value:
      values.length > MOST_NAMED
        ? `${values.slice(0, MOST_NAMED).join(', ')} …`
        : values.join(', ').replace(/, ([^,]*)$/, ' or $1'),
  };
}

const NONE_PASSES = 'None of them passes';

/** Why the sheet shows the point that it shows. */
const shownSentence = ({ passing, unknown }: PointsStanding): Line => {
  if (unknown)
    return t`The one that the sheet shows could not be calculated. None of the others passes.`;
  if (!passing) return t`${NONE_PASSES}. The sheet shows the one that misses the least.`;
  return passing.by === 'region'
    ? t`The sheet shows the one with every transistor in its stated region.`
    : t`The sheet shows the one that passes.`;
};
