// Runs for a test that reads the numbers, the items or the texts of a sheet, and no verdict that the table error
// decides. That error takes up to fifteen more evaluations at each point that fails (borderline.ts).

import type { ConditionRun } from '../corners';
import { runSheet } from './index';

/** runSheet, with no miss compared with the table error. */
export const runTrial: typeof runSheet = (doc, table, resolveDevice, opts) =>
  runSheet(doc, table, resolveDevice, { ...opts, trial: true });

/** Finished runs without the notes at a length between two stored ones, which a trial does not have. */
export const withoutLengthNotes = (runs: readonly ConditionRun[]): ConditionRun[] =>
  runs.map((run) => {
    if (!run.result) return run;
    const warnings = run.result.warnings.filter((w) => w.rule !== 'sheet-length-between');
    return { ...run, result: { ...run.result, warnings } };
  });
