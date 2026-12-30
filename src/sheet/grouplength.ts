// Finds a length that depends on the other values of a group, together with them. The conditions of a group have no
// slope along a length (conditions.ts), so the length is searched for around the others. Each trial is the sheet with
// that length typed and without the line that gives it. The other values are found together there (together.ts), and
// the line is then read at each solution. Pure; zero DOM.

import { asStated, type Circuit } from './circuit';
import { lineLaw } from './laws';
import type { LinedSheet } from './lines';
import { setBy } from './setters';
import type { NoConditions } from './conditions';
import { voltagesOf, type PointVoltages } from './severalpoints';
import { agreesAt, evaluate, relationSides, type SolveContext, type Unknown } from './solvecontext';
import type { Range } from './span';
import type { SearchEnd } from './states';
import { valuesTogether, type FoundTogether, type SearchRanges } from './together';
import { PATH_SEP, splitProvide } from './types';

/** How close the two sides of the line come at the length that is found, as a part of them. */
const CLOSE = 1e-9;
/** The most lengths that are tried between two neighbours. */
const MOST = 60;
/** How close two lengths are, as a part of them, where it stops looking for one between them at which a solution
 *  ends: 0.01 nm in 1 µm. */
const NEAR = 1e-5;
/** The same where it can stop because the line stays away from its target on both sides (staysAway). */
const NEAR_END = 0.05;
/** How far around a length its range goes, as a part of it. */
const AROUND = 1e-9;

/** One solution of the others at a trial length, with how far its line is above the target there. */
interface At {
  readonly point: PointVoltages;
  readonly above: number;
  readonly lhs: number;
  readonly rhs: number;
  readonly isMet: boolean;
}

export interface FoundAtLengths extends FoundTogether {
  /** The line at each stored length where it has a number, for the solution that comes the closest to its target. */
  readonly tried: readonly SearchEnd[];
  /** The param whose relation is the line. */
  readonly by: Unknown;
}

