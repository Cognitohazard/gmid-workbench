/** Moves the focus along the numbers of a row with the left and right arrow keys. The Tab key stops only at the first
 *  one, because a sheet has many numbers. `rows` selects the element of a row. */
export function moveInRow(e: KeyboardEvent, rows: string): void {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  const from = e.currentTarget as HTMLElement;
  if (step !== undefined) goBy(e, step, numbersIn(from.closest(rows)));
}

/** The same in a table where each number names its line and its column in `data-line` and `data-column`. The up and down
 *  keys go along the column. */
export function moveInTable(e: KeyboardEvent): void {
  const move = {
    ArrowLeft: ['line', -1],
    ArrowRight: ['line', 1],
    ArrowUp: ['column', -1],
    ArrowDown: ['column', 1],
  }[e.key] as ['line' | 'column', number] | undefined;
  if (!move) return;
  const [along, step] = move;
  const from = e.currentTarget as HTMLElement;
  const all = numbersIn(from.closest('table'));
  goBy(
    ...([e, step] as const),
    all.filter((at) => at.dataset[along] === from.dataset[along]),
  );
}

const numbersIn = (of: Element | null): HTMLElement[] =>
  [...(of?.querySelectorAll<HTMLElement>('[data-number]') ?? [])].filter(
    (at) => at.getClientRects().length,
  );

function goBy(e: KeyboardEvent, step: number, all: readonly HTMLElement[]): void {
  const to = all[all.indexOf(e.currentTarget as HTMLElement) + step];
  if (!to) return;
  e.preventDefault();
  to.focus();
}
