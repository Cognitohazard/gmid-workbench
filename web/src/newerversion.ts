// A sheet with its design beside the same design on another version of the sheet, or of a block in it: what
// the calculation does differently, and what the design has that finds no place there.
//
// It is data, so a test reads it without a browser.

import { sheetFile } from '@gmid/mostab-core';
import {
  choicesHtml,
  differenceRows,
  type DifferenceGroup,
  type DifferenceKind,
} from './differences';

type Pair = sheetFile.Pair;
type FileSheet = sheetFile.FileSheet;

/** The headings of the comparison, each with the rows that stand below it. */
const GROUPS: readonly (readonly [string, DifferenceKind])[] = [
  ['equations', 'equation'],
  ['connections', 'connection'],
  ['blocks', 'block'],
  ['transistors', 'transistor'],
  ['outside the circuit', 'outside'],
  ['components', 'component'],
  ['values', 'value'],
  ['requirements', 'requirement'],
];

/** What differs between the two, in the groups of the comparison. */
export function versionGroups(one: Pair, other: Pair): DifferenceGroup[] {
  const rows = differenceRows(one, other);
  return GROUPS.map(([title, kind]) => ({ title, rows: rows.filter((row) => row.kind === kind) }));
}

/** The places in the design that the sheet refuses or doesn't have. */
const withoutPlace = (sheet: FileSheet, design: sheetFile.FileDesign): sheetFile.EntryPath[] =>
  sheetFile
    .readSheet(sheet, design)
    .findings.flatMap(({ inDesign, path }) => (inDesign ? [path] : []));

/** A design on another version of its sheet. */
export interface Moved {
  readonly pair: Pair;
  /** What it had for something that is not there, or that the sheet sets itself. It is left out. */
  readonly takenOutHtml: string;
}

/** The design of `pair` with the version `sheet`. */
export function movedTo({ sheet: before, design }: Pair, sheet: FileSheet): Moved {
  const had = new Set(withoutPlace(before, design).map((path) => path.join()));
  const rest = withoutPlace(sheet, design)
    .filter((path) => !had.has(path.join()))
    .reduce((next, path) => sheetFile.withEntry(next, path, undefined), design);
  return {
    pair: { sheet, design: rest },
    takenOutHtml: choicesHtml(
      differenceRows({ sheet: before, design }, { sheet: before, design: rest }),
      Infinity,
    ),
  };
}
