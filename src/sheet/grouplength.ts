// Finds a length that depends on the other values of a group, together with them. The conditions of a group have no
// slope along a length (conditions.ts), so the length is searched for around the others. Each trial is the sheet with
// that length typed and without the line that gives it. The other values are found together there (together.ts), and
// the line is then read at each solution. Pure; zero DOM.

import { asStated, type Circuit } from './circuit';
import { lineLaw } from './laws';
import { lengthsTriedIn } from './lengths';
import type { LinedSheet } from './lines';
import type { NoConditions } from './conditions';
import { REACHED } from '../constants';
import { voltagesOf, type PointVoltages } from './severalpoints';
import {
  agreesAtLength,
  evaluate,
  relationSides,
  type SolveContext,
  type Unknown,
} from './solvecontext';
import type { SearchEnd } from './states';
import { valuesTogether, type FoundTogether, type SearchRanges } from './together';
import { PATH_SEP, splitProvide } from './types';

/** How far around a length its range goes, as a part of it. */
const AROUND = 1e-9;

/** One solution of the others at a trial length, with the two sides of the line there. */
interface At {
  readonly point: PointVoltages;
  readonly lhs: number;
  readonly rhs: number;
  readonly isMet: boolean;
}

export interface FoundAtLengths extends FoundTogether {
  /** The line at each stored length where it has a number, for the solution that comes the closest to its target. */
  readonly tried: readonly SearchEnd[];
  /** The param whose relation is the line. */
  readonly by: Unknown;
  /** The two stored lengths between which the line holds, where it holds at none (betweenIn). */
  readonly around?: readonly [SearchEnd, SearchEnd];
}

/** What a trial length gives: its solutions, the highest first. Undefined where they are not all known. */
interface Trial {
  readonly length: number;
  readonly all: readonly At[] | undefined;
}

/** The length among the params of a group that has other params too. Undefined where it has none, or several. */
export function lengthAmong(members: readonly Unknown[]): Unknown | undefined {
  const [length, more] = members.filter(({ range }) => range.quantity === 'l');
  return more || members.length < 2 ? undefined : length;
}

/** A line that the sheet requires, as the relation of one of the params of a group and by its id (relations.ts) in the
 *  sheet as it is stated, which has a quantity that the circuit meets on the line of its transistor. */
interface GroupLine {
  readonly of: Unknown;
  readonly id: string;
}

/** The lines that the length of a group can follow from, with the one that the length is searched with before the
 *  others. None where only laws of the circuit hold these params. */
function linesAmong(
  { tree, levels }: Circuit,
  members: readonly Unknown[],
  length: Unknown,
): GroupLine[] {
  const others = members.filter(({ id }) => id !== length.id);
  return [length, ...others].flatMap((of): GroupLine[] => {
    const law = tree.lawOf(`p:${of.id}`);
    if (law?.kind !== 'line') return [];
    const sheet = levels.get(law.path)?.at as LinedSheet;
    const { required = {} } = sheet;
    const line = Object.entries(required).find((sides) => {
      const { left, right } = lineLaw(...sides, law.path);
      return left === law.left && right === law.right;
    });
    if (!line) return [];
    const [name] = line;
    const isStated = Object.hasOwn(asStated(sheet).required ?? {}, name);
    const [device, q] = splitProvide(name) ?? [];
    return [
      { of, id: isStated ? `r:${law.path}${name}` : `g:${law.path}${device}${PATH_SEP}${q}` },
    ];
  });
}

/**
 * Every set of values of the params `names` at which the sheet holds, where one of them is the length `u`. The length is
 * one that the tables store, because a number between two of them is an estimate. It reads one line of the sheet at the
 * solutions of the others at each stored length. If the line holds at none, it reads another line in place of the first
 * one, because the number of solutions without that line can differ. It never shows that there is no length.
 */
