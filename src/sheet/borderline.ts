// The step after the evaluation that compares each miss of a design with the error of the table: a requirement
// that fails, and a value that is found outside its range.
//
// A miss compares two numbers of the design. The only thing that can be wrong in them is the read of the tables
// between their stored points. Where they miss by less than that can move them, the tables cannot tell a miss from
// a pass, and the verdict is borderline (isWithinTableError). A proof is compared where it is made
// (proofmargin.ts), so this step reads numbers alone.
//
// The sizes stay, so the question is whether these widths pass in a simulator. A design whose verdict cannot
// change costs nothing. Pure; zero DOM.

import type { ComparedAsked } from './eval';
import { holdDesign, type HeldDesign } from './held';
import { endVerdict, listedReports, runVerdict } from './items';
import type { LinedSheet } from './lines';
import { mostApartFirst } from './severalpoints';
import {
  heldIn,
  isOpenBeside,
  isToCompare,
  isToJudgeBeside,
  isWithinTableError,
  pointerTo,
  withHeld,
  type DesignVerdict,
  type Item,
} from './states';
import type { SeveralPointsData } from './severalanswers';
import {
  checkKey,
  errorsAt,
  failsOf,
  rangeMissOf,
  type BesideRequired,
  type PointRun,
  type PointTableErrors,
} from './tableerror';
import type { MarginError, TableError } from './tableshift';
import { PATH_SEP, type SheetResult } from './types';
import { failedItems } from './verdict';

/** The table errors at one point of a result: its design point, or the range end `end`. */
export type ErrorsOfPoint = (point: PointRun, end?: string) => PointTableErrors | undefined;

/** The errors of what misses at a point of a design, which is held only where a point asks for them. */
export function errorsOfDesign(hold: () => HeldDesign): ErrorsOfPoint {
  let design: HeldDesign | undefined;
  return (point) => errorsAt((design ??= hold()), point, { ofMisses: true });
}

/** A run of a sheet that was sized here, or that holds typed sizes, compared with the error of the tables. */
export function comparedRun({
  doc,
  table,
  resolveDevice = () => undefined,
  res,
  settings,
  isHeld,
}: ComparedAsked): SheetResult {
  const hold = (): HeldDesign => holdDesign(doc, res, table, resolveDevice, settings);
  return comparedWithTable(doc, res, isHeld, errorsOfDesign(hold));
}

/** The verdict that this gives the run. */
export const comparedVerdict = (asked: ComparedAsked): DesignVerdict | undefined =>
  comparedRun(asked).verdict?.verdict;

/**
 * A result with each miss that decides a verdict compared with its error, and with the verdicts that this
 * leaves. `errorsOf` is asked only at a point whose verdict can change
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
      ...(notCompared
        ? {
            items: withBeside(
              withOthers(withMargins(point.items, errors), point, errors),
              errors.beside,
            ),
          }
        : {}),
    };
  };
  const own = compared({ ...res, set: {} }, res.designPoint);
  const rangeEnds = res.rangeEnds?.map((e) => {
    const of = compared(e, e.verdict, e.name);
    if (!of) return e;
    const { items, ...point } = of;
    if (!items) return { ...e, ...point };
    const reports = listedReports(items, e, { held: true });
    const verdict = endVerdict(items);
    return { ...e, ...point, items, ...reports, verdict };
  });
  if (!own && !rangeEnds?.some((e, i) => e !== res.rangeEnds![i])) return res;
  const items = own?.items ?? res.items!;
  const reports = own?.items
    ? listedReports(items, res, { held, simplified: res.simplified?.items })
    : {};
  return {
    ...res,
    ...(own ? { leavesPoint: own.leavesPoint } : {}),
    items,
    ...reports,
    ...(rangeEnds ? { rangeEnds } : {}),
    ...runVerdict(items, { ends: rangeEnds, simplified: res.simplified?.items, held }),
  };
}

/** What the errors of the tables change at a point. */
interface Compared extends Pick<PointTableErrors, 'leavesPoint'> {
  /** Its items, where one of them misses. */
  readonly items?: Item[];
}

