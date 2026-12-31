// What the checked points of a sheet give at the values that a search tries. One question keeps one
// store, so a point is calculated once at each set of values, whichever search asks for it.
//
// A design passes only where every point passes. Most points never decide that, because each
// requirement has its least margin at one of them. So one design is asked at every point first, and
// each requirement names the point where its margin is the least. A search asks these points while it
// goes, and every point at a value that it is about to report. A point that fails there counts among
// those that decide from then on.
//
// Pure; zero DOM.

import type { PointProbe, ProbedPoint } from '../corners';
import { pointReason } from '../corners/describe';
import {
  isHardCheck,
  marginOf,
  type CornerKey,
  type Line,
  type NodesReport,
  type SheetBlockReport,
} from '../sheet';
import { limitMargins, nearerMargin, relativeTo, type LimitMargin } from '../sheet/checks';
import { checkKey } from '../sheet/tableerror';
import type { TableError } from '../sheet/tableshift';
import type { RequirementRead } from './result';

/** The value of each choice that a question sets, by name. */
export type Values = Readonly<Record<string, number>>;

/** What a search is asked for, which says when a point passes. A `design` passes only where its verdict
 *  is compliant. A `length` is a value for the sheet and has no verdict. So a mistake that no requirement
 *  reads does not stop the search. */
export type Searched = 'design' | 'length';

/** What a point gives at one set of values: whether it has an answer, and the margin of every hard
 *  requirement that limits the search, below zero exactly where the requirement fails. */
export interface Reading {
  readonly answered: boolean;
  readonly margins: ReadonlyMap<string, RequirementRead>;
  /** The table error of each requirement that misses. Only a point that was compared has one
   *  (Readings.compared). */
  readonly errors: ReadonlyMap<string, TableError>;
  /** The voltage of every node, where the wiring of the sheet gives all of them. */
  readonly nodes?: readonly number[];
  readonly corner?: CornerKey;
  readonly reason?: readonly Line[];
}

/** What is known of a design (Readings.tried). */
export type DesignState = 'passes' | 'fails' | 'open';

/** Whether a point has an answer and every hard requirement passes there. */
const passes = ({ answered, margins }: Reading): boolean =>
  answered && [...margins.values()].every((m) => m.marginPct >= 0);

/** The margin of a requirement to one of its limits, as a part of its right side. The nearer limit has the margin of
 *  the verdict, which is zero on the limit itself. */
export const marginTo = (read: RequirementRead, limit?: LimitMargin['op']): number =>
  limit === undefined || nearerMargin(read).op === limit
    ? read.marginPct
    : limitMargins(read).find((m) => m.op === limit)!.margin / relativeTo(read.rhsValue);

/** The voltage of every node at one point, or undefined where the wiring does not give them all. */
function nodesOf(report: {
  readonly nodes?: NodesReport;
  readonly blocks?: readonly SheetBlockReport[];
}): number[] | undefined {
  const own = [report.nodes, ...(report.blocks ?? []).map((b) => b.nodes)].flatMap((n) => n ?? []);
  if (!own.length || own.some((n) => [n.tainted, n.unwired].some((l) => l.length)))
    return undefined;
  return own.flatMap((n) => Object.values(n.levels).map((l) => l.level));
}

function readingOf(got: ProbedPoint, atRangeEnd: boolean, of: Searched): Reading {
  const margins = new Map<string, RequirementRead>();
  let answered = of === 'design' ? got.decided : got.answered;
  for (const [id, c] of got.checks) {
    if (!isHardCheck(c.kind)) continue;
    if (c.status === 'na') answered = false;
    // The margin the verdict reads: one on its own limit is zero, and passes.
    else {
      const { op, lhsValue, rhsValue, tolPct } = c;
      margins.set(id, { ...marginOf(c), op, lhsValue, rhsValue, tolPct });
    }
  }
  const errors = (got.report?.items ?? []).flatMap((i): [string, TableError][] => {
    const cause = i.kind === 'requirement' && i.status === 'failed' ? i.cause : undefined;
    const error = cause?.kind === 'fails' && cause.data.tableError;
    return error ? [[checkKey(i), error]] : [];
  });
  const index = atRangeEnd ? 1 : 0;
  const corner = got.run.points[index]?.corner;
  const nodes = got.report && nodesOf(got.report);
  return {
    answered,
    margins,
    errors: new Map(errors),
    ...(nodes ? { nodes } : {}),
    ...(corner ? { corner } : {}),
    ...(answered ? {} : { reason: pointReason({ run: got.run, index }).lines }),
  };
}

