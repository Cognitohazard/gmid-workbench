// The values that differ after a sheet in an earlier format was converted. The conversion leaves out what
// the circuit gives, such as the drain-source voltage of a transistor between two nodes. Where the
// earlier sheet stated another value there, the numbers of the design move. Pure; zero DOM.

import { nodeVoltageName } from '../../expr';
import type { NodesReport, SheetBlockReport, SheetResult } from '../types';
import type { ConversionReport, Removed } from './convert';
import { listOf, refOf, sheetOf } from './entries';
import type { FileSheet } from './form';
import { numberIn } from './number';

/** A value of the converted sheet that differs from what the earlier one stated, by the names of the
 *  entry in the report. */
export interface MovedValue extends Pick<Removed, 'sheet' | 'what'> {
  readonly earlier: number;
  readonly converted: number;
}

/** Two values are the same up to this share of the larger one. A search ends well below it. */
const SAME = 1e-3;

/** A voltage between two terminals of a transistor. */
const TERMINAL_VOLTAGE = /^(.+)\.(vds|vgs|vsb)$/;

/** A sheet or a block of a finished design. */
interface Level {
  readonly values?: Record<string, number>;
  readonly nodes?: NodesReport;
  readonly blocks?: readonly SheetBlockReport[];
}

/**
 * The entries of `report` whose value in the design of `result` is not what the earlier sheet stated.
 * Both sides are calculated from the values of that design. One that has no number there is left out.
 */
export const movedValues = (
  file: FileSheet,
  { removed }: ConversionReport,
  result: SheetResult,
): MovedValue[] =>
  removed.flatMap(({ sheet, what, is }) => {
    if (is === undefined) return [];
    const at = sheet === undefined ? [[]] : blocksOf(file, sheet);
    const moved = at.flatMap((path) => {
      const values = valuesOf(
        path.reduce<Level>((l, name) => l.blocks?.find((b) => b.name === name) ?? {}, result),
      );
      const [stated, converted] = [numberIn(is, values), numberIn(what, values)];
      if (stated === undefined || converted === undefined) return [];
      // The table of a p-channel transistor can have these voltages below zero. The earlier sheet states only
      // their size, because it took the sign from the table.
      const earlier = isPVoltage(sheetAt(file, path), what)
        ? Math.sign(converted) * Math.abs(stated)
        : stated;
      const isSame =
        Math.abs(converted - earlier) <= SAME * Math.max(Math.abs(converted), Math.abs(earlier));
      return isSame
        ? []
        : [{ ...(sheet === undefined ? {} : { sheet }), what, earlier, converted }];
    });
    return moved.slice(0, 1);
  });

/** The paths to the blocks that a report means with `sheet`: the name of a copy, after the names of the
 *  copies around it. */
export function blocksOf(file: FileSheet, sheet: string): string[][] {
  const [name, ...inside] = sheet.split(', ');
  return listOf(file, 'blocks').flatMap((block) => {
    if (refOf(file, block) !== name) return [];
    const own = [String(block.name)];
    const copy = sheetOf(file, block);
    if (!inside.length) return [own];
    return copy ? blocksOf(copy, inside.join(', ')).map((path) => [...own, ...path]) : [];
  });
}

/** The sheet of the block at a path. */
const sheetAt = (file: FileSheet, path: readonly string[]): FileSheet | undefined =>
  path.reduce<FileSheet | undefined>((in_, name) => {
    const block = in_ && listOf(in_, 'blocks').find((b) => b.name === name);
    return block && sheetOf(in_, block);
  }, file);

/** Whether `what` is a voltage between two terminals of a p-channel transistor of the sheet. */
const isPVoltage = (sheet: FileSheet | undefined, what: string): boolean => {
  const [, name] = TERMINAL_VOLTAGE.exec(what) ?? [];
  return !!sheet && listOf(sheet, 'transistors').some((t) => t.name === name && t.type === 'p');
};

/** The values of a level by the names that an expression reads, with each node voltage. */
const valuesOf = ({ values, nodes }: Level): Record<string, number> => ({
  ...Object.fromEntries(
    Object.entries(nodes?.levels ?? {}).map(([node, { level }]) => [nodeVoltageName(node), level]),
  ),
  ...values,
});
