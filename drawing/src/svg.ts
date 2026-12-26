// A drawing as SVG text. In a web page it takes the colour of the text around it, so it can stand on a
// light or a dark ground. As a file of its own it has a white page. Pure; zero DOM.

import type { Drawing } from '.';
import type { Line } from './route';
import { SHAPES, transformOf } from './shapes';
import { SPACE, areaOf, isTied, nodeLong, textsOf, type Area, type PlacedPart } from './symbols';
import { HEIGHT, widthOf } from './text';

/** How wide the jump of one line over another is, to each side. */
const JUMP = 0.5;

const escaped = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The colour of the lines and the names on a white page. */
const INK = '#1b1f24';

/** The attributes of a filled area, and those of a name and a small text. They stand on each element,
 *  because a style sheet inside an SVG would change the page around it too. */
const FILLED = 'fill="currentColor" stroke="none"';
const LOOK = { name: ' font-weight="600"', small: ' fill-opacity=".62"' };

/** Marks an empty text where a screen writes the value of the part or the node around it. */
const VALUE = ' data-value=""';

type Anchor = 'start' | 'middle' | 'end';
/** A text whose letters stand around the height `y`. The name of a part is bold, and a small text is
 *  grey. A value is a small text that a page can fill. It has a line of its own, or stands after the name.
 *  `after` has the texts on the same line. A text that stands alone has the width of its room, whatever font
 *  shows it. */
function text(
  x: number,
  y: number,
  s: string,
  anchor: Anchor,
  as?: keyof typeof LOOK | 'value',
  after: readonly { readonly as: 'small' | 'value'; readonly text?: string }[] = [],
): string {
  const writing = as === 'value' ? 'small' : (as ?? 'node');
  const size = HEIGHT[writing];
  const at = `x="${round(x)}" y="${round(y + size * 0.35)}"`;
  const look = as === 'value' ? LOOK.small + VALUE : as ? LOOK[as] : '';
  const more = after.map(
    ({ as, text = '' }) =>
      `<tspan dx="${SPACE}" font-size="${HEIGHT.small}" font-weight="400"${LOOK.small}` +
      `${as === 'value' ? VALUE : ''}>${escaped(text)}</tspan>`,
  );
  const long =
    s && !more.length
      ? ` textLength="${round(widthOf(s, writing))}" lengthAdjust="spacingAndGlyphs"`
      : '';
  return (
    `<text ${at} font-size="${size}" text-anchor="${anchor}"${long} ${FILLED}${look}>` +
    `${escaped(s)}${more.join('')}</text>`
  );
}
const round = (x: number): number => Math.round(x * 100) / 100;
const disc = (x: number, y: number): string => `<circle cx="${x}" cy="${y}" r=".28" ${FILLED}/>`;

/** The area of a part or of the name of a node, which shows nothing. A page can point at it, or fill it. */
const area = ({ x1, x2, y1, y2 }: Area): string =>
  `<rect data-area="" x="${round(x1)}" y="${round(y1)}" width="${round(x2 - x1)}" ` +
  `height="${round(y2 - y1)}" rx=".5" stroke="none"/>`;

/** A part with its name, in a group that names it, so that a page can find it. */
function partOf(p: PlacedPart): string {
  const { part, x, y, side, turned, through, shape } = p;
  // A page shows a title while the pointer is on the part.
  const all = 'parallel' in part && part.parallel ? [part.name, ...part.parallel] : [];
  const title = all.length ? `<title>${escaped(all.join(', '))}</title>` : '';
  const group = (inside: string): string =>
    `<g data-part="${escaped(part.name)}">${title}${area(areaOf(p))}${inside}</g>`;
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
  // A tied body is a line from the middle to the end of the channel that it is on.
  if (isTied(part))
    out += `<path d="M1 0H0V${part.body === (part.first ?? part.upper) ? -1 : 1}"/>`;
  out += '</g>';
  if (turned) {
    const [first, ...others] = textsOf(part, true);
    const more = others.flatMap(({ as, text }) => (as === 'name' ? [] : [{ as, text }]));
    return group(out + text(x, y - 2, first.text!, 'middle', 'name', more));
  }
  const [at, anchor] =
    part.gate === undefined
      ? ([x + 1.7, 'start'] as const)
      : ([x - side * 0.6, side === 1 ? 'end' : 'start'] as const);
  const lines = textsOf(part);
  const heights = (through ? AROUND_LINE : HEIGHTS)[lines.length - 1];
  for (const [i, { as, text: s = '' }] of lines.entries())
    out += text(at, y + heights[i], s, anchor, as);
  return group(out);
}
/** The heights of one, two and three lines of text at a part. */
const HEIGHTS = [[0], [-0.7, 0.8], [-1.4, 0, 1.4]] as const;
/** The same at a transistor whose gate line runs between them. */
const AROUND_LINE = [[-0.95], [-0.95, 0.95], [-0.95, 0.9, 2]] as const;

