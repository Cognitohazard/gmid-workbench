// The table errors of a design at one point: how far each of its numbers can be off because its transistors
// are read between the stored points of their tables.
//
// The sized design is held (held.ts) and calculated again on tables whose reads are shifted (tableshift.ts).
// A number that a failing requirement compares takes the wider error of a verdict, so that it has one error
// wherever a reader sees it. Every other number takes the error of a mark, because the wider one is far too
// large for some of them. Pure; zero DOM.

import { isAlwaysNegative } from '../smallsignal/leaves';
import type { DeviceTable } from '../types';
import { sidesOf } from './checks';
import { answered, conductancesOf, evaluatePartly, type HeldDesign, type Tables } from './held';
import { withOwnLength } from './proofmargin';
import { decidesNothing, type FailsData, type Item, type ItemRef } from './states';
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
  type MostShift,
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
  type RangeEndReport,
  type SheetBlockReport,
  type SheetResult,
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
  readonly reads: readonly ReadBetween[];
  /** What the error of any number here leaves out. */
  readonly gaps: readonly TableErrorGap[];
  /** Where most of the error of the first critical requirement that fails comes from. Only where each one that
   *  fails misses by less than the error of its margin. */
  readonly source?: ErrorSource;
  /** The conductances show that the circuit leaves the point, however far the reads of the tables are off
   *  (SheetResult.leavesPoint). */
  readonly leavesPoint?: true;
}

/** Every number of one evaluation that can carry an error, by the names PointTableErrors uses. */
export interface PointNumbers {
  readonly values: ReadonlyMap<string, number>;
  /** The checks whose two sides both gave a number. */
  readonly checks: ReadonlyMap<string, CheckResult>;
}

function numbersIn(res: SheetResult): PointNumbers {
  const values = new Map<string, number>();
  const checks = new Map<string, CheckResult>();
  const put = (name: string, v: number): void => {
    if (Number.isFinite(v)) values.set(name, v);
  };
  const read = (of: readonly CheckResult[], path: string): void => {
    for (const c of of) if (Number.isFinite(c.rawMargin)) checks.set(childPath(path, c.id), c);
  };
  const walk = (blocks: readonly SheetBlockReport[] | undefined, path: string): void => {
    for (const b of blocks ?? []) {
      const at = childPath(path, b.name);
      for (const from of [b.point, b.provides, b.solved])
        for (const [name, v] of Object.entries(from ?? {})) put(childPath(at, name), v);
      read(b.checks, at);
      walk(b.blocks, at);
    }
  };
  for (const [name, v] of Object.entries(res.values)) put(name, v);
  read(res.checks, '');
  walk(res.blocks, '');
  return { values, checks };
}

/** The key of a requirement among the checks of PointTableErrors. */
export const checkKey = ({ path, name }: ItemRef): string => childPath(path.join(PATH_SEP), name);

/** What a requirement that fails says of it, and undefined for every other item. */
export const failsOf = (i: Item): FailsData | undefined =>
  i.kind === 'requirement' && i.status === 'failed' && !i.openBy && i.cause.kind === 'fails'
    ? i.cause.data
    : undefined;

/** The numbers that the requirements that fail at a point compare, by the names PointTableErrors uses, and
 *  the keys of those requirements. */
