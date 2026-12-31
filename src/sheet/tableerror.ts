// The table errors of a design at one point: how far each of its numbers can be off because its transistors
// are read between the stored points of their tables.
//
// The sized design is held (held.ts) and calculated again on tables whose reads are shifted (tableshift.ts).
// A number that a miss compares takes the wider error of a verdict, so that it has one error wherever a reader
// sees it. Every other number takes the error of a mark, because the wider one is far too
// large for some of them. Pure; zero DOM.

import { nodeVoltageName } from '../expr';
import { isAlwaysNegative } from '../smallsignal/leaves';
import type { Shift } from '../read';
import { marginChange, sidesOf, type Compares } from './checks';
import { conductancesOf } from './foundpoint';
import { answered, evaluatePartly, type HeldDesign, type Tables } from './held';
import type { HeldNodes, MovedNode } from './loose';
import { nearestDesigns, type DesignBeside } from './nearest';
import { levelOf } from './required';
import { blockFor } from './solvecontext';
import type { InputMoves } from './limithint';
import type { WeakValue } from './weak';
import { withOwnLength } from './proofmargin';
import { statedBy } from './setters';
import { numberAt, withInputsMoving, withInputTyped, type InputsMoving } from './sized';
import type { FoundInput, RequiredSides } from './lines';
import { foundAs } from './supplies';
import {
  decidesNothing,
  hasNumber,
  isBelowError,
  isFoundOutside,
  isOpenBeside,
  isToJudgeBeside,
  type Cause,
  type FailsData,
  type HeldValue,
  type Item,
  type ItemRef,
  type OutsideRangeData,
  type PastLimit,
} from './states';
import type { InputEnd } from './supplies';
import { treeOf } from './structure';
import {
  errorOver,
  readAt,
  shifted,
  shiftsOf,
  sourceOf,
  type AxisRuns,
  type DeviceSpan,
  type ErrorSource,
  type ReadBetween,
  type TableError,
  type TableErrorGap,
} from './tableshift';
import {
  childPath,
  devicesIn,
  PATH_SEP,
  PROVIDE_SEP,
  solvedValuesIn,
  type CheckResult,
  type ListedPoint,
  type OperatingPointsReport,
  type RangeEndReport,
  type SheetResult,
  type TreeReports,
} from './types';

/** The table error of a check: of each side, and of the margin between them. The margin has its own
 *  error, because the errors of the two sides can cancel or add. */
export interface CheckTableError {
  readonly lhs: TableError;
  readonly rhs: TableError;
  readonly margin: TableError;
}

/** The table errors at one point of a condition: its centre, or one end of the operating range. */
export interface PointTableErrors {
  /** The name of the range end. Absent at the centre. */
  readonly rangeEnd?: string;
  /** By name, and by block path and name for what a block reports: its outputs, its solved values
   *  and the operating point of its device (`tail.id`). */
  readonly values: Readonly<Record<string, TableError>>;
  /** By check id, and by block path and id for a check of a block. */
  readonly checks: Readonly<Record<string, CheckTableError>>;
  /** By the same names, for each value that is found outside its range: the error of the quantity that it stands
   *  for (placesOf). */
  readonly ranges: Readonly<Record<string, TableError>>;
  /** By the same names, for each input outside its limit that can have another voltage inside where the tables are off by
   *  their error: why it can. */
  readonly inside?: Readonly<Record<string, Cause>>;
  readonly reads: readonly ReadBetween[];
  /** What the error of any number here leaves out. */
  readonly gaps: readonly TableErrorGap[];
  /** Where most of the error of the first miss comes from: a critical requirement that fails, or a value outside
   *  its range. Only where each one misses by less than its error. */
  readonly source?: ErrorSource;
  /** The conductances show that the circuit leaves the point, however far the reads of the tables are off
   *  (SheetResult.leavesPoint). */
  readonly leavesPoint?: true;
  /** What holds each node. Only at the design point, because the sizes are chosen there. */
  readonly held?: HeldNodes;
  /** The nodes and the widths that the typed values fix only weakly. Only at the design point too. */
  readonly weak?: readonly WeakValue[];
  /** The inputs that miss their limits, with what moves them towards it. Only at the design point too. */
  readonly inputs?: readonly InputMoves[];
  /** The required voltages that have moved here, because only output resistances hold them. */
  readonly moved?: readonly MovedNode[];
  /** The place of the operating point in its list, where it is not the one that the sheet shows. */
  readonly listed?: number;
  /** The errors at the other operating points that wait for them (ListedPoint.toCompare). */
  readonly others?: readonly (PointTableErrors & { readonly listed: number })[];
  /** What the design does beside the required values that it just misses (isToJudgeBeside). */
  readonly beside?: BesideRequired;
}