export interface PictureOptions {
  /** How many pixels one step of the grid is, 10 where it is not given. */
  readonly step?: number;
  /** Whether the drawing stands dark on a white page, as a file that a person opens by itself needs. */
  readonly page?: boolean;
}

/** The picture of a drawing. */
export function svgOf(d: Drawing, { step = 10, page = false }: PictureOptions = {}): string {
  const over = new Map<number, number[]>();
  for (const { x, y } of d.crossings) over.set(y, [...(over.get(y) ?? []), x]);
  const pathOf = ({ x1, y1, x2, y2 }: Line): string => {
    if (y1 !== y2) return `M${x1} ${y1}V${y2}`;
    if (!d.style?.lineJumps) return `M${x1} ${y1}H${x2}`;
    const jumps = (over.get(y1) ?? []).filter((x) => x > x1 && x < x2).sort((a, b) => a - b);
    const arcs = jumps.map((x) => `H${x - JUMP}a${JUMP} ${JUMP} 0 0 1 ${2 * JUMP} 0`);
    return `M${x1} ${y1}${arcs.join('')}H${x2}`;
  };
  /** The lines and the dots of a node, in a group that names it. */
  const linesOf = (node: string): string => {
    const own = <T extends { readonly node: string }>(all: readonly T[]): T[] =>
      all.filter((one) => one.node === node);
    const rails = own(d.rails).map((r) => `M${r.x1} ${r.y}H${r.x2}`);
    const dots = [...own(d.dots), ...own(d.ports)].map(({ x, y }) => disc(x, y));
    const path = [...own(d.lines).map(pathOf), ...rails].join('');
    return `<g data-line="${escaped(node)}"><path d="${path}"/>${dots.join('')}</g>`;
  };
  const nodes = new Set([...d.lines, ...d.rails].map(({ node }) => node));
  /** The name of a node, in a group that names it. */
  const label = (node: string, x: number, y: number, anchor: Anchor, room = 0): string => {
    const x1 = anchor === 'start' ? x : x - nodeLong(node, room);
    const x2 = x1 + nodeLong(node, room);
    const around = area({ x1: x1 - 0.4, x2: x2 + 0.4, y1: y - 0.8, y2: y + 0.8 });
    const name = text(x, y, node, anchor, undefined, room ? [{ as: 'value' }] : []);
    return `<g data-node="${escaped(node)}">${around}${name}</g>`;
  };
  const roomOf = (node: string): number | undefined => d.rooms?.[node];
  const labels = [
    ...d.rails.map(({ node, side, x1, y }) =>
      label(node, x1, side === 'top' ? y - 1 : y + 1, 'start', roomOf(node)),
    ),
    ...d.ports.map(({ node, x, y, side }) =>
      label(node, x, y - 1, side === 'left' ? 'start' : 'end', roomOf(node)),
    ),
    ...d.names.map(({ node, x, y, at }) => {
      if (at === 'over') return label(node, x, y - 1, 'start');
      return at === 'right' ? label(node, x + 0.5, y, 'start') : label(node, x - 0.5, y, 'end');
    }),
  ];
  // The name of a rail can be longer than a small drawing is wide.
  const ends = d.rails.map(({ node, x1 }) => x1 + nodeLong(node, roomOf(node)) - d.left);
  const [w, h] = [Math.ceil(Math.max(d.width, ...ends)) + 2, d.height + 4];
  const [x, y] = [d.left - 1, d.top - 2];
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" ` +
    `width="${w * step}" height="${h * step}" font-family="sans-serif" font-weight="400" ` +
    `${page ? `color="${INK}" ` : ''}fill="none" stroke="currentColor" stroke-width=".15" ` +
    'stroke-linecap="round" stroke-linejoin="round">' +
    (page ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="none"/>` : '') +
    [...nodes].map(linesOf).join('') +
    d.parts.map(partOf).join('') +
    labels.join('') +
    '</svg>'
  );
}
