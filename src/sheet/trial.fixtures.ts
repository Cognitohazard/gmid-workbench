// Runs for a test that reads the numbers, the items or the texts of a sheet, and no verdict that the table error
// decides. That error takes up to fifteen more evaluations at each point that fails (borderline.ts).

import type { ConditionRun } from '../corners';
import type { DeviceTable } from '../types';
import { Calculation } from './calculate';
import { openCircuit, withSearches, type DeviceResolver } from './circuit';
import { evaluateSheet } from './eval';
import { runSheet } from './index';
import type { LinedSheet } from './lines';
import { withItems } from './report';
import { solvedValuesIn, type SheetResult } from './types';
import { withWiring } from './wiring';

/** runSheet, with no miss compared with the table error. */
export const runTrial: typeof runSheet = (doc, table, resolveDevice, opts) =>
  runSheet(doc, table, resolveDevice, { ...opts, trial: true, hasOnePoint: true });

/** Finished runs without the notes at a length between two stored ones, which a trial does not have. */
export const withoutLengthNotes = (runs: readonly ConditionRun[]): ConditionRun[] =>
  runs.map((run) => {
    if (!run.result) return run;
    const warnings = run.result.warnings.filter((w) => w.rule !== 'sheet-length-between');
    return { ...run, result: { ...run.result, warnings } };
  });

/** The finished run of a sheet, with the balance of its nodes read where some of its solved values, by name in `at`,
 *  have other numbers. The currents do not balance there. */
export function checkedAt(
  sheet: LinedSheet,
  table: DeviceTable,
  resolveDevice: DeviceResolver | undefined,
  at: Readonly<Record<string, number>>,
): SheetResult {
  const res = evaluateSheet(sheet, table, resolveDevice, { rangePoint: 'none' });
  const asked = { doc: sheet, table, resolveDevice };
  const circuit = openCircuit({ ...asked, doc: withSearches(asked) });
  const pass = new Calculation(circuit).run({ ...solvedValuesIn(res), ...at });
  const { tree, top } = circuit;
  return withItems(sheet, withWiring(pass, top, res), { tree, path: '' });
}