/** A design with the nearest value that its circuit gives in place of a required one (nearest.ts). */
export interface BesideRequired {
  /** Null where it was not found, and where the design misses several values together. */
  readonly nearest: number | null;
  readonly inputs?: readonly InputEnd[];
  /** The critical requirements that fail there clearly, with their error. It adds the change of the margin as far
   *  inside as the error of the tables can move the required value. */
  readonly fails: readonly (ItemRef & { readonly data: FailsData })[];
  /** The error of each other one that has a number at the required value and fails there. */
  readonly errors: Readonly<Record<string, TableError>>;
}

/** Every number of one evaluation that can carry an error, by the names PointTableErrors uses. */
export interface PointNumbers {
  readonly values: ReadonlyMap<string, number>;
  /** The checks whose two sides both gave a number, and each typed value that is compared like one (typedIn). */
  readonly checks: ReadonlyMap<string, Sides>;
}

/** What is compared of a check. */
type Sides = Compares & Pick<CheckResult, 'id' | 'text'>;

type CheckSide = keyof CheckTableError;

/** How much a side of a check, or its margin, changes between two calculations. NaN where one of them doesn't have the
 *  check. */
function changeOf(side: CheckSide, from?: Sides, to?: Sides): number {
  if (!from || !to) return NaN;
  if (side === 'margin') return marginChange(from, to);
  const key = `${side}Value` as const;
  return to[key] - from[key];
}

/** The numbers of a result, with those of the typed values `typed`. */
function numbersIn(res: SheetResult, typed: readonly Item[]): PointNumbers {
  const values = new Map<string, number>();
  const checks = new Map<string, Sides>(typed.map((i) => [checkKey(i), typedIn(res, i)]));
  const put = (name: string, v: number): void => {
    if (Number.isFinite(v)) values.set(name, v);
  };
  const read = (of: readonly CheckResult[], path: string): void => {
    for (const c of of) if (Number.isFinite(c.rawMargin)) checks.set(childPath(path, c.id), c);
  };
  const walk = ({ transistors = [], blocks = [] }: TreeReports, path: string): void => {
    for (const t of transistors) {
      const at = childPath(path, t.name);
      for (const [name, v] of Object.entries(t.values)) put(childPath(at, name), v);
      read(t.checks, at);
    }
    for (const b of blocks) {
      const at = childPath(path, b.name);
      for (const from of [b.provides, b.solved])
        for (const [name, v] of Object.entries(from ?? {})) put(childPath(at, name), v);
      read(b.checks, at);
      walk(b, at);
    }
  };
  for (const [name, v] of Object.entries(res.values)) put(name, v);
  read(res.checks, '');
  walk(res, '');
  return { values, checks };
}

/** A typed value that does not hold at an operating point (statementsMissed), with its two sides in a result. A side
 *  that is no expression of the sheet is a size, which is held. */
function typedIn(res: SheetResult, i: Item): Sides {
  const { text, lhs, rhs } = failsOf(i)!;
  const path = i.path.map((name) => name + PATH_SEP).join('');
  const [l, r] = [numberAt(res, path, text.lhs), numberAt(res, path, text.rhs)];
  const [lhsValue, rhsValue] = [Number.isNaN(l) ? lhs : l, Number.isNaN(r) ? rhs : r];
  const said = { text: `${text.lhs} ${text.op} ${text.rhs}`, op: text.op };
  return { id: i.name, ...said, lhsValue, rhsValue };
}

/** The key of an item among the checks, the ranges and the values of PointTableErrors. */
export const checkKey = ({ path, name }: ItemRef): string => childPath(path.join(PATH_SEP), name);

/** What a requirement that fails, or a typed value that does not hold, says of it. Undefined for every other item. */
export const failsOf = (i: Item): FailsData | undefined =>
  i.status === 'failed' && !i.openBy && i.cause.kind === 'fails' ? i.cause.data : undefined;

/** What a value that is found outside its range says of it, and undefined for every other item. */
export const rangeMissOf = (
  i: Item,
): (OutsideRangeData & { readonly value: number }) | undefined =>
  i.status === 'failed' && !i.openBy && isFoundOutside(i.cause) ? i.cause.data : undefined;

