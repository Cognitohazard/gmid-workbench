// The symbols of the parts, as SVG path data. Each stands upright around the point 0 0, in steps of the
// grid, with its gate on the right and its first terminal up. A screen and the picture as SVG text both
// draw them from this one table. Pure; zero DOM.

import type { Part } from './parts';
import type { PlacedPart } from './symbols';

/** The strokes of a symbol, and the areas that are filled. */
export interface Shape {
  readonly line: string;
  readonly fill?: string;
}

const CHANNEL = 'M0-2V-1H1M0 2V1H1M1-1.45V1.45M1.5-1.1V1.1M2 0H1.5';
const JUNCTION = 'M0-2V-1.1L1-.5M0 2V1.1L1 .5M1-1.1V1.1M1.08-1.1V1.1M2 0H1';
const CIRCLE = 'M0-2V-1.3M0 2V1.3M-1.3 0a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0';

export const SHAPES: Readonly<Record<Exclude<Part['kind'], 'box'>, Shape>> = {
  n: { line: CHANNEL, fill: 'M0 1l.75-.5v1z' },
  p: { line: CHANNEL, fill: 'M1-1l-.75-.5v1z' },
  mos: { line: CHANNEL },
  npn: { line: JUNCTION, fill: 'M.1 1.04L.95 1L.54.31z' },
  pnp: { line: JUNCTION, fill: 'M.9-.56L.05-.6L.46-1.29z' },
  bipolar: { line: JUNCTION },
  R: { line: 'M0-2V-1.5l.7.25l-1.4.5l1.4.5l-1.4.5l1.4.5l-1.4.5L0 1.5V2' },
  L: {
    line: 'M0-2V-1.6a.4.4 0 0 1 0 .8a.4.4 0 0 1 0 .8a.4.4 0 0 1 0 .8a.4.4 0 0 1 0 .8V2',
  },
  C: { line: 'M0-2V-.4M0 2V.4M-1.1-.4H1.1M-1.1.4H1.1' },
  D: { line: 'M0-2V-.6M0 2V.6M-.8.6H.8', fill: 'M-.8-.6H.8L0 .6z' },
  I: { line: `${CIRCLE}M0-.7V.7M-.45.15L0 .75L.45.15` },
  V: { line: `${CIRCLE}M-.35-.6H.35M0-.95V-.25M-.35.6H.35` },
};

/** How a symbol of the table comes to its place, as an SVG transform. */
export function transformOf({ part, x, y, side, turned }: PlacedPart): string {
  const at = `translate(${x} ${y})`;
  const down = 'first' in part && part.first !== part.upper;
  if ('gate' in part) {
    if (!turned) return side === 1 ? at : `${at} scale(-1 1)`;
    // A quarter turn to the right brings the gate down and the upper end to the right.
    return (turned === 1) === down ? `${at} rotate(90)` : `${at} rotate(90) scale(1 -1)`;
  }
  const angle = (turned ? -90 * turned : 0) + (down ? 180 : 0);
  return angle ? `${at} rotate(${angle})` : at;
}
