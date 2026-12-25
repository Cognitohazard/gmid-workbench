// A row with one switch for each value of a family, such as each length of a table. A row of more than
// PICK_MAX values folds: closed, it shows the values that are drawn, and open, it shows all of them.

import { PICK_MAX } from './familyscale';

/** A value that was hidden in the closed row, and the place that its curve had. */
interface Kept {
  readonly value: number;
  readonly place: number;
}

/** The state of one row of `count` values. It closes when `of` changes, for example when another tab
 *  comes on the screen. */
export function createFold(of: () => string, count: () => number) {
  let open = $state(false);
  let kept = $state.raw<readonly Kept[]>([]);
  const shows = $derived(of());
  const folds = $derived(count() > PICK_MAX);
  const set = (isOpen: boolean): void => {
    open = isOpen;
    kept = [];
  };
  $effect.pre(() => {
    void shows;
    set(false);
  });
  return {
    get folds(): boolean {
      return folds;
    },
    get open(): boolean {
      return open;
    },
    get closed(): boolean {
      return folds && !open;
    },
    /** The values that were hidden in the closed row. They keep their switches, so a second click brings
     *  a value back and no other switch moves. */
    get kept(): readonly Kept[] {
      return kept;
    },
    placeOf: (value: number): number | undefined => kept.find((k) => k.value === value)?.place,
    keep(value: number, place = 0): void {
      if (folds && !open) kept = [...kept.filter((k) => k.value !== value), { value, place }];
    },
    flip: (): void => set(!open),
  };
}

export type Fold = ReturnType<typeof createFold>;