/** The items of a point with its error on each miss. */
function withMargins(
  items: readonly Item[],
  { checks, ranges, inside, source }: PointTableErrors,
): Item[] {
  const first = items.find((i) => failsOf(i)?.hard || rangeMissOf(i));
  const errorOf = (i: Item, error: TableError = NOT_KNOWN): MarginError =>
    i === first && source ? { ...error, source } : error;
  return items.map((i): Item => {
    const [fails, range] = [failsOf(i), rangeMissOf(i)];
    if (fails) {
      const tableError = errorOf(i, checks[checkKey(i)]?.margin);
      return { ...i, status: 'failed', cause: { kind: 'fails', data: { ...fails, tableError } } };
    }
    if (!range) return i;
    const data = { ...range, tableError: errorOf(i, ranges[checkKey(i)]) };
    const openBy = inside?.[checkKey(i)];
    return {
      ...{ ...i, status: 'failed', cause: { kind: 'outside-range', data } },
      ...(openBy && { openBy }),
    };
  });
}

/** The items of a point that is the only one at which everything holds, with another operating point that misses by
 *  less than its error on each item. The tables do not say then which of the two the design has. */
function withOthers(
  items: readonly Item[],
  { operatingPoints: list }: PointRun,
  { others }: PointTableErrors,
): Item[] {
  const own = items.map((i): Item =>
    isToCompare(i) ? { ...i, attributes: { kind: 'sheet' } } : i,
  );
  if (!others || !list || list.shown === undefined) return own;
  for (const errors of others) {
    const { voltages, toCompare = [] } = list.points[errors.listed];
    const misses = failedItems(withMargins(toCompare, errors));
    if (!misses.length || !misses.every((m) => isWithinTableError(m.cause))) continue;
    const shown = list.points[list.shown].voltages;
    const [name] = mostApartFirst(Object.keys(voltages), (v) => [voltages[v], shown[v]]);
    const path = name.split(PATH_SEP);
    const unknown = path.pop()!;
    const { points, shown: _, sizesAt: _s, ...standing } = list;
    const data: SeveralPointsData = {
      ...{ ...standing, members: [{ path, unknown }], points: points.length, hasNumbers: true },
      near: { point: errors.listed, at: voltages[name], misses },
    };
    const at = { kind: 'search' as const, path, name: unknown };
    const isAt = (i: Item): boolean => checkKey(i) === name && i.kind === at.kind;
    return [
      ...own.filter((i) => !isAt(i)),
      { ...at, status: 'failed', cause: { kind: 'several-points', data } },
    ];
  }
  return own;
}

/** The items of a design that just misses a required value, with what its other requirements do beside it. */
function withBeside(items: Item[], beside: PointTableErrors['beside']): Item[] {
  const miss = items.find(isToJudgeBeside);
  if (!miss || !items.some(isOpenBeside)) return items;
  // Without an answer the other requirements stay without a number, and the reason says so.
  const none: BesideRequired = { nearest: null, fails: [], errors: {} };
  const { nearest, inputs = [], fails, errors } = beside ?? none;
  const known = new Map(fails.map((i) => [checkKey(i), i.data]));
  return items.map((i): Item => {
    if (isToJudgeBeside(i)) {
      const held = heldIn(i.cause).map((h) => ({
        ...{ ...h, nearest },
        ...(inputs.length ? { inputs } : {}),
      }));
      return { ...i, cause: withHeld(i.cause, held) };
    }
    if (!isOpenBeside(i)) return i;
    const { kind, path, name } = i;
    const at = { kind, path, name };
    const [own, clear] = [failsOf(i), known.get(checkKey(i))];
    if (clear) return { ...at, status: 'failed', cause: { kind: 'fails', data: clear } };
    if (!own) return i;
    // No operating point has this number, so without an error it says nothing.
    const tableError = errors[checkKey(i)];
    return tableError
      ? { ...at, status: 'failed', cause: { kind: 'fails', data: { ...own, tableError } } }
      : { ...at, status: 'withheld', on: [pointerTo(miss)] };
  });
}

/** Where the held design gives no number, nothing is known of its error, and the miss decides. */
const NOT_KNOWN: MarginError = { error: 0, gaps: [{ why: 'no-answer' }] };
