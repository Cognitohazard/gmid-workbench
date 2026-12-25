// Runs over conditions for a test that reads no verdict that the table error decides (../sheet/trial.fixtures).

import { runCondition, runConditions } from './index';

/** runCondition, with no miss compared with the table error. */
export const runTrial: typeof runCondition = (doc, device, key, deviceOf, refs, opts) =>
  runCondition(doc, device, key, deviceOf, refs, { ...opts, trial: true });

/** runConditions, with no miss compared with the table error. */
export const runTrials: typeof runConditions = (doc, device, keys, deviceOf, refs, base, opts) =>
  runConditions(doc, device, keys, deviceOf, refs, base, { ...opts, trial: true });