export function valuesAtLengths(
  ctx: SolveContext,
  u: Unknown,
  names: readonly string[],
  later: readonly string[],
  ranges: SearchRanges,
): FoundAtLengths | NoConditions {
  const members = names.map((name) => ctx.unknowns.get(name)!);
  const missed: (FoundAtLengths | NoConditions)[] = [];
  for (const line of linesAmong(ctx.run.circuit, members, u)) {
    const found = valuesFrom(ctx, u, names, later, ranges, line, !missed.length);
    if (!('why' in found) && found.points.length) return found;
    missed.push(found);
  }
  return missed.find((of) => 'around' in of) ?? missed[0] ?? { why: `no line gives ${u.id}` };
}

/** The same with `line` as the one that is read at the solutions of the others. Where the solutions at a length are not
 *  all known, only the `isFirst` line is read at the next ones too, because such a length takes the longest. */
function valuesFrom(
  ctx: SolveContext,
  u: Unknown,
  names: readonly string[],
  later: readonly string[],
  ranges: SearchRanges,
  line: GroupLine,
  isFirst: boolean,
): FoundAtLengths | NoConditions {
  const others = names.filter((name) => name !== u.id);
  const trials: Trial[] = [];
  let isAll = true;
  for (const length of lengthsTriedIn(ctx.run.circuit, u.id, ranges.of(u)!)) {
    const at = { ...ctx, at: { ...ctx.at, [u.id]: length } };
    const found = valuesTogether(at, others, later, ranges, new Set([line.id]));
    if ('why' in found) return found;
    const all = found.points.flatMap((point): At[] => {
      const pass = evaluate(at, { ...at.at, ...voltagesOf(point) });
      const { lhs, rhs } = relationSides(pass, line.of);
      if (lhs === undefined || rhs === undefined) return [];
      return [{ point, lhs, rhs, isMet: agreesAtLength(pass, line.of, REACHED) }];
    });
    // A length at which a current jumps has no solution there, and the tables can hold one close to it.
    const isKnown = found.isAllButJumps && all.length === found.points.length;
    trials.push({ length, all: isKnown ? all.sort((a, b) => aboveOf(b) - aboveOf(a)) : undefined });
    isAll &&= isKnown && found.isAll;
    if (!isFirst && !isKnown) break;
  }
  return {
    points: trials.flatMap((t) => metAt(t, u)),
    isAll,
    by: line.of,
    tried: trials.flatMap(({ length: x, all = [] }): SearchEnd[] => {
      const [closest] = [...all].sort((a, b) => Math.abs(aboveOf(a)) - Math.abs(aboveOf(b)));
      return closest ? [{ x, lhs: closest.lhs, rhs: closest.rhs }] : [];
    }),
    ...betweenIn(trials),
  };
}

/** The two neighbours between which the line of one solution goes from below its target to above it, or the other way.
 *  Two lengths with different numbers of solutions say nothing, because one can end between them. */
function betweenIn(trials: readonly Trial[]): Pick<FoundAtLengths, 'around'> {
  for (const [i, { length: x, all = [] }] of trials.slice(1).entries()) {
    const { length, all: before = [] } = trials[i];
    if (before.length !== all.length) continue;
    const k = all.findIndex((at, place) => aboveOf(at) > 0 !== aboveOf(before[place]) > 0);
    if (k < 0) continue;
    const [low, high] = [before[k], all[k]].map(({ lhs, rhs }) => ({ lhs, rhs }));
    return {
      around: [
        { x: length, ...low },
        { x, ...high },
      ],
    };
  }
  return {};
}

const aboveOf = ({ lhs, rhs }: At): number => lhs - rhs;

/** The solutions of a trial at which the line holds too, each with the length. */
const metAt = ({ length, all = [] }: Trial, { id }: Unknown): PointVoltages[] =>
  all.flatMap(({ isMet, point }) => {
    const by = AROUND * length;
    const own = { at: length, low: length - by, high: length + by };
    return isMet ? [new Map([...point, [id, own]])] : [];
  });
