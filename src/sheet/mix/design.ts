// A design of a sheet as one place, and its sizes at other points as more places. The typed values that can change are
// open at every place, and the numbers of the design never limit them. Pure; zero DOM.

import type { Pass } from '../calculate';
import type { DeviceResolver } from '../circuit';
import type { Conditions, NoConditions } from '../conditions';
import type { Ranges } from '../divide';
import { solveSheet } from '../eval';
import { measuresOf } from '../goal';
import { linesHeld } from '../held';
import type { LinedSheet } from '../lines';
import { openConditions } from '../opensheet';
import { requirementsIn } from '../readings';
import type { Requirement, Side } from '../requirements';
import { designPointOf, numbersHeld, sizedDesign } from '../sized';
import type { Range } from '../span';
import type { RangePoint } from '../types';
import type { SaidAt } from '../unknowns';
import type { DeviceTable } from '../../types';
import { limitsOf, type Aims, type Place } from './places';

/** The tables of one condition. */
export interface PlaceTables {
  readonly table: DeviceTable | undefined;
  readonly resolve: DeviceResolver | undefined;
}

/** A point where a design has to work: a condition, at the centre of the operating range or at an end of it. */
export interface Point extends PlaceTables {
  readonly end?: RangePoint | undefined;
}

/** The first designs can lie this many times outside the ranges of the choices, and small steps bring them back. */
const BESIDE = 100;

/** The values that are open, by their ids, each with its range. */
export type Opened = ReadonlyMap<string, Range>;

/** What a calculation has to meet, as limits. A value past the end of a table is no miss, because the table says nothing
 *  there. */
function aimsOf(pass: Pass): Aims {
  const { tree } = pass.of.circuit;
  const sideOf = ({ expr, at, binds }: Side): SaidAt => ({
    ...{ expr, at },
    binds: binds ?? tree.reads(expr, at).binds,
  });
  const all = requirementsIn(pass).filter(({ check }) => check.kind !== 'advisory');
  const limits = (isIn: (r: Requirement) => boolean) =>
    all
      .filter(isIn)
      .flatMap(({ left, right, check }) =>
        limitsOf(
          { left: sideOf(left), op: check.op, right: sideOf(right) },
          'tolPct' in check ? check.tolPct : undefined,
        ),
      );
  return {
    targets: limits(({ of }) => of === 'sheet'),
    limits: limits(({ of }) => !['sheet', 'region', 'table'].includes(of)),
    regions: limits(({ of }) => of === 'region'),
  };
}

const sidesIn = ({ targets, limits }: Aims): SaidAt[] =>
  [...targets, ...limits].flatMap(({ left, right }) => [left, right]);

/** A range that is wider than the one of a choice. */
const beside = ([low, high]: Range): Range =>
  low > 0 ? [low / BESIDE, high * BESIDE] : [2 * low - high, 2 * high - low];

/** An unknown as an expression. */
const itself = (id: string): SaidAt => ({ expr: 'x', at: '', binds: { x: id } });

/** One design with what its other points read of it. */
export class DesignPlaces {
  readonly small: readonly SaidAt[];
  readonly #numbers: ReadonlyMap<string, SaidAt>;
  readonly #held: LinedSheet | undefined;

