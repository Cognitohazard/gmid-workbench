// A drawing as SVG text, for a file or a page. It takes the colour of the text around it, so it can stand
// on a light or a dark ground. Pure; zero DOM.

import type { Drawing } from '.';
import { SHAPES, transformOf } from './shapes';
import { bodyText, isTied, type PlacedPart } from './symbols';

/** The height of the letters, and of the smaller ones for the model and the nodes of a box and for the body
 *  of a transistor, in steps of the grid. */
const TEXT = 1.35;
const SMALL = 1.1;
/** How wide the jump of one line over another is, to each side. */
const JUMP = 0.5;

const escaped = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The attributes of a filled area, and those of a name and a small text. They stand on each element,
 *  because a style sheet inside an SVG would change the page around it too. */
const FILLED = 'fill="currentColor" stroke="none"';
const LOOK = { name: ' font-weight="600"', small: ' fill-opacity=".62"' };

type Anchor = 'start' | 'middle' | 'end';
/** A text whose letters stand around the height `y`. The name of a part is bold, and a small text is
 *  grey. */
function text(x: number, y: number, s: string, anchor: Anchor, as?: keyof typeof LOOK): string {
  const size = as === 'small' ? SMALL : TEXT;
  const at = `x="${round(x)}" y="${round(y + size * 0.35)}"`;
  return `<text ${at} font-size="${size}" text-anchor="${anchor}" ${FILLED}${as ? LOOK[as] : ''}>${escaped(s)}</text>`;
}
const round = (x: number): number => Math.round(x * 100) / 100;
const disc = (x: number, y: number): string => `<circle cx="${x}" cy="${y}" r=".28" ${FILLED}/>`;

/** A part with its name, in a group that names it, so that a page can find it. */
function partOf(p: PlacedPart): string {
  const { part, x, y, side, turned, shape } = p;
  const group = (inside: string): string => `<g data-part="${escaped(part.name)}">${inside}</g>`;
  if (shape) {
    const { w, h, pins } = shape;
    const line = ('terminals' in part ? part : part.box)?.text;
    const stubs = pins.map((q) => {
      const flat = q.side === 'left' || q.side === 'right';
      const from = flat
        ? `${x + Math.sign(q.x) * w} ${y + q.y}`
        : `${x + q.x} ${y + Math.sign(q.y) * h}`;
      return `M${from}L${x + q.x} ${y + q.y}`;
    });
    const labels = pins.map((q) => {
      if (q.side === 'left') return text(x - w + 0.4, y + q.y, q.name, 'start', 'small');
      if (q.side === 'right') return text(x + w - 0.4, y + q.y, q.name, 'end', 'small');
      // Some letters reach under the line that they stand on, so a name at the bottom stands higher.
      const at = q.side === 'top' ? 0.7 - h : h - 0.9;
      return text(x + q.x, y + at, q.name, 'middle', 'small');
    });
    return group(
      `<path d="M${x - w} ${y - h}h${2 * w}v${2 * h}h${-2 * w}z${stubs.join('')}"/>` +
        text(x, line ? y - 0.6 : y, part.name, 'middle', 'name') +
        (line ? text(x, y + 0.8, line, 'middle', 'small') : '') +
        labels.join(''),
    );
  }
  const { line, fill } = SHAPES[part.kind as keyof typeof SHAPES];
  let out = `<g transform="${transformOf(p)}"><path d="${line}"/>`;
  if (fill) out += `<path d="${fill}" ${FILLED}/>`;
  out += '</g>';
  if (isTied(part))
    out += `<path d="M${x + side} ${y}H${x}V${y + (part.body === part.lower ? 1 : -1)}"/>`;
  if (turned) return group(out + text(x, y - 2, part.name, 'middle', 'name'));
  if (part.gate === undefined) return group(out + text(x + 1.7, y, part.name, 'start', 'name'));
  const under = bodyText(part);
  const [at, anchor] = [x - side * 0.6, side === 1 ? 'end' : 'start'] as const;
  out += text(at, under ? y - 0.7 : y, part.name, anchor, 'name');
  if (under) out += text(at, y + 0.8, under, anchor, 'small');
  return group(out);
}

/** The picture of a drawing. One step of its grid is `step` pixels. */
export function svgOf(d: Drawing, step = 10): string {
  const over = new Map<number, number[]>();
  for (const { x, y } of d.crossings) over.set(y, [...(over.get(y) ?? []), x]);
  const paths = d.lines.map(({ x1, y1, x2, y2 }) => {
    if (y1 !== y2) return `M${x1} ${y1}V${y2}`;
    const jumps = (over.get(y1) ?? []).filter((x) => x > x1 && x < x2).sort((a, b) => a - b);
    const arcs = jumps.map((x) => `H${x - JUMP}a${JUMP} ${JUMP} 0 0 1 ${2 * JUMP} 0`);
    return `M${x1} ${y1}${arcs.join('')}H${x2}`;
  });
  const rails = d.rails.map((r) => `M${r.x1} ${r.y}H${r.x2}`);
  const labels = [
    ...d.rails.map((r) => text(r.x1, r.side === 'top' ? r.y - 1 : r.y + 1, r.node, 'start')),
    ...d.ports.map(({ node, x, y, side }) =>
      text(x, y - 1, node, side === 'left' ? 'start' : 'end'),
    ),
    ...d.names.map(({ node, x, y, at }) =>
      at === 'over'
        ? text(x, y - 1, node, 'start')
        : text(x + (at === 'right' ? 0.5 : -0.5), y, node, at === 'right' ? 'start' : 'end'),
    ),
  ];
  const [w, h] = [d.width + 2, d.height + 4];
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${d.left - 1} ${d.top - 2} ${w} ${h}" ` +
    `width="${w * step}" height="${h * step}" font-family="sans-serif" font-weight="400" ` +
    'fill="none" stroke="currentColor" stroke-width=".15" stroke-linecap="round" stroke-linejoin="round">' +
    `<path d="${[...paths, ...rails].join('')}"/>` +
    [...d.dots, ...d.ports].map(({ x, y }) => disc(x, y)).join('') +
    d.parts.map(partOf).join('') +
    labels.join('') +
    '</svg>'
  );
}