/** The numbers of a held design that a choice of the written sheet stands for, by the names PointTableErrors uses:
 *  the quantity of each transistor that is the choice, also through a block, and else the choice itself. The held
 *  design keeps a gm/ID that was chosen, while the one of its transistor moves with the table. */
function placesOf({ written }: HeldDesign, i: ItemRef): readonly string[] {
  const tree = treeOf(written);
  const key = checkKey(i);
  const places = [...tree.levels.values()].flatMap((lv) =>
    Object.keys(lv.line?.states ?? {}).flatMap((quantity) => {
      const by = statedBy(tree, lv, quantity);
      return by && `${by.at.path}${by.param}` === key ? [`${lv.path}${quantity}`] : [];
    }),
  );
  return places.length ? places : [key];
}

/** The numbers that the misses at a point compare, by the names PointTableErrors uses: the keys of the
 *  requirements that fail with their sides, and the places of each value outside its range. */
function comparedIn(
  design: HeldDesign,
  items: readonly Item[],
): {
  readonly checks: ReadonlySet<string>;
  readonly ranges: ReadonlyMap<string, readonly string[]>;
  readonly sides: ReadonlySet<string>;
} {
  const fails = items.filter(failsOf);
  const sides = fails.flatMap((i) => {
    const { lhs, rhs } = failsOf(i)!.text;
    return [lhs, rhs].map((side) => sideName(i.path.join(PATH_SEP), side));
  });
  const ranges = new Map(items.filter(rangeMissOf).map((i) => [checkKey(i), placesOf(design, i)]));
  return {
    checks: new Set(fails.map(checkKey)),
    ranges,
    sides: new Set([...sides, ...[...ranges.values()].flat()]),
  };
}

/** The name of a side of a requirement of the sheet at `path`, as PointTableErrors has it where the side is one
 *  number, or its magnitude as for a region. */
const sideName = (path: string, side: string): string =>
  childPath(
    path,
    side
      .trim()
      .replace(/^abs\((\w+)\)$/, '$1')
      .replaceAll(PROVIDE_SEP, PATH_SEP),
  );

/** The point of a design that errors are calculated at, with what the run that is checked gave there: a
 *  RangeEndReport, or a SheetResult with no value set for its design point. */
export interface PointRun extends Pick<
  RangeEndReport,
  'set' | 'items' | 'blocks' | 'nodes' | 'operatingPoints' | 'leavesPoint'
> {
  readonly solved?: Readonly<Record<string, number>>;
}

/** The solved values that a run found, and the paths of those that it searched for and did not find. The run that
 *  found the sizes calculates some of the voltages that the design searches for. It has them among those of the nodes,
 *  and it lists them with its operating point. */
const besideOf = (
  run: Pick<SheetResult, 'solved' | 'blocks' | 'items' | 'operatingPoints' | 'nodes'>,
) => ({
  near: { ...voltagesOf(run.nodes), ...pointOf(run.operatingPoints), ...solvedValuesIn(run) },
  notFound: (run.items ?? []).flatMap((i) =>
    i.kind === 'search' && !hasNumber(i) ? [checkKey(i)] : [],
  ),
});

/** The voltages of the nodes that a run has at its top, each by its name in an expression. */
const voltagesOf = (nodes: SheetResult['nodes']): Record<string, number> =>
  Object.fromEntries(
    Object.entries(nodes?.levels ?? {}).map(([w, { level }]) => [nodeVoltageName(w), level]),
  );

/** The voltages of the operating point at which a run has its numbers, where it lists several. */
const pointOf = (
  { shown, sizesAt = shown, points }: OperatingPointsReport = { points: [] },
): ListedPoint['voltages'] => (sizesAt === undefined ? {} : points[sizesAt].voltages);

/** The result of a held design at one point, and its calculation with the devices on almost the same tables.
 *  The solved values of the run are known, so each calculation starts beside them. */
function solvedAt(
  design: HeldDesign,
  point: PointRun,
): { readonly stored: SheetResult; readonly solve: (tables: Tables) => SheetResult } {
  const { set } = point;
  const known = besideOf(point);
  const first = evaluatePartly(design, set, undefined, known);
  const beside = besideOf(first);
  // A held design can have a value to find that the point doesn't have, such as the voltage of a gate that a
  // copied transistor sets. The run then searches, which ends at the tolerance. The steps beside the values
  // that it found go on as far as those on every other table (step.ts).
  const isKnown = Object.keys(beside.near).every((name) => Object.hasOwn(known.near, name));
  const stored = isKnown ? first : evaluatePartly(design, set, undefined, beside);
  // Another table can give the circuit another number of operating points. The one of this design can be gone then.
  const nearPoints = point.operatingPoints?.points.map((at) => at.voltages) ?? [beside.near];
  return {
    stored,
    solve: (tables) => evaluatePartly(design, set, tables, { ...beside, nearPoints }),
  };
}

