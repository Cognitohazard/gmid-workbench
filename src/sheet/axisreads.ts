// Which typed values a sheet reads as a coordinate of a device's table.
//
// A device's givens name the point its table is read at: its length and its bias voltages. When
// a given is a param by name — directly, or through a block entry that hands a parent's param
// down by name — the value the designer typed IS that coordinate, so whether it lies inside the
// table can be said before anything is evaluated, and said about the field the designer typed.
// A given written as any other expression is the engine's to read; it reports a read beyond the
// table itself (SizingReport.outside), and nothing here guesses at it.

import type { DeviceTable } from '../types';
import type { SheetDoc, SheetVar } from './types';

/** A given that names a table axis, by the axis it names. */
const AXIS_OF_GIVEN: Readonly<Record<string, string>> = {
  L: 'l',
  vgs: 'vgs',
  vds: 'vds',
  vsb: 'vsb',
};

/** Deepest block nesting followed, the same bound the evaluator holds. */
const MAX_DEPTH = 8;

/** One typed param of the top sheet read as a table coordinate. */
export interface AxisRead {
  /** The top sheet's param, as the designer typed it. */
  readonly param: string;
  /** The block that reads it: indices into `blocks` at each level; `[]` for the sheet's own
   *  givens. */
  readonly path: readonly number[];
  /** The table axis the value is read on (`l`, `vgs`, `vds`, `vsb`). */
  readonly axis: string;
}

/** A param the designer types: neither solved for nor constrained, so its value is the one read. */
const typed = (p: SheetVar): boolean => p.solveFor === undefined && !p.designConstraint;

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Every typed param of `doc` that some device of its tree reads as a table coordinate, by name.
 * `doc` should be the tree with its references resolved (see resolveSheetRefs), so a library
 * block's own givens are followed; an unresolved reference is simply not entered.
 */
export function typedAxisReads(doc: SheetDoc): AxisRead[] {
  const out: AxisRead[] = [];
  const top = new Map<string, string>();
  for (const p of Array.isArray(doc.params) ? doc.params : [])
    if (p && typeof p.name === 'string' && typed(p)) top.set(p.name, p.name);
  const visit = (d: SheetDoc, alias: ReadonlyMap<string, string>, path: number[]): void => {
    for (const [given, expr] of Object.entries(d.givens ?? {})) {
      const axis = AXIS_OF_GIVEN[given];
      if (!axis || typeof expr !== 'string') continue;
      const param = alias.get(expr.trim());
      if (param !== undefined) out.push({ param, path, axis });
    }
    if (path.length >= MAX_DEPTH || !Array.isArray(d.blocks)) return;
    d.blocks.forEach((b, i) => {
      if (!b?.doc) return;
      const next = new Map<string, string>();
      for (const [child, expr] of Object.entries(b.params ?? {})) {
        const name = typeof expr === 'string' ? expr.trim() : '';
        const param = IDENT.test(name) ? alias.get(name) : undefined;
        if (param !== undefined) next.set(child, param);
      }
      if (next.size) visit(b.doc, next, [...path, i]);
    });
  };
  visit(doc, top, []);
  return out;
}

/** The span an axis of `table` holds, or `undefined` when the table has no such axis. */
export function axisSpan(table: DeviceTable, axis: string): [number, number] | undefined {
  const a = table.grid.axes.find((x) => x.name === axis);
  if (!a || a.values.length === 0) return undefined;
  return [a.values[0], a.values[a.values.length - 1]];
}

/** Whether `value` lies on the span `[lo, hi]`, allowing the rounding of a typed decimal. */
export function onSpan(value: number, [lo, hi]: readonly [number, number]): boolean {
  const tol = 1e-9 * Math.max(Math.abs(lo), Math.abs(hi));
  return value >= lo - tol && value <= hi + tol;
}