function comparedIn(items: readonly Item[]): {
  readonly checks: ReadonlySet<string>;
  readonly sides: ReadonlySet<string>;
} {
  const fails = items.filter(failsOf);
  const sides = fails.flatMap((i) => {
    const { lhs, rhs } = failsOf(i)!.text;
    return [lhs, rhs].map((side) => sideName(i.path.join(PATH_SEP), side));
  });
  return { checks: new Set(fails.map(checkKey)), sides: new Set(sides) };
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
  'set' | 'items' | 'blocks' | 'operatingPoints' | 'leavesPoint'
> {
  readonly solved?: Readonly<Record<string, number>>;
}

/** The solved values that a run found, and the paths of those that it searched for and did not find. */
const besideOf = (run: Pick<SheetResult, 'solved' | 'blocks' | 'items'>) => ({
  near: solvedValuesIn(run),
  notFound: (run.items ?? []).flatMap((i) =>
    i.kind === 'search' && i.status !== 'ok' ? [checkKey(i)] : [],
  ),
});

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
 * The table errors of a held design at one point. The items of the point say which requirements fail there.
 * Where one of them does, a run with a search that failed has the errors of the numbers that it gives.
 */
export function errorsAt(design: HeldDesign, point: PointRun): PointTableErrors {
  const { items = [] } = point;
  const compared = comparedIn(items);
  const { stored, solve } = solvedAt(design, point);
  const { values, checks } = numbersIn(stored);
  const isJudged = [...compared.checks].some((key) => checks.has(key));
  if (!isJudged && !(design.complete && answered(stored))) return NO_ANSWER;
  const { axes, reads, gaps } = shiftsOf(spansOf(design, stored), false);
  const judged = axes.map(({ table, axis, marks, verdict, devices }): AxisRuns<PointNumbers> => ({
    axis,
    devices,
    runs: [...(isJudged ? verdict : marks)].map((by) => ({
      by,
      numbers: numbersIn(solve((_, t) => (t === table ? shifted(t, { axis, by }) : t))),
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
  const checkError = ([key, c]: [string, CheckResult]): [string, CheckTableError] => {
    const [path, isWide] = [key.slice(0, -c.id.length - 1), compared.checks.has(key)];
    const [lhs, rhs] = sidesOf(c).map((side) => compared.sides.has(sideName(path, side)));
    const of = (field: 'lhsValue' | 'rhsValue' | 'rawMargin', wide: boolean, scale: number) =>
      error(wide, scale, (n) => {
        const moved = n.checks.get(key);
        return moved && moved[field] - c[field];
      });
    const [l, r] = [Math.abs(c.lhsValue), Math.abs(c.rhsValue)];
    return [
      key,
      {
        lhs: of('lhsValue', lhs, l),
        rhs: of('rhsValue', rhs, r),
        margin: of('rawMargin', isWide, Math.max(l, r)),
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
  const errors: PointTableErrors = {
    values: Object.fromEntries([...values].map(valueError)),
    checks: Object.fromEntries([...checks].map(checkError)),
    reads,
    gaps: [...(isJudged ? gaps.verdict : gaps.marks), ...lost.values()],
  };
  const [first, ...others] = items.filter((i) => failsOf(i) && !decidesNothing(i));
  const isOpen = (i: Item): boolean =>
    Math.abs(failsOf(i)!.margin) < (errors.checks[checkKey(i)]?.margin.error ?? 0);
  const leaves = point.leavesPoint && isLeft(design, point);
  const source =
    first && [first, ...others].every(isOpen)
      ? sourceOfMargin(design, point, checkKey(first), errors)
      : undefined;
  return {
    ...errors,
    ...(source ? { source } : {}),
    ...(leaves ? { leavesPoint: true } : {}),
  };
}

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
const spansOf = ({ tables }: HeldDesign, res: SheetResult): DeviceSpan[] =>
  devicesIn(res, (sizing, device) => {
    const table = tables.get(device);
    const at = (axis: string): number | undefined => readAt(sizing, axis);
    return table && sizing.ok ? [{ device, table, closest: at, other: at }] : [];
  });

export const noErrors = (why: 'no-design' | 'no-answer'): PointTableErrors => ({
  values: {},
  checks: {},
  reads: [],
  gaps: [{ why }],
});
const NO_ANSWER = noErrors('no-answer');

/** One number of a point, by its name in PointTableErrors. */
export type TableErrorOf =
  { readonly value: string } | { readonly check: string; readonly side: 'lhs' | 'rhs' | 'margin' };

/** The error of one number of a point. */
export const errorOf = ({ values, checks }: PointTableErrors, of: TableErrorOf): TableError =>
  'value' in of ? values[of.value] : checks[of.check][of.side];

/** How much one number of a point changes where the table of some devices alone takes a shift. NaN where the
 *  design gives no number on it. */
export function changeWith(
  design: HeldDesign,
  point: PointRun,
  of: TableErrorOf,
  shift: MostShift,
): (devices: readonly string[]) => number {
  const { stored, solve } = solvedAt(design, point);
  const read = (res: SheetResult): number => {
    const { values, checks } = numbersIn(res);
    if ('value' in of) return values.get(of.value) ?? NaN;
    const c = checks.get(of.check);
    return c ? { lhs: c.lhsValue, rhs: c.rhsValue, margin: c.rawMargin }[of.side] : NaN;
  };
  const from = read(stored);
  const moved = (devices: readonly string[], device: string, table: DeviceTable): DeviceTable =>
    devices.includes(device) ? shifted(table, shift) : table;
  return (devices) => read(solve((device, table) => moved(devices, device, table))) - from;
}

/** Where most of the error of a requirement comes from: undefined where its error is 0. The design is calculated
 *  again only where transistors of several lengths are read between two stored ones. */
function sourceOfMargin(
  design: HeldDesign,
  point: PointRun,
  check: string,
  errors: PointTableErrors,
): ErrorSource | undefined {
  const of = { check, side: 'margin' } as const;
  const { most } = errorOf(errors, of);
  if (!most) return undefined;
  let change: ReturnType<typeof changeWith> | undefined;
  const alone = (devices: readonly string[]): number =>
    (change ??= changeWith(design, point, of, most))(devices);
  const ownLength = (devices: readonly string[]): string =>
    withOwnLength(treeOf(design.written), devices);
  const source = sourceOf(most, errors.reads, () => alone(most.devices), alone, ownLength);
  return { ...source, simulate: source.simulate ?? 'design' };
}
