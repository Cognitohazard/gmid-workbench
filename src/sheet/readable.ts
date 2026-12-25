// Which margins of a run a reader may take. Every function that names a check by its margin, or
// reads a margin across a whole evaluation, reads it through here.

import {
  PATH_SEP,
  rangeEndFinished,
  treeCheckResults,
  type CheckResult,
  type RangeEndReport,
  type SheetBlockReport,
} from './types';
import { isComplete, marginReadable, type Item } from './states';

/** Which of a run's requirements, by the key its tree of check outcomes gives them (`cs.headroom`),
 *  have a margin a reader may take (marginReadable). A run with no items reads every one. */
export const readableIn =
  (items: readonly Item[] | undefined) =>
  (key: string): boolean => {
    if (!items) return true;
    const own = items.find(
      (i) => i.kind === 'requirement' && [...i.path, i.name].join(PATH_SEP) === key,
    );
    return own === undefined || marginReadable(own);
  };

/** A run as the check selectors read it: its check outcomes, its blocks', and, where it carries
 *  them, its items, which say whose margin may be read (marginReadable). */
export type RunChecks = {
  checks: readonly CheckResult[];
  blocks?: readonly SheetBlockReport[];
  items?: readonly Item[];
};

/** One run's own check outcomes whose margin may be read: its checks and its children's, and
 *  nothing from a range end. The binding and limiting checks answer about ONE run — the design
 *  where it was sized, or one range end handed in by itself — so a range end's failure is never
 *  named as a failure of the design point. A requirement whose item is withheld, or
 *  failed for a cause other than failing, has no margin, whatever number its outcome carries. */
export const ownChecks = (res: RunChecks): Map<string, CheckResult> => {
  const all = treeCheckResults({ checks: res.checks, blocks: res.blocks });
  const readable = readableIn(res.items);
  return new Map([...all].filter(([id]) => readable(id)));
};

/** Whether the margins at a range end say something of the sized design there: the run of the end
 *  finished (rangeEndFinished), its verdict says what the design is, and every number is there. An
 *  end can finish and still lack a number, where another requirement fails. */
export const endMeasured = (e: RangeEndReport): boolean => {
  const v = e.verdict?.verdict;
  const isRead = v === 'compliant' || v === 'non-compliant' || v === 'borderline';
  return rangeEndFinished(e) && isRead && isComplete(e);
};