  constructor(
    readonly doc: LinedSheet,
    /** A calculation of the design at its design point. */
    readonly pass: Pass,
    readonly opened: Opened,
  ) {
    const { supply, ground, area } = measuresOf(doc);
    this.small = [supply ?? ground, area].flatMap((one) => (one ? [{ ...one, at: '' }] : []));
    const { doc: held, unrecorded } = sizedDesign(doc, designPointOf(pass), { ownNames: true });
    this.#held = unrecorded.length ? undefined : held;
    const { tree } = pass.of.circuit;
    this.#numbers = new Map(
      [...(unrecorded.length ? [] : numbersHeld(held))].flatMap(([id, side]) =>
        'why' in side || isLength(side.expr)
          ? []
          : [[id, { ...side, binds: tree.reads(side.expr, side.at).binds }] as const],
      ),
    );
  }

  /** The design point. */
  first(): Place | NoConditions {
    const aims = aimsOf(this.pass);
    const ranges = new Map([...this.opened].map(([id, range]) => [id, beside(range)]));
    const said = [...sidesIn(aims), ...this.small, ...this.#numbers.values()];
    const conditions = openConditions(this.pass.of.circuit, said, ranges);
    return 'why' in conditions ? conditions : { ...aims, conditions, given: new Map() };
  }

  /** The calculation of the design with its sizes at another point. */
  passAt({ table, resolve, end }: Point): Pass | undefined {
    const held = this.#held && linesHeld(this.#held, designPointOf(this.pass), end);
    return held && solveSheet(held, table, resolve, { cornerCheck: true }).solution?.report.pass;
  }

  /** The design at another point, with the design point `first`. */
  at(point: Point, { conditions: first }: Place): Place | NoConditions {
    const pass = this.passAt(point);
    if (!pass) return { why: 'the sizes of the design are not known' };
    const numberOf = pass.of.numbersIn(pass);
    const isOpen = (id: string): boolean => !this.#numbers.has(id) && numberOf(id) !== undefined;
    const given = new Map([
      ...this.#numbers,
      ...[...this.opened.keys()].filter(isOpen).map((id) => [id, itself(id)] as const),
    ]);
    const ranges = new Map<string, Range>();
    for (const [id, said] of given) {
      const range = rangeOf(first, said, numberOf(id));
      if (range) ranges.set(id, range);
    }
    const aims = aimsOf(pass);
    const conditions = openConditions(pass.of.circuit, sidesIn(aims), ranges);
    if ('why' in conditions) return conditions;
    return { ...aims, conditions, given: new Map([...given].filter(([id]) => ranges.has(id))) };
  }
}

/** The lengths stay as they are. */
const isLength = (expr: string): boolean => expr.endsWith('__L');

/** What an expression of the design point can be. One that stands for a positive number, such as a width, counts only
 *  where it is positive. Undefined for a number that is always zero. */
function rangeOf(first: Conditions, said: SaidAt, number: number | undefined): Range | undefined {
  const { values } = first.problem;
  const [low, high] = [values.map((v) => v.low), values.map((v) => v.high)].map((of) =>
    Float64Array.from(of),
  );
  const terms = first.termOf(said, false);
  const out = { low: 0, high: 0 };
  first.and([]).terms[terms[0].term].limits(low, high, out);
  if (!number) return undefined;
  const wide: Range = number > 0 ? [number / FAR, number * FAR] : [number * FAR, number / FAR];
  const [a, b] = [out.low, out.high].map((x, i) => (Number.isFinite(x) ? x : wide[i]));
  return number > 0 && a <= 0 ? [Math.max(b, number) / FAR ** 3, Math.max(b, number)] : [a, b];
}
const FAR = 1e3;

/** The ranges of the choices as those of the values at the design point. */
export function rangesOf({ conditions }: Place, opened: Opened): Ranges {
  const { names, problem, written } = conditions;
  const [low, high] = [problem.values.map((v) => v.low), problem.values.map((v) => v.high)].map(
    (of) => Float64Array.from(of),
  );
  for (const [id, range] of opened) {
    const i = names.indexOf(id);
    const by = written.unknowns.standsFor(id);
    const isLog = 'isLog' in by && by.isLog;
    const ends = beside(range);
    const unit = (x: number): number => (isLog ? Math.log(x) : x);
    const [from, to] = [low[i], high[i]];
    const placed = range.map(
      (x) => from + ((unit(x) - unit(ends[0])) / (unit(ends[1]) - unit(ends[0]))) * (to - from),
    );
    [low[i], high[i]] = placed;
  }
  return { low, high };
}
