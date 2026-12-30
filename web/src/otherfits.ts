// The other transistors that would do in the place of one of a sheet. They have what the line of the transistor
// states, or they meet the target of a search. Each has a row of its own under the transistor in the Design tab, with
// a list that compares them. Pure.

import {
  BIAS_AXES,
  costOf,
  lineText,
  sheetFile,
  targetOfSearch,
  type LinedSheet,
  type OtherValue,
  type SheetResult,
  type SolveRange,
} from '@gmid/mostab-core';
import {
  alsoFits,
  havingHtml,
  limitFor,
  sharedQuantity,
  type AlsoFits,
  type Common,
  type Fitting,
  type LimitOn,
  type Shared,
} from './alsofits';
import { GM_ID, LENGTH_AXIS } from './dashboard';
import { escapeHtml, qLabel } from './labels';

export interface OtherFit {
  /** A number of the transistor, by its quantity. */
  readonly valueOf: (q: string) => number | undefined;
  /** The limit that takes it. Undefined where neither its gm/ID nor its V_GS tells it from the used one. */
  readonly limit?: LimitOn;
}

export interface OtherFits {
  readonly list: AlsoFits;
  readonly others: readonly OtherFit[];
  /** The value of the search that they are the other solutions of. Absent where the line of the transistor states what
   *  they have in common. */
  readonly param?: string;
}

/** What the comparison reads of a calculated sheet. */
export interface FitsRead {
  readonly lines: LinedSheet;
  readonly result: SheetResult;
  /** The transistors that take no width from another one. */
  readonly sized: readonly string[];
  readonly numberOf: (name: string) => number | undefined;
  /** A value of a name of the sheet as text, in the unit of that name. */
  readonly textOf: (name: string, v: number) => string;
}

type Whole = OtherValue & Required<Pick<OtherValue, 'devices'>>;
/** Another design with other transistors, at which everything holds. */
const isWhole = (o: OtherValue): o is Whole => !o.breaks && !!o.devices?.length;

/** Two numbers that differ by less than this part of them read the same. */
const SAME = 1e-3;
const isApart = (a = NaN, b = NaN): boolean => Math.abs(a - b) > SAME * Math.abs(a);

/** The other transistors that would do, by the name of the transistor that is used. */
export function otherFits(read: FitsRead): ReadonlyMap<string, OtherFits> {
  const { result, sized, lines } = read;
  const found = new Map<string, OtherFits>();
  const reports = new Map(result.transistors?.map((t) => [t.name, t]));

  const add = (
    name: string,
    others: readonly Whole[],
    common: Omit<Common, 'axes' | 'hasGoal'>,
    param?: string,
  ): void => {
    const own = reports.get(name)?.values;
    if (!own || found.has(name)) return;
    const gmIdOf = (o: Whole | undefined): number | undefined => o?.between?.gmId[name];
    const fitting = (
      values: Readonly<Record<string, number>>,
      cost: Fitting['cost'],
      at?: Whole,
    ): Fitting => ({
      valueOf: (q) => values[q === LENGTH_AXIS ? 'L' : q],
      cost,
      // Only what lies between the used one and another one is known.
      turnTo: (to) => {
        const other = at ?? others[fits.indexOf(to) - 1];
        const isKnown = other?.between && (at ? to === fits[0] : true);
        return isKnown ? { ...other.between!, gmId: gmIdOf(other) } : undefined;
      },
    });
    const fits: readonly Fitting[] = [
      fitting(own, costOf(lines, result)),
      ...others.map((o) =>
        fitting(o.devices.find(({ device }) => device === name)!.values, o.cost ?? {}, o),
      ),
    ];
    const axes = [LENGTH_AXIS, ...BIAS_AXES];
    found.set(name, {
      list: alsoFits(fits, { ...common, axes, hasGoal: lines.goal !== 'none' }),
      others: fits
        .slice(1)
        .map((fit) => ({ valueOf: fit.valueOf, limit: limitFor(fit, fits, []) })),
      ...(param === undefined ? {} : { param }),
    });
  };

  for (const { name, sizing } of result.transistors ?? []) {
    const { stated = {}, values = [], hasMore } = sizing?.others ?? {};
    const others = values
      .filter(isWhole)
      .filter(({ devices }) => devices.some(({ device }) => device === name));
    if (!others.length) continue;
    const shared = Object.entries(stated).map(([q, v]) => sharedQuantity(q, v));
    add(name, others, {
      haveHtml: havingHtml(shared),
      sharedOf: (q) => shared[Object.keys(stated).indexOf(q ?? '')],
      hasMore,
    });
  }
  for (const range of result.ranges ?? []) {
    const others = (range.others ?? []).filter(isWhole);
    const names = new Set(others.flatMap((o) => changedIn(o, sized, reports)));
    const [name] = names;
    // With several transistors that change, it is another design as a whole.
    if (names.size !== 1 || !others.every((o) => changedIn(o, sized, reports).length)) continue;
    const shared = sharedOf(range, read);
    const task = targetOfSearch(range);
    const haveHtml = shared
      ? havingHtml([shared])
      : task && `${task.verb} ${escapeHtml(lineText(task.what))}`;
    if (haveHtml)
      add(
        name,
        others,
        { haveHtml, sharedOf: () => shared, hasMore: range.hasMoreOthers },
        range.param,
      );
  }
  return found;
}

/** The transistors that are at another gm/ID in another design, and that have another width there. A transistor whose
 *  gm/ID is typed gets another width where only its V_DS differs. */
const changedIn = (
  { devices }: Whole,
  sized: readonly string[],
  reports: ReadonlyMap<string, { readonly values?: Readonly<Record<string, number>> }>,
): string[] =>
  devices.flatMap(({ device, values }) => {
    const own = reports.get(device)?.values;
    const isOther = ['W', GM_ID].every((q) => isApart(own?.[q], values[q]));
    return isOther && sized.includes(device) ? [device] : [];
  });

/** The result that a search brings to its target, such as the GBW. Undefined where the target is no line with a name. */
function sharedOf({ target }: SolveRange, { numberOf, textOf }: FitsRead): Shared | undefined {
  if (!target || !('kind' in target) || target.kind !== 'line') return undefined;
  const { left: name } = target;
  const value = Number.isFinite(Number(name)) ? undefined : numberOf(name);
  if (value === undefined) return undefined;
  const nameHtml = qLabel(name);
  return { nameHtml, saidHtml: `the ${nameHtml}`, value, textOf: (v) => textOf(name, v) };
}

/** The change that takes another transistor: a limit on what tells it from the one that is used, for the quantity of the
 *  transistor at `path`. */
export function withLimit(
  pair: sheetFile.Pair,
  path: sheetFile.EntryPath,
  limit: LimitOn,
): sheetFile.Change {
  const field = [...path, limit.quantity];
  const at = sheetFile.statedAt(pair, field).paramAt ?? field;
  let change: sheetFile.Change = { pair, path: at };
  for (const end of ['min', 'max'] as const)
    if (limit[end] !== undefined && 'pair' in change)
      change = sheetFile.typeValue(change.pair, [...at, 'range', end], String(limit[end]));
  return change;
}
