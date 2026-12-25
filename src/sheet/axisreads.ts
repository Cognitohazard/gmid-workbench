// Which typed values a sheet reads as a coordinate of a device's table.
//
// A device's givens name the point its table is read at: its length and its bias voltages. When
// a given is a param by name — directly, or through a block entry that hands a parent's param
// down by name — the value the designer typed IS that coordinate, so whether it lies inside the
// table can be said before anything is evaluated, and said about the field the designer typed.
// A given written as any other expression is the engine's to read; it reports a read beyond the
// table itself (SizingReport.outside), and nothing here guesses at it. Those reports also say which
// typed values a run found outside their tables (typedOutside).

import type { OutsideTable, AnyTable } from '../types';
import { chainOf } from './depends';
import { setterOf, statedBy } from './setters';
import { devicesOf } from './devices';
import { fingerOf, withFingers } from './fingers';
import { asLines, type LinedSheet } from './lines';
import { meantLength, type MeantLength } from './quantity';
import { treeOf } from './structure';
import {
  PATH_SEP,
  blockPath,
  engineSolved,
  type SheetBlockReport,
  type SheetDoc,
  type SheetResult,
} from './types';

/** A given that names a table axis, by the axis it names. */
const AXIS_OF_GIVEN: Readonly<Record<string, string>> = {
  L: 'l',
  vgs: 'vgs',
  vds: 'vds',
  vsb: 'vsb',
};

/** One typed param of the top sheet read as a table coordinate. */
export interface AxisRead {
  /** The top sheet's param, as the designer typed it. */
  readonly param: string;
  /** The names from the top sheet down to the transistor that reads it: `[]` for the sheet's own. */
  readonly path: readonly string[];
  /** The binding of its device. Absent for the device of the sheet. */
  readonly device?: string;
  /** Its finger width [m]. Absent where the sheet states none. */
  readonly finger?: number;
  /** The table axis the value is read on (`l`, `vgs`, `vds`, `vsb`). */
  readonly axis: string;
}

/**
 * Every typed param of `doc` that some device of its tree reads as a table coordinate, by name.
 * `doc` should be the tree with its references resolved (see resolveSheetRefs), so a library
 * block's own givens are followed; an unresolved reference is simply not entered. A transistor whose
 * channel type leaves its device open (bindDeclaredPolarity) reads no table, so it is left out.
 */
export function typedAxisReads(doc: SheetDoc | LinedSheet): AxisRead[] {
  const sheet = withFingers(asLines(doc));
  const tree = treeOf(sheet);
  const on = devicesOf(sheet);
  return [...tree.levels.values()].flatMap((lv) => {
    const chain = chainOf(lv);
    if (chain.some((m) => m.channel)) return [];
    const path = chain.map((m) => m.name);
    const device = on.get(blockPath(lv.path))?.device;
    const finger = fingerOf(lv.line);
    return Object.keys(lv.line?.states ?? {}).flatMap((given) => {
      const axis = AXIS_OF_GIVEN[given];
      const by = axis && statedBy(tree, lv, given);
      const typed = by && !by.at.parent && by.at.params.find((p) => p.name === by.param);
      if (!typed || engineSolved(typed)) return [];
      return [
        {
          param: typed.name,
          path,
          ...(device === undefined ? {} : { device }),
          ...(finger === undefined ? {} : { finger }),
          axis,
        },
      ];
    });
  });
}

/** A value that the designer typed and that lies outside the table of a transistor that reads it. */
export interface TypedOutside {
  /** The blocks from the top sheet down to the one that holds the value: `[]` for the top sheet. */
  readonly path: readonly string[];
  /** Its name there: a param, or a number that a sheet file types in a transistor (`M1.L`). */
  readonly param: string;
  /** What it is, under the name that the table has for it (`l`, `vds`, `gm_id`). */
  readonly quantity: string;
  readonly value: number;
  /** The transistors that read it outside their tables, each with the range that its table holds. */
  readonly reads: readonly {
    readonly device: string;
    readonly held: readonly [number, number];
    /** The length that `held` is for, over every voltage of the table (OutsideTable.L). */
    readonly L?: number;
  }[];
  /** The range that all those tables hold; absent where they share no value. */
  readonly held?: readonly [number, number];
  /** For a length typed without its prefix: the length that was meant, which all of them hold. */
  readonly meant?: MeantLength;
}

/**
 * Every typed value that `res`, a run of `doc`, found outside a transistor's table, each once and in
 * the order of the circuit. A voltage that two nodes give and a value that an expression gives have no
 * single entry to correct, so only the finding about the transistor names them.
 */
export function typedOutside(
  doc: SheetDoc | LinedSheet,
  res: Pick<SheetResult, 'sizing' | 'blocks'>,
): TypedOutside[] {
  const tree = treeOf(asLines(doc));
  const found = new Map<string, TypedOutside>();
  const read = (path: readonly string[], o: OutsideTable): void => {
    const lv = tree.levels.get(path.map((b) => b + PATH_SEP).join(''));
    const by = lv && setterOf(tree, lv, o.quantity).typed;
    if (!by) return;
    const id = `${by.at.path}${by.param} ${o.quantity}`;
    const { held: ofTable, L } = o;
    const reads = [
      ...(found.get(id)?.reads ?? []),
      { device: path.join('.'), held: ofTable, ...(L === undefined ? {} : { L }) },
    ];
    const lo = Math.max(...reads.map((r) => r.held[0]));
    const hi = Math.min(...reads.map((r) => r.held[1]));
    const held = lo <= hi ? ([lo, hi] as const) : undefined;
    const meant = held && o.quantity === 'l' ? meantLength(o.asked, held) : undefined;
    found.set(id, {
      path: chainOf(by.at).map((m) => m.name),
      param: by.param,
      quantity: o.quantity,
      value: o.asked,
      reads,
      ...(held ? { held } : {}),
      ...(meant !== undefined ? { meant } : {}),
    });
  };
  const walk = (at: Pick<SheetBlockReport, 'sizing' | 'blocks'>, path: readonly string[]): void => {
    for (const o of at.sizing?.outside ?? []) read(path, o);
    for (const b of at.blocks ?? []) walk(b, [...path, b.name]);
  };
  walk(res, []);
  return [...found.values()];
}

/** The span an axis of `table` holds, or `undefined` when the table has no such axis. */
export function axisSpan(table: AnyTable, axis: string): [number, number] | undefined {
  const a = table.grid.axes.find((x) => x.name === axis);
  if (!a || a.values.length === 0) return undefined;
  return [a.values[0], a.values[a.values.length - 1]];
}

/** Whether `value` lies on the span `[lo, hi]`, allowing the rounding of a typed decimal. */
export function onSpan(value: number, [lo, hi]: readonly [number, number]): boolean {
  const tol = 1e-9 * Math.max(Math.abs(lo), Math.abs(hi));
  return value >= lo - tol && value <= hi + tol;
}
