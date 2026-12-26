// How wide a text of a drawing is. The places keep that room for each text. The picture fixes a text to
// that width, except a value and a name with a value beside it. Pure; zero DOM.

/** How a text is written. The name of a part is bold, and the name of a node is not. The small texts are a
 *  value, the model and the terminals of a box, and the body of a transistor. */
export type Writing = 'name' | 'node' | 'small';

/** The height of the letters, in steps of the grid. */
export const HEIGHT: Readonly<Record<Writing, number>> = { name: 1.35, node: 1.35, small: 1.25 };

/** The widths of the letters from the space to `~`, in thousandths of their height. They are those of Arial
 *  and Helvetica. */
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667,
  611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556,
  278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];
const FIRST = ' '.charCodeAt(0);
/** The width of any other letter. A square one, as in Chinese, is the widest. */
const OTHER = 1000;
/** Signs that values have. */
const SIGNS: Readonly<Record<string, number>> = { µ: 576, '×': 584, Ω: 802 };

/** How wide a text is, in steps of the grid. */
export function widthOf(text: string, as: Writing): number {
  const widths = as === 'name' ? BOLD : REGULAR;
  let all = 0;
  for (const c of text) all += widths[c.charCodeAt(0) - FIRST] ?? SIGNS[c] ?? OTHER;
  return (all * HEIGHT[as]) / 1000;
}

/** The room for a small text that a screen writes later, by the most letters that it has. A letter counts as a
 *  digit. */
export const roomFor = (letters: number): number => letters * widthOf('0', 'small');
