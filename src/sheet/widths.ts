// The width of each transistor of a sheet, against the smallest width that its table gives
// (TableMeta.minWidth). The comparison is the check that the engine adds to every device
// (widthCheck), so this file calculates nothing: it collects those checks across the blocks of a
// sheet, and names the tables that give no smallest width. It also names the transistors that are
// narrower than one finger of their table.

import { fingerText } from '../finger';
import type { NarrowTransistor, QAWarning } from '../types';
import { andList } from '../units';
import { briefLine, finding, lineText, nm, sym, t, type FindingText } from './describe';
import { transistorsIn, type LinedSheet } from './lines';
import { quantityText } from './quantity';
import { transistorRef } from './states';
import {
  PATH_SEP,
  devicesIn,
  pointCheckResults,
  type CheckResult,
  type TreeChecks,
  type TreeReports,
  type WidthsNotChecked,
} from './types';

/** The check of one transistor's width. */
export interface DeviceWidth {
  /** The tree key of the check (pointCheckResults): `stage1.tail.min-width`. */
  readonly id: string;
  /** The transistor by the path of its block: `stage1.tail`. */
  readonly device: string;
  readonly check: CheckResult;
}

/** The check of each transistor's width in one evaluated sheet, blocks included, the smallest margin
 *  first. One that gives no number, because the transistor is not sized, comes last. */
export function widthsOf(res: TreeChecks): DeviceWidth[] {
  const least = ({ check }: DeviceWidth): number =>
    Number.isFinite(check.marginPct) ? check.marginPct : Infinity;
  return [...pointCheckResults(res)]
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
export function withoutWidths<T extends TreeChecks>(at: T): T {
  return {
    ...at,
    checks: at.checks.filter((c) => !c.minWidth),
    ...(at.transistors ? { transistors: at.transistors.map(withoutWidths) } : {}),
    ...(at.blocks ? { blocks: at.blocks.map(withoutWidths) } : {}),
  };
}

/** The tables of one evaluation that give no smallest width, each once. Undefined where every table
 *  that a transistor is sized on gives one. */
export function widthsNotChecked(res: TreeReports): WidthsNotChecked | undefined {
  const read = devicesIn(res, ({ sizing }) => (sizing?.minWidth ? [sizing.minWidth] : []));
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

/** The width of a transistor beside one finger of its table: "W of M1 597 nm / 1 µm, one finger of its table". */
export function narrowText(
  device: string,
  narrow: Pick<NarrowTransistor, 'W' | 'finger'>,
): FindingText {
  const [value, limit] = [quantityText(narrow.W, 'm'), fingerText(narrow.finger)];
  const name = t`${sym('W')} of ${nm(device, transistorRef(device))}`;
  const row = { device, name: [sym('W')] };
  const sentence = t`A table of ${limit} fingers describes wider transistors.`;
  const fix = t`Type a narrower finger, or load a table for one.`;
  return {
    ...finding('', [sentence], fix),
    brief: { name, value, limit, limitIs: 'one finger of its table', row },
    why: {
      notes: [fix],
      name,
      words: 'less than one finger',
      sentence,
      rows: [
        { name: [sym('W')], value },
        { name: t`finger`, words: t`of its table`, value: limit },
      ],
    },
  };
}

/** One warning for each transistor that is narrower than one finger of its table. */
export function partFingerWarnings(sheet: LinedSheet, res: TreeReports): QAWarning[] {
  const transistors = new Map(devicesIn(res, (t, device) => [[device, t] as const]));
  return transistorsIn(sheet).flatMap(({ device }): QAWarning[] => {
    const { sizing, values: { W, Wf: finger } = {} } = transistors.get(device) ?? {};
    if (sizing?.partFinger === undefined || W === undefined || finger === undefined) return [];
    const about = { kind: 'narrow', W, finger } as const;
    const { brief, fixText } = narrowText(device, about);
    const message = `${lineText(briefLine(brief!))}. ${fixText}`;
    return [{ rule: 'sheet-finger-width', severity: 'warning', message, location: device, about }];
  });
}