/**
 * The table errors of a held design at one point. The items of the point say which requirements fail there, and
 * which values are outside their range. Where there is one, a run with a search that failed has the errors of the
 * numbers that it gives. With `ofMisses`, only the errors of what misses count, and other values can have none.
 */
export function errorsAt(
  design: HeldDesign,
  point: PointRun,
  { ofMisses = false } = {},
): PointTableErrors {
  const { items = [] } = point;
  const isBeside = items.some(isToJudgeBeside);
  const answer = errorsOf(design, point, ofMisses);
  // A design that just misses a required value has no operating point, so nothing of it was calculated a second time.
  const own = isBeside && answer === NO_ANSWER ? { ...answer, gaps: [] } : answer;
  const others = (point.operatingPoints?.points ?? []).flatMap(({ toCompare }, listed) =>
    toCompare ? [{ ...errorsOf(design, atListed(point, listed)), listed }] : [],
  );
  const beside = isBeside && items.some(isOpenBeside) ? besideRequired(design, point) : undefined;
  return { ...own, ...(others.length ? { others } : {}), ...(beside ? { beside } : {}) };
}

/** The largest of some errors, of which there is one at least. */
const largest = <E extends TableError>(errors: readonly E[]): E =>
  errors.reduce((most, e) => (e.error > most.error ? e : most));

/** What the critical requirements of a design do beside the required value that it just misses. */
function besideRequired(design: HeldDesign, { set, items = [] }: PointRun): BesideRequired {
  const found = nearestDesigns(design, set, items);
  if (!found) return { nearest: null, fails: [], errors: {} };
  const { entry, nearest, further, inputs } = found;
  const { value } = nearest;
  const isMissed = (i: Item): boolean => isOpenBeside(i) && !!failsOf(i);
  const [failing, numbered] = [(nearest.res.items ?? []).filter(isMissed), items.filter(isMissed)];
  if (!failing.length && !numbered.length) return { nearest: value, inputs, fails: [], errors: {} };
  const [atEnd, ...inside] = [nearest, ...further].map(({ res }) => numbersIn(res, []).checks);
  const marginsOf = ({ design, res }: DesignBeside) => errorsOf(design, { ...res, set }).checks;
  const own = marginsOf(nearest);
  // A shift of the tables can take the operating point away here. The error further inside has that shift too.
  const isPart = failing.some((i) => own[checkKey(i)]?.margin.gaps?.length);
  const all = isPart ? [own, marginsOf(further[0])] : [own];
  /** How far a margin can be from the one at the end, and undefined where that is not known. */
  const errorOf = (key: string): TableError | undefined => {
    const changes = inside.map((of) => Math.abs(changeOf('margin', atEnd.get(key), of.get(key))));
    const errors = all.flatMap((of) => of[key]?.margin ?? []);
    if (errors.length < all.length || !changes.every(Number.isFinite)) return undefined;
    const most = largest(errors);
    return { ...most, error: most.error + Math.max(...changes) };
  };
  const { name, unit, value: required } = entry;
  const fails = failing.flatMap((i) => {
    const { kind, path } = i;
    const data = failsOf(i)!;
    const tableError = errorOf(checkKey(i));
    if (!tableError || Math.abs(data.margin) <= tableError.error) return [];
    const at: HeldValue = {
      ...{ path: blockFor([levelOf(i)])(entry.path), name, value: required, nearest: value },
      ...(unit ? { unit } : {}),
    };
    return [{ kind, path, name: i.name, data: { ...data, tableError, at } }];
  });
  // The other misses have a number at the required value, which no operating point has. It can be as far off as the
  // number at the end is, and as far as it is from that one.
  const errors = numbered.flatMap((i): [string, TableError][] => {
    const key = checkKey(i);
    const error = errorOf(key);
    if (!error) return [];
    const [end, { lhs: lhsValue, rhs: rhsValue }] = [atEnd.get(key)!, failsOf(i)!];
    const apart = Math.abs(changeOf('margin', { ...end, lhsValue, rhsValue }, end));
    return [[key, { ...error, error: error.error + apart }]];
  });
  return { nearest: value, inputs, fails, errors: Object.fromEntries(errors) };
}

