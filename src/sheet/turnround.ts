// Where the current of a transistor turns round inside an operating range. A transistor that conducts only as it is
// drawn has a design on one side of that value and none on the other side. So the sheet is calculated again with the
// transistor marked to conduct both ways, and the stretch between the two sides is halved until the value is known.
// Pure; zero DOM.

import { againstDrawing } from './lines';
import { keyOf } from './chosen';
import { pointerTo, type Cause, type CurrentTurn, type Item, type OutsideValue } from './states';
import type { SheetTree } from './structure';
import { PATH_SEP, devicesIn, type SheetResult } from './types';

/** The part of an operating range below which the value of a turn is known well enough. */
const CLOSE = 1e-3;

/** The transistors that a finding stops at, because their current would flow against their drawing. */
function turnedBy(cause: Cause, path: readonly string[]): readonly string[] {
  const own = [path.join(PATH_SEP)];
  switch (cause.kind) {
    case 'exchanged':
      return own;
    case 'outside-table': {
      const { quantity, asked, held } = cause.data;
      const isTurned =
        quantity === 'vds' &&
        asked * (Math.abs(held[0]) < Math.abs(held[1]) ? held[1] : held[0]) < 0;
      return isTurned ? own : [];
    }
    case 'no-solution':
    case 'no-crossing':
    case 'none-in-range': {
      const { direction } = cause.data;
      return direction?.shown === false && direction.reason.kind === 'turned'
        ? [direction.reason.device]
        : [];
    }
    case 'did-not-settle':
      return cause.data.why.kind === 'member' ? turnedBy(cause.data.why.failure, path) : [];
    case 'not-determined':
      return cause.data.noRoom?.flatMap(({ devices }) => devices.map((x) => x.device)) ?? [];
    default:
      return [];
  }
}

/** The transistors that leave an item without a value, because their current would flow against their drawing. A
 *  search does not always name them, so `known` has those that the circuit shows. */
const stopping = (i: Item, known: readonly string[] = []): readonly string[] =>
  i.status === 'failed'
    ? [...turnedBy(i.cause, i.path), ...(i.kind === 'search' ? known : [])]
    : [];

const turnedIn = (items: readonly Item[], known?: readonly string[]): string[] => [
  ...new Set(items.flatMap((i) => stopping(i, known))),
];

/** A value from outside that is at an end of its operating range. */
export interface EndOfRange extends OutsideValue {
  readonly design: number;
  readonly end: number;
  /** The size of the whole range. */
  readonly size: number;
}

/** An end of an operating range without a design, and how to calculate the sheet on the way to it. */
export interface TurnsAsked {
  readonly tree: SheetTree;
  readonly items: readonly Item[];
  /** Each value from outside that is at an end of its range there. */
  readonly ends: readonly EndOfRange[];
  /** The transistors whose current is known to flow against their drawing at that end. */
  readonly known: readonly string[];
  /** The sheet at that end, or with another value of its only `ends`, where some transistors may conduct both
   *  ways. */
  readonly calculate: (marked: readonly string[], value?: number) => SheetResult;
}

/** The items of an end of an operating range. Where an item fails because the current of a transistor turns round on
 *  the way from the design point, its cause says so. */
export function withTurns(asked: TurnsAsked): readonly Item[] {
  const { items, known } = asked;
  const stoppedBy = turnedIn(items, known);
  if (!stoppedBy.length) return items;
  const turns = turnsAt(asked, stoppedBy);
  const isTurned = (device: string): boolean => turns.some((turn) => turn.device === device);
  const cause: Cause = { kind: 'turns-round', data: turns };
  const changed = new Map(
    items.flatMap((i) =>
      i.status === 'failed' && stopping(i, known).some(isTurned)
        ? [[keyOf(i), { ...i, cause }] as const]
        : [],
    ),
  );
  return items.map((i): Item => {
    if (i.status !== 'withheld') return changed.get(keyOf(i)) ?? i;
    const on = i.on.map((x) => {
      const now = 'cause' in x ? changed.get(keyOf(x)) : undefined;
      return now ? pointerTo(now) : x;
    });
    return { ...i, on };
  });
}

/** The transistors whose currents turn round between the design point and an end of an operating range. Without a
 *  marked sheet that has numbers at that end, nothing is known of a turn. */
function turnsAt(
  { tree, ends, calculate }: TurnsAsked,
  stoppedBy: readonly string[],
): readonly CurrentTurn[] {
  const marked = [...stoppedBy];
  let atEnd = calculate(marked);
  for (;;) {
    const more = turnedIn(atEnd.items ?? []).filter((name) => !marked.includes(name));
    if (!more.length) break;
    marked.push(...more);
    atEnd = calculate(marked);
  }
  const there = currentsIn(atEnd);
  const [only, ...others] = ends;
  const known = new Map([[only.end, there]]);
  const currentAt = (value: number, device: string): number | undefined => {
    if (!known.has(value)) known.set(value, currentsIn(calculate(marked, value)));
    return known.get(value)!.get(device);
  };
  return marked.flatMap((device): CurrentTurn[] => {
    const line = tree.levels.get(device + PATH_SEP)?.line;
    const flows = line && againstDrawing(line);
    if (!flows || (there.get(device) ?? 0) >= 0) return [];
    const turns = others.length
      ? { with: ends.map(({ design: _, end, size: _size, ...at }) => ({ ...at, value: end })) }
      : placeOf(only, (value) => currentAt(value, device));
    return [{ device, flows, turns }];
  });
}

/** Where a current turns round between the design point and the end of a range. */
function placeOf(
  { design, end, size, ...of }: EndOfRange,
  currentAt: (value: number) => number | undefined,
): CurrentTurn['turns'] {
  let [before, after] = [design, end];
  while (Math.abs(after - before) > CLOSE * size) {
    const middle = (before + after) / 2;
    const current = currentAt(middle);
    if (current === undefined)
      return { ...of, between: [Math.min(before, after), Math.max(before, after)] };
    if (current < 0) after = middle;
    else before = middle;
  }
  // Close to 0 A, the current is a straight line in the value.
  const [x, y] = [before, after].map((value) => currentAt(value) ?? NaN);
  const at = before + ((after - before) * x) / (x - y);
  return { ...of, at: Number.isFinite(at) ? at : after };
}

/** The current of each transistor in a result, by its path. */
const currentsIn = (res: SheetResult): ReadonlyMap<string, number> =>
  new Map(devicesIn(res, ({ ok, id }, path) => (ok ? [[path, id] as const] : [])));