/** The readings of one design, by the index of the point. */
interface Kept {
  readonly values: Values;
  readonly at: Reading[];
  /** Those with each miss compared with the error of the table. */
  readonly compared: Reading[];
}

export class Readings {
  readonly #kept = new Map<string, Kept>();
  /** Every point, the ones that are likely to fail first. */
  readonly #order: readonly number[];
  readonly #deciding: Set<number>;

  /** `middle` is the design that gives the order of the points: the middle of each range, so the order
   *  does not depend on a typed value. `onPoint` hears of each point that is calculated. */
  constructor(
    readonly probe: PointProbe,
    middle: Values,
    private readonly onPoint: (set: Values, point: number, got: ProbedPoint) => void = () => {},
    private readonly of: Searched = 'design',
  ) {
    const all = probe.points.map((_, p) => p);
    // A limit by the key of its requirement, or '' for having an answer: its least margin, and the point of it. The two
    // limits of a `==` are the strictest at different points.
    const least = new Map<string, { margin: number; point: number }>();
    for (const point of all.length > 1 ? all : []) {
      const { answered, margins } = this.at(middle, point);
      const here: [string, number][] = answered
        ? [...margins].flatMap(([id, m]) =>
            limitMargins(m).map(({ op }): [string, number] => [`${id} ${op}`, marginTo(m, op)]),
          )
        : [['', -Infinity]];
      for (const [id, margin] of here)
        if (!(margin >= (least.get(id)?.margin ?? Infinity))) least.set(id, { margin, point });
    }
    // The design is sized at the first point, whichever point is asked, so that one comes first.
    const first = [...least.values()].sort((a, b) => a.margin - b.margin).map((l) => l.point);
    this.#deciding = new Set([0, ...first]);
    this.#order = [...new Set([0, ...first, ...all])];
  }

  /** The points that a search asks while it goes, the likely ones first. */
  get deciding(): readonly number[] {
    return this.#order.filter((p) => this.#deciding.has(p));
  }

  /** The points that a search asks only at a value that it is about to report. */
  get others(): readonly number[] {
    return this.#order.filter((p) => !this.#deciding.has(p));
  }

  /** Count `point` among those that decide. */
  decides(point: number): void {
    this.#deciding.add(point);
  }

  /** What is known of the design with the choices at the values of `set`. */
  #of(set: Values): Kept {
    // The names in one order, so that the same values are the same design whoever asks.
    const values = Object.fromEntries(Object.entries(set).sort(([a], [b]) => (a < b ? -1 : 1)));
    const key = JSON.stringify(values);
    const kept = this.#kept.get(key) ?? { values, at: [], compared: [] };
    this.#kept.set(key, kept);
    return kept;
  }

  /** What the point of that index gives with the choices at the values of `set`. */
  at(set: Values, point: number): Reading {
    const { values, at } = this.#of(set);
    if (!at[point]) {
      const place = this.probe.points[point];
      const got = this.probe.at(values, place);
      at[point] = readingOf(got, place.rangeEnd !== undefined, this.of);
      this.onPoint(values, point, got);
    }
    return at[point];
  }

  /** The same with each miss compared with the error of the table, as in the finished design. */
  compared(set: Values, point: number): Reading {
    const { values, compared } = this.#of(set);
    const place = this.probe.points[point];
    return (compared[point] ??= readingOf(
      this.probe.compared(values, place),
      place.rangeEnd !== undefined,
      this.of,
    ));
  }

  /** Every design that was calculated, and what is known of it: it passes at every point, it fails at
   *  one, or no point fails and some were not asked (`open`). */
  tried(): { readonly values: Values; readonly state: DesignState }[] {
    return [...this.#kept.values()].map(({ values, at }) => {
      const asked = at.filter(Boolean);
      const state = !asked.every(passes)
        ? 'fails'
        : asked.length === this.probe.points.length
          ? 'passes'
          : 'open';
      return { values, state };
    });
  }
}
