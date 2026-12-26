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
import { checkKey, errorsAt, failsOf, type PointRun, type PointTableErrors } from './tableerror';
import type { SheetResult } from './types';

/** The table errors at one point of a result: its design point, or the range end `end`. */
export type ErrorsOfPoint = (point: PointRun, end?: string) => PointTableErrors | undefined;

/** The errors of a point of a design, which is held only where a point asks for them. */
export function errorsOfDesign(hold: () => HeldDesign): ErrorsOfPoint {
  let design: HeldDesign | undefined;
  return (point) => errorsAt((design ??= hold()), point);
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
  const compared = (
    point: PointRun,
    { notCompared }: { readonly notCompared?: true } = {},
    end?: string,
  ): Compared | undefined => {
    if (!(notCompared || point.leavesPoint === 'not-compared') || !point.items) return undefined;
    const errors = errorsOf(point, end);
    if (!errors) return undefined;
    return {
      leavesPoint: errors.leavesPoint,
      ...(notCompared ? { items: withMargins(point.items, errors) } : {}),
    };
  };
  const own = compared({ ...res, set: {} }, res.designPoint);
  const rangeEnds = res.rangeEnds?.map((e) => {
    const of = compared(e, e.verdict, e.name);
    if (!of) return e;
    const { items, ...point } = of;
    if (!items) return { ...e, ...point };
    const blocks = blockLists(sheet, items, e.blocks, { held: true });
    const verdict = endVerdict(items, sheet);
    return { ...e, ...point, items, ...(blocks ? { blocks } : {}), verdict };
  });
  if (!own && !rangeEnds?.some((e, i) => e !== res.rangeEnds![i])) return res;
  const items = own?.items ?? res.items!;
  const blocks = own?.items
    ? blockLists(sheet, items, res.blocks, { held, simplified: res.simplified?.items })
    : res.blocks;
  return {
    ...res,
    ...(own ? { leavesPoint: own.leavesPoint } : {}),
    items,
    ...(blocks ? { blocks } : {}),
    ...(rangeEnds ? { rangeEnds } : {}),
    ...runVerdict(sheet, items, { ends: rangeEnds, simplified: res.simplified?.items, held }),
  };
}

/** What the errors of the tables change at a point. */
interface Compared extends Pick<PointTableErrors, 'leavesPoint'> {
  /** Its items, where a requirement fails. */
  readonly items?: Item[];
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