/** A point of a design at the operating point `listed` of its list, in place of the one that the sheet shows. */
export function atListed({ set, operatingPoints }: PointRun, listed: number): PointRun {
  const { points = [] } = operatingPoints ?? {};
  return {
    set,
    items: [...(points[listed]?.toCompare ?? [])],
    operatingPoints: { ...operatingPoints, points, shown: listed, sizesAt: listed },
  };
}

/** The typed values that do not hold at a point. Only another operating point can miss one, and no check of the sheet
 *  is about it. */
const typedAt = ({ items = [] }: PointRun, { checks }: PointNumbers): readonly Item[] =>
  items.filter((i) => i.kind === 'value' && failsOf(i) && !checks.has(checkKey(i)));

/** The errors at one operating point (errorsAt). */
function errorsOf(design: HeldDesign, point: PointRun, ofMisses = false): PointTableErrors {
  const { items = [] } = point;
  const leaves = (): Pick<PointTableErrors, 'leavesPoint'> =>
    point.leavesPoint && isLeft(design, point) ? { leavesPoint: true } : {};
  const inputs = inputErrors(design, point);
  const deciding = items.filter((i) => !decidesNothing(i) && (failsOf(i) ?? rangeMissOf(i)));
  const isOfInputs = inputs && deciding.every((i) => inputs.keys.has(checkKey(i)));
  if (ofMisses && isOfInputs && inputs.errors !== NO_ANSWER)
    return { ...inputs.errors, ...leaves() };
  const compared = comparedIn(design, items);
  const { stored, solve } = solvedAt(design, point);
  const own = numbersIn(stored, []);
  const typed = typedAt(point, own);
  const { values, checks } = typed.length ? numbersIn(stored, typed) : own;
  const isJudged =
    [...compared.checks].some((key) => checks.has(key)) ||
    [...compared.ranges.values()].flat().some((name) => values.has(name));
  if (!isJudged && !(design.complete && answered(stored))) return NO_ANSWER;
  const { axes, reads, gaps } = shiftsOf(spansOf(design, stored), false);
  const judged = axes.map(({ table, axis, marks, verdict, devices }): AxisRuns<PointNumbers> => ({
    table,
    axis,
    devices,
    runs: [...(isJudged ? verdict : marks)].map((by) => ({
      by,
      numbers: numbersIn(solve(withShift(devices, { axis, by })), typed),
    })),
  }));
  const marked = judged.map((a, i) => ({
    ...a,
    runs: a.runs.filter(({ by }) => axes[i].marks.has(by)),
  }));
  const lost = new Map<string, TableErrorGap>();
  const hasWider = axes.some(({ marks, verdict }) => verdict.size > marks.size);
  const error = (
    isWide: boolean,
    scale: number,
    change: (n: PointNumbers) => number | undefined,
  ): TableError => {
    const e = isWide
      ? errorOver(judged, change, scale, gaps.verdict)
      : errorOver(marked, change, scale, gaps.marks);
    for (const g of e.gaps ?? []) if (g.why === 'no-result') lost.set(g.axis, g);
    return isWide && hasWider ? { ...e, isWide } : e;
  };
  const checkError = ([key, c]: [string, Sides]): [string, CheckTableError] => {
    const [path, isWide] = [key.slice(0, -c.id.length - 1), compared.checks.has(key)];
    const [lhs, rhs] = sidesOf(c).map((side) => compared.sides.has(sideName(path, side)));
    const of = (side: CheckSide, wide: boolean, scale: number) =>
      error(wide, scale, (n) => {
        const moved = n.checks.get(key);
        return moved && changeOf(side, c, moved);
      });
    const [l, r] = [Math.abs(c.lhsValue), Math.abs(c.rhsValue)];
    return [
      key,
      {
        lhs: of('lhs', lhs, l),
        rhs: of('rhs', rhs, r),
        margin: of('margin', isWide, Math.max(l, r)),
      },
    ];
  };
  const valueError = ([name, v]: [string, number]): [string, TableError] => [
    name,
    error(compared.sides.has(name), Math.abs(v), (n) => {
      const moved = n.values.get(name);
      return moved === undefined ? undefined : moved - v;
    }),
  ];
  const ofValues = Object.fromEntries([...values].map(valueError));
  const rangeError = ([key, places]: [string, readonly string[]]): [string, TableError][] => {
    const all = places.flatMap((name) => ofValues[name] ?? []);
    return all.length ? [[key, largest(all)]] : [];
  };
  const errors: PointTableErrors = {
    values: ofValues,
    checks: Object.fromEntries([...checks].map(checkError)),
    ranges: {
      ...Object.fromEntries([...compared.ranges].flatMap(rangeError)),
      ...inputs?.errors.ranges,
    },
    ...(inputs?.errors.inside && { inside: inputs.errors.inside }),
    reads,
    gaps: [...(isJudged ? gaps.verdict : gaps.marks), ...lost.values()],
  };
  const misses = deciding.map((i) => {
    const [fails, range] = [failsOf(i), rangeMissOf(i)];
    const by = fails ? fails.margin : range!.value - range!.limit;
    const of = fails ? errors.checks[checkKey(i)]?.margin : errors.ranges[checkKey(i)];
    return { by, of };
  });
  const isOpen = misses.every(({ by, of }) => Math.abs(by) < (of?.error ?? 0));
  const source = isOpen ? sourceOfError(design, misses[0]?.of, errors) : undefined;
  return {
    ...errors,
    ...(source ? { source } : {}),
    ...leaves(),
  };
}

