/**
 * Places a box of the top layer under what it explains, inside the window. It goes above where the room
 * below is too small. `left` is where the box starts, or the left edge of `anchor` without it.
 */
export function placeUnder(box: HTMLElement, anchor: Element, left?: number): void {
  const r = anchor.getBoundingClientRect();
  const most = Math.max(4, window.innerWidth - box.offsetWidth - 4);
  const below = r.bottom + 4;
  const fitsBelow = below + box.offsetHeight + 4 <= window.innerHeight;
  const top = fitsBelow ? below : Math.max(4, r.top - box.offsetHeight - 4);
  box.style.left = `${Math.round(Math.min(Math.max(left ?? r.left, 4), most))}px`;
  box.style.top = `${Math.round(top)}px`;
}