/** What a trial length gives: its solutions, the highest first. Undefined where they are not all known. */
interface Trial {
  readonly length: number;
  readonly all: readonly At[] | undefined;
  /** Every value of the others was tried (FoundTogether.isAll). */
  readonly isAll: boolean;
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

/** The lengths that the tables of its transistors store in a range, with the two ends of the range. */
function storedIn({ top, levels }: Circuit, { id }: Unknown, [lo, hi]: Range): number[] {
  const stored = (setBy(top.at as LinedSheet, 'L').get(id) ?? []).flatMap(({ path }) => {
    const axis = levels.get(path)?.table?.grid.axes.find(({ name }) => name === 'l');
    return [...(axis?.values ?? [])];
  });
  const inside = stored.filter((x) => x > lo && x < hi);
  return [...new Set([lo, ...inside, hi])].sort((a, b) => a - b);
}

/**
 * Every set of values of the params `names` at which the sheet holds, where one of them is the length `u`. It reads
 * the stored lengths first. Where the number of solutions whose line lies above its target differs between two
 * neighbours, it looks for the length between them where the line holds. This can miss two lengths between two
 * neighbours. If it finds none, it reads another line in place of the first one, because the number of solutions
 * without that line can differ. Outside the ranges that the designer accepts, it reads only the first line, because
 * no design there is compliant. It never shows that there is no length.
 */
export function valuesAtLengths(
  ctx: SolveContext,
  u: Unknown,
  names: readonly string[],
  later: readonly string[],
  ranges: SearchRanges,
  isAccepted: boolean,
): FoundAtLengths | NoConditions {
  const members = names.map((name) => ctx.unknowns.get(name)!);
  let first: FoundAtLengths | NoConditions | undefined;
  for (const line of linesAmong(ctx.run.circuit, members, u)) {
    const found = valuesFrom(ctx, u, names, later, ranges, line, !first);
    if (!('why' in found) && found.points.length) return found;
    first ??= found;
    if (!isAccepted) break;
  }
  return first ?? { why: `no line gives ${u.id}` };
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
  let not: NoConditions | undefined;
  const trialAt = (length: number): Trial => {
    const at = { ...ctx, at: { ...ctx.at, [u.id]: length } };
    const found = valuesTogether(at, others, later, ranges, new Set([line.id]));
    if ('why' in found) not = found;
    if ('why' in found) return { length, all: undefined, isAll: false };
    const { isAll } = found;
    // A length at which a current jumps has no solution there, and one close to it can have one.
    if (!found.isAllButJumps) return { length, all: undefined, isAll };
    const all = found.points.flatMap((point): At[] => {
      const pass = evaluate(at, { ...at.at, ...voltagesOf(point) });
      const { lhs, rhs } = relationSides(pass, line.of);
      if (lhs === undefined || rhs === undefined) return [];
      return [{ point, above: lhs - rhs, lhs, rhs, isMet: agreesAt(pass, line.of, CLOSE) }];
    });
    const isKnown = all.length === found.points.length;
    return { length, all: isKnown ? all.sort((a, b) => b.above - a.above) : undefined, isAll };
  };

  const trials: Trial[] = [];
  for (const length of storedIn(ctx.run.circuit, u, ranges.of(u))) {
    trials.push(trialAt(length));
    if (not) return not;
    if (!isFirst && !trials.at(-1)!.all) break;
  }
  let isAll = trials.every((t) => t.all && t.isAll);
  const points: PointVoltages[] = trials.flatMap((t) => metAt(t, u));
  // Two solutions can end between two lengths. Where both are below the target, only the count of those below changes.
  for (const turned of [(t: Trial): Trial => t, upsideDown]) {
    if (turned === upsideDown && points.length) break;
    for (const [i, next] of trials.slice(1).entries()) {
      const [low, high] = [trials[i], next].map(turned);
      if (!low.all || !high.all) continue;
      const [least, most] = [low, high].map(aboveIn).sort((a, b) => a - b);
      for (let place = least; place < most; place++) {
        const met = between(low, high, place, (length) => turned(trialAt(length)));
        if (met) points.push(...metAt(met, u));
        else isAll = false;
      }
    }
  }
  points.sort((a, b) => a.get(u.id)!.at - b.get(u.id)!.at);
  return {
    points: points.filter((p, i) => !i || !isSame(p, points[i - 1])),
    isAll,
    by: line.of,
    tried: trials.flatMap(({ length: x, all = [] }): SearchEnd[] => {
      const [closest] = [...all].sort((a, b) => Math.abs(a.above) - Math.abs(b.above));
      return closest ? [{ x, lhs: closest.lhs, rhs: closest.rhs }] : [];
    }),
  };
}

/** The solutions of a trial at which the line holds too, each with the length. */
const metAt = ({ length, all = [] }: Trial, { id }: Unknown): PointVoltages[] =>
  all.flatMap(({ isMet, point }) => {
    const by = AROUND * length;
    const own = { at: length, low: length - by, high: length + by };
    return isMet ? [new Map([...point, [id, own]])] : [];
  });

const isSame = (a: PointVoltages, b: PointVoltages): boolean =>
  [...a].every(([name, { low, high }]) => b.get(name)!.low <= high && b.get(name)!.high >= low);

/** A trial with its solutions below the target in the place of those above it. */
const upsideDown = ({ all, ...trial }: Trial): Trial => ({
  ...trial,
  all: all?.map((a) => ({ ...a, above: -a.above })).reverse(),
});

const aboveIn = ({ all = [] }: Trial): number => all.filter(({ above }) => above > 0).length;

/** Whether a line stays away from its target up to the length where a solution ends. `above` is how far above the target
 *  it is, and `before` the same before the distance to this length was halved. Near this length, the line moves with the
 *  square root of the distance. So until there it moves by at most 2.4 times its last move, and 8 leaves a margin where
 *  it does not follow this law yet. */
const staysAway = (above: number, before: number): boolean =>
  Math.abs(above) > 8 * Math.abs(above - before);

/** The length between two others where the line holds at the solution in one `place` of their order. This solution is
 *  above the target at one of the two. Undefined where the line holds at none, or where the solutions of a trial are
 *  not known. */
function between(
  low: Trial,
  high: Trial,
  place: number,
  trialAt: (length: number) => Trial,
): Trial | undefined {
  const isAbove = (t: Trial): boolean => aboveIn(t) > place;
  const wasAbove = isAbove(low);
  let ends = [low, high].map((t) => ({ t, y: t.all![place]?.above, isAway: false }));
  for (let n = 0, kept = -1; n < MOST; n++) {
    const [[a, p], [b, q]] = ends.map(({ t, y }) => [Math.log(t.length), y] as const);
    // Where one of the two has no such solution, only the number of solutions tells the two sides apart.
    const isOneSided = p === undefined || q === undefined;
    if (b - a < (isOneSided ? NEAR : Number.EPSILON * 8)) return undefined;
    // Where their numbers of solutions differ, one ends between them, and the line can jump there.
    const isJump = b - a < NEAR_END && ends[0].t.all!.length !== ends[1].t.all!.length;
    if (isJump && ends.every(({ y, isAway }) => y === undefined || isAway)) return undefined;
    const part = isOneSided || isJump ? 0.5 : p / (p - q);
    const t = trialAt(Math.exp(a + (b - a) * Math.min(Math.max(part, 0.001), 0.999)));
    if (!t.all) return undefined;
    const at = t.all[place];
    if (at?.isMet) return t;
    const isLow = isAbove(t) === wasAbove;
    // An end that stays twice counts half as much, so that both ends close in.
    const side = isLow ? 1 : 0;
    if (kept === side) ends[side].y = ends[side].y && ends[side].y / 2;
    kept = side;
    const before = ends[1 - side].t.all![place]?.above;
    const isAway = !!at && before !== undefined && isJump && staysAway(at.above, before);
    const next = { t, y: at?.above, isAway };
    ends = isLow ? [next, ends[1]] : [ends[0], next];
  }
  return undefined;
}
