// The width of each transistor of a sheet, against the smallest width that its table gives
// (TableMeta.minWidth). The comparison is the check that the engine adds to every device
// (widthCheck), so this file calculates nothing: it collects those checks across the blocks of a
// sheet, and names the tables that give no smallest width. It also names the transistors that are
// narrower than one finger of their table.

import { partFingerText } from '../finger';
import type { QAWarning } from '../types';
import { andList } from '../units';
import type { RunChecks } from './readable';
import {
  OWN_DEVICE,
  PATH_SEP,
  devicesIn,
  treeCheckResults,
  type CheckResult,
  type SheetBlockReport,
  type TreeSizings,
  type WidthsNotChecked,
} from './types';

/** The check of one transistor's width. */
export interface DeviceWidth {
  /** The tree key of the check (treeCheckResults): `stage1.tail.min-width`. */
  readonly id: string;
  /** The transistor by the path of its block: `stage1.tail`. Empty for the sheet's own device. */
  readonly device: string;
  readonly check: CheckResult;
}

/** The check of each transistor's width in one evaluated sheet, blocks included, the smallest margin
 *  first. One that gives no number, because the transistor is not sized, comes last. */
export function widthsOf(res: {
  readonly checks: readonly CheckResult[];
  readonly blocks?: readonly SheetBlockReport[];
}): DeviceWidth[] {
  const least = ({ check }: DeviceWidth): number =>
    Number.isFinite(check.marginPct) ? check.marginPct : Infinity;
  return [...treeCheckResults({ checks: res.checks, blocks: res.blocks })]
    .filter(([, check]) => check.minWidth)
    .map(([id, check]) => ({
      id,
      device: id.split(PATH_SEP).slice(0, -1).join(PATH_SEP),
      check,
    }))
    .sort((a, b) => (least(a) === least(b) ? 0 : least(a) - least(b)));
}

/** The checks of one evaluated sheet without those of the widths, blocks included. A width that can be
 *  drawn limits nothing else, and it is the same at every corner. */
export function withoutWidths<T extends RunChecks>(at: T): T {
  return {
    ...at,
    checks: at.checks.filter((c) => !c.minWidth),
    ...(at.blocks ? { blocks: at.blocks.map(withoutWidths) } : {}),
  };
}

/** The tables of one evaluation that give no smallest width, each once. Undefined where every table
 *  that a transistor is sized on gives one. */
export function widthsNotChecked(res: TreeSizings): WidthsNotChecked | undefined {
  const read = devicesIn(res, (s) => (s.minWidth ? [s.minWidth] : []));
  const none = read.filter((m) => m.smallest === undefined);
  if (!none.length) return undefined;
  return { tables: [...new Set(none.map((m) => m.table))], all: none.length === read.length };
}

/** The tables that give no smallest width, in one sentence. */
export function widthsNotCheckedText({ tables, all }: WidthsNotChecked): string {
  if (all)
    return tables.length > 1
      ? 'The tables give no smallest width, so no width is checked.'
      : 'The table gives no smallest width, so no width is checked.';
  return tables.length > 1
    ? `${andList(tables)} give no smallest width, so their widths are not checked.`
    : `${tables[0]} gives no smallest width, so its widths are not checked.`;
}

/** One warning for each table that some transistors are narrower than one finger of, which names a few of
 *  them. A sheet of a format without a key for a finger width is only asked for a table. */
export function partFingerWarnings(res: TreeSizings): QAWarning[] {
  const found = new Map<string, { table: string; finger: number; on: string[] }>();
  const parts = devicesIn(res, ({ partFinger: table, Wf: finger }, on) =>
    table !== undefined && finger !== undefined ? [{ table, finger, on }] : [],
  );
  for (const { table, finger, on } of parts) {
    const id = `${table} ${finger}`;
    const known = found.get(id) ?? { table, finger, on: [] };
    found.set(id, known);
    known.on.push(on);
  }
  return [...found.values()].map(({ table, finger, on }) => {
    // What the sheet itself sizes comes first, before its blocks.
    const names = on.map((name) => (name === OWN_DEVICE ? 'The transistor of the sheet' : name));
    return {
      rule: 'sheet-finger-width',
      severity: 'warning',
      message: partFingerText(names, table, finger),
      location: on[0],
    };
  });
}
