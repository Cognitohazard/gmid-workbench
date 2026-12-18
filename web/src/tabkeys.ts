/** The keys of a horizontal tab list, as in the WAI-ARIA tabs pattern: the left and right arrows
 *  move one tab and wrap, and Home and End go to the first and the last tab. Returns the index of
 *  the tab to select, or `undefined` for any other key. A handled key has its default action
 *  prevented. */
export function arrowStep(e: KeyboardEvent, i: number, n: number): number | undefined {
  const to =
    e.key === 'ArrowRight'
      ? (i + 1) % n
      : e.key === 'ArrowLeft'
        ? (i - 1 + n) % n
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? n - 1
            : undefined;
  if (to !== undefined) e.preventDefault();
  return to;
}
