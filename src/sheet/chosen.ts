// Which solution of a sheet is the design, where a search has several. The relation of a search can cross its
// target more than once in the range that is searched, and only the finished calculation shows what holds at
// each of these values. So a sheet that is calculated, and that misses a critical requirement, a range, a region
// or the 0 V that a current source needs, is calculated once more for each other value. It moves nothing to make a requirement hold,
// because each of these values meets the relation of its search. Pure; zero DOM.
//
// A requirement is read as its numbers say, without the error of the table (borderline.ts). A sweep and a map
// do not calculate that error, and they have to take the same solution as the sheet.

import type { CrossedPart, Solution } from './search';
import { nodeVoltageName } from '../expr';
import { decidesNothing, type FailsData, type Item, type ItemRef } from './states';
import {
  childPath,
  OWN_DEVICE,
  PATH_SEP,
  REGION_CHECK_ID,
  type OtherValue,
  type SheetResult,
} from './types';

/** The most other solutions that are calculated. A sheet that has more keeps its first one. */
const MOST_OTHERS = 8;

type Miss = NonNullable<OtherValue['breaks']>;

/** What does not hold in a design, and which of its items have no number, each by its place in the sheet. */
interface Standing {
  readonly misses: readonly Miss[];
  readonly open: ReadonlySet<string>;
}

/** A solution with how it stands. All but the first one name the param whose search was changed. */
interface Tried extends Standing {
  readonly solution: Solution;
  readonly param?: string;
}

/** The order in which a reader is told what does not hold. */
const ORDER: readonly Miss['kind'][] = ['region', 'source', 'range', 'requirement'];

/** What a requirement that fails says of a design. A region and the limit of a current source are physical, so a
 *  circuit that misses one of them cannot work. */
function failedMiss({ kind, path, name }: ItemRef, data: FailsData): Miss {
  const inst = path.join(PATH_SEP);
  const { region, currentSource } = data;
  if (region && name === REGION_CHECK_ID)
    return { kind: 'region', device: inst || OWN_DEVICE, region };
  // A source that stands for a load limits the voltage of its node.
  if (currentSource?.range) {
    const { node, volts, least, most } = currentSource.range;
    const end = most !== undefined && volts > most ? 'max' : 'min';
    const limit = (end === 'max' ? most : least) ?? NaN;
    const param = childPath(inst, nodeVoltageName(node));
    return { kind: 'range', param, value: volts, unit: 'V', end, limit };
  }
  if (currentSource) return { kind: 'source', source: childPath(inst, currentSource.name) };
  return { kind: 'requirement', at: { kind, path, name }, data };
}

function standingOf(items: readonly Item[]): Standing {
  const found: { readonly place: string; readonly miss: Miss }[] = [];
  const open = new Set<string>();
  for (const i of items) {
    if (i.status === 'ok' || decidesNothing(i)) continue;
    const { kind, path, name } = i;
    const inst = path.join(PATH_SEP);
    const place = childPath(inst, name);
    const cause = i.status === 'failed' ? i.cause : undefined;
    if (cause?.kind === 'fails') found.push({ place, miss: failedMiss(i, cause.data) });
    else if (cause?.kind === 'outside-range' && cause.data.value !== undefined) {
      const { value, unit, end, limit } = cause.data;
      const inUnit = unit === undefined ? {} : { unit };
      const miss: Miss = { kind: 'range', param: place, value, ...inUnit, end, limit };
      found.push({ place, miss });
    } else open.add(`${kind} ${place}`);
  }
  // Of two misses of one kind, the first by name, so the order of the entries in the sheet changes no text.
  const before = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  found.sort(
    (a, b) => ORDER.indexOf(a.miss.kind) - ORDER.indexOf(b.miss.kind) || before(a.place, b.place),
  );
  return { misses: found.map(({ miss }) => miss), open };
}

/**
 * The result of a sheet at the solution that is its design, given the first one that its searches found.
 * `solve` solves the sheet once more with one search in another part of its range, and `resultOf` reads a
 * result from a solution.
 *
 * The design is the first solution at which everything holds. If there is none, it is the first one at which
 * each transistor is in its region, each current source has at least 0 V across it and each value is in its
 * range, and else the first of all. One at which something more has no number is not taken. One search is
 * changed at a time. Its other values stand with the one that is taken (SolveRange.others).
 */
export function chosenSolution(
  first: Solution,
  resultOf: (solution: Solution) => SheetResult,
  solve: (part: CrossedPart) => Solution,
): SheetResult {
  const res = resultOf(first);
  const own: Tried = { solution: first, ...standingOf(res.items ?? []) };
  if (!own.misses.length) return res;
  const parts = first.otherParts();
  if (!parts.length || parts.length > MOST_OTHERS) return res;
  const others = parts.flatMap((part): Tried[] => {
    const solution = solve(part);
    const at = standingOf(resultOf(solution).items ?? []);
    return [...at.open].every((i) => own.open.has(i))
      ? [{ solution, ...at, param: part.param }]
      : [];
  });
  if (!others.length) return res;
  const isDesign = (t: Tried): boolean => t.misses.every((m) => m.kind === 'requirement');
  const all = [own, ...others];
  const one = all.find((t) => !t.misses.length) ?? all.find(isDesign) ?? own;
  /** The values that `param` has in the solutions that were not taken. */
  const besides = (param: string): OtherValue[] =>
    [own, ...others.filter((t) => t.param === param)].flatMap((t) => {
      const value = t.solution.valueOf(param);
      const [breaks] = t.misses;
      return t === one || value === undefined ? [] : [{ value, ...(breaks ? { breaks } : {}) }];
    });
  const params = one.param === undefined ? new Set(others.map((t) => t.param!)) : [one.param];
  let { solution } = one;
  for (const param of params) solution = solution.withOthers(param, besides(param));
  return resultOf(solution);
}
