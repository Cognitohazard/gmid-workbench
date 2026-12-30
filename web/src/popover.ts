/**
 * Places a box of the top layer under what it explains, inside the window. It goes above where the room below is too
 * small. Where neither room holds it, it takes the larger one and scrolls, so what it explains stays in view. `left`
 * is where the box starts, or the left edge of `anchor` without it.
 */
export function placeUnder(box: HTMLElement, anchor: Element, left?: number): void {
  const r = anchor.getBoundingClientRect();
  const most = Math.max(4, window.innerWidth - box.offsetWidth - 4);
  // The height of the whole text, also while the box scrolls.
  const height = box.scrollHeight + box.offsetHeight - box.clientHeight;
  const [above, below] = [r.top - 8, window.innerHeight - r.bottom - 8];
  const isBelow = height <= below || (height > above && below >= above);
  const shown = Math.min(height, isBelow ? below : above);
  box.style.maxHeight = shown < height ? `${Math.floor(shown)}px` : '';
  box.style.left = `${Math.round(Math.min(Math.max(left ?? r.left, 4), most))}px`;
  box.style.top = `${Math.round(isBelow ? r.bottom + 4 : r.top - shown - 4)}px`;
}
