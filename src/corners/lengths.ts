// The lengths of a sheet that its tables don't store. The numbers of a transistor are then read between
// two stored lengths, so they are estimates. This follows from the sheet and the tables alone, so it can be
// said before anything is calculated.
//
// Pure; zero DOM.

import { betweenPoints } from '../read';
import type { LinedSheet, SheetBlockReport, SheetDoc, SheetRefIndex, SheetResult } from '../sheet';
import { chainOf } from '../sheet/depends';
import { devicesOf } from '../sheet/devices';
import { fingerOf } from '../sheet/fingers';
import { openedSheet } from '../sheet/resolve';
import { lengthSource, type LengthSource } from '../sheet/setters';
import { treeOf, type Level } from '../sheet/structure';
import { blockPath } from '../sheet/types';
import type { AnyTable, ConditionKey } from '../types';
import { boundForRun, tableAt, type CharacterizedDevice, type DeviceLookup } from './index';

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

/** Whether `table` is read between two of its lengths at `length`. */
const isBetween = (table: AnyTable, length: number): boolean => {
  const axis = lengthAxis(table);
  if (!axis || betweenPoints(axis, length) === undefined) return false;
  return !axis.values.some((l) => sameLength(length, l));
};

/** The nearest lengths around `length` that each of `tables` stores. Undefined where no table is read
 *  between two of its lengths, so also for a length outside them. */
export function storedAround(
  tables: readonly AnyTable[],
  length: number,
): StoredAround | undefined {
  if (!tables.some((t) => isBetween(t, length))) return undefined;
  const shared = sharedLengths([...new Set(tables)].map(lengthsIn));
  const below = shared.filter((l) => l < length).at(-1);
  const above = shared.find((l) => l > length);
  return { ...(below === undefined ? {} : { below }), ...(above === undefined ? {} : { above }) };
}

/**
 * Every length of `doc` that a transistor's table does not store at one of the conditions `keys`, each once
 * and in the order of the circuit. One that an expression gives needs `result`, a calculation of the sheet,
 * because its number is there.
 */
export function lengthsBetween(
  doc: SheetDoc | LinedSheet,
  primaryDevice: CharacterizedDevice,
  keys: readonly ConditionKey[],
  deviceOf: DeviceLookup,
  {
    refs,
    result,
  }: {
    readonly refs?: SheetRefIndex;
    readonly result?: Pick<SheetResult, 'sizing' | 'blocks'>;
  } = {},
): LengthBetween[] {
  const sheet = boundForRun(openedSheet(doc, refs).doc, primaryDevice, deviceOf);
  const tree = treeOf(sheet);
  const on = devicesOf(sheet);
  /** The transistors that have the length written at one place. */
  const byPlace = new Map<string, { source: LengthSource; readers: Level[] }>();
  for (const lv of tree.levels.values()) {
    const source = lengthSource(tree, lv);
    // One whose channel type leaves its device open reads no table.
    if (!source || chainOf(lv).some((m) => m.channel)) continue;
    const id = `${source.at.path}${source.param}`;
    byPlace.set(id, { source, readers: [...(byPlace.get(id)?.readers ?? []), lv] });
  }
  return [...byPlace.values()].flatMap(({ source: { at, param, typed }, readers }) => {
    // A transistor that is not calculated yet has the same length as the others.
    const length = typed ?? readers.map((lv) => lengthIn(result, namesOf(lv))).find((l) => l);
    if (length === undefined) return [];
    const tables = readers.map((lv) => {
      const binding = on.get(blockPath(lv.path))?.device;
      const device = binding === undefined ? primaryDevice : deviceOf(binding);
      return keys.flatMap((key) => {
        const table = device && tableAt(device, key, fingerOf(lv.line));
        return table ? [{ key, table }] : [];
      });
    });
    const around = storedAround(
      tables.flat().map(({ table }) => table),
      length,
    );
    if (!around) return [];
    const reads = readers.map((lv, i) => ({
      device: namesOf(lv).join('.'),
      missingAt: tables[i].flatMap(({ key, table }) => (isBetween(table, length) ? [key] : [])),
    }));
    return [{ path: namesOf(at), param, length, isTyped: typed !== undefined, ...around, reads }];
  });
}

const namesOf = (lv: Level): string[] => chainOf(lv).map((m) => m.name);

/** The length of a transistor in a calculation, by the names down to it. */
function lengthIn(
  result: Pick<SheetBlockReport, 'sizing' | 'blocks'> | undefined,
  [name, ...names]: readonly string[],
): number | undefined {
  return name === undefined
    ? result?.sizing?.L
    : lengthIn(
        result?.blocks?.find((b) => b.name === name),
        names,
      );
}
