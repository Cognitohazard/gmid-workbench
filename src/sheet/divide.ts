// A search that divides ranges. It keeps a list of the parts that are still open. Each part is taken out of the list one
// time, and it is finished, ruled out, or divided into parts that take its place. The list can be kept, and the search
// goes on from it later. Pure; zero DOM.

/** The ranges of some values. */
export interface Ranges {
  readonly low: Float64Array;
  readonly high: Float64Array;
}

/** What a search does with its parts. */
export interface Division<T> {
  /** Takes the next part out of the list, which is not empty. */
  readonly take: (open: T[]) => T;
  /** The parts that take the place of a part. None where it is finished or ruled out. */
  readonly partsOf: (one: T) => readonly T[];
  /** Whether the search stops while parts are open. It counts something, so each computer gives the same answer. */
  readonly isEnough: () => boolean;
}

/** Goes through the open parts until none is left or until it is enough. What stays in the list is open. */
export function divide<T>(open: T[], { take, partsOf, isEnough }: Division<T>): void {
  while (open.length && !isEnough()) open.push(...partsOf(take(open)));
}

/** The ranges below and above a place of one value. They share what no half changes, so each half is copied before
 *  something writes into it. */
export function halvesAt(
  { low, high }: Ranges,
  value: number,
  place: number,
): readonly [below: Ranges, above: Ranges] {
  const [from, to] = [low.slice(), high.slice()];
  from[value] = place;
  to[value] = place;
  return [
    { low, high: to },
    { low: from, high },
  ];
}
