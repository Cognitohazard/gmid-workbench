/** Moves the focus along the numbers of a row with the left and right arrow keys. The Tab key stops only at the first
 *  one, because a sheet has many numbers. `rows` selects the element of a row. */
export function moveInRow(e: KeyboardEvent, rows: string): void {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  const from = e.currentTarget as HTMLElement;
  if (step === undefined) return;
  const row = from.closest(rows);
  const all = [...(row?.querySelectorAll<HTMLElement>('[data-number]') ?? [])].filter(
    (at) => at.getClientRects().length,
  );
  const to = all[all.indexOf(from) + step];
  if (!to) return;
  e.preventDefault();
  to.focus();
}