/** The key of an input among the values of a sheet. */
const keyOfInput = (input: FoundInput): string => {
  const { sheet, name } = foundAs(input);
  return sheet + name;
};

/** The errors where the inputs move, and the keys of the items of the inputs that are found outside their limits. The sized
 *  design keeps the voltages of these gates, and what gave them these voltages moves with the tables instead. So the gates
 *  move here, and those statements hold. */
function inputErrors(
  design: HeldDesign,
  { leavesPoint: _, ...point }: PointRun,
): { readonly errors: PointTableErrors; readonly keys: ReadonlySet<string> } | undefined {
  const missed = (point.items ?? []).filter(rangeMissOf);
  const moving = missed.length ? withInputsMoving(design.sheet) : undefined;
  if (!moving) return undefined;
  const { sheet, back } = moving;
  const canTurn = back.some((r) => r.canTurn);
  const missedAt = new Set(missed.map(checkKey));
  const keys = new Set<string>();
  const solved = { ...point.solved };
  for (const input of sheet.sized!.inputs) {
    const key = keyOfInput(input);
    if (missedAt.has(key)) keys.add(key);
    // The held design has this voltage as a number. Here it is found again.
    const now = point.nodes?.levels[input.wire]?.level;
    if (now !== undefined) solved[key] = now;
  }
  const again = { ...design, sheet };
  const errors = errorsOf(again, { ...point, solved, items: missed });
  if (!canTurn || errors === NO_ANSWER) return { errors, keys };
  const clear = missed.filter((i) => {
    const { value, limit } = rangeMissOf(i)!;
    return keys.has(checkKey(i)) && !isBelowError(value - limit, errors.ranges[checkKey(i)]);
  });
  const inside = clear.length ? insideWithError(design, back, point, clear) : {};
  return { errors: { ...errors, inside }, keys };
}

/** Why the inputs `missed` can have another voltage inside their limits where the tables are off by their error, by the
 *  keys of those that can. The sizes stay. With a typed voltage inside the limit, the design misses what gives the inputs
 *  their voltages. The error allows this voltage where it is larger than the miss, as for each other requirement. */
function insideWithError(
  design: HeldDesign,
  back: InputsMoving['back'],
  point: PointRun,
  missed: readonly Item[],
): Readonly<Record<string, Cause>> {
  return Object.fromEntries(
    missed.flatMap((i): [string, Cause][] => {
      const key = checkKey(i);
      const gate = back.map((r) => r.gate).find((input) => keyOfInput(input) === key);
      const { within: { min, max } = {}, searched } = rangeMissOf(i)!;
      const range = [min ?? searched?.[0] ?? NaN, max ?? searched?.[1] ?? NaN] as const;
      // A typed minimum above the supply leaves no voltage inside.
      if (!gate || !(range[0] <= range[1])) return [];
      for (const { misses, at } of withInputTyped(design.sheet, back, gate)) {
        const missAt = (volts: number) => missOf({ ...design, sheet: at(volts) }, point, misses);
        const near = allowedIn(range, missAt);
        if (near) return [[key, allowedInside(i, near)]];
      }
      return [];
    }),
  );
}

