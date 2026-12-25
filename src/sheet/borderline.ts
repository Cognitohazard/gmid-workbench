// The step after the evaluation that compares each requirement that fails with the error of the table.
//
// A requirement compares two numbers of the design. The only thing that can be wrong in them is the read of the
// tables between their stored points. Where a requirement misses by less than that can move its margin, the
// tables cannot tell a miss from a pass, and the verdict is borderline (isWithinTableError). A proof that no
// design exists is compared where it is made (proofmargin.ts), so this step reads requirements alone.
//
// The sizes stay, so the question is whether these widths pass in a simulator. A design whose verdict cannot
// change costs nothing. Pure; zero DOM.

import type { HeldDesign } from './held';
import { blockLists, endVerdict, runVerdict } from './items';
import type { LinedSheet } from './lines';
import type { Item, MarginError } from './states';
import { checkKey, errorsAt, failsOf, type PointTableErrors } from './tableerror';
import type { RangeEndReport, SheetResult } from './types';

/** The table errors at one point of a result: its design point, or a range end. */
export type ErrorsOfPoint = (
  items: readonly Item[],
  end?: RangeEndReport,
) => PointTableErrors | undefined;

/** The errors of a point of a design, which is held only where a point asks for them. */
export function errorsOfDesign(hold: () => HeldDesign): ErrorsOfPoint {
  let design: HeldDesign | undefined;
  return (items, end) => errorsAt((design ??= hold()), end?.set ?? {}, items);
}

/**
 * A result with the miss of each requirement that decides a verdict compared with the error of its margin, and
 * with the verdicts that this leaves. `errorsOf` is asked only at a point whose verdict can change
 * (Compared.notCompared). Where it gives no errors, the verdict of that point stays open. `held` says that the
 * design was sized elsewhere, as in a corner check.
 */
export function comparedWithTable(
  sheet: LinedSheet,
  res: SheetResult,
  held: boolean,
  errorsOf: ErrorsOfPoint,
): SheetResult {
  const compared = (items: readonly Item[], end?: RangeEndReport): Item[] | undefined => {
    const errors = errorsOf(items, end);
    return errors && withMargins(items, errors);
  };
  const own = res.items && res.designPoint?.notCompared ? compared(res.items) : undefined;
  const rangeEnds = res.rangeEnds?.map((e) => {
    const items = e.items && e.verdict?.notCompared ? compared(e.items, e) : undefined;
    if (!items) return e;
    const blocks = blockLists(sheet, items, e.blocks, true);
    return { ...e, items, ...(blocks ? { blocks } : {}), verdict: endVerdict(items, sheet) };
  });
  if (!own && !rangeEnds?.some((e, i) => e !== res.rangeEnds![i])) return res;
  const items = own ?? res.items!;
  const blocks = own ? blockLists(sheet, own, res.blocks, held, res.simplified?.items) : res.blocks;
  return {
    ...res,
    items,
    ...(blocks ? { blocks } : {}),
    ...(rangeEnds ? { rangeEnds } : {}),
    ...runVerdict(sheet, items, { ends: rangeEnds, simplified: res.simplified?.items, held }),
  };
}

/** The items of a point with the error of the margin on each requirement that fails. */
function withMargins(items: readonly Item[], { checks, source }: PointTableErrors): Item[] {
  const first = items.find((i) => failsOf(i)?.hard);
  return items.map((i): Item => {
    const data = failsOf(i);
    if (!data) return i;
    const margin = checks[checkKey(i)]?.margin ?? NOT_KNOWN;
    const tableError = i === first && source ? { ...margin, source } : margin;
    return { ...i, status: 'failed', cause: { kind: 'fails', data: { ...data, tableError } } };
  });
}

/** Where the held design gives no margin, nothing is known of its error, and the number decides. */
const NOT_KNOWN: MarginError = { error: 0, gaps: [{ why: 'no-answer' }] };
