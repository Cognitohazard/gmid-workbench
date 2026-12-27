// The lengths of a sheet that its tables don't store. The numbers of a transistor are then read between
// two stored lengths, so they are estimates. This follows from the sheet and the tables alone, so it can be
// said before anything is calculated.
//
// Pure; zero DOM.

import { betweenPoints } from '../read';
import type { AnyTable, ConditionKey } from '../types';
import { chainOf } from './depends';
import type { LinedSheet } from './lines';
import type { Level } from './meaning';
import { lengthSource, type LengthSource } from './setters';
import { reportAt } from './sized';
import { treeOf } from './structure';
import type { SheetResult } from './types';

/** The nearest lengths on both sides of a length that all its tables store. One is absent where the tables
 *  share no length on that side. */
export interface StoredAround {
  readonly below?: number;
  readonly above?: number;
}

/** A length of a sheet that a table does not store, by the place where it is written. */
export interface LengthBetween extends StoredAround {
  /** The blocks from the top sheet down to the one that holds the place: `[]` for the top sheet. */
  readonly path: readonly string[];
  /** Its name there: a param, an equation, or the length that a sheet writes in a transistor or sets for a
   *  block (`M1.L`). */
  readonly param: string;
  /** The length [m]. */
  readonly length: number;
  /** Whether it is typed at that place. An expression gives any other one. */
  readonly isTyped: boolean;
  /** Each transistor that has the length, by its path (`bias.M3`), with the conditions at which its table
   *  doesn't store it. There are none where every table of the transistor stores it. */
  readonly reads: readonly {
    readonly device: string;
    readonly missingAt: readonly ConditionKey[];
  }[];
}

/** Two numbers are the same length where they are this close, as a part of the length. One length can
 *  differ in its last digits between two files. */
export const SAME_LENGTH = 1e-6;
export const sameLength = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_LENGTH * b;

const lengthAxis = (table: AnyTable) => table.grid.axes.find(({ name }) => name === 'l');

/** The lengths that a table stores, shortest first. */
export const lengthsIn = (table: AnyTable): readonly number[] => [
  ...(lengthAxis(table)?.values ?? []),
];

/** The lengths of the first list that each other one has too. */
export const sharedLengths = ([first = [], ...others]: readonly (readonly number[])[]): number[] =>
  first.filter((l) => others.every((list) => list.some((x) => sameLength(x, l))));

/** A length as `table` stores it, where the two differ only in their last digits, and else the length. */
export const asStored = (table: AnyTable, length: number): number =>
  lengthAxis(table)?.values.find((l) => sameLength(length, l)) ?? length;

/** The two lengths of `table` that it is read between at `length`. Undefined at a stored length and outside
 *  them. */
export function storedBeside(
  table: AnyTable,
  length: number,
): readonly [number, number] | undefined {
  const axis = lengthAxis(table);
  return axis && betweenPoints(axis, asStored(table, length))?.points;
}

/** The nearest lengths around `length` that each of `tables` stores. Undefined where no table is read
 *  between two of its lengths, so also for a length outside them. */
export function storedAround(
  tables: readonly AnyTable[],
  length: number,
): StoredAround | undefined {
  if (!tables.some((t) => storedBeside(t, length))) return undefined;
  const shared = sharedLengths([...new Set(tables)].map(lengthsIn));
  const below = shared.filter((l) => l < length).at(-1);
  const above = shared.find((l) => l > length);
  return { ...(below === undefined ? {} : { below }), ...(above === undefined ? {} : { above }) };
}

/** The tables of a transistor, each with its condition. */
type TablesOf = (
  transistor: Level,
) => readonly { readonly key: ConditionKey; readonly table: AnyTable }[];

/** A calculation of a sheet, for the lengths that an expression gives. */
export type LengthsOf = Pick<SheetResult, 'sizing' | 'blocks'>;

/**
 * Every length of `sheet` that a table of a transistor does not store, each once and in the order of the
 * circuit. One that an expression gives needs `result`, a calculation of the sheet, because its number is
 * there. `sheet` has each transistor bound to its device.
 */
export function lengthsNotStored(
  sheet: LinedSheet,
  tablesOf: TablesOf,
  result: LengthsOf = {},
): LengthBetween[] {
  const tree = treeOf(sheet);
  /** The transistors that have the length written at one place. */
  const byPlace = new Map<string, { source: LengthSource; readers: Level[] }>();
  for (const lv of tree.levels.values()) {
    const source = lengthSource(tree, lv);
    // One whose channel type leaves its device open reads no table.
    if (!source || lv.line?.channel) continue;
    const id = `${source.at.path}${source.param}`;
    byPlace.set(id, { source, readers: [...(byPlace.get(id)?.readers ?? []), lv] });
  }
  return [...byPlace.values()].flatMap(({ source: { at, param, typed }, readers }) => {
    // A transistor that is not calculated yet has the same length as the others.
    const length =
      typed ?? readers.map((lv) => reportAt(result, lv.path)?.sizing?.L).find((l) => l);
    if (length === undefined) return [];
    const tables = readers.map(tablesOf);
    const around = storedAround(
      tables.flat().map(({ table }) => table),
      length,
    );
    if (!around) return [];
    const reads = readers.map((lv, i) => ({
      device: namesOf(lv).join('.'),
      missingAt: tables[i].flatMap(({ key, table }) => (storedBeside(table, length) ? [key] : [])),
    }));
    return [{ path: namesOf(at), param, length, isTyped: typed !== undefined, ...around, reads }];
  });
}

const namesOf = (lv: Level): string[] => chainOf(lv).map((m) => m.name);
