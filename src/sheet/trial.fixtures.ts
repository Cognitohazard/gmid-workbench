// Runs for a test that reads the numbers, the items or the texts of a sheet, and no verdict that the table error
// decides. That error takes up to fifteen more evaluations at each point that fails (borderline.ts).

import { runSheet } from './index';

/** runSheet, with no miss compared with the table error. */
export const runTrial: typeof runSheet = (doc, table, resolveDevice, refs, opts) =>
  runSheet(doc, table, resolveDevice, refs, { ...opts, trial: true });
