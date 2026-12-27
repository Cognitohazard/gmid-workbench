// What a sheet states about its operating point, compared with the values at one operating point of its circuit
// with the sizes held that the tool found. A statement that sets a size, such as a typed gm/ID or a required
// voltage, also says which operating point is meant. Pure; zero DOM.

import { scalarScope } from '../expr';
import { isLine, type LinedSheet } from './lines';
import { endMissed } from './ranges';
import { Relations } from './relations';
import { NO_WARN, evalFinite } from './scalar';
import { reportAt } from './sized';
import {
  ELEMENT_UNITS,
  joinProvide,
  PATH_SEP,
  structureOrigin,
  type MeasuredMiss,
  type SheetResult,
  type SheetVar,
} from './types';
import { unitAt } from './units';

/** An equation of a sheet, in the names of the sheet at a path. */
interface Equation {
  readonly path: string;
  /** What it is about. */
  readonly name: string;
  /** Its left side. Absent where the equation gives the size of a part, because the size is the same at each operating
   *  point. */
  readonly lhs?: string;
  readonly rhs: string;
  /** The names that both sides read. */
  readonly reads: readonly string[];
  /** The unit of both sides, where it is known. */
  readonly unit: string | undefined;
}

interface Stated {
  readonly equations: readonly Equation[];
  /** The values to find that have a typed range. */
  readonly ranges: readonly { readonly path: string; readonly param: SheetVar }[];
}

/** How far a value can be off between two operating points, as a part of itself, where it is still the same. A search
 *  finds each value to 1e-6. */
const SAME = 1e-5;

const STATED = new WeakMap<LinedSheet, Stated>();

function statedIn(sheet: LinedSheet): Stated {
  const origin = structureOrigin(sheet);
  const known = STATED.get(origin);
  if (known) return known;
  const all = new Relations(origin);
  const stated: Stated = {
    equations: [
      ...all.statements.flatMap(({ at, said = [] }): Equation[] => {
        const rhs = said.at(-1)?.expr;
        if (!at || rhs === undefined) return [];
        const { list, name, key = '', sheet: path } = at;
        const reads = said.flatMap(({ binds }) => Object.keys(binds));
        const unitOf = (expr: string): string | undefined => unitAt(all.tree, expr, path);
        if (list === 'required') {
          const lhs = said[0].expr;
          return [{ path, name, lhs, rhs, reads, unit: unitOf(lhs) ?? unitOf(rhs) }];
        }
        if (list !== 'transistors') return [];
        const own = joinProvide(name, key);
        const unit = unitOf(own);
        return key === 'W' || key === 'L'
          ? [{ path, name: own, rhs, reads, unit }]
          : [{ path, name: own, lhs: own, rhs, reads: [...reads, own], unit }];
      }),
      ...[...all.tree.levels.values()].flatMap(({ at, path }): Equation[] =>
        isLine(at)
          ? []
          : (at.elements ?? []).map(({ name, kind, value }) => {
              const rhs = String(value);
              const reads = Object.keys(all.tree.reads(rhs, path).binds);
              return { path, name, rhs, reads, unit: ELEMENT_UNITS[kind] };
            }),
      ),
    ].filter(({ reads }) => reads.length),
    ranges: all.open.flatMap(({ p, lv }) => (p.range ? [{ path: lv.path, param: p }] : [])),
  };
  STATED.set(origin, stated);
  return stated;
}

/**
 * What `sheet` states that does not hold at an operating point of its sized circuit. `res` has the values there, and
 * `own` has those of the same circuit at the operating point at which the sizes were found.
 *
 * Every statement holds at `own`. Between the stored points of a table, a value that gives a size and the same value
 * that is read back from this size can differ by 0.02 %. So each statement is compared with what it gives at `own`.
 */
export function statementsMissed(
  sheet: LinedSheet,
  own: SheetResult,
  res: SheetResult,
): MeasuredMiss[] {
  const { equations, ranges } = statedIn(sheet);
  const valuesIn = (of: SheetResult, path: string): Readonly<Record<string, number>> =>
    reportAt(of, path)?.values ?? {};
  const placeOf = (path: string): string[] => path.split(PATH_SEP).slice(0, -1);
  return [
    ...equations.flatMap(({ path, name, lhs, rhs, reads, unit }): MeasuredMiss[] => {
      const at = (expr: string, of: Readonly<Record<string, number>>): number =>
        evalFinite(expr, of, scalarScope(of), NO_WARN, expr) ?? NaN;
      const [values, before] = [res, own].map((of) => valuesIn(of, path));
      const size = lhs === undefined ? at(rhs, before) : NaN;
      const sides = (of: Readonly<Record<string, number>>): [number, number] => [
        lhs === undefined ? size : at(lhs, of),
        at(rhs, of),
      ];
      const apart = (of: Readonly<Record<string, number>>): number => {
        const [a, b] = sides(of);
        return a - b;
      };
      const [left, right] = sides(values);
      const miss = left - right;
      // Each side moves with every value that it reads.
      const room = [...new Set(reads)].reduce(
        (sum, x) => sum + (Math.abs(apart({ ...values, [x]: values[x] * (1 + SAME) }) - miss) || 0),
        0,
      );
      const margin = room - Math.abs(miss - apart(before));
      if (!(margin < 0)) return [];
      return [
        {
          kind: 'requirement',
          at: { kind: 'value', path: placeOf(path), name },
          data: {
            text: { lhs: lhs ?? name, op: '==', rhs },
            lhs: left,
            rhs: right,
            margin,
            marginPct: margin / Math.max(Math.abs(right), Number.MIN_VALUE),
            hard: true,
            ...(unit === undefined ? {} : { unit }),
          },
        },
      ];
    }),
    ...ranges.flatMap(({ path, param: { name, unit, range } }): MeasuredMiss[] => {
      const [value, before] = [res, own].map((of) => valuesIn(of, path)[name]);
      const isMoved = Math.abs(value - before) > SAME * Math.abs(before);
      const end = isMoved ? endMissed(range!, value) : undefined;
      return end
        ? [
            {
              kind: 'range',
              param: `${path}${name}`,
              value,
              ...(unit === undefined ? {} : { unit }),
              end,
              limit: range![end]!,
            },
          ]
        : [];
    }),
  ];
}