/** How far a design misses the statement `sides`, and what the error of this miss is. Undefined where it has no number
 *  there. */
function missOf(
  design: HeldDesign,
  { set }: PointRun,
  { sheet, left, right }: RequiredSides,
): Miss | undefined {
  const res = evaluatePartly(design, set);
  const [lhs, rhs] = [left, right].map((side) => numberAt(res, sheet, side));
  const margin = lhs - rhs;
  if (!Number.isFinite(margin)) return undefined;
  const text = { lhs: left, op: '==', rhs: right } as const;
  const path = sheet.split(PATH_SEP).slice(0, -1);
  const data: FailsData = { text, lhs, rhs, margin, marginPct: NaN, hard: true };
  const item: Item = {
    ...{ kind: 'value', path, name: left, status: 'failed' },
    cause: { kind: 'fails', data },
  };
  const at = { ...res, set, items: [item] };
  return { data, error: () => errorsOf(design, at).checks[checkKey(item)]?.margin };
}

interface Miss {
  readonly data: FailsData;
  readonly error: () => TableError | undefined;
}
type AllowedAt = NonNullable<PastLimit['near']>;

/** How many voltages inside a limit are read first. The error is read at the last one and at each one of `error`. */
const READ_FIRST = { misses: 25, error: 6 };
/** The most voltages after those at which the error is read, and the closest that two of them are [V]. */
const READ_MORE = { most: 8, apart: 1e-3 };

/** A voltage of `range` at which the error of the tables reaches the miss. The error takes many calculations and changes
 *  slowly over the voltage. So after the first voltages it is read where the errors around say that it is the largest part
 *  of the miss. */
function allowedIn(
  [low, high]: readonly [number, number],
  missAt: (volts: number) => Miss | undefined,
): AllowedAt | undefined {
  interface Read extends Miss {
    readonly volts: number;
    tableError?: TableError;
  }
  const read = (volts: number): Read[] => {
    const miss = missAt(volts);
    return miss ? [{ ...miss, volts }] : [];
  };
  const allowedAt = (at: Read): AllowedAt | undefined => {
    const tableError = (at.tableError = at.error() ?? { error: 0 });
    const isAllowed = Math.abs(at.data.margin) <= tableError.error;
    return isAllowed ? { volts: at.volts, ...at.data, tableError } : undefined;
  };
  const last = READ_FIRST.misses - 1;
  const between = (from: number, to: number): Read[] =>
    Array.from({ length: last + 1 }, (_, k) => from + ((to - from) * k) / last).flatMap(read);
  let reads = between(low, high);
  // The tables can hold only a part of the limit. All of the voltages are then in that part.
  if (reads.length && reads.length <= last) {
    const step = (high - low) / last;
    const [from, to] = [reads[0].volts - step, reads.at(-1)!.volts + step];
    reads = between(Math.max(low, from), Math.min(high, to));
  }
  for (const [k, at] of reads.entries())
    if (k % READ_FIRST.error === 0 || k === reads.length - 1) {
      const allowed = allowedAt(at);
      if (allowed) return allowed;
    }
  /** The part of its miss that the error is at a voltage, along a straight line between the errors that are known. */
  const partAt = ({ volts, data }: Read): number => {
    const known = reads.filter((x) => x.tableError);
    const [a = known[0], b = known.at(-1)!] = [
      known.filter((x) => x.volts <= volts).at(-1),
      known.find((x) => x.volts >= volts),
    ];
    const share = a === b ? 0 : (volts - a.volts) / (b.volts - a.volts);
    const [from, to] = [a, b].map((x) => x.tableError!.error);
    return (from * (1 - share) + to * share) / Math.abs(data.margin);
  };
  for (let i = 0; i < READ_MORE.most && reads.length; i++) {
    const k = reads.map(partAt).reduce((best, part, j, all) => (part > all[best] ? j : best), 0);
    if (!reads[k].tableError) {
      const allowed = allowedAt(reads[k]);
      if (allowed) return allowed;
      continue;
    }
    // The error doesn't reach the miss there. It can between this voltage and the next ones.
    const beside = [reads[k - 1], reads[k + 1]].flatMap((next) =>
      next && Math.abs(next.volts - reads[k].volts) > 2 * READ_MORE.apart
        ? read((next.volts + reads[k].volts) / 2)
        : [],
    );
    if (!beside.length) return undefined;
    reads = [...reads, ...beside].sort((x, y) => x.volts - y.volts);
  }
  return undefined;
}

/** That an input has no voltage inside its limit, and that the error of the tables allows the one `near`. */
function allowedInside(i: Item, near: AllowedAt): Cause {
  const { value, within: limit = {}, law } = rangeMissOf(i)!;
  const members = [{ path: i.path, unknown: i.name }];
  const pastLimit = { volts: value, limit, law, near };
  return { kind: 'several-points', data: { members, points: 1, hasNumbers: true, pastLimit } };
}

/** The tables of a design where some of its devices read theirs with a shift. */
const withShift =
  (devices: readonly string[], shift: Shift): Tables =>
  (device, table) =>
    devices.includes(device) ? shifted(table, shift) : table;

/** Whether a held design leaves its operating point with every error that the tables allow. The error of a
 *  conductance is the largest change that a shift of one table makes, once the node voltages are found again. The
 *  errors of all transistors and axes add up, because the moves of two transistors could cancel. */
function isLeft(design: HeldDesign, point: PointRun): boolean {
  const { set } = point;
  const { stored, solve } = solvedAt(design, point);
  const { axes, gaps } = shiftsOf(spansOf(design, stored), false);
  if (gaps.verdict.length) return false;
  const circuit = conductancesOf(design, set, stored);
  if (!circuit) return false;
  const errors = circuit.terms.map(() => 0);
  for (const { axis, verdict, devices } of axes)
    for (const device of devices) {
      const runs = [...verdict].map((by) => {
        const tables: Tables = (d, t) => (d === device ? shifted(t, { axis, by }) : t);
        return conductancesOf(design, set, solve(tables), tables);
      });
      errors.forEach((_, k) => {
        const moves = runs.map((run) => Math.abs((run?.terms[k].g ?? NaN) - circuit.terms[k].g));
        errors[k] += Math.max(...moves);
      });
    }
  return errors.every(Number.isFinite) && isAlwaysNegative(circuit, errors);
}

/** Where each transistor of an evaluated design is read. */
function spansOf({ tables }: HeldDesign, res: SheetResult): DeviceSpan[] {
  const transistors = new Map(devicesIn(res, (t, device) => [[device, t] as const]));
  return [...tables].flatMap(([device, table]) => {
    const { sizing, values } = transistors.get(device) ?? {};
    if (!sizing?.ok || !values) return [];
    const read = { L: values.L, vgs: values.vgs, bias: values, channel: sizing.channel };
    const at = (axis: string): number | undefined => readAt(read, axis);
    return [{ device, table, closest: at, other: at }];
  });
}

export const noErrors = (why: 'no-design' | 'no-answer'): PointTableErrors => ({
  values: {},
  checks: {},
  ranges: {},
  reads: [],
  gaps: [{ why }],
});
const NO_ANSWER = noErrors('no-answer');

/** One number of a point, by its name in PointTableErrors. */
export type TableErrorOf =
  { readonly value: string } | { readonly check: string; readonly side: CheckSide };

/** The error of one number of a point. */
export const errorOf = ({ values, checks }: PointTableErrors, of: TableErrorOf): TableError =>
  'value' in of ? values[of.value] : checks[of.check][of.side];

/** How much one number of a point changes where the table of some devices alone takes a shift. NaN where the
 *  design gives no number on it. */
export function changeWith(
  design: HeldDesign,
  point: PointRun,
  of: TableErrorOf,
  shift: Shift,
): (devices: readonly string[]) => number {
  const { stored, solve } = solvedAt(design, point);
  const typed = typedAt(point, numbersIn(stored, []));
  const from = numbersIn(stored, typed);
  const changeTo = (res: SheetResult): number => {
    const to = numbersIn(res, typed);
    if ('check' in of) return changeOf(of.side, from.checks.get(of.check), to.checks.get(of.check));
    return (to.values.get(of.value) ?? NaN) - (from.values.get(of.value) ?? NaN);
  };
  return (devices) => changeTo(solve(withShift(devices, shift)));
}

/** Where most of the error of a miss comes from: undefined where its error is 0. */
function sourceOfError(
  design: HeldDesign,
  error: TableError | undefined,
  errors: PointTableErrors,
): ErrorSource | undefined {
  const most = error?.most;
  if (!most) return undefined;
  const ownLength = (devices: readonly string[]): string =>
    withOwnLength(treeOf(design.written), devices);
  const source = sourceOf(most, errors.reads, ownLength);
  return { ...source, simulate: source.simulate ?? 'design' };
}
